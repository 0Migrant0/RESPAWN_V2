// Owner-only data reset. The owner picks which kinds of data to clear; the
// accounts, settings, devices, tables and menu items stay. Each choice clears
// only its own records in dependency order, in one transaction, so a failure
// leaves every row as it was.
import type { Hono } from 'hono'
import { audit, fail, nowIso, type AppContext } from './context'

type ResetGroup = {
  id: string
  ar: string
  /** Table used to show how many rows the choice covers. */
  main: string
  countSql: string
}

const GROUPS: ResetGroup[] = [
  {
    id: 'orders',
    ar: 'الطلبات والمبيعات (الطلبات، الأصناف، المدفوعات، الفواتير)',
    main: 'orders',
    countSql: 'SELECT COUNT(*) AS n FROM orders WHERE session_id IS NULL OR status <> \'open\'',
  },
  {
    id: 'sessions',
    ar: 'جلسات الألعاب وسجلاتها',
    main: 'play_sessions',
    countSql: 'SELECT COUNT(*) AS n FROM play_sessions',
  },
  {
    id: 'bookings',
    ar: 'الحجوزات',
    main: 'bookings',
    countSql: 'SELECT COUNT(*) AS n FROM bookings',
  },
  {
    id: 'queue',
    ar: 'قائمة الانتظار (الدور)',
    main: 'queue_entries',
    countSql: 'SELECT COUNT(*) AS n FROM queue_entries',
  },
  {
    id: 'coupons',
    ar: 'الكوبونات واستخداماتها',
    main: 'coupons',
    countSql: 'SELECT COUNT(*) AS n FROM coupons',
  },
  {
    id: 'loyalty',
    ar: 'بطاقات الولاء ونقاطها',
    main: 'loyalty_customers',
    countSql: 'SELECT COUNT(*) AS n FROM loyalty_customers',
  },
  {
    id: 'inventory',
    ar: 'المخزون: المشتريات والحركات وتصفير الكميات والتكاليف',
    main: 'inventory_purchases',
    countSql: 'SELECT COUNT(*) AS n FROM inventory_purchases',
  },
  {
    id: 'finance',
    ar: 'المصاريف والقيود المالية اليدوية',
    main: 'finance_expenses',
    countSql: 'SELECT COUNT(*) AS n FROM finance_expenses',
  },
  {
    id: 'audit',
    ar: 'سجل التدقيق',
    main: 'audit_log',
    countSql: 'SELECT COUNT(*) AS n FROM audit_log',
  },
]

/** The orders this reset clears: every counter/takeaway order and every closed
 * session order. An open session keeps its live order so the floor keeps
 * working after the reset. */
const ORDER_SCOPE = "(session_id IS NULL OR status <> 'open')"

