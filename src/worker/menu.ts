// Menu management: admins create the café's products, price them in minor units,
// set availability per product and remove them. Products are soft-deleted so old
// order lines and receipts keep their snapshot. One order runs over the whole
// menu, not per category: the owner drags any item above any other.
import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings } from './db'

type ProductRow = {
  id: string
  category_id: string
  category: string | null
  name: string
  price_minor: number
  available: number
  sort_order: number
}

const MAX_PRICE_MINOR = 100_000_000

const productView = (row: ProductRow) => ({
  id: row.id,
  name: row.name,
  priceMinor: row.price_minor,
  available: Boolean(row.available),
  categoryId: row.category_id,
  category: row.category ?? '',
})

export function registerMenu(app: Hono<AppContext>) {
  app.get('/api/admin/menu', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can manage the menu.')
    const [settings, categories, products] = await Promise.all([
      getSettings(c.env.DB),
      c.env.DB.prepare(
        'SELECT id, name, name_en, kind, active, sort_order FROM product_categories ORDER BY sort_order, name',
      ).all<{
        id: string
        name: string
        name_en: string | null
        kind: string
        active: number
        sort_order: number
      }>(),
      c.env.DB.prepare(
        `SELECT p.id, p.category_id, p.name, p.price_minor, p.available, p.sort_order,
                c.name AS category
           FROM products p
           JOIN product_categories c ON c.id = p.category_id
          WHERE p.deleted_at IS NULL
          ORDER BY p.sort_order, p.name COLLATE NOCASE`,
      ).all<ProductRow>(),
    ])
    const rows = products.results ?? []
    const counts = new Map<string, number>()
    for (const product of rows)
      counts.set(product.category_id, (counts.get(product.category_id) ?? 0) + 1)
    return c.json({
      categories: (categories.results ?? []).map((category) => ({
        id: category.id,
        name: category.name,
        nameEn: category.name_en,
        kind: category.kind,
        active: Boolean(category.active),
        count: counts.get(category.id) ?? 0,
      })),
      products: rows.map(productView),
      currency: {
        symbol: settings?.currency_symbol ?? 'ل.س',
        decimals: settings?.currency_decimals ?? 0,
      },
    })
  })

  // One move rewrites the whole menu as 0..n-1, across every category, so no
  // equal sort_order values are left behind.
  app.patch('/api/admin/menu/order', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can reorder menu items.')
    const body = await c.req.json().catch(() => null)
    const ids: unknown[] | null = Array.isArray(body?.ids) ? body.ids : null
    if (!ids || ids.length > 500 || ids.some((id) => typeof id !== 'string'))
      return fail(c, 400, 'order', 'Send the item ids in their new order.')

    const current = await c.env.DB.prepare(
      `SELECT id, name FROM products
        WHERE deleted_at IS NULL
        ORDER BY sort_order, name COLLATE NOCASE`,
    ).all<{ id: string; name: string }>()
    const rows = current.results ?? []
    if (!rows.length) return fail(c, 404, 'menu', 'The menu has no items yet.')

    // Every live item must appear once, so a stale screen cannot drop one.
    const known = new Set(rows.map((row) => row.id))
    const seen = new Set(ids as string[])
    if (
      seen.size !== ids.length ||
      ids.length !== rows.length ||
      !ids.every((id) => known.has(id as string))
    )
      return fail(c, 409, 'order', 'The menu changed. Reload it and try again.')

    const now = nowIso()
    await c.env.DB.batch(
      (ids as string[]).map((id, index) =>
        c.env.DB.prepare('UPDATE products SET sort_order = ?, updated_at = ? WHERE id = ?').bind(
          index,
          now,
          id,
        ),
      ),
    )
    const nameOf = new Map(rows.map((row) => [row.id, row.name]))
    await audit(
      c,
      'menu.reorder',
      'products',
      'menu',
      { order: rows.map((row) => row.name) },
      { order: (ids as string[]).map((id) => nameOf.get(id)) },
    )
    return c.json({ ok: true })
  })

  app.post('/api/admin/products', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can add menu items.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the product details.')
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const categoryId = typeof body.categoryId === 'string' ? body.categoryId : ''
    const priceMinor = Number(body.priceMinor)
    const available = body.available === undefined ? 1 : body.available ? 1 : 0

    if (name.length < 1 || name.length > 80) return fail(c, 400, 'name', 'Enter the item name.')
    if (!Number.isInteger(priceMinor) || priceMinor < 0 || priceMinor > MAX_PRICE_MINOR)
      return fail(c, 400, 'price', 'Enter a valid price.')
    const category = await c.env.DB.prepare('SELECT id FROM product_categories WHERE id = ?')
      .bind(categoryId)
      .first<{ id: string }>()
    if (!category) return fail(c, 404, 'category', 'Category not found.')

    const id = crypto.randomUUID()
    const now = nowIso()
    // A new item goes to the end of the whole menu, not the end of its category.
    await c.env.DB.prepare(
      `INSERT INTO products
         (id, category_id, name, price_minor, available, taxable, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1,
         (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM products WHERE deleted_at IS NULL), ?, ?)`,
    )
      .bind(id, categoryId, name, priceMinor, available, now, now)
      .run()

    await audit(c, 'product.create', 'products', id, null, {
      name,
      categoryId,
      priceMinor,
      available: Boolean(available),
    })
    const row = await c.env.DB.prepare(
      'SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ?',
    )
      .bind(id)
      .first<ProductRow>()
    return c.json({ product: row ? productView(row) : null }, 201)
  })

  app.patch('/api/admin/products/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can edit menu items.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare(
      'SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(id)
      .first<ProductRow>()
    if (!before) return fail(c, 404, 'product', 'Menu item not found.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the changes.')

    const name = body.name === undefined ? before.name : String(body.name).trim()
    const categoryId =
      body.categoryId === undefined ? before.category_id : String(body.categoryId)
    const priceMinor = body.priceMinor === undefined ? before.price_minor : Number(body.priceMinor)
    const available = body.available === undefined ? before.available : body.available ? 1 : 0

    if (name.length < 1 || name.length > 80) return fail(c, 400, 'name', 'Enter the item name.')
    if (!Number.isInteger(priceMinor) || priceMinor < 0 || priceMinor > MAX_PRICE_MINOR)
      return fail(c, 400, 'price', 'Enter a valid price.')
    if (categoryId !== before.category_id) {
      const category = await c.env.DB.prepare('SELECT id FROM product_categories WHERE id = ?')
        .bind(categoryId)
        .first<{ id: string }>()
      if (!category) return fail(c, 404, 'category', 'Category not found.')
    }

    await c.env.DB.prepare(
      `UPDATE products
          SET name = ?, category_id = ?, price_minor = ?, available = ?, updated_at = ?
        WHERE id = ?`,
    )
      .bind(name, categoryId, priceMinor, available, nowIso(), id)
      .run()

    await audit(c, 'product.update', 'products', id, productView(before), {
      name,
      categoryId,
      priceMinor,
      available: Boolean(available),
    })
    const row = await c.env.DB.prepare(
      'SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ?',
    )
      .bind(id)
      .first<ProductRow>()
    return c.json({ product: row ? productView(row) : null })
  })

  app.delete('/api/admin/products/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can remove menu items.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare(
      'SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(id)
      .first<ProductRow>()
    if (!before) return fail(c, 404, 'product', 'Menu item not found.')
    const now = nowIso()
    await c.env.DB.prepare(
      'UPDATE products SET deleted_at = ?, available = 0, updated_at = ? WHERE id = ?',
    )
      .bind(now, now, id)
      .run()
    await audit(c, 'product.delete', 'products', id, productView(before), null)
    return c.json({ removed: true })
  })
}
