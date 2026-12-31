// Owner-only reversal of one audit entry. The undo puts back what the chosen
// action changed and leaves every other entry alone, even entries written
// after it: updates restore only their own fields, creates remove what they
// added (and undo their own stock moves), and deletes use the snapshot kept in
// the audit row. The original entry is marked undone and a new audit.undo row
// records the reversal, so the trail always shows both halves.
import { getSettings, type StaffRow } from './db'
import { localDate, quoteSession } from './billing'
import {
  evaluateOrderCoupon,
  evaluateSessionCoupon,
  loadCouponByCode,
} from './coupons'
import { nameKey } from '../shared/names'
import { loadStockProduct, returnStockForOrderItem } from './inventory'
import { removedAverageMicros, weightedAverageMicros } from '../shared/finance'
import {
  bookingRestoreStatements,
  insertRow,
  type BookingDeleteSnapshot,
} from './bookingDelete'
import {
  receiptRestoreStatements,
  receiptUndoRestock,
  type ReceiptDeleteSnapshot,
} from './receiptDelete'
import {
  loyaltyCardRestoreStatements,
  type LoyaltyCardDeleteSnapshot,
} from './loyaltyDelete'
import type { StaffDeleteSnapshot } from './staffAdmin'

type Row = Record<string, unknown>

export type AuditUndoRow = {
  id: string
  actor_id: string | null
  action: string
  entity_type: string
  entity_id: string
  before_json: string | null
  after_json: string | null
  created_at: string
  undone_at: string | null
}

export type UndoOutcome =
  | { ok: true; action: string }
  | { ok: false; status: 400 | 404 | 409; code: string; message: string }

/** Actions with nothing to put back, or that must never be reversed. */
const LOCKED = new Set([
  'audit.undo',
  'auth.login',
  'staff.setup',
  'backup.restore',
  'session.revoke',
  'admin.reset',
])

/** Every action the audit page can reverse for the owner. */
const UNDOABLE = new Set([
  'staff.create',
  'staff.update',
  'staff.reset',
  'staff.delete',
  'session.start',
  'session.close',
  'session.cancel',
  'session.move',
  'session.device_add',
  'session.extend',
  'session.customer_update',
  'session.coupon',
  'session.coupon_remove',
  'item.add',
  'item.void',
  'payment.take',
  'order.create',
  'order.item_add',
  'order.item_void',
  'order.settle',
  'order.void',
  'coupon.redeem',
  'coupon.remove',
  'coupon.create',
  'coupon.update',
  'coupon.delete',
  'loyalty.adjust',
  'loyalty.card_new',
  'loyalty.card_update',
  'loyalty.card_delete',
  'loyalty.settings',
  'product.create',
  'product.update',
  'product.delete',
  'product.inventory_update',
  'menu.reorder',
  'device.create',
  'device.update',
  'device.delete',
  'device.remove',
  'device.retire',
  'table.create',
  'table.update',
  'table.delete',
  'table.remove',
  'settings.update',
  'settings.qr',
  'settings.qr_remove',
  'rates.update',
  'type.create',
  'receipt.reprint',
  'receipt.delete',
  'booking.create',
  'booking.update',
  'booking.confirm',
  'booking.seat',
  'booking.complete',
  'booking.no_show',
  'booking.cancel',
  'booking.delete',
  'queue.create',
  'queue.update',
  'queue.seat',
  'queue.remove',
  'inventory.purchase',
  'inventory.purchase_update',
  'inventory.purchase_void',
  'inventory.adjust',
  'finance.manual_create',
  'finance.manual_delete',
  'expense.create',
  'expense.update',
  'expense.delete',
  'expense.receipt',
  'expense.receipt_remove',
])

export function canUndoAction(action: string): boolean {
  return !LOCKED.has(action) && UNDOABLE.has(action)
}

function parsed(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function obj(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
}

function rowsOf(value: unknown): Row[] {
  return Array.isArray(value)
    ? (value.filter((item) => item && typeof item === 'object') as Row[])
    : []
}

const num = (value: unknown, fallback = 0): number => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A value that may be written in camelCase or snake_case in the payload. */
function either(row: Row, camel: string, snake: string): unknown {
  if (row[camel] !== undefined) return row[camel]
  return row[snake]
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a == null && b == null) return true
  if (typeof a === 'boolean' || typeof b === 'boolean') return Boolean(a) === Boolean(b)
  return String(a) === String(b)
}

/** Put a column back only when this action actually changed it. */
function changedField(
  fields: Record<string, unknown>,
  column: string,
  beforeValue: unknown,
  afterValue: unknown,
): void {
  if (sameValue(beforeValue, afterValue)) return
  fields[column] = typeof beforeValue === 'boolean' ? (beforeValue ? 1 : 0) : beforeValue ?? null
}

function updateStatement(
  db: D1Database,
  table: string,
  id: string,
  fields: Record<string, unknown>,
): D1PreparedStatement | null {
  const keys = Object.keys(fields)
  if (!keys.length) return null
  return db
    .prepare(`UPDATE ${table} SET ${keys.map((key) => `"${key}" = ?`).join(', ')} WHERE id = ?`)
    .bind(...keys.map((key) => fields[key] ?? null), id)
}

async function runStatements(db: D1Database, statements: (D1PreparedStatement | null)[]): Promise<void> {
  const ready = statements.filter((item): item is D1PreparedStatement => Boolean(item))
  if (ready.length) await db.batch(ready)
}

/** Snapshot check for the entries that carry a full delete snapshot. */
export function restorableEntry(action: string, before: unknown): boolean {
  if (action === 'booking.delete')
    return Boolean((before as BookingDeleteSnapshot | null)?.booking?.id)
  if (action === 'receipt.delete')
    return Boolean((before as ReceiptDeleteSnapshot | null)?.receipts?.length)
  if (action === 'staff.delete')
    return Boolean((before as StaffDeleteSnapshot | null)?.id)
  if (action === 'loyalty.card_delete')
    return Boolean((before as LoyaltyCardDeleteSnapshot | null)?.card?.id)
  if (action === 'device.remove')
    return Boolean(obj(obj(before).device).id)
  return true
}

