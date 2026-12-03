// Coupons: admins define discount codes (percent or fixed) that apply to the
// whole order, its items or device time, with minimums, validity windows and
// usage limits. Redeeming a coupon on a counter order lives in ./orders.ts;
// this file owns the coupon catalogue and the discount arithmetic.
import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings } from './db'
import { localDate } from './billing'

export type CouponScope = 'order' | 'items' | 'devices' | 'all'
export type CouponTargetType = 'product' | 'category' | 'device' | 'device_type'

export type CouponRow = {
  id: string
  code: string
  description: string | null
  scope: CouponScope
  discount_type: 'percent' | 'fixed'
  percent_bp: number | null
  fixed_minor: number | null
  max_uses: number | null
  used_count: number
  max_uses_per_customer: number
  min_subtotal_minor: number
  min_qty: number
  min_devices: number
  stackable: number
  valid_from: string | null
  valid_to: string | null
  active: number
  deleted_at: string | null
  created_at: string
}

// Device-time coupons have no redemption screen yet (sessions bill on close),
// so they are not offered: a coupon that cannot be used anywhere is a lie.
const SCOPES: CouponScope[] = ['order', 'items', 'all']
const TARGET_TYPES: CouponTargetType[] = ['product', 'category']
const CODE_RE = /^[A-Z0-9_-]{3,24}$/
const MAX_MINOR = 100_000_000

const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

const trunc = (value: unknown, max: number): string => {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, max)
}

export const loadCouponByCode = (db: D1Database, code: string) =>
  db
    .prepare('SELECT * FROM coupons WHERE code = ? AND deleted_at IS NULL')
    .bind(code.trim().toUpperCase())
    .first<CouponRow>()

export type CouponEvaluation =
  | {
      ok: true
      amountMinor: number
      lines: { id: string; name: string; qty: number; lineTotalMinor: number }[]
    }
  | { ok: false; error: { code: string; message: string } }

type OrderLine = {
  id: string
  product_id: string | null
  category_id: string | null
  name_snapshot: string
  qty: number
  line_total_minor: number
}

/**
 * Discount a coupon gives a counter/takeaway order right now, or why it does
 * not apply. Device-scoped coupons are refused here: they discount play time,
 * which a café order has none of.
 */
