import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS, type Grant, type Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAccounting, type AccountingSeed } from '../../../../../../packages/factory-db/seed/accounting'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { SYSTEM_ACTOR_ID, testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { stockAsOf } from './as-of'
import { valueStockAsOf } from './valuation'

/**
 * Stock valuation at any date, value by hide area and order margin from estimate to actual on the local stack
 * (B-W2a-29; FIN-039, SCM-256, FIN-047) with the app's real routes: a throwaway PostgreSQL 17 database from the
 * migrations (the runtime login: row-level security is real), the factory-db seeds up to accounting:
 *
 *   stock   lining lot SEED-LOT-LIN-01: 120 m of opening stock on 2026-10-01 at the 3.10 standard (372.00); leather lot
 *           SEED-LOT-LEA-01: hides H1 53.2 ft² and H2 51.8 ft² received on 2026-11-12 at PO1's 4.20 (223.44 + 217.56),
 *           H1 issued to SEED-WO-0001 on 2026-11-16 at the lot's 4.20 (−223.44)
 *   WIP     SEED-WO-0001: the hide 223.44 + the sewing labour 96.50 = 319.94 (B-W2a-21's two entries)
 *   orders  SEED-SO-0001 (12 jackets at 420.00 = 5,040.00, cost at quote 300.50 each = 3,606.00, the quote's snapshot
 *           231.50 material + 69.00 labour per piece; no work order); SEED-SO-0002 (7 jackets at 400.00 = 2,800.00, no
 *           cost at quote; SEED-WO-0001 makes all 7, its estimate at release 2,037.78 = material 1,618.48 + labour
 *           419.30); SEED-SO-0003 (4 pieces, no cost at quote, SEED-WO-0003 released without a complete estimate)
 *
 * The costing method stays UNDECIDED (the accountant's): every figure says it depends on it. Every figure is made up and
 * worked out by hand below. Run with `node scripts/factory/run-pg-tests.mjs modules/costing`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seeded: AccountingSeed

const NS = 'costing-valuation'
const id = (key: string) => seedUuid(NS, key)
const tenant = id('tenant')
const companyA = id('company:A')
const companyB = id('company:B')
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `t-${run}-${++keys}`

const grain = (permissions: readonly string[], companies: Grant['companies'] = 'all', parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies, sites: 'all', parties })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants })
const fromTemplate = (name: string): SessionContext => {
  const role = templateOf(name)!
  return office([grain([...role.permissions, ...role.grains.map((g) => `money.${g}`)])])
}
const SESSIONS: Record<string, SessionContext> = {
  finance: fromTemplate('finance'),
  sales: fromTemplate('sales'),
  // B-CP-011 (the money wall): Sales holds no grain now; a role the Owner names to see prices and margins (Sales' permissions
  // with the price and margin grains, as the Sales template had them) reads the margin %, never a cost.
  pricedSales: office([grain([...templateOf('sales')!.permissions, 'money.price', 'money.margin'])]),
  warehouse: fromTemplate('warehouse'),
  planner: fromTemplate('planner'),
  production: office([grain(['workorders.view', 'inventory.issue', 'inventory.stock.view', 'costing.view', 'costing.ledger.manage'])]),
  companyB: office([grain(['inventory.stock.view', 'costing.view', 'money.cost', 'money.price', 'money.margin'], [companyB])]),
  otherParty: office([grain(['costing.view', 'money.cost', 'money.price', 'money.margin'], 'all', [newId()])]),
  // fix-pg-2 (B-PR-10): the stock view of one customer only: the report adds up every customer's stock.
  stockOneParty: office([grain(['inventory.stock.view'], 'all', [newId()])]),
  otherTenant: { audience: 'office', tenantId: newId(), actorId: newId(), grants: [grain(['inventory.stock.view', 'costing.view', 'money.cost'])] },
  // B-OM-021: a margin keeper of another customer only (the brand wall on the hand commands).
  otherPartyKeeper: office([grain(['costing.view', 'costing.ledger.manage', 'money.cost', 'money.price', 'money.margin'], 'all', [newId()])]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
// B-OM-021: + PUT (the target), with its idempotency key.
const call = (session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': key() } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, url: string, status: number): Promise<Json> {
  const response = await call(session, 'GET', url)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([name, item]) => [name, ...keysOf(item)]) : []
const VALUE = /^(value|unitCost|lotCost|valuePerM2|residue|balanceValue|unitPrice)$/
const COST = /cost/i
const AMOUNT = /^(quotedMargin|estimateMargin|actualMargin|marginChange|margin|marginLostSinceQuote)$/

beforeAll(async () => {
  db = await migratedDatabase('costing_valuation')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  await seedPrivacy({ db: database, namespace: NS })
  seeded = await seedAccounting({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

const lotOf = async (code: string) => (await admin<{ id: string; siteId: string; itemId: string }>('SELECT id, "siteId", "itemId" FROM "Lot" WHERE code = $1', [code]))[0]!
const orderOf = async (number: string) => (await admin<{ id: string }>('SELECT id FROM "SalesOrder" WHERE number = $1', [number]))[0]!.id
const wo = () => seeded.money.shipping.quality.production.workOrderId
const ledgerValue = async () => Number((await admin<{ n: string }>('SELECT COALESCE(SUM("valueAmount"), 0)::text AS n FROM "StockValuation" WHERE "companyId" = $1', [companyA]))[0]!.n)
const wipValue = async () => Number((await admin<{ n: string }>('SELECT COALESCE(SUM(amount), 0)::text AS n FROM "WorkOrderCostEntry" WHERE "companyId" = $1', [companyA]))[0]!.n)
const rowsBy = (answer: Json) => Object.fromEntries(answer.rows.map((row: Json) => [row.lot?.code ?? row.workOrder?.number ?? row.item.code, row]))
const marginRow = async (number: string, session = 'finance') => (await ok(session, 'GET', '/costing/margins')).rows.find((row: Json) => row.order.number === number)

describe('stock valuation at any date (FIN-039)', () => {
  it('values the stock as the ledgers hold it: leather, lining and the work in progress, adding up to the ledgers', async () => {
    const answer = await ok('finance', 'GET', `/costing/valuation?companyId=${companyA}`)
    const by = rowsBy(answer)
    expect(Object.keys(by)).toEqual(['SEED-LOT-LEA-01', 'SEED-LOT-LIN-01', 'SEED-WO-0001'])
    // H2 51.8 ft² at 4.20 = 217.56 (H1 came in and went out at 4.20); 4.812377472 m².
    expect(by['SEED-LOT-LEA-01']).toMatchObject({ category: 'LEATHER', quantity: '51.8000', uom: 'FT2', hides: 1, areaM2: '4.8124', value: 21_756, unitCost: '4.200000', currency: 'EUR', methods: ['LOT_COST', 'PURCHASE_PRICE'], valued: 'FULL', dependsOnMethod: true })
    expect(by['SEED-LOT-LIN-01']).toMatchObject({ category: 'MATERIALS', quantity: '120.0000', uom: 'M', hides: 0, areaM2: null, value: 37_200, unitCost: '3.100000', methods: ['STANDARD_COST'] })
    expect(by['SEED-WO-0001']).toMatchObject({ category: 'WIP', item: null, quantity: null, value: 31_994, workOrder: { number: 'SEED-WO-0001', status: 'IN_PROGRESS', done: false } })
    expect(by['SEED-WO-0001'].words).toMatch(/Work in progress: what SEED-WO-0001 took on.*\(2 entries\)/)
    expect(answer.categories.filter((row: Json) => row.rows > 0)).toEqual([
      { category: 'LEATHER', rows: 1, value: 21_756, currency: 'EUR' },
      { category: 'MATERIALS', rows: 1, value: 37_200, currency: 'EUR' },
      { category: 'WIP', rows: 1, value: 31_994, currency: 'EUR' },
    ])
    expect(answer).toMatchObject({ asOf: null, value: 90_950, currency: 'EUR', residue: 0, unvaluedMoves: 0, truncated: false })
    expect(answer.methods).toEqual([expect.objectContaining({ companyId: companyA, method: 'UNDECIDED', provisional: true })])
    expect(answer.words).toMatch(/stock ledger's.*never recomputed.*not chosen yet/)
    // Provable: the stock rows (and the residue) are the StockValuation ledger, the WIP the cost ledger, to the cent.
    expect(21_756 + 37_200 + answer.residue).toBe(await ledgerValue())
    expect(31_994).toBe(await wipValue())
  })

  it('values the stock at the end of any day (Europe/Rome): before the receipt, after it, before the issue', async () => {
    expect((await ok('finance', 'GET', '/costing/valuation?asOf=2026-09-30')).rows).toEqual([])
    const opening = await ok('finance', 'GET', '/costing/valuation?asOf=2026-10-01')
    expect(opening).toMatchObject({ asOf: '2026-10-01T21:59:59.999Z', asOfDay: '2026-10-01', value: 37_200 })
    expect(opening.rows.map((row: Json) => row.lot.code)).toEqual(['SEED-LOT-LIN-01'])
    const received = await ok('finance', 'GET', '/costing/valuation?asOf=2026-11-13')
    // Both hides on hand: 105 ft² × 4.20 = 441.00; no work in progress yet (its entries are of 16 and 17 November).
    expect(rowsBy(received)['SEED-LOT-LEA-01']).toMatchObject({ quantity: '105.0000', hides: 2, value: 44_100, methods: ['PURCHASE_PRICE'] })
    expect(received.rows.some((row: Json) => row.category === 'WIP')).toBe(false)
    expect(received.value).toBe(81_300)
    // The year-end pack's function gives the same figures without a request (the system's view of every site).
    const system = callerFor(database, { audience: 'system', tenantId: tenant, actorId: SYSTEM_ACTOR_ID, grants: [], requestId: newId() })
    const pack = await system.withClient(async (client) => valueStockAsOf(client, { siteIds: null, companyId: companyA }, await stockAsOf(client, '2026-11-13')))
    expect(pack.value).toBe(81_300)
    expect(pack.rows.map((row) => [row.lot?.code, row.value])).toEqual([['SEED-LOT-LEA-01', 44_100], ['SEED-LOT-LIN-01', 37_200]])
  })

  it('narrows by category, item and words; a company or a tenant out of scope sees nothing', async () => {
    expect((await ok('finance', 'GET', '/costing/valuation?category=LEATHER,WIP')).rows.map((row: Json) => row.category)).toEqual(['LEATHER', 'WIP'])
    expect((await ok('finance', 'GET', '/costing/valuation?q=lin')).rows.map((row: Json) => row.lot.code)).toEqual(['SEED-LOT-LIN-01'])
    expect((await ok('finance', 'GET', '/costing/valuation?q=wo-0001')).rows.map((row: Json) => row.workOrder.number)).toEqual(['SEED-WO-0001'])
    const leather = await lotOf('SEED-LOT-LEA-01')
    expect((await ok('finance', 'GET', `/costing/valuation?itemId=${leather.itemId}`)).rows.map((row: Json) => row.category)).toEqual(['LEATHER'])
    expect((await ok('companyB', 'GET', '/costing/valuation')).rows).toEqual([])
    expect((await ok('otherTenant', 'GET', '/costing/valuation')).rows).toEqual([])
  })

  it('N33: the filter bar narrows the rows and the totals; a value needs the cost grain; the choices are the sites, items and lots seen', async () => {
    const read = (f: string) => ok('finance', 'GET', `/costing/valuation?companyId=${companyA}&f=${encodeURIComponent(f)}`)
    const leather = await lotOf('SEED-LOT-LEA-01')
    expect(Object.keys(rowsBy(await read('category:LEATHER,WIP')))).toEqual(['SEED-LOT-LEA-01', 'SEED-WO-0001'])
    const lot = await read(`lot:${leather.id}`)
    expect(Object.keys(rowsBy(lot))).toEqual(['SEED-LOT-LEA-01'])
    expect(lot).toMatchObject({ value: 21_756 })
    expect(Object.keys(rowsBy(await read(`item:${leather.itemId};site:${leather.siteId}`)))).toEqual(['SEED-LOT-LEA-01'])
    expect(Object.keys(rowsBy(await read('value>=30000')))).toEqual(['SEED-LOT-LIN-01', 'SEED-WO-0001'])
    expect((await read(`site:${newId()}`)).rows).toEqual([])
    expect((await call('warehouse', 'GET', `/costing/valuation?f=${encodeURIComponent('value>=30000')}`)).statusCode).toBe(403)
    expect((await ok('finance', 'GET', '/list-filters/finance.reports/lot?q=SEED-LOT-LEA-01')).choices.map((choice: Json) => choice.value)).toEqual([leather.id])
    expect((await call('sales', 'GET', '/list-filters/finance.reports/lot')).statusCode).toBe(403)
  })

  it('shows the warehouse and the planner the quantities, never a value; sales (no stock view) is refused', async () => {
    for (const session of ['warehouse', 'planner']) {
      const answer = await ok(session, 'GET', '/costing/valuation')
      expect(answer.rows.map((row: Json) => row.quantity)).toEqual(['51.8000', '120.0000', null])
      expect(keysOf(answer).filter((name) => VALUE.test(name))).toEqual([])
    }
    await refused('sales', '/costing/valuation', 403)
    // fix-pg-2 (B-PR-10): the stock view limited to one customer is refused in words that name none, for every report — the layers
    // too: an issue's move names its work order.
    const lot = await lotOf('SEED-LOT-LEA-01')
    for (const url of ['/costing/valuation', '/costing/valuation/leather', `/costing/valuation/layers?siteId=${lot.siteId}&itemId=${lot.itemId}&lotId=${lot.id}`]) {
      expect((await refused('stockOneParty', url, 403)).message, url).toBe(EVERY_PARTY_WORDS.en)
    }
  })
})

describe('how a lot is valued (the pop-up)', () => {
  it('lists the cost layers up to the date: each receipt at its order price, the issue at the lot cost', async () => {
    const lot = await lotOf('SEED-LOT-LEA-01')
    const url = `/costing/valuation/layers?siteId=${lot.siteId}&itemId=${lot.itemId}&lotId=${lot.id}`
    const answer = await ok('finance', 'GET', url)
    expect(answer.layers.map((layer: Json) => [layer.reason, layer.hide.code, layer.quantity, layer.method, layer.unitCost, layer.value, layer.balanceQuantity, layer.balanceValue])).toEqual([
      ['RECEIPT', expect.stringMatching(/^SEED-HIDE-000[12]$/), expect.any(String), 'PURCHASE_PRICE', '4.200000', expect.any(Number), expect.any(String), expect.any(Number)],
      ['RECEIPT', expect.stringMatching(/^SEED-HIDE-000[12]$/), expect.any(String), 'PURCHASE_PRICE', '4.200000', expect.any(Number), '105.0000', 44_100],
      ['ISSUE', 'SEED-HIDE-0001', '-53.2000', 'LOT_COST', '4.200000', -22_344, '51.8000', 21_756],
    ])
    expect(answer.layers[0]).toMatchObject({ receipt: { number: 'SEED-GR-0001' }, purchaseOrder: { number: 'SEED-PO-0001', unitPrice: '4.200000', uom: 'FT2', currency: 'EUR' } })
    expect(answer).toMatchObject({ quantity: '51.8000', value: 21_756, unitCost: '4.200000', lotCost: '4.200000', opening: { quantity: '0.0000', value: 0 }, complete: true, dependsOnMethod: true, lot: { code: 'SEED-LOT-LEA-01', qualityStatus: 'RELEASED' } })
    expect(answer.words).toMatch(/purchase order's price.*lot's average cost/)
    // The latest move only: the balance before it is the database's sum (105 ft², 441.00).
    const last = await ok('finance', 'GET', `${url}&limit=1`)
    expect(last).toMatchObject({ opening: { quantity: '105.0000', value: 44_100 }, complete: false, quantity: '51.8000', value: 21_756 })
    expect((await ok('finance', 'GET', `${url}&asOf=2026-11-13`)).layers.map((layer: Json) => layer.reason)).toEqual(['RECEIPT', 'RECEIPT'])
    const blind = await ok('warehouse', 'GET', url)
    expect(blind.layers).toHaveLength(3)
    expect(keysOf(blind).filter((name) => VALUE.test(name))).toEqual([])
    await refused('companyB', url, 403)
    await refused('finance', `/costing/valuation/layers?siteId=${lot.siteId}&itemId=${newId()}`, 404)
  })
})

describe('leather valued by area (SCM-256)', () => {
  it('gives the area on hand per article and colour with its value per m², lot by lot', async () => {
    const answer = await ok('finance', 'GET', '/costing/valuation/leather')
    // 51.8 ft² = 4.812377472 m²; 217.56 ÷ 4.812377472 = 45.208424 per m² (4.20 per ft²).
    expect(answer.rows).toEqual([
      expect.objectContaining({ item: expect.objectContaining({ code: 'SEED-LEA-100', baseUom: 'FT2' }), colour: expect.objectContaining({ code: 'BLK' }), hides: 1, quantity: '51.8000', areaM2: '4.8124', value: 21_756, valuePerM2: '45.208424', unitCost: '4.200000', valued: 'FULL', dependsOnMethod: true }),
    ])
    expect(answer.rows[0].lots).toEqual([expect.objectContaining({ lot: expect.objectContaining({ code: 'SEED-LOT-LEA-01' }), hides: 1, areaM2: '4.8124', value: 21_756, valuePerM2: '45.208424' })])
    expect(answer).toMatchObject({ hides: 1, areaM2: '4.8124', value: 21_756, valuePerM2: '45.208424', currency: 'EUR', notArea: 0 })
    expect(await ok('finance', 'GET', '/costing/valuation/leather?asOf=2026-11-13')).toMatchObject({ hides: 2, areaM2: '9.7548', value: 44_100, valuePerM2: '45.208424' })
    const blind = await ok('warehouse', 'GET', '/costing/valuation/leather')
    expect(blind).toMatchObject({ hides: 1, areaM2: '4.8124' })
    expect(keysOf(blind).filter((name) => VALUE.test(name))).toEqual([])
  })
})

describe('order margin from estimate to actual (FIN-047)', () => {
  it('lists each order quoted, estimated now and so far, with the tiles and the groups', async () => {
    const answer = await ok('finance', 'GET', '/costing/margins')
    expect(answer.rows.map((row: Json) => row.order.number)).toEqual(['SEED-SO-0003', 'SEED-SO-0001', 'SEED-SO-0002'])
    const [so3, so1, so2] = answer.rows
    // SO-0001: no work order: the estimate is the quoted cost; nothing spent yet, so no actual margin.
    expect(so1).toMatchObject({ quotedValue: 504_000, value: 504_000, quotedCost: 360_600, quotedMargin: 143_400, quotedMarginPct: '28.4524', estimateCost: 360_600, estimateMargin: 143_400, marginChange: 0, actualCost: 0, actualMargin: null, actualMarginPct: null, workOrders: 0, started: false, final: false, belowFloor: false, method: 'UNDECIDED', provisional: true })
    // SO-0002: no cost at quote; SEED-WO-0001 makes all 7 at its estimate at release 2,037.78; 319.94 spent so far.
    // B-OM-007 (order money tab M6-B3): its shipment SH-0001's freight, 18.50, counts now and so far (before: left out).
    expect(so2).toMatchObject({ quotedCost: null, quotedMargin: null, estimateCost: 205_628, estimateMargin: 74_372, estimateMarginPct: '26.5614', actualCost: 33_844, actualMargin: 246_156, actualMarginPct: '87.9129', marginChange: null, workOrders: 1, started: true, final: false })
    expect(so3).toMatchObject({ quotedCost: null, estimateCost: null, workOrders: 1, started: false })
    // (5,040.00 − 3,606.00 + 2,800.00 − 2,037.78 − 18.50 of freight, B-OM-007) ÷ 7,840.00.
    // B-W2b-416: no order is below its floor (SO-0001 28.5 %, SO-0002 26.6 %; SO-0003's margin is not known).
    expect(answer.tiles).toEqual({ averageMarginPct: '27.777', belowFloor: 0, marginLostSinceQuote: 0, orders: 3, unknown: 1, currency: 'EUR', words: null })
    expect(answer.byCustomer).toEqual([expect.objectContaining({ orders: 3, value: 952_000, estimateCost: null, marginPct: '27.777' })])
    expect(answer.byStyle.map((row: Json) => [row.style.code, row.value, row.estimateCost, row.marginPct])).toEqual([
      ['SEED-JKT-01', 504_000, 360_600, '28.4524'],
      ['SEED-JKT-02', 280_000, 203_778, '27.2221'],
      ['SEED-JKT-03', 168_000, null, null],
    ])
  })

  it('filters by words, status, period and style; a customer or a company out of scope sees nothing', async () => {
    expect((await ok('finance', 'GET', '/costing/margins?q=so-0001')).rows.map((row: Json) => row.order.number)).toEqual(['SEED-SO-0001'])
    expect((await ok('finance', 'GET', '/costing/margins?status=CANCELLED')).rows).toEqual([])
    expect((await ok('finance', 'GET', '/costing/margins?from=2026-11-01')).rows.map((row: Json) => row.order.number)).toEqual(['SEED-SO-0003', 'SEED-SO-0002'])
    const style = (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE code = 'SEED-JKT-02'`))[0]!.id
    expect((await ok('finance', 'GET', `/costing/margins?styleId=${style}`)).rows.map((row: Json) => row.order.number)).toEqual(['SEED-SO-0002'])
    const page = await ok('finance', 'GET', '/costing/margins?limit=2')
    expect(page.rows).toHaveLength(2)
    expect((await ok('finance', 'GET', `/costing/margins?limit=2&cursor=${page.nextCursor}`)).rows.map((row: Json) => row.order.number)).toEqual(['SEED-SO-0002'])
    for (const session of ['otherParty', 'companyB']) {
      expect((await ok(session, 'GET', '/costing/margins')).rows).toEqual([])
      await refused(session, `/costing/margins/orders/${await orderOf('SEED-SO-0001')}`, 404)
    }
    await refused('warehouse', '/costing/margins', 403)
  })

  it("shows a role named to see margins the margin %, never a cost or a margin amount (Owner answer S2); sales (B-CP-011) neither the value nor the margin %", async () => {
    const answer = await ok('pricedSales', 'GET', '/costing/margins')
    const so1 = answer.rows.find((row: Json) => row.order.number === 'SEED-SO-0001')
    expect(so1).toMatchObject({ quotedValue: 504_000, quotedMarginPct: '28.4524', estimateMarginPct: '28.4524' })
    expect(keysOf(answer).filter((name) => COST.test(name) || AMOUNT.test(name))).toEqual([])
    expect(answer.tiles.averageMarginPct).toBe('27.777') // B-OM-007: SO-0002's freight counted
    const detail = await ok('pricedSales', 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0002')}`)
    expect(detail.waterfall).toBeNull()
    expect(keysOf(detail).filter((name) => COST.test(name) || AMOUNT.test(name))).toEqual([])
    expect(detail.estimate.marginPct).toBe('26.5614')
    // owr-s4-29 (D2, the money wall on the two new fields): the price grain reads one piece's price, never one piece's cost.
    for (const line of detail.lines as Json[]) {
      expect(line).toHaveProperty('unitValue')
      expect(line).not.toHaveProperty('unitEstimateCost')
    }
    // B-CP-011 (the money wall): Sales holds no grain: the same rows without the value, the margin % or a cost.
    const blind = await ok('sales', 'GET', '/costing/margins')
    const blindSo1 = (blind.rows as Json[]).find((row) => row.order.number === 'SEED-SO-0001')!
    expect(blindSo1).toBeDefined()
    for (const name of ['quotedValue', 'quotedMarginPct', 'estimateMarginPct']) expect(blindSo1).not.toHaveProperty(name)
    expect(keysOf(blind).filter((name) => COST.test(name) || AMOUNT.test(name) || /MarginPct$/.test(name))).toEqual([])
    // owr-s4-29 (D2): neither new field for a person without prices — the order's detail read, if it is answered at all.
    const blindDetail = await call('sales', 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0002')}`)
    if (blindDetail.statusCode === 200) expect(keysOf(blindDetail.json()).filter((name) => name === 'unitValue' || name === 'unitEstimateCost')).toEqual([])
    else expect([403, 404]).toContain(blindDetail.statusCode)
  })

  it('explains one order: the parts at each stage, its lines and the work orders behind them', async () => {
    const so1 = await ok('finance', 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0001')}`)
    // The quote's mix per piece: 231.50 material, 69.00 labour → 2,778.00 + 828.00.
    expect(so1.quoted).toEqual({ value: 504_000, cost: 360_600, parts: { material: 277_800, labour: 82_800, subcontract: 0, overhead: 0, adjustment: 0 }, margin: 143_400, marginPct: '28.4524' })
    expect(so1.estimate.parts).toEqual(so1.quoted.parts)
    expect(so1.waterfall.every((step: Json) => step.amount === 0)).toBe(true)
    expect(so1.lines.map((line: Json) => [line.seq, line.quantity, line.inWorkOrders, line.quotedCost, line.estimateCost])).toEqual([[10, 8, 0, 240_400, 240_400], [20, 4, 0, 120_200, 120_200]])
    // owr-s4-29 (D2; design rec.js:687): one piece's price and cost now — the line's figure over its pieces still to deliver.
    for (const line of so1.lines as Json[]) {
      const pieces = line.quantity - line.closedShort
      expect([line.unitValue, line.unitEstimateCost], `line ${line.seq}`).toEqual([Math.round(line.value / pieces), Math.round(line.estimateCost / pieces)])
    }
    expect((so1.lines as Json[]).map((line) => line.unitEstimateCost)).toEqual([30_050, 30_050])
    expect(so1.workOrderShares).toEqual([])
    expect(so1.words).toMatch(/not chosen yet.*No work order makes the order yet/)
    expect(so1.freight).toEqual({ cost: null, words: expect.stringMatching(/No freight cost/) })

    const so2 = await ok('finance', 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0002')}`)
    expect(so2.estimate.parts).toEqual({ material: 161_848, labour: 41_930, subcontract: 0, overhead: 0, adjustment: 0 })
    expect(so2.actual.parts).toEqual({ material: 22_344, labour: 9_650, subcontract: 0, overhead: 0, adjustment: 0 })
    // The work order's 7 garments: 4 BLK, 3 RED; its cost shared by garments, to the cent.
    expect(so2.lines.map((line: Json) => [line.seq, line.inWorkOrders, line.estimateCost, line.actualCost])).toEqual([[10, 4, 116_445, 18_282], [20, 3, 87_333, 13_712]])
    expect(so2.workOrderShares).toEqual([expect.objectContaining({ workOrder: expect.objectContaining({ number: 'SEED-WO-0001', status: 'IN_PROGRESS' }), pieces: 7, ofPieces: 7, done: false, plan: 'ESTIMATE', estimateCost: 203_778, actualCost: 31_994, method: 'UNDECIDED', provisional: true })])
    expect(so2.leather).toEqual({ quoted: null, actual: 22_344 })
    expect(so2.waterfall).toBeNull()
    expect(so2.words).toMatch(/The order is open.*larger of its plan/)
  })

  it('follows the order as it changes: a cost typed at quote, a line closed short, the frozen standards, material issued', async () => {
    // The office typed SO-0002's cost at quote: 280.00 a jacket (no cost sheet, so all of it material).
    await admin(`UPDATE "SalesOrderLine" SET "unitCost" = 280, "costAmount" = quantity * 28000 WHERE "orderId" = $1`, [await orderOf('SEED-SO-0002')])
    // One RED jacket of SO-0001 closed short: 4,620.00 left to deliver; 11 pieces at the quoted 300.50.
    await admin(`UPDATE "SalesOrderLine" SET "closedShortQuantity" = 1, "closedShortAt" = now(), "closedShortById" = $2, "closeShortReason" = 'The customer took three.' WHERE "orderId" = $1 AND seq = 20`, [await orderOf('SEED-SO-0001'), newId()])

    const so1 = await ok('finance', 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0001')}`)
    expect(so1).toMatchObject({ quotedValue: 504_000, value: 462_000, estimateCost: 330_550, estimateMargin: 131_450, estimateMarginPct: '28.4524', marginChange: -11_950 })
    expect(so1.waterfall).toEqual([
      { reason: 'PRICE', amount: -42_000 },
      { reason: 'MATERIAL', amount: 23_150 },
      { reason: 'LABOUR', amount: 6_900 },
      { reason: 'SUBCONTRACT', amount: 0 },
      { reason: 'OVERHEAD', amount: 0 },
      { reason: 'ADJUSTMENT', amount: 0 },
    ])
    expect(so1.quoted.margin + so1.waterfall.reduce((sum: number, step: Json) => sum + step.amount, 0)).toBe(so1.estimate.margin)
    expect(so1.words).toMatch(/1 piece\(s\) were closed short/)

    const so2 = await ok('finance', 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0002')}`)
    // Quoted 2,800.00 − 1,960.00 = 840.00 (30 %); now 743.72: the material came in 341.52 under, the labour 419.30 over it, and
    // B-OM-007 (order money tab M6-B3): the 18.50 of freight of its shipment counted (the quote had none) — its own last step.
    expect(so2).toMatchObject({ quotedCost: 196_000, quotedMargin: 84_000, quotedMarginPct: '30', marginChange: -9_628 })
    expect(so2.waterfall).toEqual([
      { reason: 'PRICE', amount: 0 },
      { reason: 'MATERIAL', amount: 34_152 },
      { reason: 'LABOUR', amount: -41_930 },
      { reason: 'SUBCONTRACT', amount: 0 },
      { reason: 'OVERHEAD', amount: 0 },
      { reason: 'ADJUSTMENT', amount: 0 },
      { reason: 'FREIGHT', amount: -1_850 },
    ])
    expect(so2.quoted.margin + so2.waterfall.reduce((sum: number, step: Json) => sum + step.amount, 0)).toBe(so2.estimate.margin)
    expect(so2.estimate).toMatchObject({ cost: 205_628, freight: 1_850 })
    expect(so2.freight).toMatchObject({ cost: 1_850, words: expect.stringMatching(/Freight counted now and so far/) })
    expect((await ok('finance', 'GET', '/costing/margins')).tiles).toMatchObject({ averageMarginPct: '27.7388', marginLostSinceQuote: 21_578, unknown: 1 })

    // The six jackets' standards frozen from the cost sheet: the work order is now planned on them (2,037.78 again).
    const skus = await admin<{ id: string }>(`SELECT v.id FROM "Variant" v JOIN "Style" s ON s.id = v."styleId" WHERE s.code = 'SEED-JKT-02' ORDER BY v.sku`)
    const prepared = await ok('finance', 'POST', '/costing/standards/prepare', { companyId: companyA, validFrom: '2026-10-01', items: skus.map((sku) => ({ variantId: sku.id })) })
    for (const standard of prepared.prepared) await ok('finance', 'POST', `/costing/standards/${standard.id}/freeze`, { version: standard.version })
    const planned = await ok('finance', 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0002')}`)
    expect(planned.workOrderShares[0]).toMatchObject({ plan: 'STANDARD', estimateCost: 203_778 })

    // 2 m of lining issued to SEED-WO-0001 at the lot's 3.10: the stock leaves at 6.20, the work order takes it on.
    const before = await ok('finance', 'GET', `/costing/valuation?companyId=${companyA}`)
    const lining = await lotOf('SEED-LOT-LIN-01')
    await ok('production', 'POST', `/inventory/picking/work-orders/${wo()}/issue`, { lotId: lining.id, quantity: '2' }, 201)
    await ok('production', 'POST', `/costing/work-orders/${wo()}/post`, undefined, 201)
    const after = await ok('finance', 'GET', `/costing/valuation?companyId=${companyA}`)
    expect(rowsBy(after)['SEED-LOT-LIN-01']).toMatchObject({ quantity: '118.0000', value: 36_580 })
    expect(rowsBy(after)['SEED-WO-0001']).toMatchObject({ value: 32_614 })
    // Value moves from stock to WIP, none is made or lost: the total stays 909.50, and each ledger still agrees.
    expect(after.value).toBe(before.value)
    expect(21_756 + 36_580).toBe(await ledgerValue())
    expect(32_614).toBe(await wipValue())
    // The order's actual follows (the estimate does not: 229.64 of material is still under the plan's 1,618.48).
    // B-OM-007: the order's actual and estimate count its 18.50 of freight.
    expect(await marginRow('SEED-SO-0002')).toMatchObject({ actualCost: 34_464, actualMarginPct: '87.6914', estimateCost: 205_628 })
  })

  // ── B-OM-007 (order money tab M6-B3, B4, B8): freight in another currency is left out, in words; what the quoted cost was based on ──
  it('B-OM-007: a freight cost in another currency is left out and said; freight is a cost only for the cost grain', async () => {
    const order = await orderOf('SEED-SO-0002')
    await admin(`UPDATE "Shipment" SET "freightCostCurrency" = 'USD' WHERE "salesOrderId" = $1 AND "freightCost" IS NOT NULL`, [order])
    try {
      const so2 = await ok('finance', 'GET', `/costing/margins/orders/${order}`)
      expect(so2.freight).toEqual({ cost: null, words: expect.stringMatching(/No freight cost is recorded.*Freight in USD is left out: the order is in EUR/) })
      // The estimate is the work's cost again (as before freight counted).
      expect(so2.estimate).toMatchObject({ cost: 203_778, freight: 0 })
      expect(so2.waterfall.some((step: Json) => step.reason === 'FREIGHT')).toBe(false)
      // A role that reads margin % but no cost: no freight figure.
      const priced = await ok('pricedSales', 'GET', `/costing/margins/orders/${order}`)
      expect(priced.freight).not.toHaveProperty('cost')
      expect(priced.estimate).not.toHaveProperty('freight')
      // The quote of SO-0002 was costed by no cost sheet: nothing to base it on.
      expect(so2).toHaveProperty('basedOn')
    } finally {
      await admin(`UPDATE "Shipment" SET "freightCostCurrency" = 'EUR' WHERE "salesOrderId" = $1 AND "freightCost" IS NOT NULL`, [order])
    }
  })
})

// ── B-OM-021 (order money tab; lead L2, L4; 13-backend §5): hand cost lines (added only) and the order's target margin ──
describe('B-OM-021: an order’s margin set by hand — a cost line added and removed, the target', () => {
  const marginOf = async (session = 'finance') => ok(session, 'GET', `/costing/margins/orders/${await orderOf('SEED-SO-0002')}`)
  const linesUrl = async () => `/costing/margins/orders/${await orderOf('SEED-SO-0002')}/cost-lines`
  const changed = async () => admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'order_margin.changed' AND subject = $1 ORDER BY "occurredAt", id`, [await orderOf('SEED-SO-0002')])
  let lineId: string

  it('a commission added by hand lowers the margin now and so far, beside the computed cost; its own last waterfall step', async () => {
    const before = await marginOf()
    expect(before.handLines).toEqual([])
    expect(before.estimate.handCost).toBe(0)
    const events = (await changed()).length
    const after = await ok('finance', 'POST', await linesUrl(), { kind: 'COMMISSION', amount: 30_000, reason: 'Agent commission, made-up 300.00.' })
    expect(after.handLines).toEqual([{ id: expect.any(String), kind: 'COMMISSION', amount: 30_000, currency: 'EUR', reason: 'Agent commission, made-up 300.00.', by: null, at: expect.any(String) }])
    lineId = after.handLines[0].id
    expect(after.estimate).toMatchObject({ cost: before.estimate.cost + 30_000, handCost: 30_000, margin: before.estimate.margin - 30_000 })
    expect(after.actual).toMatchObject({ cost: before.actual.cost + 30_000, handCost: 30_000 })
    expect(after.estimateCost).toBe(before.estimateCost + 30_000)
    expect(after.waterfall.at(-1)).toEqual({ reason: 'BY_HAND', amount: -30_000 })
    expect(after.quoted.margin + after.waterfall.reduce((sum: number, step: Json) => sum + step.amount, 0)).toBe(after.estimate.margin)
    // The list counts it too (one rule): the row, the tiles.
    expect(await marginRow('SEED-SO-0002')).toMatchObject({ estimateCost: before.estimateCost + 30_000 })
    expect(await admin(`SELECT kind::text, amount, currency, "removedAt" FROM "OrderCostLine" WHERE id = $1`, [lineId])).toEqual([{ kind: 'COMMISSION', amount: 30_000, currency: 'EUR', removedAt: null }])
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordType" = 'OrderCostLine' AND "recordId" = $1`, [lineId])).toEqual([{ action: 'costing.orderCostLine' }])
    expect(await changed()).toHaveLength(events + 1)
    expect((await changed()).at(-1)!.payload).toEqual({ orderId: await orderOf('SEED-SO-0002'), partyId: expect.any(String) })
  })

  it('removed with a reason: the margin is back to the computed one; removed once', async () => {
    const after = await ok('finance', 'POST', `${await linesUrl()}/${lineId}/remove`, { reason: 'The agent waived it.' })
    expect(after.handLines).toEqual([])
    expect(after.estimate.handCost).toBe(0)
    expect(after.waterfall.some((step: Json) => step.reason === 'BY_HAND')).toBe(false)
    const again = await call('finance', 'POST', `${await linesUrl()}/${lineId}/remove`, { reason: 'Again.' })
    expect(again.statusCode, again.body).toBe(409)
    expect(again.json().error.issues).toMatchObject([{ path: 'handMargin/REMOVED_ALREADY', message: 'This cost line is removed already.' }])
    expect(await admin(`SELECT "removeReason" FROM "OrderCostLine" WHERE id = $1`, [lineId])).toEqual([{ removeReason: 'The agent waived it.' }])
  })

  it('the target: the flag is judged on it, else the floor; cleared, the floor again; the same target twice writes nothing', async () => {
    const before = await marginOf()
    // Now 26.5614 % (the freight counted, B-OM-007): below a 30 % target, above a 20 % one.
    expect(before).toMatchObject({ targetPct: null, target: null })
    const url = `/costing/margins/orders/${await orderOf('SEED-SO-0002')}/target`
    const above = await ok('finance', 'PUT', url, { targetPct: '30', reason: 'This customer is held to 30 %.' })
    expect(above).toMatchObject({ targetPct: '30', belowFloor: true, target: { pct: '30', by: null, reason: 'This customer is held to 30 %.' } })
    expect(above.target.at).toEqual(expect.any(String))
    expect(await marginRow('SEED-SO-0002')).toMatchObject({ targetPct: '30', belowFloor: true })
    const rows = (await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND action = 'orders.marginTarget'`))[0]!
    await ok('finance', 'PUT', url, { targetPct: '30', reason: 'The same again.' })
    expect((await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND action = 'orders.marginTarget'`))[0]).toEqual(rows)
    expect(await ok('finance', 'PUT', url, { targetPct: '20', reason: 'A lower target agreed.' })).toMatchObject({ targetPct: '20', belowFloor: false })
    const cleared = await ok('finance', 'PUT', url, { targetPct: null, reason: 'Back to the floor.' })
    expect(cleared).toMatchObject({ targetPct: null, target: null, belowFloor: before.belowFloor })
    const out = await call('finance', 'PUT', url, { targetPct: '100', reason: 'Out of range.' })
    expect(out.statusCode, out.body).toBe(400)
  })

  it('the money wall: Sales never reads them; a role reading margins sees the target, never a hand cost; no writer without the right or the cost', async () => {
    const url = `/costing/margins/orders/${await orderOf('SEED-SO-0002')}/target`
    await ok('finance', 'PUT', url, { targetPct: '25', reason: 'For the walls.' })
    await ok('finance', 'POST', await linesUrl(), { kind: 'BANK_CHARGES', amount: 1_500, reason: 'Made-up bank fee.' })
    const blind = await marginOf('sales')
    for (const name of ['handLines', 'target', 'targetPct']) expect(blind).not.toHaveProperty(name)
    expect(blind.estimate ?? {}).not.toHaveProperty('handCost')
    const priced = await marginOf('pricedSales')
    expect(priced).toMatchObject({ targetPct: '25', target: { pct: '25' } })
    expect(priced).not.toHaveProperty('handLines')
    expect(priced.estimate).not.toHaveProperty('handCost')
    for (const session of ['sales', 'pricedSales', 'production', 'warehouse']) {
      const response = await call(session, 'POST', await linesUrl(), { kind: 'OTHER', amount: 100, reason: 'Not mine to add.' })
      expect(response.statusCode, `${session} ${response.body}`).toBe(403)
      expect((await call(session, 'PUT', url, { targetPct: '10', reason: 'Not mine to set.' })).statusCode, session).toBe(403)
    }
    expect((await marginOf()).handLines.map((line: Json) => line.kind)).toEqual(['BANK_CHARGES'])
  })

  it('the brand wall: a margin keeper of another customer gets the order as an unknown one, on every hand command', async () => {
    const order = await orderOf('SEED-SO-0002')
    const unknown = newId()
    for (const [method, suffix, body] of [
      ['POST', 'cost-lines', { kind: 'OTHER', amount: 100, reason: 'Not my customer.' }],
      ['POST', `cost-lines/${newId()}/remove`, { reason: 'Not my customer.' }],
      ['PUT', 'target', { targetPct: '10', reason: 'Not my customer.' }],
    ] as const) {
      const theirs = await call('otherPartyKeeper', method, `/costing/margins/orders/${order}/${suffix}`, body)
      const none = await call('otherPartyKeeper', method, `/costing/margins/orders/${unknown}/${suffix}`, body)
      expect(theirs.statusCode, theirs.body).toBe(404)
      expect(none.statusCode, none.body).toBe(404)
      expect(theirs.json().error.message).toBe(none.json().error.message)
    }
  })
})
// ── end B-OM-021 ──