/** The order's items sum, discount and total, in the same rule as the orders page. */
async function orderTotalsStatements(
  db: D1Database,
  orderId: string,
  now: string,
): Promise<D1PreparedStatement[]> {
  const sums = await db
    .prepare(
      `SELECT COALESCE(SUM(line_total_minor), 0) AS subtotal
         FROM order_items WHERE order_id = ? AND status = 'active'`,
    )
    .bind(orderId)
    .first<{ subtotal: number }>()
  const head = await db
    .prepare('SELECT order_discount_minor, tax_minor, session_id FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ order_discount_minor: number; tax_minor: number; session_id: string | null }>()
  if (!head) return []
  const subtotal = Number(sums?.subtotal ?? 0)
  const discount = Math.min(Number(head.order_discount_minor ?? 0), subtotal)
  const tax = Number(head.tax_minor ?? 0)
  const total = Math.max(0, subtotal - discount + tax)
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE orders SET subtotal_minor = ?, order_discount_minor = ?, total_minor = ?,
           updated_at = ? WHERE id = ?`,
      )
      .bind(subtotal, discount, total, now, orderId),
  ]
  if (head.session_id) {
    statements.push(
      db
        .prepare(
          `UPDATE play_sessions
              SET items_amount_minor = ?,
                  total_minor = MAX(0, time_amount_minor + ? - discount_minor + tax_minor),
                  balance_minor = MAX(0, time_amount_minor + ? - discount_minor + tax_minor - paid_minor),
                  updated_at = ?
            WHERE id = ?`,
        )
        .bind(subtotal, subtotal, subtotal, now, head.session_id),
    )
  }
  return statements
}

function paidStatements(
  db: D1Database,
  sessionId: string,
  now: string,
): Promise<{ statements: D1PreparedStatement[]; paid: number }> {
  return db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN direction = 1 THEN amount_minor ELSE -amount_minor END), 0) AS paid
         FROM payments WHERE session_id = ? AND voided_at IS NULL`,
    )
    .bind(sessionId)
    .first<{ paid: number }>()
    .then((row) => {
      const paid = Number(row?.paid ?? 0)
      return {
        paid,
        statements: [
          db
            .prepare(
              `UPDATE play_sessions SET paid_minor = ?, balance_minor = MAX(0, total_minor - ?),
                 updated_at = ? WHERE id = ?`,
            )
            .bind(paid, paid, now, sessionId),
          db
            .prepare(
              `UPDATE orders SET paid_minor = ?, updated_at = ?
                WHERE session_id = ? AND status = 'open'`,
            )
            .bind(paid, now, sessionId),
        ],
      }
    })
}