export async function evaluateOrderCoupon(
  db: D1Database,
  coupon: CouponRow,
  orderId: string,
  today: string,
  options: { alreadyApplied?: boolean } = {},
): Promise<CouponEvaluation> {
  if (!coupon.active)
    return { ok: false, error: { code: 'coupon_inactive', message: 'This coupon is not active.' } }
  if (coupon.valid_from && coupon.valid_from > today)
    return {
      ok: false,
      error: { code: 'coupon_scheduled', message: 'This coupon is not valid yet.' },
    }
  if (coupon.valid_to && coupon.valid_to < today)
    return { ok: false, error: { code: 'coupon_expired', message: 'This coupon has expired.' } }
  // A redemption already on the order has already spent its use, so
  // re-evaluating it must not trip the total-uses limit.
  if (!options.alreadyApplied && coupon.max_uses !== null && coupon.used_count >= coupon.max_uses)
    return {
      ok: false,
      error: { code: 'coupon_used_up', message: 'This coupon has reached its usage limit.' },
    }
  if (coupon.scope === 'devices')
    return {
      ok: false,
      error: {
        code: 'coupon_scope',
        message: 'This coupon discounts device time, not café items.',
      },
    }

  const [linesResult, targetsResult] = await Promise.all([
    db
      .prepare(
        `SELECT oi.id, oi.product_id, oi.name_snapshot, oi.qty, oi.line_total_minor,
                p.category_id
           FROM order_items oi
           LEFT JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = ? AND oi.status = 'active'
          ORDER BY oi.seq`,
      )
      .bind(orderId)
      .all<OrderLine>(),
    db
      .prepare('SELECT target_type, target_id FROM coupon_targets WHERE coupon_id = ?')
      .bind(coupon.id)
      .all<{ target_type: CouponTargetType; target_id: string }>(),
  ])

  const lines = linesResult.results ?? []
  if (!lines.length)
    return { ok: false, error: { code: 'order_empty', message: 'Add an item before using a coupon.' } }

  const targets = targetsResult.results ?? []
  const productTargets = new Set(
    targets.filter((target) => target.target_type === 'product').map((target) => target.target_id),
  )
  const categoryTargets = new Set(
    targets.filter((target) => target.target_type === 'category').map((target) => target.target_id),
  )
  const hasItemTargets = productTargets.size + categoryTargets.size > 0
  const deviceTargets = targets.some(
    (target) => target.target_type === 'device' || target.target_type === 'device_type',
  )

  const matching = hasItemTargets
    ? lines.filter(
        (line) =>
          (line.product_id !== null && productTargets.has(line.product_id)) ||
          (line.category_id !== null && categoryTargets.has(line.category_id)),
      )
    : lines

  if (!matching.length)
    return {
      ok: false,
      error: {
        code: 'coupon_target',
        message: deviceTargets
          ? 'This coupon discounts device time, not café items.'
          : 'This coupon does not match any item in the order.',
      },
    }

  const subtotal = lines.reduce((sum, line) => sum + line.line_total_minor, 0)
  const base = hasItemTargets
    ? matching.reduce((sum, line) => sum + line.line_total_minor, 0)
    : subtotal
  const qty = matching.reduce((sum, line) => sum + line.qty, 0)

  if (coupon.min_qty > 0 && qty < coupon.min_qty)
    return {
      ok: false,
      error: {
        code: 'coupon_minimum',
        message: `This coupon needs at least ${coupon.min_qty} items.`,
      },
    }
  if (coupon.min_subtotal_minor > 0 && base < coupon.min_subtotal_minor)
    return {
      ok: false,
      error: {
        code: 'coupon_minimum',
        message: 'The order is below this coupon’s minimum subtotal.',
      },
    }

  const raw =
    coupon.discount_type === 'percent'
      ? Math.round((base * Number(coupon.percent_bp ?? 0)) / 10_000)
      : Number(coupon.fixed_minor ?? 0)
  const amountMinor = Math.min(base, Math.max(0, raw))
  if (amountMinor <= 0)
    return {
      ok: false,
      error: { code: 'coupon_zero', message: 'This coupon gives no discount for this order.' },
    }

  return {
    ok: true,
    amountMinor,
    lines: matching.map((line) => ({
      id: line.id,
      name: line.name_snapshot,
      qty: line.qty,
      lineTotalMinor: line.line_total_minor,
    })),
  }
}

function couponStatus(coupon: CouponRow, today: string) {
  if (!coupon.active) return 'inactive'
  if (coupon.valid_from && coupon.valid_from > today) return 'scheduled'
  if (coupon.valid_to && coupon.valid_to < today) return 'expired'
  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) return 'used_up'
  return 'active'
}

const couponView = (
  coupon: CouponRow,
  today: string,
  targets: { type: string; id: string; name: string }[],
) => ({
  id: coupon.id,
  code: coupon.code,
  description: coupon.description,
  scope: coupon.scope,
  discountType: coupon.discount_type,
  percent: coupon.percent_bp === null ? null : coupon.percent_bp / 100,
  fixedMinor: coupon.fixed_minor,
  maxUses: coupon.max_uses,
  usedCount: Number(coupon.used_count ?? 0),
  minSubtotalMinor: coupon.min_subtotal_minor,
  minQty: coupon.min_qty,
  minDevices: coupon.min_devices,
  stackable: Boolean(coupon.stackable),
  validFrom: coupon.valid_from,
  validTo: coupon.valid_to,
  active: Boolean(coupon.active),
  status: couponStatus(coupon, today),
  targets,
  createdAt: coupon.created_at,
})

type ParsedCoupon = {
  code: string
  description: string | null
  scope: CouponScope
  discountType: 'percent' | 'fixed'
  percentBp: number | null
  fixedMinor: number | null
  maxUses: number | null
  minSubtotalMinor: number
  minQty: number
  minDevices: number
  stackable: number
  validFrom: string | null
  validTo: string | null
  active: number
  targets: { type: CouponTargetType; id: string }[]
}

