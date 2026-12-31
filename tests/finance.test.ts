// Finance, inventory costing, expenses and analytics end-to-end on Postgres
// (PGlite). This file boots its own database so the shared pg-port suite keeps
// its own counts and fixtures untouched.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { PGlite } from '@electric-sql/pglite'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { PgDatabase, type PgRunner } from '../src/worker/pg/database'
import { PgFiles } from '../src/worker/pg/files'
import {
  COST_SCALE,
  marginBp,
  profitPerUnitMinor,
  unitCostMicros,
} from '../src/shared/finance'

const ORIGIN = 'https://respawn-finance.test'
const pg = new PGlite()

const runner: PgRunner = {
  async acquire() {
    return {
      client: {
        async query(sql: string, params: unknown[] = []) {
          const result = await pg.query(sql, params)
          return {
            rows: result.rows as Record<string, unknown>[],
            rowCount: result.affectedRows ?? 0,
          }
        },
      },
      release: () => undefined,
    }
  },
}

const db = new PgDatabase(runner)
const files = new PgFiles(db)
const env = {
  DB: db as unknown as D1Database,
  FILES: files as unknown as R2Bucket,
  ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) } as unknown as Fetcher,
  APP_ORIGIN: ORIGIN,
} as unknown as Env

const app = createApp()

type Call = RequestInit & { token?: string }

async function call(path: string, init: Call = {}) {
  const headers = new Headers(init.headers)
  headers.set('Origin', ORIGIN)
  if (init.token) headers.set('x-session-token', init.token)
  if (typeof init.body === 'string' && !headers.has('content-type'))
    headers.set('content-type', 'application/json')
  const { token: _token, ...rest } = init
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...rest, headers }), env)
}

async function body<T = Record<string, any>>(response: Response): Promise<T> {
  return (await response.json()) as T
}

const damascusDate = (offsetDays = 0) => {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Damascus',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  if (!offsetDays) return today
  return new Date(Date.parse(`${today}T12:00:00Z`) + offsetDays * 86_400_000).toISOString().slice(0, 10)
}

afterAll(async () => {
  await pg.close()
})

let owner = ''
let admin = ''
let employee = ''
let categoryId = ''
let productCounter = 0

async function newProduct(priceMinor: number, name?: string): Promise<string> {
  productCounter += 1
  const response = await call('/api/admin/products', {
    method: 'POST',
    token: owner,
    body: JSON.stringify({
      name: name ?? `منتج ${productCounter}`,
      categoryId,
      priceMinor,
    }),
  })
  expect(response.status).toBe(201)
  return (await body<{ product: { id: string } }>(response)).product.id
}

async function purchase(
  productId: string,
  payload: {
    packagePriceMinor: number
    unitsPerPackage: number
    packages: number
    purchaseDate?: string
    expirationDate?: string
    supplier?: string
    notes?: string
    externalRef?: string
  },
  token = owner,
) {
  return call('/api/finance/inventory/purchases', {
    method: 'POST',
    token,
    body: JSON.stringify({ productId, purchaseDate: damascusDate(), ...payload }),
  })
}

async function inventoryItem(productId: string, query = 'preset=today') {
  const response = await call(`/api/finance/inventory?${query}`, { token: owner })
  expect(response.status).toBe(200)
  const data = await body<{ items: Record<string, any>[]; summary: Record<string, number> }>(response)
  return { item: data.items.find((entry) => entry.id === productId), data }
}

async function openOrder(kind = 'counter'): Promise<string> {
  const response = await call('/api/orders', {
    method: 'POST',
    token: owner,
    body: JSON.stringify({ kind }),
  })
  expect(response.status).toBe(201)
  return (await body<{ id: string }>(response)).id
}

async function addItem(orderId: string, productId: string, qty: number, token = owner) {
  return call(`/api/orders/${orderId}/items`, {
    method: 'POST',
    token,
    body: JSON.stringify({ productId, qty }),
  })
}

async function sell(productId: string, qty: number) {
  const orderId = await openOrder()
  const added = await addItem(orderId, productId, qty)
  expect(added.status).toBe(201)
  const settled = await call(`/api/orders/${orderId}/settle`, {
    method: 'POST',
    token: owner,
    body: JSON.stringify({ method: 'cash' }),
  })
  expect(settled.status).toBe(200)
  const settledBody = await body<{ receiptId: string; receiptNumber: string }>(settled)
  return { orderId, receiptId: settledBody.receiptId }
}

beforeAll(async () => {
  const health = await call('/api/health')
  expect(health.status).toBe(200)
  const setup = await call('/api/setup', {
    method: 'POST',
    body: JSON.stringify({
      fullName: 'Osama',
      email: 'owner@example.com',
      password: 'respawn-portal-1',
    }),
  })
  expect(setup.status).toBe(201)
  owner = (await body<{ sessionToken: string }>(setup)).sessionToken

  const menu = await call('/api/admin/menu', { token: owner })
  expect(menu.status).toBe(200)
  categoryId = (await body<{ categories: { id: string }[] }>(menu)).categories[0]!.id

  const manager = await call('/api/admin/staff', {
    method: 'POST',
    token: owner,
    body: JSON.stringify({
      role: 'admin',
      fullName: 'مدير',
      email: 'manager@example.com',
      password: 'manager-pass-1',
    }),
  })
  expect(manager.status).toBe(201)

  const managerLogin = await call('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ provider: 'admin', identifier: 'manager@example.com', secret: 'manager-pass-1' }),
  })
  expect(managerLogin.status).toBe(200)
  admin = (await body<{ sessionToken: string }>(managerLogin)).sessionToken

  const staff = await call('/api/admin/staff', {
    method: 'POST',
    token: owner,
    body: JSON.stringify({ role: 'employee', fullName: 'موظف', username: 'employee1', pin: '1234' }),
  })
  expect(staff.status).toBe(201)

  const staffLogin = await call('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ provider: 'employee', identifier: 'employee1', secret: '1234' }),
  })
  expect(staffLogin.status).toBe(200)
  employee = (await body<{ sessionToken: string }>(staffLogin)).sessionToken
}, 180_000)