export function registerReset(app: Hono<AppContext>) {
  app.get('/api/admin/reset', async (c) => {
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can reset data.')
    const groups = []
    for (const group of GROUPS) {
      const row = await c.env.DB.prepare(group.countSql).first<{ n: number }>()
      groups.push({ id: group.id, ar: group.ar, count: Number(row?.n ?? 0) })
    }
    return c.json({ groups })
  })

  app.post('/api/admin/reset', async (c) => {
    const staff = c.get('staff')
    if (staff.role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can reset data.')
    const body = await c.req.json().catch(() => null)
    if (body?.confirm !== 'RESET')
      return fail(c, 400, 'reset_confirm', 'Type RESET to confirm.')
    const picked: unknown[] = Array.isArray(body?.groups) ? body.groups : []
    const known = new Map(GROUPS.map((group) => [group.id, group]))
    const ids = [...new Set(picked.filter((id): id is string => typeof id === 'string'))]
    if (!ids.length) return fail(c, 400, 'reset_groups', 'Pick at least one kind of data.')
    if (ids.some((id) => !known.has(id)))
      return fail(c, 400, 'reset_groups', 'Pick at least one kind of data.')
    const selected = new Set(ids)
    const now = nowIso()
    const statements: D1PreparedStatement[] = []

    // Sessions go first: their orders, payments, receipts and coupons are
    // children of the visit, so they are removed with it.
    if (selected.has('sessions')) {
      statements.push(
        c.env.DB.prepare(
          `DELETE FROM loyalty_ledger
            WHERE session_id IS NOT NULL
               OR receipt_id IN (
                 SELECT id FROM receipts
                  WHERE session_id IS NOT NULL
                     OR order_id IN (SELECT id FROM orders WHERE session_id IS NOT NULL)
               )`,
        ),
        c.env.DB.prepare(
          `DELETE FROM coupon_redemptions
            WHERE session_id IS NOT NULL
               OR order_id IN (SELECT id FROM orders WHERE session_id IS NOT NULL)`,
        ),
        c.env.DB.prepare(
          `DELETE FROM payments
            WHERE session_id IS NOT NULL
               OR order_id IN (SELECT id FROM orders WHERE session_id IS NOT NULL)`,
        ),
        c.env.DB.prepare(
          'DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE session_id IS NOT NULL)',
        ),
        c.env.DB.prepare('DELETE FROM orders WHERE session_id IS NOT NULL'),
        c.env.DB.prepare('DELETE FROM receipts WHERE session_id IS NOT NULL'),
        c.env.DB.prepare(
          `UPDATE queue_entries
              SET status = 'waiting', session_id = NULL, seated_at = NULL, updated_at = ?
            WHERE session_id IS NOT NULL`,
        ).bind(now),
        c.env.DB.prepare('DELETE FROM session_devices WHERE session_id IS NOT NULL'),
        c.env.DB.prepare('DELETE FROM play_sessions'),
      )
    }

    if (selected.has('orders')) {
      statements.push(
        c.env.DB.prepare(
          `DELETE FROM loyalty_ledger
            WHERE (order_id IS NOT NULL AND order_id IN (SELECT id FROM orders WHERE ${ORDER_SCOPE}))
               OR receipt_id IN (
                 SELECT id FROM receipts
                  WHERE order_id IS NOT NULL AND order_id IN (SELECT id FROM orders WHERE ${ORDER_SCOPE})
               )`,
        ),
        c.env.DB.prepare(
          `DELETE FROM coupon_redemptions WHERE order_id IN (SELECT id FROM orders WHERE ${ORDER_SCOPE})`,
        ),
        c.env.DB.prepare(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE ${ORDER_SCOPE})`,
        ),
        c.env.DB.prepare(
          `DELETE FROM receipts WHERE order_id IN (SELECT id FROM orders WHERE ${ORDER_SCOPE})`,
        ),
        c.env.DB.prepare(
          `DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE ${ORDER_SCOPE})`,
        ),
        c.env.DB.prepare(`DELETE FROM orders WHERE ${ORDER_SCOPE}`),
      )
    }

    if (selected.has('bookings')) {
      statements.push(
        c.env.DB.prepare('DELETE FROM loyalty_ledger WHERE booking_id IS NOT NULL'),
        c.env.DB.prepare('DELETE FROM payments WHERE booking_id IS NOT NULL'),
        c.env.DB.prepare(
          'UPDATE play_sessions SET booking_id = NULL, updated_at = ? WHERE booking_id IS NOT NULL',
        ).bind(now),
        c.env.DB.prepare('DELETE FROM booking_devices WHERE booking_id IS NOT NULL'),
        c.env.DB.prepare('DELETE FROM bookings'),
      )
    }

    if (selected.has('queue')) {
      statements.push(c.env.DB.prepare('DELETE FROM queue_entries'))
    }

    if (selected.has('coupons')) {
      statements.push(
        c.env.DB.prepare('DELETE FROM coupon_redemptions'),
        c.env.DB.prepare('DELETE FROM coupon_targets'),
        c.env.DB.prepare('DELETE FROM coupons'),
      )
    }

    if (selected.has('loyalty')) {
      statements.push(
        c.env.DB.prepare(
          'UPDATE bookings SET loyalty_customer_id = NULL, updated_at = ? WHERE loyalty_customer_id IS NOT NULL',
        ).bind(now),
        c.env.DB.prepare(
          'UPDATE play_sessions SET loyalty_customer_id = NULL, updated_at = ? WHERE loyalty_customer_id IS NOT NULL',
        ).bind(now),
        c.env.DB.prepare(
          'UPDATE receipts SET loyalty_customer_id = NULL WHERE loyalty_customer_id IS NOT NULL',
        ),
        c.env.DB.prepare(
          'UPDATE queue_entries SET loyalty_customer_id = NULL, updated_at = ? WHERE loyalty_customer_id IS NOT NULL',
        ).bind(now),
        c.env.DB.prepare('DELETE FROM loyalty_ledger'),
        c.env.DB.prepare('DELETE FROM loyalty_customers'),
      )
    }

    if (selected.has('inventory')) {
      statements.push(
        c.env.DB.prepare('DELETE FROM inventory_movements'),
        c.env.DB.prepare('DELETE FROM inventory_purchases'),
        c.env.DB.prepare(
          `UPDATE products
              SET stock_qty = 0, avg_cost_micros = 0, last_cost_micros = 0, updated_at = ?
            WHERE stock_qty <> 0 OR avg_cost_micros <> 0 OR last_cost_micros <> 0`,
        ).bind(now),
      )
    }

    if (selected.has('finance')) {
      statements.push(
        c.env.DB.prepare('DELETE FROM finance_expenses'),
        c.env.DB.prepare('DELETE FROM finance_manual_entries'),
      )
    }

    if (selected.has('audit')) {
      statements.push(c.env.DB.prepare('DELETE FROM audit_log'))
    }

    try {
      if (statements.length) await c.env.DB.batch(statements)
    } catch (error) {
      console.error('data reset failed', ids, error)
      return fail(c, 409, 'reset_failed', 'Could not reset the selected data. Nothing was changed.')
    }
    // The reset is written after the batch, so it survives even when the
    // audit log itself was one of the cleared choices.
    await audit(c, 'admin.reset', 'settings', 'default', null, { groups: ids })
    return c.json({ reset: true, groups: ids })
  })
}