type ParseResult = { ok: true; values: ParsedCoupon } | { ok: false; code: string; message: string }

function parseCoupon(body: unknown): ParseResult {
  const input = (body ?? {}) as Record<string, unknown>
  const code = trunc(input.code, 24).toUpperCase()
  if (!CODE_RE.test(code))
    return {
      ok: false,
      code: 'code',
      message: 'Use 3–24 letters, digits, dashes or underscores.',
    }

  const scope = SCOPES.includes(input.scope as CouponScope) ? (input.scope as CouponScope) : null
  if (!scope)
    return {
      ok: false,
      code: 'scope',
      message:
        input.scope === 'devices'
          ? 'Device-time coupons are not available yet.'
          : 'Pick what the coupon discounts.',
    }

  const discountType = input.discountType === 'fixed' ? 'fixed' : 'percent'
  let percentBp: number | null = null
  let fixedMinor: number | null = null
  if (discountType === 'percent') {
    const percent = Number(input.percent)
    if (!Number.isInteger(percent) || percent < 1 || percent > 100)
      return { ok: false, code: 'percent', message: 'Percent must be between 1 and 100.' }
    percentBp = percent * 100
  } else {
    const value = Number(input.fixedMinor)
    if (!Number.isInteger(value) || value <= 0 || value > MAX_MINOR)
      return { ok: false, code: 'fixed', message: 'Enter a discount amount above zero.' }
    fixedMinor = value
  }

  const maxUses =
    input.maxUses === null || input.maxUses === undefined || input.maxUses === ''
      ? null
      : Number(input.maxUses)
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1_000_000))
    return { ok: false, code: 'max_uses', message: 'Total uses must be a whole number above zero.' }

  const minSubtotalMinor = Number(input.minSubtotalMinor ?? 0)
  if (!Number.isInteger(minSubtotalMinor) || minSubtotalMinor < 0 || minSubtotalMinor > MAX_MINOR)
    return { ok: false, code: 'min_subtotal', message: 'Enter a valid minimum subtotal.' }

  const minQty = Number(input.minQty ?? 0)
  if (!Number.isInteger(minQty) || minQty < 0 || minQty > 999)
    return { ok: false, code: 'min_qty', message: 'Minimum items must be 0 to 999.' }

  const minDevices = Number(input.minDevices ?? 0)
  if (!Number.isInteger(minDevices) || minDevices < 0 || minDevices > 20)
    return { ok: false, code: 'min_devices', message: 'Minimum devices must be 0 to 20.' }

  const validFrom = trunc(input.validFrom, 10) || null
  const validTo = trunc(input.validTo, 10) || null
  if (validFrom && !isDate(validFrom))
    return { ok: false, code: 'valid_from', message: 'Use a valid start date.' }
  if (validTo && !isDate(validTo))
    return { ok: false, code: 'valid_to', message: 'Use a valid end date.' }
  if (validFrom && validTo && validTo < validFrom)
    return { ok: false, code: 'valid_to', message: 'The end date must be after the start date.' }

  const rawTargets = Array.isArray(input.targets) ? input.targets : []
  const seen = new Set<string>()
  const targets: { type: CouponTargetType; id: string }[] = []
  for (const entry of rawTargets) {
    const type = (entry as { type?: unknown })?.type
    const id = (entry as { id?: unknown })?.id
    if (type === 'device' || type === 'device_type')
      return {
        ok: false,
        code: 'target',
        message: 'Device-time targets are not available yet.',
      }
    if (typeof type !== 'string' || !TARGET_TYPES.includes(type as CouponTargetType)) continue
    if (typeof id !== 'string' || !id || id.length > 80) continue
    const key = `${type}:${id}`
    if (seen.has(key)) continue
    seen.add(key)
    targets.push({ type: type as CouponTargetType, id })
  }

  return {
    ok: true,
    values: {
      code,
      description: trunc(input.description, 120) || null,
      scope,
      discountType,
      percentBp,
      fixedMinor,
      maxUses,
      minSubtotalMinor,
      minQty,
      minDevices,
      stackable: input.stackable ? 1 : 0,
      validFrom,
      validTo,
      active: input.active === false ? 0 : 1,
      targets,
    },
  }
}

