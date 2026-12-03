// Menu management: admins create the café's products, price them in minor units,
// set availability per product and remove them. Products are soft-deleted so old
// order lines and receipts keep their snapshot.
import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings } from './db'

type ProductRow = {
  id: string
  category_id: string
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
        `SELECT id, category_id, name, price_minor, available, sort_order
           FROM products
          WHERE deleted_at IS NULL
          ORDER BY sort_order, name COLLATE NOCASE`,
      ).all<ProductRow>(),
    ])
    const byCategory = new Map<string, ReturnType<typeof productView>[]>()
    for (const product of products.results ?? []) {
      const list = byCategory.get(product.category_id) ?? []
      list.push(productView(product))
      byCategory.set(product.category_id, list)
    }
    return c.json({
      categories: (categories.results ?? []).map((category) => ({
        id: category.id,
        name: category.name,
        nameEn: category.name_en,
        kind: category.kind,
        active: Boolean(category.active),
        products: byCategory.get(category.id) ?? [],
      })),
      currency: {
        symbol: settings?.currency_symbol ?? 'ل.س',
        decimals: settings?.currency_decimals ?? 0,
      },
    })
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
    await c.env.DB.prepare(
      `INSERT INTO products
         (id, category_id, name, price_minor, available, taxable, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1,
         (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM products WHERE category_id = ?), ?, ?)`,
    )
      .bind(id, categoryId, name, priceMinor, available, categoryId, now, now)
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