/** Add a coupon back to an open order, for undoing «coupon.remove». */
async function reapplyOrderCoupon(
  db: D1Database,
  orderId: string,
  code: string,
  actorId: string,
  now: string,
): Promise<{ ok: true; statements: D1PreparedStatement[] } | { ok: false; message: string }> {
  const settings = await getSettings(db)
  if (!settings) return { ok: false, message: 'Settings are missing.' }
  const order = await db
    .prepare('SELECT status FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ status: string }>()
  if (!order || order.status !== 'open')
    return { ok: false, message: 'The order is no longer open, so its coupon cannot return.' }
  const coupon = await loadCouponByCode(db, code)
  if (!coupon) return { ok: false, message: 'That coupon no longer exists.' }
  const evaluation = await evaluateOrderCoupon(db, coupon, orderId, localDate(settings))
  if (!evaluation.ok) return { ok: false, message: evaluation.error.message }
  return {
    ok: true,
    statements: [
      db
        .prepare(
          `INSERT INTO coupon_redemptions
             (id, coupon_id, order_id, amount_minor, lines_json, redeemed_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          coupon.id,
          orderId,
          evaluation.amountMinor,
          JSON.stringify(evaluation.lines),
          actorId,
          now,
        ),
      db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').bind(coupon.id),
      db
        .prepare('UPDATE orders SET order_discount_minor = ?, updated_at = ? WHERE id = ?')
        .bind(evaluation.amountMinor, now, orderId),
    ],
  }
}

/** Add a coupon back to an open session, for undoing «session.coupon_remove». */
async function reapplySessionCoupon(
  db: D1Database,
  sessionId: string,
  code: string,
  actorId: string,
  now: string,
): Promise<{ ok: true; statements: D1PreparedStatement[] } | { ok: false; message: string }> {
  const settings = await getSettings(db)
  if (!settings) return { ok: false, message: 'Settings are missing.' }
  const session = await db
    .prepare('SELECT status, tax_minor, paid_minor FROM play_sessions WHERE id = ?')
    .bind(sessionId)
    .first<{ status: string; tax_minor: number; paid_minor: number }>()
  if (!session || session.status !== 'open')
    return { ok: false, message: 'The session is no longer open, so its coupon cannot return.' }
  const coupon = await loadCouponByCode(db, code)
  if (!coupon) return { ok: false, message: 'That coupon no longer exists.' }
  const quote = await quoteSession(db, sessionId, settings, 'elapsed', undefined, now)
  if (!quote) return { ok: false, message: 'The session was not found.' }
  const charges = {
    timeMinor: quote.timeMinor,
    itemsMinor: quote.itemsMinor,
    liveDevices: quote.devices.length,
  }
  const evaluation = evaluateSessionCoupon(coupon, charges, localDate(settings))
  if (!evaluation.ok) return { ok: false, message: evaluation.error.message }
  const total = Math.max(
    0,
    charges.timeMinor + charges.itemsMinor - evaluation.amountMinor + Number(session.tax_minor ?? 0),
  )
  return {
    ok: true,
    statements: [
      db
        .prepare(
          `INSERT INTO coupon_redemptions
             (id, coupon_id, session_id, amount_minor, lines_json, redeemed_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          coupon.id,
          sessionId,
          evaluation.amountMinor,
          JSON.stringify({ scope: coupon.scope, timeMinor: charges.timeMinor, itemsMinor: charges.itemsMinor }),
          actorId,
          now,
        ),
      db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').bind(coupon.id),
      db
        .prepare(
          `UPDATE play_sessions SET discount_minor = ?, time_amount_minor = ?,
             total_minor = ?, balance_minor = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(
          evaluation.amountMinor,
          charges.timeMinor,
          total,
          Math.max(0, total - Number(session.paid_minor ?? 0)),
          now,
          sessionId,
        ),
    ],
  }
}

/** Release the active coupon on an order or session and tidy its totals. */
async function releaseCouponStatements(
  db: D1Database,
  column: 'order_id' | 'session_id',
  targetId: string,
  now: string,
): Promise<D1PreparedStatement[]> {
  const active = await db
    .prepare(
      `SELECT id, coupon_id FROM coupon_redemptions
        WHERE ${column} = ? AND voided_at IS NULL`,
    )
    .bind(targetId)
    .all<{ id: string; coupon_id: string }>()
  const statements: D1PreparedStatement[] = []
  for (const redemption of active.results ?? []) {
    statements.push(
      db
        .prepare('UPDATE coupon_redemptions SET voided_at = ? WHERE id = ?')
        .bind(now, redemption.id),
      db
        .prepare('UPDATE coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?')
        .bind(redemption.coupon_id),
    )
  }
  if (column === 'order_id') {
    statements.push(
      db
        .prepare('UPDATE orders SET order_discount_minor = 0, updated_at = ? WHERE id = ?')
        .bind(now, targetId),
    )
  } else {
    const session = await db
      .prepare('SELECT time_amount_minor, items_amount_minor, tax_minor, paid_minor FROM play_sessions WHERE id = ?')
      .bind(targetId)
      .first<{
        time_amount_minor: number
        items_amount_minor: number
        tax_minor: number
        paid_minor: number
      }>()
    if (session) {
      const total = Math.max(
        0,
        Number(session.time_amount_minor) + Number(session.items_amount_minor) + Number(session.tax_minor),
      )
      statements.push(
        db
          .prepare(
            `UPDATE play_sessions SET discount_minor = 0, total_minor = ?,
               balance_minor = MAX(0, ? - paid_minor), updated_at = ? WHERE id = ?`,
          )
          .bind(total, total, now, targetId),
      )
    }
  }
  return statements
}

async function undoError(message: string): Promise<UndoOutcome> {
  return { ok: false, status: 409, code: 'undo_data', message }
}

export async function undoAuditEntry(
  db: D1Database,
  staff: StaffRow,
  row: AuditUndoRow,
  before: unknown,
  after: unknown,
): Promise<UndoOutcome> {
  const now = new Date().toISOString()
  const action = row.action
  const id = row.entity_id
  const b = obj(before)
  const a = obj(after)
  const statements: (D1PreparedStatement | null)[] = []
  let receiptSnapshot: ReceiptDeleteSnapshot | null = null

  switch (action) {
    // ----- Settings -----
    case 'settings.update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'cafe_name', b.cafe_name ?? b.cafeName, a.cafeName)
      changedField(fields, 'currency', b.currency, a.currency)
      changedField(fields, 'currency_symbol', b.currency_symbol ?? b.currencySymbol, a.currencySymbol)
      changedField(fields, 'currency_decimals', b.currency_decimals ?? b.currencyDecimals, a.currencyDecimals)
      changedField(fields, 'timezone', b.timezone, a.timezone)
      changedField(fields, 'ewallet_name', b.ewallet_name ?? b.ewalletName, a.ewalletName)
      changedField(fields, 'ewallet_address', b.ewallet_address ?? b.ewalletAddress, a.ewalletAddress)
      changedField(
        fields,
        'approval_threshold_minor',
        b.approval_threshold_minor ?? b.approvalThresholdMinor,
        a.approvalThresholdMinor,
      )
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'settings', 'default', { ...fields, updated_at: now }))
      break
    }
    case 'loyalty.settings': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'loyalty_enabled', b.enabled, a.enabled)
      changedField(fields, 'loyalty_stamp_goal', b.stampGoal, a.stampGoal)
      changedField(fields, 'loyalty_stamp_trigger', b.stampTrigger, a.stampTrigger)
      changedField(fields, 'loyalty_reward_kind', b.rewardKind, a.rewardKind)
      changedField(fields, 'loyalty_reward_bp', b.rewardBp, a.rewardBp)
      changedField(fields, 'loyalty_reward_minor', b.rewardMinor, a.rewardMinor)
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'settings', 'default', { ...fields, updated_at: now }))
      break
    }
    case 'settings.qr':
    case 'settings.qr_remove': {
      const key = b.ewallet_qr_r2_key ?? b.qrKey ?? null
      statements.push(
        db
          .prepare('UPDATE settings SET ewallet_qr_r2_key = ?, updated_at = ? WHERE id = ?')
          .bind(key, now, 'default'),
      )
      break
    }

    // ----- Staff -----
    case 'staff.create': {
      try {
        await db.prepare('DELETE FROM staff WHERE id = ?').bind(id).run()
      } catch {
        return {
          ok: false,
          status: 409,
          code: 'undo_conflict',
          message: 'This account is used by other records and cannot be removed.',
        }
      }
      break
    }
    case 'staff.update':
    case 'staff.reset': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'full_name', b.fullName, a.fullName)
      changedField(fields, 'role', b.role, a.role)
      changedField(fields, 'login_kind', b.loginKind, a.loginKind)
      changedField(fields, 'email', b.email, a.email)
      changedField(fields, 'username', b.username, a.username)
      changedField(fields, 'phone', b.phone, a.phone)
      changedField(fields, 'status', b.status, a.status)
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'staff', id, { ...fields, updated_at: now }))
      break
    }
    case 'staff.delete': {
      const snapshot = before as StaffDeleteSnapshot | null
      if (!snapshot?.id) return undoError('This entry has no account to restore.')
      statements.push(
        db
          .prepare(
            `UPDATE staff
                SET email = ?, username = ?, login_kind = ?, status = ?,
                    deleted_at = NULL, failed_attempts = 0, locked_until = NULL, updated_at = ?
              WHERE id = ?`,
          )
          .bind(
            snapshot.email,
            snapshot.username,
            snapshot.loginKind,
            snapshot.status === 'suspended' ? 'suspended' : 'active',
            now,
            snapshot.id,
          ),
      )
      break
    }

    // ----- Device types, devices, tables -----
    case 'type.create': {
      try {
        await db.prepare('DELETE FROM device_types WHERE id = ?').bind(id).run()
      } catch {
        return {
          ok: false,
          status: 409,
          code: 'undo_conflict',
          message: 'Devices or coupons still use this device type.',
        }
      }
      break
    }
    case 'rates.update': {
      for (const type of rowsOf(before)) {
        const typeId = text(type.id ?? type.deviceTypeId)
        if (!typeId) continue
        statements.push(
          db
            .prepare(
              `UPDATE device_types SET name = ?, hourly_rate_minor = ?, min_minutes = ?,
                 updated_at = ? WHERE id = ?`,
            )
            .bind(
              text(type.name),
              num(either(type, 'hourlyRateMinor', 'hourly_rate_minor')),
              num(either(type, 'minMinutes', 'min_minutes')),
              now,
              typeId,
            ),
        )
      }
      break
    }
    case 'device.create': {
      try {
        await db.prepare('DELETE FROM devices WHERE id = ?').bind(id).run()
      } catch {
        return {
          ok: false,
          status: 409,
          code: 'undo_conflict',
          message: 'This device is used by sessions or bookings and cannot be removed.',
        }
      }
      break
    }
    case 'device.update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'device_type_id', either(b, 'typeId', 'device_type_id'), a.typeId)
      changedField(fields, 'label', b.label, a.label)
      changedField(fields, 'serial', b.serial, a.serial)
      changedField(fields, 'notes', b.notes, a.notes)
      changedField(fields, 'status', b.status, a.status)
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'devices', id, { ...fields, updated_at: now }))
      const oldTable = either(b, 'tableId', 'table_id') ?? null
      const newTable = either(a, 'tableId', 'table_id') ?? null
      if (!sameValue(oldTable, newTable)) {
        statements.push(db.prepare('DELETE FROM cafe_table_devices WHERE device_id = ?').bind(id))
        if (oldTable)
          statements.push(
            db
              .prepare('INSERT INTO cafe_table_devices (table_id, device_id) VALUES (?, ?)')
              .bind(oldTable, id),
          )
      }
      break
    }
    case 'device.retire': {
      statements.push(
        updateStatement(db, 'devices', id, {
          status: b.status ?? 'available',
          deleted_at: null,
          updated_at: now,
        }),
      )
      break
    }
    case 'device.delete':
    case 'device.remove': {
      const snapshot = obj(b.device)
      if (!snapshot.id) return undoError('This entry has no device to restore.')
      statements.push(insertRow(db, 'devices', snapshot))
      const tableId = b.tableId ?? b.table_id
      if (tableId)
        statements.push(
          db
            .prepare('INSERT INTO cafe_table_devices (table_id, device_id) VALUES (?, ?)')
            .bind(tableId, snapshot.id),
        )
      break
    }
    case 'table.create': {
      try {
        await db.prepare('DELETE FROM cafe_tables WHERE id = ?').bind(id).run()
      } catch {
        return {
          ok: false,
          status: 409,
          code: 'undo_conflict',
          message: 'Sessions or bookings still use this table.',
        }
      }
      break
    }
    case 'table.update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'name', b.name, a.name)
      changedField(fields, 'zone', b.zone, a.zone)
      changedField(fields, 'seats', b.seats, a.seats)
      changedField(fields, 'active', b.active, a.active)
      changedField(
        fields,
        'hourly_rate_minor',
        either(b, 'hourlyRateMinor', 'hourly_rate_minor'),
        a.hourlyRateMinor,
      )
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'cafe_tables', id, { ...fields, updated_at: now }))
      break
    }
    case 'table.delete':
    case 'table.remove': {
      statements.push(
        db
          .prepare('UPDATE cafe_tables SET deleted_at = NULL, updated_at = ? WHERE id = ?')
          .bind(now, id),
      )
      break
    }

    // ----- Menu products -----
    case 'product.create': {
      statements.push(
        db
          .prepare('UPDATE products SET deleted_at = ?, updated_at = ? WHERE id = ?')
          .bind(now, now, id),
      )
      break
    }
    case 'product.update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'name', b.name, a.name)
      changedField(fields, 'category_id', either(b, 'categoryId', 'category_id'), a.categoryId)
      changedField(fields, 'price_minor', either(b, 'priceMinor', 'price_minor'), a.priceMinor)
      changedField(fields, 'available', b.available, a.available)
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'products', id, { ...fields, updated_at: now }))
      break
    }
    case 'product.delete': {
      statements.push(
        updateStatement(db, 'products', id, {
          deleted_at: null,
          available: b.available === false ? 0 : 1,
          updated_at: now,
        }),
      )
      break
    }
    case 'product.inventory_update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'name', b.name, a.name)
      changedField(fields, 'category_id', either(b, 'categoryId', 'category_id'), a.categoryId)
      changedField(fields, 'price_minor', either(b, 'priceMinor', 'price_minor'), a.priceMinor)
      changedField(fields, 'available', b.available, a.available)
      changedField(fields, 'track_stock', either(b, 'trackStock', 'track_stock'), a.trackStock)
      changedField(fields, 'low_stock_level', either(b, 'lowStockLevel', 'low_stock_level'), a.lowStockLevel)
      changedField(fields, 'stock_qty', either(b, 'stockQty', 'stock_qty'), a.stockQty)
      changedField(
        fields,
        'avg_cost_micros',
        either(b, 'avgCostMicros', 'avg_cost_micros'),
        a.avgCostMicros,
      )
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'products', id, { ...fields, updated_at: now }))
      break
    }
    case 'menu.reorder': {
      const order = Array.isArray(b.order) ? b.order : []
      for (let index = 0; index < order.length; index += 1) {
        const name = text(order[index])
        if (!name) continue
        statements.push(
          db
            .prepare(
              'UPDATE products SET sort_order = ?, updated_at = ? WHERE name = ? AND deleted_at IS NULL',
            )
            .bind(index, now, name),
        )
      }
      break
    }

    // ----- Bookings -----
    case 'booking.create': {
      statements.push(
        db.prepare('DELETE FROM booking_devices WHERE booking_id = ?').bind(id),
        db.prepare('DELETE FROM bookings WHERE id = ?').bind(id),
      )
      break
    }
    case 'booking.update': {
      const booking = b.booking && typeof b.booking === 'object' ? obj(b.booking) : b
      const fields: Record<string, unknown> = {}
      changedField(fields, 'customer_name', either(booking, 'customer_name', 'customerName'), a.customerName)
      changedField(fields, 'table_id', either(booking, 'table_id', 'tableId'), a.tableId)
      changedField(fields, 'starts_at', either(booking, 'starts_at', 'startIso'), a.startIso)
      changedField(fields, 'ends_at', either(booking, 'ends_at', 'endIso'), a.endIso)
      changedField(fields, 'expected_guests', either(booking, 'expected_guests', 'expectedGuests'), a.expectedGuests)
      changedField(fields, 'is_paid', either(booking, 'is_paid', 'isPaid'), a.isPaid)
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'bookings', id, { ...fields, updated_at: now }))
      break
    }
    case 'booking.confirm':
    case 'booking.seat':
    case 'booking.complete':
    case 'booking.no_show':
    case 'booking.cancel': {
      const fields: Record<string, unknown> = {
        status: b.status,
        updated_at: now,
      }
      if (action === 'booking.cancel') {
        fields.cancelled_at = null
        fields.cancel_reason = null
        fields.cancelled_by = null
      }
      statements.push(updateStatement(db, 'bookings', id, fields))
      break
    }
    case 'booking.delete': {
      const snapshot = before as BookingDeleteSnapshot | null
      if (!snapshot?.booking?.id) return undoError('This entry has no booking to restore.')
      statements.push(...bookingRestoreStatements(db, snapshot))
      break
    }

    // ----- Coupons -----
    case 'coupon.create': {
      statements.push(
        db
          .prepare('UPDATE coupons SET deleted_at = ?, active = 0, updated_at = ? WHERE id = ?')
          .bind(now, now, id),
      )
      break
    }
    case 'coupon.update': {
      const fields: Record<string, unknown> = {}
      const percentBp =
        b.percent === null || b.percent === undefined
          ? null
          : Math.round(Number(b.percent) * 100)
      changedField(fields, 'code', b.code, a.code)
      changedField(fields, 'scope', b.scope, a.scope)
      changedField(fields, 'discount_type', either(b, 'discountType', 'discount_type'), a.discountType)
      changedField(fields, 'percent_bp', percentBp, a.percentBp)
      changedField(fields, 'fixed_minor', either(b, 'fixedMinor', 'fixed_minor'), a.fixedMinor)
      changedField(fields, 'max_uses', either(b, 'maxUses', 'max_uses'), a.maxUses)
      changedField(fields, 'active', b.active, a.active)
      fields.description = b.description ?? null
      fields.min_subtotal_minor = either(b, 'minSubtotalMinor', 'min_subtotal_minor') ?? 0
      fields.min_qty = either(b, 'minQty', 'min_qty') ?? 0
      fields.min_devices = either(b, 'minDevices', 'min_devices') ?? 0
      fields.stackable = b.stackable ? 1 : 0
      fields.valid_from = either(b, 'validFrom', 'valid_from') ?? null
      fields.valid_to = either(b, 'validTo', 'valid_to') ?? null
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'coupons', id, { ...fields, updated_at: now }))
      break
    }
    case 'coupon.delete': {
      statements.push(
        updateStatement(db, 'coupons', id, {
          deleted_at: null,
          active: b.active === false ? 0 : 1,
          updated_at: now,
        }),
      )
      break
    }
    case 'coupon.redeem': {
      statements.push(...(await releaseCouponStatements(db, 'order_id', id, now)))
      statements.push(...(await orderTotalsStatements(db, id, now)))
      break
    }
    case 'coupon.remove': {
      const code = text(b.code)
      if (code) {
        const back = await reapplyOrderCoupon(db, id, code, staff.id, now)
        if (!back.ok) return { ok: false, status: 409, code: 'undo_conflict', message: back.message }
        statements.push(...back.statements)
      }
      statements.push(...(await orderTotalsStatements(db, id, now)))
      break
    }
    case 'session.coupon': {
      statements.push(...(await releaseCouponStatements(db, 'session_id', id, now)))
      const oldCode = text(b.code)
      if (oldCode) {
        const back = await reapplySessionCoupon(db, id, oldCode, staff.id, now)
        if (!back.ok) return { ok: false, status: 409, code: 'undo_conflict', message: back.message }
        statements.push(...back.statements)
      }
      break
    }
    case 'session.coupon_remove': {
      const code = text(b.code)
      if (code) {
        const back = await reapplySessionCoupon(db, id, code, staff.id, now)
        if (!back.ok) return { ok: false, status: 409, code: 'undo_conflict', message: back.message }
        statements.push(...back.statements)
      }
      break
    }

    // ----- Loyalty -----
    case 'loyalty.card_new': {
      try {
        await db.prepare('DELETE FROM loyalty_customers WHERE id = ?').bind(id).run()
      } catch {
        return {
          ok: false,
          status: 409,
          code: 'undo_conflict',
          message: 'This card is used by other records and cannot be removed.',
        }
      }
      break
    }
    case 'loyalty.card_update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'name', b.name, a.name)
      changedField(fields, 'phone', b.phone, a.phone)
      changedField(fields, 'notes', b.notes, a.notes)
      changedField(fields, 'status', b.status, a.status)
      if (fields.name !== undefined) fields.name_key = nameKey(text(b.name))
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'loyalty_customers', id, { ...fields, updated_at: now }))
      break
    }
    case 'loyalty.card_delete': {
      const snapshot = before as LoyaltyCardDeleteSnapshot | null
      if (!snapshot?.card?.id) return undoError('This entry has no card to restore.')
      statements.push(...loyaltyCardRestoreStatements(db, snapshot))
      break
    }
    case 'loyalty.adjust': {
      const ledgerId = text(a.ledgerId)
      if (ledgerId)
        statements.push(
          db.prepare("DELETE FROM loyalty_ledger WHERE id = ? AND kind = 'adjust'").bind(ledgerId),
        )
      const stamped = num(b.stamps)
      const beforeStamps = num(a.stamps) - stamped
      const beforeRewards = num(a.rewards) - num(a.rewarded)
      statements.push(
        updateStatement(db, 'loyalty_customers', id, {
          stamps: Math.max(0, beforeStamps),
          rewards: Math.max(0, beforeRewards),
          lifetime_stamps: Math.max(0, num(b.stamps, beforeStamps) - Math.max(0, stamped)),
          updated_at: now,
        }),
      )
      break
    }

    // ----- Queue -----
    case 'queue.create': {
      statements.push(db.prepare('DELETE FROM queue_entries WHERE id = ?').bind(id))
      break
    }
    case 'queue.update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'name', b.name, a.name)
      changedField(fields, 'phone', b.phone, a.phone)
      changedField(fields, 'party_size', either(b, 'partySize', 'party_size'), a.partySize)
      changedField(fields, 'notes', b.notes, a.notes)
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'queue_entries', id, { ...fields, updated_at: now }))
      break
    }
    case 'queue.seat': {
      statements.push(
        db
          .prepare(
            `UPDATE queue_entries
                SET status = 'waiting', session_id = NULL, seated_at = NULL, updated_at = ?
              WHERE id = ?`,
          )
          .bind(now, id),
      )
      break
    }
    case 'queue.remove': {
      statements.push(
        db
          .prepare(
            `INSERT INTO queue_entries
               (id, name, phone, party_size, notes, status, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
          )
          .bind(
            id,
            b.name,
            b.phone ?? null,
            num(either(b, 'partySize', 'party_size'), 1),
            b.notes ?? null,
            row.actor_id ?? staff.id,
            row.created_at,
            now,
          ),
      )
      break
    }

    // ----- Finance -----
    case 'finance.manual_create': {
      statements.push(
        db
          .prepare('UPDATE finance_manual_entries SET deleted_at = ?, deleted_by = ? WHERE id = ?')
          .bind(now, staff.id, id),
      )
      break
    }
    case 'finance.manual_delete': {
      statements.push(
        db
          .prepare('UPDATE finance_manual_entries SET deleted_at = NULL, deleted_by = NULL WHERE id = ?')
          .bind(id),
      )
      break
    }
    case 'expense.create': {
      statements.push(
        db
          .prepare('UPDATE finance_expenses SET deleted_at = ?, deleted_by = ? WHERE id = ?')
          .bind(now, staff.id, id),
      )
      break
    }
    case 'expense.update': {
      const fields: Record<string, unknown> = {}
      changedField(fields, 'title', b.title, a.title)
      changedField(fields, 'amount_minor', either(b, 'amountMinor', 'amount_minor'), a.amountMinor)
      changedField(fields, 'category', b.category, a.category)
      changedField(fields, 'expense_date', either(b, 'expenseDate', 'expense_date'), a.expenseDate)
      changedField(fields, 'payment_method', either(b, 'paymentMethod', 'payment_method'), a.paymentMethod)
      changedField(fields, 'description', b.description, a.description)
      if (Object.keys(fields).length)
        statements.push(updateStatement(db, 'finance_expenses', id, { ...fields, updated_at: now }))
      break
    }
    case 'expense.delete': {
      statements.push(
        db
          .prepare('UPDATE finance_expenses SET deleted_at = NULL, deleted_by = NULL WHERE id = ?')
          .bind(id),
      )
      break
    }
    case 'expense.receipt': {
      statements.push(
        updateStatement(db, 'finance_expenses', id, {
          attachment_key: b.key ?? null,
          attachment_name: null,
          attachment_type: null,
          updated_at: now,
        }),
      )
      break
    }
    case 'expense.receipt_remove': {
      statements.push(
        updateStatement(db, 'finance_expenses', id, {
          attachment_key: b.key ?? null,
          updated_at: now,
        }),
      )
      break
    }

    // ----- Inventory -----
    case 'inventory.purchase': {
      const product = await loadStockProduct(db, text(a.productId))
      if (product) {
        const oldQty = Number(product.stock_qty ?? 0)
        const oldAvg = Number(product.avg_cost_micros ?? 0)
        const units = num(a.totalUnits)
        const take = Math.min(units, oldQty)
        const newQty = Math.max(0, oldQty - take)
        const newAvg = newQty > 0 && take > 0
          ? removedAverageMicros(oldQty, oldAvg, take, num(a.unitCostMicros))
          : 0
        statements.push(
          db
            .prepare(
              'UPDATE products SET stock_qty = ?, avg_cost_micros = ?, updated_at = ? WHERE id = ?',
            )
            .bind(newQty, newAvg, now, product.id),
        )
      }
      statements.push(
        db.prepare('DELETE FROM inventory_movements WHERE kind = ? AND ref_id = ?').bind('purchase', id),
        db.prepare('DELETE FROM inventory_purchases WHERE id = ?').bind(id),
      )
      break
    }
    case 'inventory.purchase_void': {
      const purchase = obj(b.purchase)
      const productId = text(purchase.productId ?? purchase.product_id ?? a.productId)
      const product = productId ? await loadStockProduct(db, productId) : null
      if (product) {
        const oldQty = Number(product.stock_qty ?? 0)
        const oldAvg = Number(product.avg_cost_micros ?? 0)
        const units = num(purchase.totalUnits ?? purchase.total_units)
        const unitCost = num(purchase.unitCostMicros ?? purchase.unit_cost_micros)
        const newQty = oldQty + units
        const newAvg = weightedAverageMicros(oldQty, oldAvg, units, unitCost)
        statements.push(
          db
            .prepare(
              'UPDATE products SET stock_qty = ?, avg_cost_micros = ?, updated_at = ? WHERE id = ?',
            )
            .bind(newQty, newAvg, now, product.id),
        )
      }
      statements.push(
        db
          .prepare(
            `UPDATE inventory_purchases
                SET voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = ?`,
          )
          .bind(id),
        db
          .prepare("DELETE FROM inventory_movements WHERE kind = 'purchase_void' AND ref_id = ?")
          .bind(id),
      )
      break
    }
    case 'inventory.purchase_update': {
      const oldPurchase = obj(b.purchase)
      const newPurchase = obj(a.purchase)
      const productId = text(oldPurchase.productId ?? newPurchase.productId)
      const product = productId ? await loadStockProduct(db, productId) : null
      if (!product) return undoError('The purchase item was not found.')
      const currentQty = Number(product.stock_qty ?? 0)
      const currentAvg = Number(product.avg_cost_micros ?? 0)
      const newUnits = num(newPurchase.totalUnits ?? a.totalUnits)
      const newUnitCost = num(newPurchase.unitCostMicros ?? a.avgCostMicros)
      const oldUnits = num(oldPurchase.totalUnits)
      const oldUnitCost = num(oldPurchase.unitCostMicros)
      if (currentQty < newUnits)
        return {
          ok: false,
          status: 409,
          code: 'undo_conflict',
          message: 'Some units of this purchase were already sold or adjusted.',
        }
      const baseQty = currentQty - newUnits
      const baseAvg =
        baseQty > 0
          ? removedAverageMicros(currentQty, currentAvg, newUnits, newUnitCost)
          : 0
      const restoredQty = baseQty + oldUnits
      const restoredAvg = weightedAverageMicros(baseQty, baseAvg, oldUnits, oldUnitCost)
      statements.push(
        db
          .prepare(
            `UPDATE products
                SET stock_qty = ?, avg_cost_micros = ?, last_cost_micros = ?, updated_at = ?
              WHERE id = ?`,
          )
          .bind(restoredQty, restoredAvg, oldUnitCost, now, product.id),
        updateStatement(db, 'inventory_purchases', id, {
          supplier: oldPurchase.supplier ?? null,
          package_price_minor: either(oldPurchase, 'packagePriceMinor', 'package_price_minor'),
          units_per_package: either(oldPurchase, 'unitsPerPackage', 'units_per_package'),
          packages: oldPurchase.packages,
          total_units: oldUnits,
          total_cost_minor: either(oldPurchase, 'totalCostMinor', 'total_cost_minor'),
          unit_cost_micros: oldUnitCost,
          purchase_date: either(oldPurchase, 'purchaseDate', 'purchase_date'),
          expiration_date: oldPurchase.expirationDate ?? null,
          notes: oldPurchase.notes ?? null,
        }),
        db
          .prepare(
            `UPDATE inventory_movements
                SET qty_delta = ?, unit_cost_micros = ?, value_delta_minor = ?, qty_after = ?,
                    stock_qty_before = ?, avg_cost_before_micros = ?, avg_cost_after_micros = ?, note = ?
              WHERE kind = 'purchase' AND ref_type = 'purchase' AND ref_id = ?`,
          )
          .bind(
            oldUnits,
            oldUnitCost,
            either(oldPurchase, 'totalCostMinor', 'total_cost_minor'),
            restoredQty,
            baseQty,
            baseAvg,
            restoredAvg,
            oldPurchase.supplier ? `مورد: ${oldPurchase.supplier}` : null,
            id,
          ),
      )
      break
    }
    case 'inventory.adjust': {
      const product = await loadStockProduct(db, id)
      if (product) {
        const oldQty = Number(product.stock_qty ?? 0)
        const delta = num(a.deltaQty)
        const newQty = Math.max(0, oldQty - delta)
        const newAvg = newQty > 0 ? num(b.avgCostMicros, Number(product.avg_cost_micros ?? 0)) : 0
        statements.push(
          db
            .prepare(
              'UPDATE products SET stock_qty = ?, avg_cost_micros = ?, updated_at = ? WHERE id = ?',
            )
            .bind(newQty, newAvg, now, product.id),
        )
      }
      break
    }

    // ----- Payments and order lines -----
    case 'payment.take': {
      const sessionId = text(a.sessionId)
      statements.push(db.prepare('DELETE FROM payments WHERE id = ?').bind(id))
      if (sessionId) {
        const paid = await paidStatements(db, sessionId, now)
        statements.push(...paid.statements)
      }
      break
    }
    case 'item.add':
    case 'order.item_add': {
      const item = await db
        .prepare(
          `SELECT id, order_id, product_id, qty, unit_cost_micros, stock_taken
             FROM order_items WHERE id = ?`,
        )
        .bind(id)
        .first<{
          id: string
          order_id: string
          product_id: string | null
          qty: number
          unit_cost_micros: number
          stock_taken: number
        }>()
      if (item) {
        if (item.product_id && Number(item.stock_taken))
          await returnStockForOrderItem(db, item, 'void', staff.id, 'audit undo', now)
        statements.push(db.prepare('DELETE FROM order_items WHERE id = ?').bind(id))
        statements.push(...(await orderTotalsStatements(db, item.order_id, now)))
      }
      break
    }
    case 'item.void':
    case 'order.item_void': {
      const item = await db
        .prepare(
          `SELECT id, order_id, product_id, qty, unit_cost_micros, stock_taken
             FROM order_items WHERE id = ?`,
        )
        .bind(id)
        .first<{
          id: string
          order_id: string
          product_id: string | null
          qty: number
          unit_cost_micros: number
          stock_taken: number
        }>()
      if (item) {
        statements.push(
          db
            .prepare(
              `UPDATE order_items
                  SET status = 'active', voided_by = NULL, voided_at = NULL, void_reason = NULL,
                      approval_by = NULL, updated_at = ?
                WHERE id = ?`,
            )
            .bind(now, id),
          db
            .prepare("DELETE FROM inventory_movements WHERE kind = 'void' AND ref_type = 'order_item' AND ref_id = ?")
            .bind(id),
        )
        if (item.product_id && Number(item.stock_taken)) {
          const product = await loadStockProduct(db, item.product_id)
          if (product)
            statements.push(
              db
                .prepare(
                  `UPDATE products SET stock_qty = MAX(0, stock_qty - ?), updated_at = ?
                    WHERE id = ?`,
                )
                .bind(Number(item.qty), now, product.id),
            )
        }
        statements.push(...(await orderTotalsStatements(db, item.order_id, now)))
      }
      break
    }

    // ----- Orders -----
    case 'order.create': {
      const used = await db
        .prepare(
          `SELECT
             (SELECT COUNT(*) FROM order_items WHERE order_id = ?) +
             (SELECT COUNT(*) FROM payments WHERE order_id = ?) AS n`,
        )
        .bind(id, id)
        .first<{ n: number }>()
      if (Number(used?.n ?? 0) === 0) {
        statements.push(db.prepare('DELETE FROM orders WHERE id = ?').bind(id))
      } else {
        statements.push(
          db
            .prepare(
              `UPDATE orders SET status = 'void', voided_at = ?, void_reason = 'audit undo',
                 order_discount_minor = 0, updated_at = ? WHERE id = ?`,
            )
            .bind(now, now, id),
        )
      }
      break
    }
    case 'order.settle': {
      const receiptId = text(a.receiptId)
      if (receiptId) {
        statements.push(
          db.prepare('DELETE FROM loyalty_ledger WHERE receipt_id = ?').bind(receiptId),
          db.prepare('DELETE FROM receipts WHERE id = ?').bind(receiptId),
        )
      }
      statements.push(
        db
          .prepare("DELETE FROM payments WHERE order_id = ? AND kind = 'settle'")
          .bind(id),
        db
          .prepare(
            `UPDATE orders SET status = 'open', settled_at = NULL, paid_minor = 0,
               updated_at = ? WHERE id = ?`,
          )
          .bind(now, id),
      )
      statements.push(...(await orderTotalsStatements(db, id, now)))
      break
    }
    case 'order.void': {
      const order = await db
        .prepare('SELECT voided_at FROM orders WHERE id = ?')
        .bind(id)
        .first<{ voided_at: string | null }>()
      const voidedAt = order?.voided_at ?? null
      statements.push(
        db
          .prepare(
            `UPDATE orders SET status = 'open', voided_at = NULL, void_reason = NULL,
               updated_at = ? WHERE id = ?`,
          )
          .bind(now, id),
      )
      if (voidedAt) {
        const lines = await db
          .prepare(
            `SELECT oi.id, oi.product_id, oi.qty, oi.unit_cost_micros, oi.stock_taken
               FROM order_items oi
               JOIN orders o ON o.id = oi.order_id
              WHERE oi.order_id = ? AND oi.status = 'void' AND oi.voided_at = ?`,
          )
          .bind(id, voidedAt)
          .all<{
            id: string
            product_id: string | null
            qty: number
            unit_cost_micros: number
            stock_taken: number
          }>()
        for (const line of lines.results ?? []) {
          statements.push(
            db
              .prepare(
                `UPDATE order_items
                    SET status = 'active', voided_at = NULL, voided_by = NULL,
                        void_reason = NULL, approval_by = NULL, updated_at = ?
                  WHERE id = ?`,
              )
              .bind(now, line.id),
            db
              .prepare("DELETE FROM inventory_movements WHERE kind = 'cancel' AND ref_type = 'order_item' AND ref_id = ?")
              .bind(line.id),
          )
          if (line.product_id && Number(line.stock_taken))
            statements.push(
              db
                .prepare(
                  `UPDATE products SET stock_qty = MAX(0, stock_qty - ?), updated_at = ?
                    WHERE id = ?`,
                )
                .bind(Number(line.qty), now, line.product_id),
            )
        }
        const released = await db
          .prepare(
            `SELECT id, coupon_id, amount_minor FROM coupon_redemptions
              WHERE order_id = ? AND voided_at = ?`,
          )
          .bind(id, voidedAt)
          .all<{ id: string; coupon_id: string; amount_minor: number }>()
        for (const redemption of released.results ?? []) {
          statements.push(
            db
              .prepare('UPDATE coupon_redemptions SET voided_at = NULL WHERE id = ?')
              .bind(redemption.id),
            db
              .prepare('UPDATE coupons SET used_count = used_count + 1, updated_at = ? WHERE id = ?')
              .bind(now, redemption.coupon_id),
            db
              .prepare('UPDATE orders SET order_discount_minor = ? WHERE id = ?')
              .bind(Number(redemption.amount_minor ?? 0), id),
          )
        }
      }
      statements.push(...(await orderTotalsStatements(db, id, now)))
      break
    }

    // ----- Sessions -----
    case 'session.start': {
      const orders = await db
        .prepare('SELECT id FROM orders WHERE session_id = ?')
        .bind(id)
        .all<{ id: string }>()
      const orderIds = (orders.results ?? []).map((order) => order.id)
      for (const orderId of orderIds) {
        statements.push(db.prepare('DELETE FROM order_items WHERE order_id = ?').bind(orderId))
      }
      statements.push(
        db.prepare('DELETE FROM orders WHERE session_id = ?').bind(id),
        db.prepare('DELETE FROM payments WHERE session_id = ?').bind(id),
        db.prepare('DELETE FROM coupon_redemptions WHERE session_id = ?').bind(id),
        db.prepare('DELETE FROM loyalty_ledger WHERE session_id = ?').bind(id),
        db.prepare('DELETE FROM receipts WHERE session_id = ?').bind(id),
        db
          .prepare(
            `UPDATE queue_entries SET status = 'waiting', session_id = NULL, seated_at = NULL,
               updated_at = ? WHERE session_id = ?`,
          )
          .bind(now, id),
        db.prepare('DELETE FROM session_devices WHERE session_id = ?').bind(id),
        db.prepare('DELETE FROM play_sessions WHERE id = ?').bind(id),
      )
      if (b.issuedCard) {
        const issued = obj(b.issuedCard)
        const cardId = text(issued.customerId)
        if (cardId)
          statements.push(
            db
              .prepare(
                'UPDATE loyalty_customers SET status = ?, updated_at = ? WHERE id = ?',
              )
              .bind('blocked', now, cardId),
          )
      }
      break
    }
    case 'session.close': {
      const session = await db
        .prepare('SELECT ended_at, status FROM play_sessions WHERE id = ?')
        .bind(id)
        .first<{ ended_at: string | null; status: string }>()
      const endedAt = session?.ended_at ?? null
      const receiptId = text(a.receiptId)
      if (receiptId) {
        statements.push(
          db.prepare('DELETE FROM loyalty_ledger WHERE receipt_id = ?').bind(receiptId),
          db.prepare('DELETE FROM receipts WHERE id = ?').bind(receiptId),
        )
      }
      if (endedAt)
        statements.push(
          db
            .prepare(
              `DELETE FROM payments
                WHERE session_id = ? AND created_at = ? AND kind IN ('settle', 'refund')`,
            )
            .bind(id, endedAt),
          db
            .prepare(
              `UPDATE session_devices SET released_at = NULL, minutes_billed = 0,
                 amount_minor = 0 WHERE session_id = ? AND released_at = ?`,
            )
            .bind(id, endedAt),
        )
      statements.push(
        db
          .prepare(
            `UPDATE play_sessions
                SET status = 'open', ended_at = NULL, billed_minutes = NULL, closed_by = NULL,
                    close_reason = NULL, time_amount_minor = 0, discount_minor = 0,
                    tax_minor = 0, total_minor = ?, balance_minor = MAX(0, ? - paid_minor),
                    updated_at = ?
              WHERE id = ?`,
          )
          .bind(num(a.itemsMinor), num(a.itemsMinor), now, id),
        db
          .prepare(
            `UPDATE orders SET status = 'open', settled_at = NULL, total_minor = ?,
               updated_at = ? WHERE session_id = ? AND status = 'settled'`,
          )
          .bind(num(a.itemsMinor), now, id),
      )
      const paid = await paidStatements(db, id, now)
      statements.push(...paid.statements)
      break
    }
    case 'session.cancel': {
      const session = await db
        .prepare('SELECT ended_at FROM play_sessions WHERE id = ?')
        .bind(id)
        .first<{ ended_at: string | null }>()
      const endedAt = session?.ended_at ?? null
      if (endedAt) {
        const lines = await db
          .prepare(
            `SELECT oi.id, oi.product_id, oi.qty, oi.unit_cost_micros, oi.stock_taken
               FROM order_items oi JOIN orders o ON o.id = oi.order_id
              WHERE o.session_id = ? AND oi.status = 'void' AND oi.voided_at = ?`,
          )
          .bind(id, endedAt)
          .all<{
            id: string
            product_id: string | null
            qty: number
            unit_cost_micros: number
            stock_taken: number
          }>()
        for (const line of lines.results ?? []) {
          statements.push(
            db
              .prepare(
                `UPDATE order_items
                    SET status = 'active', voided_at = NULL, voided_by = NULL,
                        void_reason = NULL, approval_by = NULL, updated_at = ?
                  WHERE id = ?`,
              )
              .bind(now, line.id),
            db
              .prepare("DELETE FROM inventory_movements WHERE kind = 'cancel' AND ref_type = 'order_item' AND ref_id = ?")
              .bind(line.id),
          )
          if (line.product_id && Number(line.stock_taken))
            statements.push(
              db
                .prepare(
                  `UPDATE products SET stock_qty = MAX(0, stock_qty - ?), updated_at = ?
                    WHERE id = ?`,
                )
                .bind(Number(line.qty), now, line.product_id),
            )
        }
        statements.push(
          db
            .prepare(
              `DELETE FROM payments
                WHERE session_id = ? AND created_at = ? AND kind = 'refund'`,
            )
            .bind(id, endedAt),
          db
            .prepare(
              `UPDATE session_devices SET released_at = NULL WHERE session_id = ? AND released_at = ?`,
            )
            .bind(id, endedAt),
          db
            .prepare(
              `UPDATE orders SET status = 'open', voided_at = NULL, void_reason = NULL,
                 updated_at = ? WHERE session_id = ? AND status = 'void' AND voided_at = ?`,
            )
            .bind(now, id, endedAt),
        )
      }
      statements.push(
        db
          .prepare(
            `UPDATE play_sessions
                SET status = 'open', ended_at = NULL, closed_by = NULL, close_reason = NULL,
                    billed_minutes = NULL, time_amount_minor = 0, discount_minor = 0,
                    tax_minor = 0, updated_at = ?
              WHERE id = ?`,
          )
          .bind(now, id),
      )
      const paid = await paidStatements(db, id, now)
      statements.push(...paid.statements)
      const orders = await db
        .prepare('SELECT id FROM orders WHERE session_id = ?')
        .bind(id)
        .all<{ id: string }>()
      for (const order of orders.results ?? [])
        statements.push(...(await orderTotalsStatements(db, order.id, now)))
      break
    }
    case 'session.device_add': {
      statements.push(db.prepare('DELETE FROM session_devices WHERE id = ?').bind(id))
      break
    }
    case 'session.move': {
      const tableId = either(b, 'tableId', 'table_id') ?? null
      statements.push(
        db
          .prepare('UPDATE play_sessions SET table_id = ?, updated_at = ? WHERE id = ?')
          .bind(tableId, now, id),
        db
          .prepare(
            `UPDATE orders SET table_id = ?, updated_at = ?
              WHERE session_id = ? AND status = 'open'`,
          )
          .bind(tableId, now, id),
      )
      break
    }
    case 'session.extend': {
      statements.push(
        db
          .prepare('UPDATE play_sessions SET planned_end_at = ?, updated_at = ? WHERE id = ?')
          .bind(either(b, 'plannedEndAt', 'planned_end_at') ?? null, now, id),
      )
      break
    }
    case 'session.customer_update': {
      statements.push(
        updateStatement(db, 'play_sessions', id, {
          customer_name: either(b, 'customerName', 'customer_name') ?? null,
          loyalty_customer_id: either(b, 'loyaltyCustomerId', 'loyalty_customer_id') ?? null,
          updated_at: now,
        }),
      )
      break
    }

    // ----- Receipts -----
    case 'receipt.reprint': {
      statements.push(
        db
          .prepare('UPDATE receipts SET reprint_count = ?, last_reprint_at = NULL WHERE id = ?')
          .bind(num(b.reprintCount, 0), id),
      )
      break
    }
    case 'receipt.delete': {
      const snapshot = before as ReceiptDeleteSnapshot | null
      if (!snapshot?.receipts?.length) return undoError('This entry has no receipt to restore.')
      statements.push(...receiptRestoreStatements(db, snapshot))
      receiptSnapshot = snapshot
      break
    }

    default:
      return { ok: false, status: 409, code: 'undo_kind', message: 'This action cannot be undone.' }
  }

  try {
    await runStatements(db, statements)
  } catch (error) {
    console.error('audit undo failed', action, error)
    return {
      ok: false,
      status: 409,
      code: 'undo_conflict',
      message: 'Could not undo this action.',
    }
  }
  if (receiptSnapshot) await receiptUndoRestock(db, receiptSnapshot, staff.id)
  return { ok: true, action }
}

export { parsed as parseAuditPayload, canUndoAction as isUndoableAction }