async function knownTargets(db: D1Database, targets: { type: CouponTargetType; id: string }[]) {
  if (!targets.length) return true
  const ids = (table: string) =>
    db.prepare(`SELECT id FROM ${table}`).all<{ id: string }>()
  const [products, categories] = await Promise.all([
    ids('products'),
    ids('product_categories'),
  ])
  const sets: Partial<Record<CouponTargetType, Set<string>>> = {
    product: new Set((products.results ?? []).map((row) => row.id)),
    category: new Set((categories.results ?? []).map((row) => row.id)),
  }
  return targets.every((target) => sets[target.type]?.has(target.id) ?? false)
}

async function targetRows(db: D1Database, couponIds: string[]) {
  if (!couponIds.length) return []
  const rows = await db
    .prepare(
      `SELECT ct.coupon_id, ct.target_type, ct.target_id,
              COALESCE(p.name, c.name, t.name, d.label) AS name
         FROM coupon_targets ct
         LEFT JOIN products p           ON ct.target_type = 'product'     AND p.id = ct.target_id
         LEFT JOIN product_categories c ON ct.target_type = 'category'    AND c.id = ct.target_id
         LEFT JOIN device_types t       ON ct.target_type = 'device_type' AND t.id = ct.target_id
         LEFT JOIN devices d            ON ct.target_type = 'device'      AND d.id = ct.target_id`,
    )
    .all<{ coupon_id: string; target_type: string; target_id: string; name: string | null }>()
  return (rows.results ?? []).filter((row) => couponIds.includes(row.coupon_id))
}