describe('finance and inventory costing', () => {
  test('required scenario: 120 for 24 units, 2 packages, sell 5 at 8', async () => {
    // 120.00 and 8.00 in piastres.
    const productId = await newProduct(800, 'شاي المزاج')

    const bought = await purchase(productId, {
      packagePriceMinor: 12_000,
      unitsPerPackage: 24,
      packages: 2,
      supplier: 'مورد تجريبي',
      expirationDate: damascusDate(30),
      notes: 'دفعة أولى',
    })
    expect(bought.status).toBe(201)
    const boughtBody = await body<{
      purchase: { totalUnits: number; totalCostMinor: number; unitCostMicros: number; packages: number }
      product: { stockQty: number; avgCostMicros: number }
    }>(bought)
    expect(boughtBody.purchase.totalUnits).toBe(48)
    expect(boughtBody.purchase.totalCostMinor).toBe(24_000)
    expect(boughtBody.purchase.unitCostMicros).toBe(500 * COST_SCALE)
    expect(boughtBody.product.stockQty).toBe(48)
    expect(boughtBody.product.avgCostMicros).toBe(500 * COST_SCALE)

    let { item, data } = await inventoryItem(productId)
    expect(item).toBeTruthy()
    expect(item!.stockQty).toBe(48)
    expect(item!.avgCostMicros).toBe(500 * COST_SCALE)
    expect(item!.inventoryValueMinor).toBe(24_000)
    expect(item!.profitPerUnitMinor).toBe(300)
    expect(item!.marginBp).toBe(3750)
    expect(item!.trackStock).toBe(true)
    expect(data.summary.inventoryValueMinor).toBeGreaterThanOrEqual(24_000)

    const sale = await sell(productId, 5)
    expect(sale.receiptId).toBeTruthy()

    ;({ item, data } = await inventoryItem(productId))
    expect(item!.stockQty).toBe(43)
    expect(item!.inventoryValueMinor).toBe(21_500)
    expect(item!.soldQty).toBe(5)
    expect(item!.salesRevenueMinor).toBe(4_000)
    expect(item!.cogsMinor).toBe(2_500)
    expect(item!.profitMinor).toBe(1_500)
    expect(data.summary.totalStockUnits).toBeGreaterThanOrEqual(43)

    const dash = await call('/api/finance/dashboard?preset=today', { token: owner })
    expect(dash.status).toBe(200)
    const dashBody = await body<{
      current: Record<string, number>
      inventory: Record<string, number>
      range: { from: string; to: string }
    }>(dash)
    expect(dashBody.current.orderRevenueMinor).toBeGreaterThanOrEqual(4_000)
    // Only tracked products contribute: the earlier seeded café sales have no
    // stock, so today's revenue minus its COGS still matches the sale made here.
    expect(dashBody.current.revenueMinor - dashBody.current.cogsMinor).toBe(
      dashBody.current.grossProfitMinor,
    )
    expect(dashBody.inventory.inventoryValueMinor).toBeGreaterThanOrEqual(21_500)

    const pnl = await call('/api/finance/pnl?preset=today', { token: owner })
    expect(pnl.status).toBe(200)
    const pnlBody = await body<{
      totals: Record<string, number>
      breakdown: {
        playstation: { revenueMinor: number; cogsMinor: number; grossProfitMinor: number }
        cafe: { revenueMinor: number; cogsMinor: number; grossProfitMinor: number }
        total: { revenueMinor: number; cogsMinor: number; grossProfitMinor: number }
      }
    }>(pnl)
    expect(pnlBody.totals.grossProfitMinor).toBe(
      pnlBody.totals.revenueMinor - pnlBody.totals.cogsMinor,
    )
    expect(pnlBody.totals.netProfitMinor).toBe(
      pnlBody.totals.grossProfitMinor - pnlBody.totals.operatingExpensesMinor,
    )
    expect(pnlBody.breakdown.cafe.revenueMinor - pnlBody.breakdown.cafe.cogsMinor).toBe(
      pnlBody.breakdown.cafe.grossProfitMinor,
    )
    expect(pnlBody.breakdown.total.revenueMinor).toBe(
      pnlBody.breakdown.playstation.revenueMinor + pnlBody.breakdown.cafe.revenueMinor,
    )
    expect(pnlBody.breakdown.total.grossProfitMinor).toBe(
      pnlBody.breakdown.playstation.grossProfitMinor + pnlBody.breakdown.cafe.grossProfitMinor,
    )

    const report = await call('/api/finance/reports?kind=products&preset=today', { token: owner })
    expect(report.status).toBe(200)
    const reportBody = await body<{ items: Record<string, any>[]; currency: { symbol: string } }>(report)
    const reportItem = reportBody.items.find((entry) => entry.id === productId)
    expect(reportItem!.stockQty).toBe(43)
    expect(reportItem!.inventoryValueMinor).toBe(21_500)
    expect(reportBody.currency.symbol).toBeTruthy()

    const inventoryReport = await call('/api/finance/reports?kind=inventory&preset=today', {
      token: owner,
    })
    const invReportBody = await body<{ totals: { inventoryValueMinor: number } }>(inventoryReport)
    expect(invReportBody.totals.inventoryValueMinor).toBeGreaterThanOrEqual(21_500)
  }, 180_000)

  test('weighted average, repeat-submit protection, validation and purchase voiding', async () => {
    const productId = await newProduct(1_000, 'قهوة')

    const first = await purchase(productId, {
      packagePriceMinor: 12_000,
      unitsPerPackage: 24,
      packages: 2,
      externalRef: 'inv-batch-1',
    })
    expect(first.status).toBe(201)

    const second = await purchase(productId, {
      packagePriceMinor: 15_000,
      unitsPerPackage: 10,
      packages: 1,
      externalRef: 'inv-batch-2',
    })
    expect(second.status).toBe(201)
    const secondBody = await body<{ purchase: { id: string }; product: { stockQty: number; avgCostMicros: number } }>(second)
    expect(secondBody.product.stockQty).toBe(58)
    const expectedAvg = Math.round((48 * 500 * COST_SCALE + 10 * 1_500 * COST_SCALE) / 58)
    expect(secondBody.product.avgCostMicros).toBe(expectedAvg)

    const { item } = await inventoryItem(productId)
    expect(item!.avgCostMicros).toBe(expectedAvg)
    expect(item!.inventoryValueMinor).toBe(39_000)
    expect(item!.purchasesCount).toBe(2)
    expect(item!.latestCostMicros).toBe(1_500 * COST_SCALE)
    expect(item!.previousCostMicros).toBe(500 * COST_SCALE)
    expect(item!.costIncreased).toBe(true)
    expect(item!.costChangeBp).toBeGreaterThan(0)

    // The same submit again must not buy the stock twice.
    const repeat = await purchase(productId, {
      packagePriceMinor: 12_000,
      unitsPerPackage: 24,
      packages: 2,
      externalRef: 'inv-batch-1',
    })
    expect(repeat.status).toBe(200)
    expect((await body<{ duplicate: boolean }>(repeat)).duplicate).toBe(true)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(58)

    // History is readable per item and shows both purchases.
    const history = await call(`/api/finance/inventory/${productId}/history`, { token: owner })
    expect(history.status).toBe(200)
    const historyBody = await body<{ purchases: unknown[]; movements: Record<string, any>[] }>(history)
    expect(historyBody.purchases.length).toBe(2)
    expect(historyBody.movements.some((row) => row.kind === 'purchase' && row.qtyDelta === 48)).toBe(true)

    // Invalid inputs are refused without touching stock.
    const zeroUnits = await purchase(productId, { packagePriceMinor: 1_000, unitsPerPackage: 0, packages: 1 })
    expect(zeroUnits.status).toBe(400)
    const zeroPackages = await purchase(productId, { packagePriceMinor: 1_000, unitsPerPackage: 2, packages: 0 })
    expect(zeroPackages.status).toBe(400)
    const negativePrice = await purchase(productId, { packagePriceMinor: -5, unitsPerPackage: 2, packages: 1 })
    expect(negativePrice.status).toBe(400)
    const badDate = await purchase(productId, {
      packagePriceMinor: 1_000,
      unitsPerPackage: 2,
      packages: 1,
      purchaseDate: '2026-13-40',
    })
    expect(badDate.status).toBe(400)
    const expiryBefore = await purchase(productId, {
      packagePriceMinor: 1_000,
      unitsPerPackage: 2,
      packages: 1,
      purchaseDate: damascusDate(),
      expirationDate: damascusDate(-2),
    })
    expect(expiryBefore.status).toBe(400)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(58)

    // An admin can record a purchase but only the owner may void one.
    const adminVoid = await call(`/api/finance/inventory/purchases/${secondBody.purchase.id}`, {
      method: 'DELETE',
      token: admin,
      body: JSON.stringify({ reason: 'اختبار' }),
    })
    expect(adminVoid.status).toBe(403)

    const ownerVoid = await call(`/api/finance/inventory/purchases/${secondBody.purchase.id}`, {
      method: 'DELETE',
      token: owner,
      body: JSON.stringify({ reason: 'فاتورة خاطئة' }),
    })
    expect(ownerVoid.status).toBe(200)
    const afterVoid = await inventoryItem(productId)
    expect(afterVoid.item!.stockQty).toBe(48)
    expect(afterVoid.item!.avgCostMicros).toBe(500 * COST_SCALE)
    expect(afterVoid.item!.inventoryValueMinor).toBe(24_000)

    const voidAgain = await call(`/api/finance/inventory/purchases/${secondBody.purchase.id}`, {
      method: 'DELETE',
      token: owner,
      body: JSON.stringify({}),
    })
    expect(voidAgain.status).toBe(409)

    const purchasesList = await call(`/api/finance/inventory/purchases?voided=1&productId=${productId}`, {
      token: owner,
    })
    expect(purchasesList.status).toBe(200)
    const purchasesBody = await body<{ purchases: { voidedAt: string | null }[] }>(purchasesList)
    expect(purchasesBody.purchases.length).toBe(2)
    expect(purchasesBody.purchases.filter((entry) => entry.voidedAt).length).toBe(1)
  }, 180_000)

  test('adjustments, voids, cancellations, receipt delete and stock protection', async () => {
    const productId = await newProduct(500, 'عصير')
    // 3.00 per unit, 10 units.
    const bought = await purchase(productId, { packagePriceMinor: 300, unitsPerPackage: 1, packages: 10 })
    expect(bought.status).toBe(201)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(10)

    // Adjustment needs a reason and an employee, and cannot go below zero.
    const noReason = await call('/api/finance/inventory/adjust', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({ productId, deltaQty: 2 }),
    })
    expect(noReason.status).toBe(400)
    const tooMuch = await call('/api/finance/inventory/adjust', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({ productId, deltaQty: -100, reason: 'جرد' }),
    })
    expect(tooMuch.status).toBe(409)
    const adjust = await call('/api/finance/inventory/adjust', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({ productId, deltaQty: 2, reason: 'جرد دوري', note: 'عبوات إضافية' }),
    })
    expect(adjust.status).toBe(200)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(12)

    const history = await call(`/api/finance/inventory/${productId}/history`, { token: owner })
    const movements = (await body<{ movements: Record<string, any>[] }>(history)).movements
    const adjustment = movements.find((row) => row.kind === 'adjustment')
    expect(adjustment).toBeTruthy()
    expect(adjustment!.note).toContain('جرد دوري')
    expect(adjustment!.actorName).toBe('مدير')
    expect(adjustment!.qtyAfter).toBe(12)

    // An open order that is voided puts its stock back.
    const orderId = await openOrder()
    expect((await addItem(orderId, productId, 4)).status).toBe(201)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(8)
    const orderVoid = await call(`/api/orders/${orderId}/void`, {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ reason: 'إلغاء الطلب' }),
    })
    expect(orderVoid.status).toBe(200)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(12)

    // A settled sale then its erased receipt restores stock and removes revenue.
    await sell(productId, 5)
    let state = await inventoryItem(productId)
    expect(state.item!.stockQty).toBe(7)
    expect(state.item!.soldQty).toBe(5)
    const saleForDelete = await sell(productId, 1)
    state = await inventoryItem(productId)
    expect(state.item!.stockQty).toBe(6)

    const adminDelete = await call(`/api/receipts/${saleForDelete.receiptId}`, {
      method: 'DELETE',
      token: admin,
      body: JSON.stringify({ reason: 'اختبار' }),
    })
    expect(adminDelete.status).toBe(403)
    const ownerDelete = await call(`/api/receipts/${saleForDelete.receiptId}`, {
      method: 'DELETE',
      token: owner,
      body: JSON.stringify({ reason: 'إيصال تجريبي' }),
    })
    expect(ownerDelete.status).toBe(200)
    state = await inventoryItem(productId)
    expect(state.item!.stockQty).toBe(7)
    expect(state.item!.soldQty).toBe(5)

    // Cannot sell more than the stock on hand.
    const shortOrder = await openOrder()
    const blocked = await addItem(shortOrder, productId, 8)
    expect(blocked.status).toBe(409)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(7)
    expect((await addItem(shortOrder, productId, 2)).status).toBe(201)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(5)
    const cancel = await call(`/api/orders/${shortOrder}/void`, {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ reason: 'إلغاء' }),
    })
    expect(cancel.status).toBe(200)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(7)
  }, 180_000)

  test('expenses: validation, edit, permissions, audit and P&L exclusion rules', async () => {
    const today = damascusDate()
    const before = await body<{ current: Record<string, number> }>(
      await call('/api/finance/dashboard?preset=today', { token: owner }),
    )

    const invalidAmount = await call('/api/finance/expenses', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({ title: 'إيجار', amountMinor: 0, category: 'rent', expenseDate: today, paymentMethod: 'cash' }),
    })
    expect(invalidAmount.status).toBe(400)
    const invalidCategory = await call('/api/finance/expenses', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({ title: 'إيجار', amountMinor: 100, category: 'space-travel', expenseDate: today, paymentMethod: 'cash' }),
    })
    expect(invalidCategory.status).toBe(400)
    const invalidMethod = await call('/api/finance/expenses', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({ title: 'إيجار', amountMinor: 100, category: 'rent', expenseDate: today, paymentMethod: 'barter' }),
    })
    expect(invalidMethod.status).toBe(400)
    const invalidDate = await call('/api/finance/expenses', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({ title: 'إيجار', amountMinor: 100, category: 'rent', expenseDate: '2026-99-01', paymentMethod: 'cash' }),
    })
    expect(invalidDate.status).toBe(400)

    const created = await call('/api/finance/expenses', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({
        title: 'إيجار المحل',
        amountMinor: 50_000,
        category: 'rent',
        expenseDate: today,
        paymentMethod: 'cash',
        description: 'شهر كانون الأول',
      }),
    })
    expect(created.status).toBe(201)
    const expense = (await body<{ expense: Record<string, any> }>(created)).expense
    expect(expense.amountMinor).toBe(50_000)
    expect(expense.recordedBy).toBe('مدير')

    const edited = await call(`/api/finance/expenses/${expense.id}`, {
      method: 'PATCH',
      token: admin,
      body: JSON.stringify({ amountMinor: 60_000 }),
    })
    expect(edited.status).toBe(200)
    expect((await body<{ expense: Record<string, any> }>(edited)).expense.amountMinor).toBe(60_000)

    const listed = await call('/api/finance/expenses?preset=today&category=rent', { token: admin })
    expect(listed.status).toBe(200)
    const listBody = await body<{ expenses: Record<string, any>[]; totals: { totalMinor: number }; canDelete: boolean }>(listed)
    expect(listBody.expenses.some((row) => row.id === expense.id)).toBe(true)
    expect(listBody.totals.totalMinor).toBeGreaterThanOrEqual(60_000)
    expect(listBody.canDelete).toBe(false)

    // An inventory purchase recorded as an expense is cash movement, not an
    // operating expense on top of COGS.
    const purchaseExpense = await call('/api/finance/expenses', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({
        title: 'شراء مخزون',
        amountMinor: 20_000,
        category: 'inventory_purchase',
        expenseDate: today,
        paymentMethod: 'cash',
      }),
    })
    expect(purchaseExpense.status).toBe(201)

    const after = await body<{ current: Record<string, number> }>(
      await call('/api/finance/dashboard?preset=today', { token: owner }),
    )
    expect(after.current.operatingExpensesMinor - before.current.operatingExpensesMinor).toBe(60_000)
    expect(
      after.current.inventoryPurchaseExpensesMinor - before.current.inventoryPurchaseExpensesMinor,
    ).toBe(20_000)
    expect(after.current.totalExpensesMinor - before.current.totalExpensesMinor).toBe(80_000)
    expect(after.current.netProfitMinor - before.current.netProfitMinor).toBe(-60_000)

    const pnl = await body<{ totals: Record<string, number> }>(
      await call('/api/finance/pnl?preset=today', { token: owner }),
    )
    expect(pnl.totals.netProfitMinor).toBe(
      pnl.totals.grossProfitMinor - pnl.totals.operatingExpensesMinor,
    )

    const adminDelete = await call(`/api/finance/expenses/${expense.id}`, {
      method: 'DELETE',
      token: admin,
      body: JSON.stringify({ reason: 'اختبار' }),
    })
    expect(adminDelete.status).toBe(403)
    const ownerDelete = await call(`/api/finance/expenses/${expense.id}`, {
      method: 'DELETE',
      token: owner,
      body: JSON.stringify({ reason: 'إدخال مكرر' }),
    })
    expect(ownerDelete.status).toBe(200)

    const finalState = await body<{ current: Record<string, number> }>(
      await call('/api/finance/dashboard?preset=today', { token: owner }),
    )
    expect(finalState.current.operatingExpensesMinor).toBe(before.current.operatingExpensesMinor)

    const deletedList = await call('/api/finance/expenses?preset=today&category=rent', { token: owner })
    expect(
      (await body<{ expenses: Record<string, any>[] }>(deletedList)).expenses.some(
        (row) => row.id === expense.id,
      ),
    ).toBe(false)
  }, 180_000)

  test('role gates: employees get no financial data, admins do', async () => {
    const paths = [
      '/api/finance/dashboard?preset=today',
      '/api/finance/pnl?preset=today',
      '/api/finance/analytics?preset=today',
      '/api/finance/recommendations?preset=today',
      '/api/finance/reports?kind=pnl&preset=today',
      '/api/finance/expenses?preset=today',
      '/api/finance/inventory?preset=today',
      '/api/finance/inventory/purchases',
      '/api/finance/manual-entries?preset=today',
    ]
    for (const path of paths) {
      const denied = await call(path, { token: employee })
      expect(denied.status).toBe(403)
      const allowed = await call(path, { token: admin })
      expect(allowed.status).toBe(200)
    }

    const writes: { path: string; method: string; body: Record<string, unknown> }[] = [
      {
        path: '/api/finance/inventory/purchases',
        method: 'POST',
        body: { productId: 'x', packagePriceMinor: 100, unitsPerPackage: 1, packages: 1, purchaseDate: damascusDate() },
      },
      {
        path: '/api/finance/inventory/adjust',
        method: 'POST',
        body: { productId: 'x', deltaQty: 1, reason: 'اختبار' },
      },
      {
        path: '/api/finance/expenses',
        method: 'POST',
        body: { title: 'اختبار', amountMinor: 100, category: 'other', expenseDate: damascusDate(), paymentMethod: 'cash' },
      },
      {
        path: '/api/finance/manual-entries',
        method: 'POST',
        body: { entryDate: damascusDate(), description: 'اختبار', activity: 'cafe', paidMinor: 100, receivedMinor: 100 },
      },
      {
        path: '/api/finance/expenses/any',
        method: 'PATCH',
        body: { title: 'اختبار' },
      },
      {
        path: '/api/finance/expenses/any',
        method: 'DELETE',
        body: { reason: 'اختبار' },
      },
      {
        path: '/api/finance/products/any/inventory',
        method: 'PATCH',
        body: { priceMinor: 100 },
      },
    ]
    for (const write of writes) {
      const denied = await call(write.path, {
        method: write.method,
        token: employee,
        body: JSON.stringify(write.body),
      })
      expect(denied.status).toBe(403)
    }
  }, 180_000)

  test('reports, empty ranges, date filtering and range validation', async () => {
    const kinds = ['daily', 'monthly', 'pnl', 'products', 'inventory', 'purchases', 'expenses', 'sales', 'ps']
    for (const kind of kinds) {
      const report = await call(`/api/finance/reports?kind=${kind}&preset=today`, { token: owner })
      expect(report.status).toBe(200)
      const reportBody = await body<Record<string, any>>(report)
      expect(reportBody.kind).toBe(kind)
      expect(typeof reportBody.generatedAt).toBe('string')
      expect(reportBody.range.to).toBe(damascusDate())
      expect(reportBody.currency.symbol).toBeTruthy()
    }

    const unknownKind = await call('/api/finance/reports?kind=unknown', { token: owner })
    expect(unknownKind.status).toBe(400)
    const reversed = await call('/api/finance/reports?kind=daily&preset=custom&from=2026-01-05&to=2026-01-01', {
      token: owner,
    })
    expect(reversed.status).toBe(400)
    const badDate = await call('/api/finance/dashboard?preset=custom&from=not-a-date&to=2026-01-01', { token: owner })
    expect(badDate.status).toBe(400)

    // An empty custom range returns zeros and empty lists, not errors.
    const emptyDash = await call('/api/finance/dashboard?preset=custom&from=2020-01-01&to=2020-01-02', {
      token: owner,
    })
    expect(emptyDash.status).toBe(200)
    const emptyDashBody = await body<{ current: Record<string, number>; series: unknown[] }>(emptyDash)
    expect(emptyDashBody.current.revenueMinor).toBe(0)
    expect(emptyDashBody.current.cogsMinor).toBe(0)
    expect(emptyDashBody.current.netProfitMinor).toBe(0)
    expect(emptyDashBody.series.length).toBe(2)

    const emptyDaily = await call('/api/finance/reports?kind=daily&preset=custom&from=2020-01-01&to=2020-01-02', {
      token: owner,
    })
    const emptyDailyBody = await body<{ rows: { revenueMinor: number }[] }>(emptyDaily)
    expect(emptyDailyBody.rows.every((row) => row.revenueMinor === 0)).toBe(true)
    const emptyExpenses = await call('/api/finance/expenses?from=2020-01-01&to=2020-01-02', {
      token: owner,
    })
    expect(emptyExpenses.status).toBe(200)
    expect((await body<{ expenses: unknown[] }>(emptyExpenses)).expenses.length).toBe(0)

    // Date filtering on purchases: yesterday's purchase is out of today's range.
    const productId = await newProduct(400, 'حلوى')
    const yesterday = damascusDate(-1)
    const oldBuy = await purchase(productId, {
      packagePriceMinor: 1_000,
      unitsPerPackage: 5,
      packages: 1,
      purchaseDate: yesterday,
    })
    expect(oldBuy.status).toBe(201)

    const yesterdayList = await call(
      `/api/finance/inventory/purchases?from=${yesterday}&to=${yesterday}&productId=${productId}`,
      { token: owner },
    )
    expect((await body<{ purchases: unknown[] }>(yesterdayList)).purchases.length).toBe(1)
    const todayList = await call(
      `/api/finance/inventory/purchases?from=${damascusDate()}&to=${damascusDate()}&productId=${productId}`,
      { token: owner },
    )
    expect((await body<{ purchases: unknown[] }>(todayList)).purchases.length).toBe(0)

    const yesterdayReport = await call(
      `/api/finance/reports?kind=purchases&preset=custom&from=${yesterday}&to=${yesterday}`,
      { token: owner },
    )
    expect(yesterdayReport.status).toBe(200)
    const yPurchases = await body<{ purchases: { productId: string }[] }>(yesterdayReport)
    expect(yPurchases.purchases.some((entry) => entry.productId === productId)).toBe(true)
    const todayReport = await call(
      `/api/finance/reports?kind=purchases&preset=custom&from=${damascusDate()}&to=${damascusDate()}`,
      { token: owner },
    )
    const tPurchases = await body<{ purchases: { productId: string }[] }>(todayReport)
    expect(tPurchases.purchases.some((entry) => entry.productId === productId)).toBe(false)
  }, 180_000)

  test('manual entries cover unregistered actions and only café items can be bought', async () => {
    const before = await body<{ current: Record<string, number> }>(
      await call('/api/finance/dashboard?preset=today', { token: owner }),
    )
    const created = await call('/api/finance/manual-entries', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({
        entryDate: damascusDate(),
        description: 'بيع كاشير غير مسجل',
        activity: 'cafe',
        paidMinor: 15_000,
        receivedMinor: 10_000,
      }),
    })
    expect(created.status).toBe(201)
    const entry = (await body<{ entry: Record<string, any> }>(created)).entry
    expect(entry.paidMinor).toBe(15_000)
    expect(entry.receivedMinor).toBe(10_000)
    expect(entry.remainingMinor).toBe(5_000)

    const after = await body<{
      current: Record<string, number>
      manual: { paidMinor: number; receivedMinor: number; entries: unknown[] }
    }>(await call('/api/finance/dashboard?preset=today', { token: owner }))
    expect(after.current.revenueMinor - before.current.revenueMinor).toBe(15_000)
    expect(after.current.cashNetMinor - before.current.cashNetMinor).toBe(10_000)
    expect(after.current.outstandingMinor - before.current.outstandingMinor).toBe(5_000)
    expect(after.manual.paidMinor).toBeGreaterThanOrEqual(15_000)
    expect(after.manual.entries.length).toBeGreaterThanOrEqual(1)

    const pnl = await body<{
      breakdown: { cafe: { revenueMinor: number }; total: { revenueMinor: number } }
      totals: Record<string, number>
    }>(await call('/api/finance/pnl?preset=today', { token: owner }))
    expect(pnl.breakdown.cafe.revenueMinor).toBeGreaterThanOrEqual(15_000)
    expect(pnl.breakdown.total.revenueMinor).toBe(pnl.totals.revenueMinor)

    const bad = await call('/api/finance/manual-entries', {
      method: 'POST',
      token: admin,
      body: JSON.stringify({
        entryDate: damascusDate(),
        description: 'خطأ',
        activity: 'cafe',
        paidMinor: 0,
        receivedMinor: 0,
      }),
    })
    expect(bad.status).toBe(400)

    const adminDelete = await call(`/api/finance/manual-entries/${entry.id}`, {
      method: 'DELETE',
      token: admin,
    })
    expect(adminDelete.status).toBe(403)
    const ownerDelete = await call(`/api/finance/manual-entries/${entry.id}`, {
      method: 'DELETE',
      token: owner,
    })
    expect(ownerDelete.status).toBe(200)
    const finalState = await body<{ current: Record<string, number> }>(
      await call('/api/finance/dashboard?preset=today', { token: owner }),
    )
    expect(finalState.current.revenueMinor).toBe(before.current.revenueMinor)

    // Device-time and service products never reach the café stock list.
    const menu = await body<{ categories: { id: string; kind: string }[] }>(
      await call('/api/admin/menu', { token: owner })
    )
    const serviceCategory = menu.categories.find((category) => category.kind === 'service')
    expect(serviceCategory).toBeTruthy()
    const serviceProduct = await call('/api/admin/products', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ name: 'شاحن جوال', categoryId: serviceCategory!.id, priceMinor: 5_000 }),
    })
    expect(serviceProduct.status).toBe(201)
    const serviceId = (await body<{ product: { id: string } }>(serviceProduct)).product.id
    expect(
      (await purchase(serviceId, { packagePriceMinor: 1_000, unitsPerPackage: 1, packages: 1 })).status,
    ).toBe(400)

    const hourProductId = await newProduct(5_000, 'طاولة VIP (ساعة)')
    expect(
      (
        await purchase(hourProductId, {
          packagePriceMinor: 1_000,
          unitsPerPackage: 1,
          packages: 1,
        })
      ).status,
    ).toBe(400)
    const inventory = await body<{ items: { id: string }[] }>(
      await call('/api/finance/inventory?preset=today', { token: owner })
    )
    expect(inventory.items.some((item) => item.id === serviceId)).toBe(false)
    expect(inventory.items.some((item) => item.id === hourProductId)).toBe(false)
  }, 180_000)

  test('analytics and recommendations expose real, traceable rows', async () => {
    // A loss-making, low-stock item that was sold today.
    const lossId = await newProduct(100, 'منتج خاسر')
    expect(
      (
        await purchase(lossId, {
          packagePriceMinor: 500,
          unitsPerPackage: 1,
          packages: 10,
        })
      ).status,
    ).toBe(201)
    const patch = await call(`/api/finance/products/${lossId}/inventory`, {
      method: 'PATCH',
      token: owner,
      body: JSON.stringify({ lowStockLevel: 1000 }),
    })
    expect(patch.status).toBe(200)
    await sell(lossId, 2)

    const analytics = await call('/api/finance/analytics?preset=today', { token: owner })
    expect(analytics.status).toBe(200)
    const data = await body<Record<string, any>>(analytics)
    const row = data.productSales.find((entry: Record<string, any>) => entry.productId === lossId)
    expect(row).toBeTruthy()
    expect(row.qty).toBe(2)
    expect(row.revenueMinor).toBe(200)
    // Cost 5.00 per unit, sold at 1.00: COGS 10.00, profit -8.00.
    expect(row.cogsMinor).toBe(1_000)
    expect(row.profitMinor).toBe(-800)
    expect(row.marginBp).toBeLessThan(0)
    expect(Array.isArray(data.categories)).toBe(true)
    expect(Array.isArray(data.salesByHour)).toBe(true)
    expect(Array.isArray(data.monthly)).toBe(true)
    expect(data.playstation).toBeTruthy()
    expect(data.inventory.summary.trackedItems).toBeGreaterThanOrEqual(1)
    expect(Array.isArray(data.alerts)).toBe(true)
    expect(data.alerts.some((alert: { code: string }) => alert.code === 'low_stock')).toBe(true)

    const lowItem = data.inventory.items.find((entry: Record<string, any>) => entry.id === lossId)
    expect(lowItem.marginBp).toBeLessThan(0)
    expect(lowItem.profitPerUnitMinor).toBe(-400)

    const recs = await call('/api/finance/recommendations?preset=today', { token: owner })
    expect(recs.status).toBe(200)
    const recsBody = await body<{ recommendations: Record<string, any>[] }>(recs)
    expect(recsBody.recommendations.length).toBeGreaterThan(0)
    for (const rec of recsBody.recommendations) {
      expect(['inventory', 'financial', 'operational']).toContain(rec.area)
      expect(['high', 'medium', 'low']).toContain(rec.severity)
      expect(['high', 'moderate', 'limited']).toContain(rec.confidence)
      expect(rec.finding.length).toBeGreaterThan(0)
      expect(rec.evidence.length).toBeGreaterThan(0)
      expect(rec.explanation.length).toBeGreaterThan(0)
      expect(rec.recommendation.length).toBeGreaterThan(0)
      expect(rec.expectedImpact === null || typeof rec.expectedImpact === 'string').toBe(true)
    }
    const lossRec = recsBody.recommendations.find((rec) => rec.id === `loss:${lossId}`)
    expect(lossRec).toBeTruthy()
    expect(lossRec!.area).toBe('inventory')
  }, 180_000)

  test('rounding and decimal precision stay exact for repeating unit costs', async () => {
    const productId = await newProduct(500, 'منتج تقريب')
    // 10.00 for 3 units = 3.333333 per unit in micros.
    expect(
      (
        await purchase(productId, {
          packagePriceMinor: 1_000,
          unitsPerPackage: 3,
          packages: 1,
        })
      ).status,
    ).toBe(201)
    const cost = unitCostMicros(1_000, 3)
    expect(cost).toBe(333_333_333)
    expect(profitPerUnitMinor(500, cost)).toBe(167)
    expect(marginBp(500, cost)).toBe(3_333)

    await sell(productId, 3)
    const analytics = await body<Record<string, any>>(
      await call('/api/finance/analytics?preset=today', { token: owner }),
    )
    const row = analytics.productSales.find((entry: Record<string, any>) => entry.productId === productId)
    expect(row.revenueMinor).toBe(1_500)
    // 3 × 3.33333333 = 9.99999999 minor, rounded to 1,000 minor (10.00).
    expect(row.cogsMinor).toBe(1_000)
    expect(row.profitMinor).toBe(500)

    const { item } = await inventoryItem(productId)
    expect(item!.stockQty).toBe(0)
    expect(item!.inventoryValueMinor).toBe(0)
  }, 180_000)

  test('concurrent sales cannot oversell the last unit', async () => {
    const productId = await newProduct(300, 'آخر وحدة')
    expect(
      (
        await purchase(productId, {
          packagePriceMinor: 200,
          unitsPerPackage: 1,
          packages: 1,
        })
      ).status,
    ).toBe(201)

    const firstOrder = await openOrder()
    const secondOrder = await openOrder()
    const results = await Promise.all([
      addItem(firstOrder, productId, 1),
      addItem(secondOrder, productId, 1),
    ])
    const statuses = results.map((response) => response.status).sort((a, b) => a - b)
    expect(statuses).toEqual([201, 409])
    expect((await inventoryItem(productId)).item!.stockQty).toBe(0)

    const winner = results[0].status === 201 ? firstOrder : secondOrder
    const voided = await call(`/api/orders/${winner}/void`, {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ reason: 'اختبار تزامن' }),
    })
    expect(voided.status).toBe(200)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(1)
  }, 180_000)

  test('the owner undoes one audit action and later actions stay', async () => {
    const id = await newProduct(1_000, 'منتج التراجع')
    const priceEdit = await call(`/api/admin/products/${id}`, {
      method: 'PATCH',
      token: owner,
      body: JSON.stringify({ priceMinor: 1_500 }),
    })
    expect(priceEdit.status).toBe(200)
    const nameEdit = await call(`/api/admin/products/${id}`, {
      method: 'PATCH',
      token: owner,
      body: JSON.stringify({ name: 'منتج التراجع بعدها' }),
    })
    expect(nameEdit.status).toBe(200)

    const audit = await body<{
      entries: {
        id: string
        action: string
        entityId: string
        undoable: boolean
        before: Record<string, any>
        after: Record<string, any>
      }[]
    }>(
      await call('/api/admin/audit?days=1&action=product.update', { token: owner }),
    )
    const priceEntry = audit.entries.find(
      (entry) =>
        entry.entityId === id &&
        entry.after?.priceMinor === 1_500 &&
        entry.before?.priceMinor === 1_000,
    )
    expect(priceEntry).toBeTruthy()
    expect(priceEntry!.undoable).toBe(true)

    const adminDenied = await call(`/api/admin/audit/${priceEntry!.id}/undo`, {
      method: 'POST',
      token: admin,
    })
    expect(adminDenied.status).toBe(403)

    const undone = await call(`/api/admin/audit/${priceEntry!.id}/undo`, {
      method: 'POST',
      token: owner,
    })
    expect(undone.status).toBe(200)

    const menu = await body<{ products: { id: string; name: string; priceMinor: number }[] }>(
      await call('/api/admin/menu', { token: owner }),
    )
    const product = menu.products.find((item) => item.id === id)
    expect(product?.priceMinor).toBe(1_000)
    // The name edit that happened after the price edit is left untouched.
    expect(product?.name).toBe('منتج التراجع بعدها')

    const again = await call(`/api/admin/audit/${priceEntry!.id}/undo`, {
      method: 'POST',
      token: owner,
    })
    expect(again.status).toBe(409)
  }, 180_000)

  test('owner and admin can edit an inventory item, employees cannot', async () => {
    const productId = await newProduct(1_000, 'منتج تعديل المخزون')

    const employeeDenied = await call(`/api/finance/products/${productId}/inventory`, {
      method: 'PATCH',
      token: employee,
      body: JSON.stringify({ name: 'اسم مرفوض', priceMinor: 1_200 }),
    })
    expect(employeeDenied.status).toBe(403)

    const adminEdit = await call(`/api/finance/products/${productId}/inventory`, {
      method: 'PATCH',
      token: admin,
      body: JSON.stringify({
        name: 'اسم المشرف',
        priceMinor: 1_500,
        available: false,
        lowStockLevel: 7,
        trackStock: true,
        stockQty: 12,
      }),
    })
    expect(adminEdit.status).toBe(200)
    const afterAdmin = await inventoryItem(productId)
    expect(afterAdmin.item!.name).toBe('اسم المشرف')
    expect(afterAdmin.item!.priceMinor).toBe(1_500)
    expect(afterAdmin.item!.available).toBe(false)
    expect(afterAdmin.item!.lowStockLevel).toBe(7)
    expect(afterAdmin.item!.stockQty).toBe(12)

    const badQty = await call(`/api/finance/products/${productId}/inventory`, {
      method: 'PATCH',
      token: owner,
      body: JSON.stringify({ stockQty: -1 }),
    })
    expect(badQty.status).toBe(400)

    const ownerEdit = await call(`/api/finance/products/${productId}/inventory`, {
      method: 'PATCH',
      token: owner,
      body: JSON.stringify({ name: 'اسم المالك', priceMinor: 2_000, stockQty: 4 }),
    })
    expect(ownerEdit.status).toBe(200)
    const afterOwner = await inventoryItem(productId)
    expect(afterOwner.item!.name).toBe('اسم المالك')
    expect(afterOwner.item!.priceMinor).toBe(2_000)
    expect(afterOwner.item!.stockQty).toBe(4)

    const audit = await body<{
      entries: { id: string; entityId: string; after: Record<string, any>; undoable: boolean }[]
    }>(
      await call('/api/admin/audit?days=1&action=product.inventory_update', { token: owner }),
    )
    const ownerEntry = audit.entries.find(
      (entry) => entry.entityId === productId && entry.after?.name === 'اسم المالك',
    )
    expect(ownerEntry?.undoable).toBe(true)
    const undone = await call(`/api/admin/audit/${ownerEntry!.id}/undo`, {
      method: 'POST',
      token: owner,
    })
    expect(undone.status).toBe(200)
    const afterUndo = await inventoryItem(productId)
    expect(afterUndo.item!.name).toBe('اسم المشرف')
    expect(afterUndo.item!.priceMinor).toBe(1_500)
    expect(afterUndo.item!.stockQty).toBe(12)
  }, 180_000)

  test('a purchase can be edited, and only the owner can reset chosen data', async () => {
    const productId = await newProduct(500, 'منتج تعديل الشراء')
    const created = await purchase(productId, {
      packagePriceMinor: 1_000,
      unitsPerPackage: 10,
      packages: 1,
    })
    expect(created.status).toBe(201)
    const purchaseId = (await body<{ purchase: { id: string } }>(created)).purchase.id
    expect((await inventoryItem(productId)).item!.stockQty).toBe(10)

    const edited = await call(`/api/finance/inventory/purchases/${purchaseId}`, {
      method: 'PATCH',
      token: admin,
      body: JSON.stringify({
        packagePriceMinor: 1_500,
        unitsPerPackage: 5,
        packages: 2,
        purchaseDate: damascusDate(),
        supplier: 'مورد الاختبار',
      }),
    })
    expect(edited.status).toBe(200)
    const afterEdit = await inventoryItem(productId)
    expect(afterEdit.item!.stockQty).toBe(10)
    expect(afterEdit.item!.unitCostMicros).toBe(300 * COST_SCALE)

    const smaller = await call(`/api/finance/inventory/purchases/${purchaseId}`, {
      method: 'PATCH',
      token: owner,
      body: JSON.stringify({
        packagePriceMinor: 1_500,
        unitsPerPackage: 5,
        packages: 1,
        purchaseDate: damascusDate(),
      }),
    })
    expect(smaller.status).toBe(200)
    expect((await inventoryItem(productId)).item!.stockQty).toBe(5)

    const manual = await call('/api/finance/manual-entries', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({
        entryDate: damascusDate(),
        description: 'قيد قبل إعادة التعيين',
        activity: 'cafe',
        paidMinor: 5_000,
        receivedMinor: 5_000,
      }),
    })
    expect(manual.status).toBe(201)

    expect((await call('/api/admin/reset', { token: admin })).status).toBe(403)
    expect(
      (
        await call('/api/admin/reset', {
          method: 'POST',
          token: admin,
          body: JSON.stringify({ confirm: 'RESET', groups: ['finance'] }),
        })
      ).status,
    ).toBe(403)

    const options = await call('/api/admin/reset', { token: owner })
    expect(options.status).toBe(200)
    const optionBody = await body<{ groups: { id: string; count: number }[] }>(options)
    expect(optionBody.groups.some((group) => group.id === 'finance')).toBe(true)

    const badConfirm = await call('/api/admin/reset', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ confirm: 'reset', groups: ['finance'] }),
    })
    expect(badConfirm.status).toBe(400)
    const noGroups = await call('/api/admin/reset', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ confirm: 'RESET', groups: [] }),
    })
    expect(noGroups.status).toBe(400)

    const reset = await call('/api/admin/reset', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ confirm: 'RESET', groups: ['finance'] }),
    })
    expect(reset.status).toBe(200)
    const entries = await body<{ entries: unknown[] }>(
      await call('/api/finance/manual-entries?preset=today', { token: owner }),
    )
    expect(entries.entries.length).toBe(0)
    // The menu items are not part of the finance choice, so they stay.
    const menu = await body<{ products: { id: string }[] }>(
      await call('/api/admin/menu', { token: owner }),
    )
    expect(menu.products.some((item) => item.id === productId)).toBe(true)
  }, 180_000)
})