export function registerCoupons(app: Hono<AppContext>) {
  app.get('/api/coupons', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can manage coupons.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const today = localDate(settings)
    const [coupons, categories, products] = await Promise.all([
      c.env.DB.prepare(
        'SELECT * FROM coupons WHERE deleted_at IS NULL ORDER BY created_at DESC',
      ).all<CouponRow>(),
      c.env.DB.prepare(
        'SELECT id, name FROM product_categories WHERE active = 1 ORDER BY sort_order, name',
      ).all<{ id: string; name: string }>(),
      c.env.DB.prepare(
        `SELECT id, name, category_id, price_minor FROM products
          WHERE deleted_at IS NULL ORDER BY sort_order, name COLLATE NOCASE`,
      ).all<{ id: string; name: string; category_id: string; price_minor: number }>(),
    ])

    const couponRows = coupons.results ?? []
    const targets = await targetRows(
      c.env.DB,
      couponRows.map((coupon) => coupon.id),
    )
    const byCoupon = new Map<string, { type: string; id: string; name: string }[]>()
    for (const target of targets) {
      const list = byCoupon.get(target.coupon_id) ?? []
      list.push({
        type: target.target_type,
        id: target.target_id,
        name: target.name ?? '—',
      })
      byCoupon.set(target.coupon_id, list)
    }

    return c.json({
      coupons: couponRows.map((coupon) =>
        couponView(coupon, today, byCoupon.get(coupon.id) ?? []),
      ),
      categories: categories.results ?? [],
      products: (products.results ?? []).map((product) => ({
        id: product.id,
        name: product.name,
        categoryId: product.category_id,
        priceMinor: product.price_minor,
      })),
      currency: {
        symbol: settings.currency_symbol,
        decimals: settings.currency_decimals,
      },
      today,
    })
  })

  app.post('/api/coupons', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can add coupons.')
    const parsed = parseCoupon(await c.req.json().catch(() => null))
    if (!parsed.ok) return fail(c, 400, parsed.code, parsed.message)
    const { values } = parsed
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    if (!(await knownTargets(c.env.DB, values.targets)))
      return fail(c, 400, 'target', 'A chosen coupon target no longer exists.')

    const id = crypto.randomUUID()
    const now = nowIso()
    const statements = [
      c.env.DB.prepare(
        `INSERT INTO coupons
           (id, code, description, scope, discount_type, percent_bp, fixed_minor,
            max_uses, used_count, min_subtotal_minor, min_qty,
            min_devices, stackable, valid_from, valid_to, active, created_by,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        values.code,
        values.description,
        values.scope,
        values.discountType,
        values.percentBp,
        values.fixedMinor,
        values.maxUses,
        values.minSubtotalMinor,
        values.minQty,
        values.minDevices,
        values.stackable,
        values.validFrom,
        values.validTo,
        values.active,
        c.get('staff').id,
        now,
        now,
      ),
    ]
    for (const target of values.targets)
      statements.push(
        c.env.DB.prepare(
          'INSERT INTO coupon_targets (coupon_id, target_type, target_id) VALUES (?, ?, ?)',
        ).bind(id, target.type, target.id),
      )
    try {
      await c.env.DB.batch(statements)
    } catch {
      return fail(c, 409, 'code_taken', 'That coupon code is already used.')
    }
    await audit(c, 'coupon.create', 'coupons', id, null, {
      code: values.code,
      scope: values.scope,
      discountType: values.discountType,
      percentBp: values.percentBp,
      fixedMinor: values.fixedMinor,
      maxUses: values.maxUses,
    })
    const row = await c.env.DB.prepare('SELECT * FROM coupons WHERE id = ?')
      .bind(id)
      .first<CouponRow>()
    return c.json(
      {
        coupon: row
          ? couponView(
              row,
              localDate(settings),
              values.targets.map((target) => ({ type: target.type, id: target.id, name: '—' })),
            )
          : null,
      },
      201,
    )
  })

  app.patch('/api/coupons/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can edit coupons.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare(
      'SELECT * FROM coupons WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(id)
      .first<CouponRow>()
    if (!before) return fail(c, 404, 'coupon', 'Coupon not found.')
    const parsed = parseCoupon(await c.req.json().catch(() => null))
    if (!parsed.ok) return fail(c, 400, parsed.code, parsed.message)
    const { values } = parsed
    if (!(await knownTargets(c.env.DB, values.targets)))
      return fail(c, 400, 'target', 'A chosen coupon target no longer exists.')

    const statements = [
      c.env.DB.prepare(
        `UPDATE coupons SET code = ?, description = ?, scope = ?, discount_type = ?,
           percent_bp = ?, fixed_minor = ?, max_uses = ?,
           min_subtotal_minor = ?, min_qty = ?, min_devices = ?, stackable = ?,
           valid_from = ?, valid_to = ?, active = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(
        values.code,
        values.description,
        values.scope,
        values.discountType,
        values.percentBp,
        values.fixedMinor,
        values.maxUses,
        values.minSubtotalMinor,
        values.minQty,
        values.minDevices,
        values.stackable,
        values.validFrom,
        values.validTo,
        values.active,
        nowIso(),
        id,
      ),
      c.env.DB.prepare('DELETE FROM coupon_targets WHERE coupon_id = ?').bind(id),
    ]
    for (const target of values.targets)
      statements.push(
        c.env.DB.prepare(
          'INSERT INTO coupon_targets (coupon_id, target_type, target_id) VALUES (?, ?, ?)',
        ).bind(id, target.type, target.id),
      )
    try {
      await c.env.DB.batch(statements)
    } catch {
      return fail(c, 409, 'code_taken', 'That coupon code is already used.')
    }
    await audit(c, 'coupon.update', 'coupons', id, couponView(before, '1970-01-01', []), {
      code: values.code,
      scope: values.scope,
      discountType: values.discountType,
      percentBp: values.percentBp,
      fixedMinor: values.fixedMinor,
      maxUses: values.maxUses,
      active: Boolean(values.active),
    })
    return c.json({ ok: true })
  })

  app.delete('/api/coupons/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can remove coupons.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare(
      'SELECT * FROM coupons WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(id)
      .first<CouponRow>()
    if (!before) return fail(c, 404, 'coupon', 'Coupon not found.')
    const now = nowIso()
    await c.env.DB.prepare(
      'UPDATE coupons SET deleted_at = ?, active = 0, updated_at = ? WHERE id = ?',
    )
      .bind(now, now, id)
      .run()
    await audit(c, 'coupon.delete', 'coupons', id, couponView(before, '1970-01-01', []), null)
    return c.json({ removed: true })
  })
}