describe('data reset options keep related rows safe', () => {
  let fixtureCounter = 0

  async function buildResetFixture() {
    const tag = ++fixtureCounter
    const productId = await newProduct(500, `منتج إعادة ${tag}`)
    expect(
      (
        await purchase(productId, {
          packagePriceMinor: 1_000,
          unitsPerPackage: 10,
          packages: 1,
        })
      ).status,
    ).toBe(201)

    const catalog = await body<{ types: { id: string }[]; tables: { id: string }[] }>(
      await call('/api/admin/catalog', { token: owner }),
    )
    const typeId = catalog.types[0]!.id
    const makeDevice = async (suffix: string) => {
      const created = await call('/api/admin/devices', {
        method: 'POST',
        token: owner,
        body: JSON.stringify({ typeId, label: `جهاز إعادة ${tag}-${suffix}` }),
      })
      expect(created.status).toBe(201)
      return (await body<{ device: { id: string } }>(created)).device.id
    }
    const sessionDevice = await makeDevice('جلسة')
    const bookingDevice = await makeDevice('حجز')
    const queueDevice = await makeDevice('دور')

    const program = {
      enabled: true,
      stampGoal: 8,
      stampTrigger: 'created',
      rewardKind: 'percent',
      rewardBp: 1000,
      rewardMinor: 0,
    }
    expect(
      (
        await call('/api/loyalty/settings', {
          method: 'PATCH',
          token: owner,
          body: JSON.stringify(program),
        })
      ).status,
    ).toBe(200)
    const cardRes = await call('/api/loyalty/customers', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ name: `زبون إعادة ${tag}` }),
    })
    expect(cardRes.status).toBe(201)
    const cardCode = (await body<{ customer: { cardCode: string } }>(cardRes)).customer.cardCode

    const couponCode = `RST${String(tag).padStart(4, '0')}`
    const coupon = await call('/api/coupons', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({
        code: couponCode,
        scope: 'all',
        discountType: 'percent',
        percent: 10,
        maxUses: null,
        minSubtotalMinor: 0,
        minQty: 0,
        minDevices: 0,
        stackable: false,
        validFrom: null,
        validTo: null,
        active: true,
        targets: [],
      }),
    })
    expect(coupon.status).toBe(201)

    // A closed session with devices, items, a coupon redemption, a payment,
    // a receipt and a loyalty ledger row.
    const started = await call('/api/sessions', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ deviceIds: [sessionDevice], loyaltyCode: cardCode }),
    })
    expect(started.status).toBe(201)
    const sessionId = (await body<{ session: { id: string } }>(started)).session.id
    expect(
      (
        await call(`/api/sessions/${sessionId}/items`, {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ productId, qty: 1 }),
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await call(`/api/sessions/${sessionId}/coupon`, {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ code: couponCode }),
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await call(`/api/sessions/${sessionId}/payments`, {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ amountMinor: 1_000, method: 'cash' }),
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await call(`/api/sessions/${sessionId}/close`, {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ mode: 'manual', minutes: 60 }),
        })
      ).status,
    ).toBe(200)

    // A counter order with items, a coupon redemption, a payment and a receipt.
    const orderId = await openOrder()
    expect((await addItem(orderId, productId, 1)).status).toBe(201)
    expect(
      (
        await call(`/api/orders/${orderId}/coupon`, {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ code: couponCode }),
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await call(`/api/orders/${orderId}/settle`, {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ method: 'cash' }),
        })
      ).status,
    ).toBe(200)

    // A booking with its device row and loyalty row, then a session linked to it.
    const bookingRes = await call('/api/bookings', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({
        customerName: `حجز إعادة ${tag}`,
        customerPhone: `09${String(10_000_000 + tag).slice(-8)}`,
        isPaid: false,
        deviceIds: [bookingDevice],
        source: 'phone',
        durationMinutes: 60,
        startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        expectedGuests: 2,
        guests: 2,
      }),
    })
    expect(bookingRes.status).toBe(201)
    const booking = (await body<{ booking: { id: string } }>(bookingRes)).booking
    expect(booking.id).toBeTruthy()
    expect(
      (
        await call('/api/sessions', {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ deviceIds: [bookingDevice], bookingId: booking.id }),
        })
      ).status,
    ).toBe(201)

    // A queue entry, then a session linked to it so the entry is seated.
    const queueRes = await call('/api/queue', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ name: `دور إعادة ${tag}`, partySize: 2 }),
    })
    expect(queueRes.status).toBe(201)
    const queueId = (await body<{ entry: { id: string } }>(queueRes)).entry.id
    expect(
      (
        await call('/api/sessions', {
          method: 'POST',
          token: owner,
          body: JSON.stringify({ deviceIds: [queueDevice], queueId }),
        })
      ).status,
    ).toBe(201)

    // Finance rows.
    expect(
      (
        await call('/api/finance/expenses', {
          method: 'POST',
          token: owner,
          body: JSON.stringify({
            title: `مصروف إعادة ${tag}`,
            amountMinor: 1_000,
            category: 'supplies',
            expenseDate: damascusDate(),
            paymentMethod: 'cash',
          }),
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await call('/api/finance/manual-entries', {
          method: 'POST',
          token: owner,
          body: JSON.stringify({
            entryDate: damascusDate(),
            description: `قيد إعادة ${tag}`,
            activity: 'cafe',
            paidMinor: 5_000,
            receivedMinor: 5_000,
          }),
        })
      ).status,
    ).toBe(201)

    return { productId, sessionId, orderId, bookingId: booking.id, queueId, couponCode, cardCode }
  }

  async function resetCounts() {
    const response = await call('/api/admin/reset', { token: owner })
    expect(response.status).toBe(200)
    const data = await body<{ groups: { id: string; count: number }[] }>(response)
    return Object.fromEntries(data.groups.map((group) => [group.id, group.count]))
  }

  async function resetGroups(groups: string[]) {
    const response = await call('/api/admin/reset', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ confirm: 'RESET', groups }),
    })
    expect(response.status).toBe(200)
    const data = await body<{ reset: boolean; groups: string[] }>(response)
    expect(data.reset).toBe(true)
    expect(data.groups).toEqual(groups)
  }

  for (const group of [
    'orders',
    'sessions',
    'bookings',
    'queue',
    'coupons',
    'loyalty',
    'inventory',
    'finance',
  ]) {
    test(`reset ${group} succeeds with related rows`, async () => {
      const fixture = await buildResetFixture()
      await resetGroups([group])
      const after = await resetCounts()
      expect(after[group]).toBe(0)

      if (group === 'orders') {
        // Closed session orders and the counter order are gone; visits stay.
        expect(after.sessions).toBeGreaterThan(0)
      }
      if (group === 'sessions') {
        expect(after.orders).toBeGreaterThan(0)
        expect(after.bookings).toBeGreaterThan(0)
        const board = await body<{ entries: { id: string }[] }>(
          await call('/api/queue', { token: owner }),
        )
        expect(board.entries.some((entry) => entry.id === fixture.queueId)).toBe(true)
      }
      if (group === 'bookings') {
        expect(after.sessions).toBeGreaterThan(0)
      }
      if (group === 'loyalty') {
        expect(after.sessions).toBeGreaterThan(0)
        expect(after.bookings).toBeGreaterThan(0)
      }
      if (group === 'inventory') {
        const { item } = await inventoryItem(fixture.productId)
        expect(item!.stockQty).toBe(0)
        expect(item!.avgCostMicros).toBe(0)
      }
      if (group === 'finance') {
        const entries = await body<{ entries: unknown[] }>(
          await call('/api/finance/manual-entries?preset=today', { token: owner }),
        )
        expect(entries.entries.length).toBe(0)
      }
    }, 180_000)
  }

  test('reset audit clears the log and keeps the reset entry', async () => {
    await buildResetFixture()
    expect((await resetCounts()).audit).toBeGreaterThan(0)
    await resetGroups(['audit'])
    expect((await resetCounts()).audit).toBe(1)
  }, 180_000)

  test('all reset options together clear every selected kind of data', async () => {
    const fixture = await buildResetFixture()
    const groups = [
      'orders',
      'sessions',
      'bookings',
      'queue',
      'coupons',
      'loyalty',
      'inventory',
      'finance',
      'audit',
    ]
    await resetGroups(groups)
    const after = await resetCounts()
    for (const group of groups) {
      expect(after[group]).toBe(group === 'audit' ? 1 : 0)
    }
    const { item } = await inventoryItem(fixture.productId)
    expect(item!.stockQty).toBe(0)
    const menu = await body<{ products: { id: string }[] }>(
      await call('/api/admin/menu', { token: owner }),
    )
    expect(menu.products.some((product) => product.id === fixture.productId)).toBe(true)
  }, 180_000)
})

