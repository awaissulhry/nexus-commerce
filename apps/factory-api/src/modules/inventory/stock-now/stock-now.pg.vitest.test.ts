import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { callerFor } from '../../../core/command'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { finishedPlaces } from '../finished/post'
import { heldAtPlaces } from '../transfers/transfers'
// This file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * The page Stock on the local stack: a throwaway PostgreSQL 17 database from the migrations (row-level security and the guards of the stock
 * are real), the seeds up to production and the app's real routes. SEED-WO-0001 makes SEED-SO-0002 (seven jackets, 4 Dec): besides its leather
 * and lining it is given a made-up zip here, counted without lots, 21 of them. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/inventory/stock-now`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'stock-now'
const idOf = (key: string) => seedUuid(NS, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  brand: idOf('party:P1'),
  supplier: idOf('party:P2'),
  leather: idOf('product:item:leather'),
  leatherBLK: idOf('product:item-colour:leather:BLK'),
  lining: idOf('product:item:lining'),
  liningGRY: idOf('product:item-colour:lining:GRY'),
  hide2: idOf('inventory:hide:H2'),
  bin: idOf('inventory:location:A1-STORE-01'),
  store: idOf('inventory:location:A1-STORE'),
  hold: idOf('inventory:location:A1-QUA'),
  workOrder: idOf('production:work-order:WO-0001'),
  device: idOf('device:A1:cutting'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
}
const ZIP = newId()
const RACK = newId()

const WAREHOUSE: Permission[] = ['home.view', 'inventory.stock.view', 'inventory.issue', 'inventory.issue.over', 'inventory.transfer', 'inventory.adjust', 'inventory.scrap', 'inventory.reverse', 'inventory.counts.view', 'inventory.counts.manage', 'inventory.counts.approve', 'inventory.locations.view', 'inventory.locations.manage', 'workorders.view', 'shipping.view']
const grantOf = (permissions: readonly Permission[], parties: Grant['parties'] = 'all', sites: Grant['sites'] = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites, parties })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const floor = (actorId: string): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId, siteId: A.siteA1, deviceId: A.device, grants: [{ permissions: ['floor.work', 'inventory.issue', 'inventory.transfer', 'inventory.locations.view'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office([grantOf(WAREHOUSE)]),
  /** A second person of the warehouse. */
  second: office([grantOf(WAREHOUSE)]),
  /** Sees costs: still no price in these answers. */
  owner: office([{ ...grantOf([...WAREHOUSE, 'money.cost', 'money.price', 'quality.lots.release'] as Permission[]) }]),
  viewer: office([grantOf(['inventory.stock.view'])]),
  /** Gives and moves, but may not take back later, nor give more than the order needs. */
  helper: office([grantOf(['inventory.stock.view', 'inventory.issue', 'inventory.transfer'])]),
  /** Takes goods in. */
  receiver: office([grantOf([...WAREHOUSE, 'inventory.receive', 'inventory.reserve'] as Permission[])]),
  asker: office([grantOf(['purchasing.requests.ask', 'inventory.stock.view'])]),
  counter: office([grantOf(['inventory.stock.view', 'inventory.counts.view', 'inventory.counts.manage'])]),
  quality: office([grantOf(['home.view', 'inventory.stock.view', 'inventory.transfer', 'quality.lots.release'])]),
  /** Kept to a party that is not the order's customer. */
  otherBrand: office([grantOf(WAREHOUSE, [A.supplier])]),
  otherSite: office([grantOf(WAREHOUSE, 'all', [A.siteB1])]),
  /** Reaches both companies and works in the first one now (the company in the page's address). */
  inA: { ...office([grantOf(WAREHOUSE)]), companyId: A.companyA } as SessionContext,
  floor: floor(A.operator),
  floorLead: floor(A.lead),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
/** Past the triggers: only to put a lot back where no page can. */
async function past(sql: string, values: unknown[]): Promise<void> {
  await db.admin.query('BEGIN')
  await db.admin.query('SET LOCAL session_replication_role = replica')
  await db.admin.query(sql, values)
  await db.admin.query('COMMIT')
}
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: Method, url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': `now-${run}-${++keys}` }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = method === 'POST' ? 201 : 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<{ paths: string[]; facts: Record<string, string>; error: Json }> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  const { error } = response.json() as Json
  const issues = (error.issues ?? []) as { path: string; message: string }[]
  return { paths: issues.map((issue) => issue.path), facts: Object.fromEntries(issues.filter((issue) => issue.path.startsWith('facts/')).map((issue) => [issue.path.slice(6), issue.message])), error }
}
const adjust = (locationId: string, quantity: string, over: Json = {}) => ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: ZIP, locationId, direction: 'IN', quantity, note: 'Made-up stock.', ...over })
const list = async (q = '', session = 'warehouse') => ok(session, 'GET', `/inventory/now?siteId=${A.siteA1}${q ? `&q=${encodeURIComponent(q)}` : ''}`)
const rowOf = (answer: Json, itemId: string, colourId: string | null, hold: string | null = null): Json | undefined => (answer.rows as Json[]).find((row) => row.item.id === itemId && (row.colour?.id ?? null) === colourId && (row.hold?.why ?? null) === hold)
const item = (itemId: string, colourId: string | null, session = 'warehouse') => ok(session, 'GET', `/inventory/now/item?siteId=${A.siteA1}&itemId=${itemId}${colourId ? `&itemColourId=${colourId}` : ''}`)
const back = (moveId: string, session = 'warehouse', payload: Json = {}) => ok(session, 'POST', `/inventory/now/acts/${moveId}/back`, payload, 200)
const zipsAt = async (locationId: string) => Number((await admin<{ q: string }>(`SELECT coalesce(sum(CASE WHEN "toLocationId" = $2 THEN "baseQuantity" ELSE 0 END) - sum(CASE WHEN "fromLocationId" = $2 THEN "baseQuantity" ELSE 0 END), 0)::text AS q FROM "StockMove" WHERE "itemId" = $1`, [ZIP, locationId]))[0]!.q)
let order = ''

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-16T09:00:00.000Z'), shouldAdvanceTime: true })
  db = await migratedDatabase('stock_now')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduction({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  await seedReasons({ db: database, namespace: NS })
  // A zip counted without lots, on the released list of the seed's jacket and on its open work order: three for each piece.
  await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-ZIP-60', 'name', 'Seed zip black, 60 cm', 'kind', 'TRIM', 'tracking', 'NONE', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', '1', 'consumptionUom', 'PCS', 'consumptionFactor', '1', 'standardCost', '1.2'))).* FROM "Item" i WHERE i.id = $2`, [ZIP, A.lining])
  await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, 'A3-2', 'rack A', 'BIN')`, [RACK, A.tenant, A.companyA, A.siteA1])
  const line = newId()
  const client = db.admin
  await client.query('BEGIN')
  await client.query(`SET LOCAL session_replication_role = replica`)
  await client.query(
    `INSERT INTO "BomLine" SELECT (jsonb_populate_record(NULL::"BomLine", to_jsonb(b) || jsonb_build_object('id', $1::text, 'seq', 90, 'itemId', $2::text, 'itemColourId', NULL, 'qty', '3', 'uom', 'PCS', 'wastagePct', '0', 'colourDependent', false, 'sizeDependent', false, 'placement', 'Front'))).* FROM "BomLine" b WHERE b.id = (SELECT "bomLineId" FROM "WorkOrderMaterial" WHERE "workOrderId" = $3 AND "itemId" = $4 LIMIT 1)`,
    [line, ZIP, A.workOrder, A.lining],
  )
  await client.query(
    `INSERT INTO "WorkOrderMaterial" SELECT (jsonb_populate_record(NULL::"WorkOrderMaterial", to_jsonb(m) || jsonb_build_object('id', gen_random_uuid()::text, 'bomLineId', $1::text, 'itemId', $2::text, 'itemColourId', NULL, 'quantity', (3 * s.quantity)::text, 'baseQuantity', (3 * s.quantity)::text, 'uom', 'PCS'))).* FROM "WorkOrderMaterial" m JOIN "WorkOrderSize" s ON s.id = m."workOrderSizeId" WHERE m."workOrderId" = $3 AND m."itemId" = $4`,
    [line, ZIP, A.workOrder, A.lining],
  )
  await client.query('COMMIT')
  order = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [A.tenant]))[0]!.id
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) })
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
  vi.useRealTimers()
}, 60_000)

describe('where is it, how much, and for whom', { timeout: 120_000 }, () => {
  it('a material nobody has yet stands there as missing, with the order that needs it first', async () => {
    const row = rowOf(await list(), ZIP, null)!
    expect(row).toMatchObject({ group: 'TRIMS', place: null, places: 0, there: '0.0000', missing: row.forOrders, free: '0.0000', firstShort: { orderId: order, orderNumber: 'SEED-SO-0002', day: '2026-12-04' } })
    expect(Number(row.missing)).toBeGreaterThanOrEqual(21)
    expect(row.cover).toEqual({ onHold: '0.0000', comes: '0.0000', comesOn: null, late: '0.0000', written: '0.0000', orders: [], toBuy: row.missing, buyer: null })
  })

  it('says it when the buyer has it already: somebody asked, or the app counted it for the orders', async () => {
    const asked = await ok('asker', 'POST', '/purchasing/ask-to-buy', { siteId: A.siteA1, itemId: ZIP, quantity: '21', uom: 'PCS', needDate: '2026-12-01', reason: 'Made-up need.' })
    expect(rowOf(await list(), ZIP, null)!.cover).toMatchObject({ buyer: { counted: false } })
    expect((await item(ZIP, null)).cover).toMatchObject({ buyer: { counted: false } })
    await ok('asker', 'POST', '/purchasing/ask-to-buy/cancel', { requests: [{ id: asked.request.id, version: asked.request.version }], reason: 'Made-up mistake.' }, 200)
    expect(rowOf(await list(), ZIP, null)!.cover.buyer).toBeNull()
  })

  it('says where most of it lies, and the numbers of the plan; the panel says the same', async () => {
    await adjust(RACK, '12')
    await adjust(A.bin, '3')
    const answer = await list()
    const row = rowOf(answer, ZIP, null)!
    expect(row).toMatchObject({ place: { id: RACK, code: 'A3-2', name: 'rack A' }, places: 2, there: '15.0000', free: '0.0000', hold: null, owner: null })
    expect(Number(row.forOrders) - Number(row.missing)).toBe(15)
    expect(answer.counts.missing).toBeGreaterThan(0)
    const panel = await item(ZIP, null)
    expect(panel).toMatchObject({ numbers: { there: '15.0000', forOrders: row.forOrders, missing: row.missing, free: '0.0000', onHold: '0.0000' }, short: { orderNumber: 'SEED-SO-0002', day: '2026-12-04' }, may: { give: true, move: true, count: true } })
    expect(panel.lying.map((part: Json) => [part.place.code, part.quantity])).toEqual([['A1-STORE-01', '3.0000'], ['A3-2', '12.0000']])
    expect(panel.needs[0]).toMatchObject({ orderId: order, number: 'SEED-SO-0002', needs: '21.0000', day: '2026-12-04' })
    expect(panel.acts.map((act: Json) => [act.kind, act.things[0].quantity, act.back.way])).toEqual([['CORRECTED', '3.0000', 'PRESS'], ['CORRECTED', '12.0000', 'PRESS']])
    // The step that takes the lining and the leather is on their list; nobody named one for this copy but the seed's own line.
    expect(panel.short.step === null || typeof panel.short.step === 'string').toBe(true)
  })

  it('NO MONEY: not in the list, the panel, the history or the windows, also for a person who sees costs', async () => {
    const texts = [await list('', 'owner'), await item(ZIP, null, 'owner'), await ok('owner', 'GET', `/inventory/now/history?siteId=${A.siteA1}`), await ok('owner', 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${RACK}`), await ok('owner', 'GET', `/inventory/now/places?siteId=${A.siteA1}`)]
    for (const text of texts) expect(JSON.stringify(text)).not.toMatch(/cost|price|amount|value|currency|eur/i)
  })

  it('finds by a name, a code, a place, a hide; and beyond the shelves the hide, the basket and what is asked with the right for it', async () => {
    expect((await list('zip black')).rows.map((row: Json) => row.item.id)).toEqual([ZIP])
    expect((await list('A3-2')).rows.map((row: Json) => row.item.id)).toEqual([ZIP])
    const hide = await list('SEED-HIDE-0002')
    expect(hide.rows.map((row: Json) => row.item.id)).toEqual([A.leather])
    expect(hide.beyond).toEqual([expect.objectContaining({ kind: 'HIDE', id: A.hide2, code: 'SEED-HIDE-0002', place: expect.objectContaining({ code: 'A1-STORE-01' }) })])
    const orderHits = (await list('SEED-SO-0002')).beyond as Json[]
    expect(orderHits.some((hit) => hit.kind === 'BASKET' && hit.orderNumber === 'SEED-SO-0002')).toBe(true)
    // Without the right to see work or shipping nothing of them is named.
    expect(((await list('SEED-SO-0002', 'viewer')).beyond as Json[]).filter((hit) => hit.kind !== 'HIDE')).toEqual([])
  })

  it('with no plant named it is the company the page works in, also for a person of two companies', async () => {
    const [shelf] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'BIN' AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [A.siteB1])
    const place = shelf?.id ?? newId()
    if (!shelf) await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) SELECT $1, "tenantId", "companyId", id, 'T-B', 'rack B', 'BIN' FROM "Site" WHERE id = $2`, [place, A.siteB1])
    const there = await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteB1, itemId: ZIP, locationId: place, direction: 'IN', quantity: '7', note: 'Made-up stock of the other company.' })
    const both = await ok('warehouse', 'GET', '/inventory/now')
    expect(both.sites.map((site: Json) => site.id)).toContain(A.siteB1)
    const own = await ok('inA', 'GET', '/inventory/now?q=zip')
    expect(own.sites.map((site: Json) => site.id)).toContain(A.siteA1)
    expect([...own.sites.map((site: Json) => site.id), ...own.rows.map((row: Json) => row.siteId)]).not.toContain(A.siteB1)
    const acts = (await ok('inA', 'GET', `/inventory/now/history?itemId=${ZIP}&limit=100`)).acts as Json[]
    expect(acts.length).toBeGreaterThan(0)
    expect(acts.map((act) => act.siteId)).not.toContain(A.siteB1)
    await back(there.move?.id ?? there.id)
  })

  it('REFUSED: a person who does not reach every customer, another site, no right', async () => {
    for (const url of [`/inventory/now?siteId=${A.siteA1}`, `/inventory/now/item?siteId=${A.siteA1}&itemId=${ZIP}`, `/inventory/now/history?siteId=${A.siteA1}`, `/inventory/now/places?siteId=${A.siteA1}`, `/inventory/now/count?siteId=${A.siteA1}&locationId=${RACK}`]) {
      await refused('otherBrand', 'GET', url, undefined, 403)
      // A list over sites is empty for one out of reach; everything about one site is not there.
      const elsewhere = await call('otherSite', 'GET', url)
      if (elsewhere.statusCode === 200) expect([...(elsewhere.json().rows ?? elsewhere.json().acts), ...(elsewhere.json().sites ?? [])], url).toEqual([])
      else expect([403, 404], url).toContain(elsewhere.statusCode)
    }
    await refused('viewer', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: ZIP, orderId: order, quantity: '1' }, 403)
    await refused('viewer', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin }, 403)
    await refused('viewer', 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${RACK}`, undefined, 403)
  })
})

describe('give to an order', { timeout: 120_000 }, () => {
  const give = (over: Json = {}) => ({ siteId: A.siteA1, itemId: ZIP, orderId: order, quantity: '10', ...over })

  it('one press takes it out for the order, from every shelf it needs; back and forward again', async () => {
    const before = [await zipsAt(RACK), await zipsAt(A.bin)]
    const done = await ok('warehouse', 'POST', '/inventory/now/give', give({ quantity: '14' }))
    expect(done).toMatchObject({ given: '14.0000', over: '0.0000', uom: 'PCS', hides: 0, workOrders: ['SEED-WO-0001'] })
    expect((await zipsAt(RACK)) + (await zipsAt(A.bin))).toBe(before[0]! + before[1]! - 14)
    expect((await item(ZIP, null)).needs[0].needs).toBe('7.0000')
    const [act] = (await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&limit=1`)).acts
    expect(act).toMatchObject({ id: expect.any(String), kind: 'GIVEN', isBack: false, orders: [{ id: order, number: 'SEED-SO-0002' }], back: { way: 'PRESS' }, things: [{ name: 'Seed zip black, 60 cm', quantity: '-14.0000' }] })
    // Two shelves, one act, one way back.
    expect(act.moves).toBe(2)
    expect(await back(done.actId)).toMatchObject({ kind: 'GIVEN', moves: 2 })
    expect([await zipsAt(RACK), await zipsAt(A.bin)]).toEqual(before)
    expect((await refused('warehouse', 'POST', `/inventory/now/acts/${done.actId}/back`, {}, 409)).paths).toContain('refusal/TAKEN_BACK')
    const [again, first] = (await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&limit=2`)).acts
    // Nobody said a word why: none is shown.
    expect(again.note).toBeNull()
    expect(again).toMatchObject({ kind: 'GIVEN', isBack: true, back: { way: 'NONE', why: 'IS_BACK' }, things: [{ quantity: '14.0000' }] })
    expect(first).toMatchObject({ id: act.id, back: { way: 'NONE', why: 'TAKEN_BACK' } })
    expect((await ok('warehouse', 'POST', '/inventory/now/give', give({ quantity: '14' }))).given).toBe('14.0000')
  })

  it('more than there is says how much there is; more than the order needs asks a word why, from a person who may', async () => {
    const short = await refused('warehouse', 'POST', '/inventory/now/give', give({ quantity: '7' }), 409)
    expect(short.paths).toContain('refusal/NOT_ENOUGH')
    expect(short.facts).toMatchObject({ free: '1.0000', onHold: '0.0000' })
    await adjust(RACK, '40')
    const more = await refused('warehouse', 'POST', '/inventory/now/give', give({ quantity: '9' }), 409)
    expect(more.paths).toContain('refusal/MORE_THAN_NEEDED')
    expect(more.facts).toMatchObject({ needs: '7.0000', may: 'true' })
    expect((await refused('helper', 'POST', '/inventory/now/give', give({ quantity: '9', overReason: 'Two broke.' }), 409)).facts).toMatchObject({ may: 'false' })
    const done = await ok('warehouse', 'POST', '/inventory/now/give', give({ quantity: '9', overReason: 'Two broke (made-up).' }))
    expect(done).toMatchObject({ given: '9.0000', over: '2.0000' })
    expect((await item(ZIP, null)).needs[0].needs).toBe('0.0000')
    await back(done.actId)
  })

  it('a part that came back already: no way back brings more to the shelf than there ever was', async () => {
    const seen = async (id: string) => (await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&itemId=${ZIP}&kind=GIVEN&limit=20`)).acts.find((act: Json) => act.id === id)?.back
    const [first] = (await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&itemId=${ZIP}&kind=GIVEN&limit=20`)).acts.filter((act: Json) => act.back.way === 'PRESS')
    expect(first).toMatchObject({ things: [{ quantity: '-14.0000' }] })
    const five = await ok('warehouse', 'POST', '/inventory/now/give', give({ quantity: '5' }))
    const shelf = await zipsAt(RACK)
    await ok('warehouse', 'POST', `/inventory/picking/work-orders/${A.workOrder}/return`, { itemId: ZIP, quantity: '2', toLocationId: RACK })
    // The work holds 17: each of the two may still go back whole.
    expect([await seen(first.id), await seen(five.actId)]).toEqual([{ way: 'PRESS' }, { way: 'PRESS' }])
    await back(five.actId)
    expect(await zipsAt(RACK)).toBe(shelf + 7)
    // It holds 12 of the 14.
    expect(await seen(first.id)).toEqual({ way: 'NONE', why: 'PART_BACK' })
    expect((await refused('warehouse', 'POST', `/inventory/now/acts/${first.id}/back`, {}, 409)).paths).toContain('refusal/PART_BACK')
    // The page of the work order's material says the same no.
    const [move] = await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE reason = 'ISSUE' AND "itemId" = $1 AND "reversalOfId" IS NULL AND NOT EXISTS (SELECT 1 FROM "StockMove" r WHERE r."reversalOfId" = "StockMove".id) ORDER BY "createdAt" LIMIT 1`, [ZIP])
    const old = await refused('warehouse', 'POST', `/inventory/picking/moves/${move!.id}/reverse`, { note: 'Made-up.' }, 409)
    expect(old.paths).toContain('refusal/MORE_THAN_AT_WORK_ORDER')
    expect(await zipsAt(RACK)).toBe(shelf + 7)
    await ok('warehouse', 'POST', '/inventory/now/give', give({ quantity: '2' }))
  })

  it('the oldest lot goes first, and a lot on hold is never given: not alone, not with others', async () => {
    const lots = await admin<{ id: string; code: string }>(`SELECT id, code FROM "Lot" WHERE "itemId" = $1 AND "siteId" = $2 ORDER BY code`, [A.lining, A.siteA1])
    expect(lots).toHaveLength(1)
    const old = lots[0]!
    const fresh = newId()
    await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'RELEASED', now(), now())`, [fresh, A.tenant, A.companyA, A.siteA1, A.lining, A.liningGRY, `T-LIN-${run}`])
    await admin(`UPDATE "Lot" SET "receivedAt" = '2026-10-01T08:00:00Z' WHERE id = $1`, [old.id])
    await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: A.lining, itemColourId: A.liningGRY, lotId: fresh, locationId: A.bin, direction: 'IN', quantity: '50', note: 'Made-up lot.' })
    const lining = { itemId: A.lining, itemColourId: A.liningGRY }
    const lotOf = async (actId: string) => (await admin<{ lotId: string }>(`SELECT "lotId" FROM "StockMove" WHERE id = $1`, [actId]))[0]!.lotId
    const first = await ok('warehouse', 'POST', '/inventory/now/give', give({ ...lining, quantity: '1' }))
    expect(await lotOf(first.actId)).toBe(old.id)
    await back(first.actId)
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [old.id])
    const second = await ok('warehouse', 'POST', '/inventory/now/give', give({ ...lining, quantity: '1' }))
    expect(await lotOf(second.actId)).toBe(fresh)
    await back(second.actId)
    // It is a row of its own, with why, and no number somebody could give.
    const held = rowOf(await list(), A.lining, A.liningGRY, 'NOT_GOOD')!
    expect(held).toMatchObject({ forOrders: null, free: null, missing: null, hold: { why: 'NOT_GOOD', note: 'Made-up fault' } })
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [fresh])
    const none = await refused('warehouse', 'POST', '/inventory/now/give', give({ ...lining, quantity: '1' }), 409)
    expect(none.paths).toContain('refusal/NOT_ENOUGH')
    expect(Number(none.facts.onHold)).toBeGreaterThan(50)
    // It is bad: it helps no order, so all that is missing is to buy.
    const bad = rowOf(await list(), A.lining, A.liningGRY)!
    expect(Number(bad.missing)).toBeGreaterThan(0)
    expect(bad.cover).toMatchObject({ onHold: '0.0000', toBuy: bad.missing })
    // It only waits for its check: it is missing for the orders, but it is here, so nobody is told to buy it again.
    await past(`UPDATE "Lot" SET "qualityStatus" = 'QUARANTINE', "qualityNote" = NULL WHERE id = ANY($1::uuid[])`, [[old.id, fresh]])
    const waits = rowOf(await list(), A.lining, A.liningGRY)!
    expect(Number(waits.missing)).toBeGreaterThan(0)
    expect(waits.cover).toMatchObject({ onHold: waits.missing, toBuy: '0.0000' })
    expect((await item(A.lining, A.liningGRY)).cover).toEqual(waits.cover)
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED', "qualityNote" = NULL WHERE id = ANY($1::uuid[])`, [[old.id, fresh]])
  })

  it('leather goes hide by hide; a hide on hold is refused by name of the reason', async () => {
    const leather = { itemId: A.leather, itemColourId: A.leatherBLK, quantity: undefined }
    await refused('warehouse', 'POST', '/inventory/now/give', give({ ...leather, quantity: '10' }), 400)
    const lot = (await admin<{ lotId: string }>(`SELECT "lotId" FROM "Hide" WHERE id = $1`, [A.hide2]))[0]!.lotId
    const before = (await admin<{ s: string; n: string | null }>(`SELECT "qualityStatus"::text AS s, "qualityNote" AS n FROM "Lot" WHERE id = $1`, [lot]))[0]!
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [lot])
    expect((await refused('warehouse', 'POST', '/inventory/now/give', give({ ...leather, hideIds: [A.hide2] }), 409)).paths).toContain('refusal/ON_HOLD')
    await admin(`UPDATE "Lot" SET "qualityStatus" = $2::"LotQualityStatus", "qualityNote" = $3 WHERE id = $1`, [lot, before.s, before.n])
    const done = await ok('warehouse', 'POST', '/inventory/now/give', give({ ...leather, hideIds: [A.hide2] }))
    expect(done).toMatchObject({ given: '51.8000', hides: 1, uom: 'FT2' })
    expect((await refused('warehouse', 'POST', '/inventory/now/give', give({ ...leather, hideIds: [A.hide2] }), 409)).paths).toContain('refusal/NOT_HERE')
    await back(done.actId)
  })

  it('THE WALL: a person kept to another customer finds no work for this order; an order nobody knows answers the same', async () => {
    const wall = await refused('otherBrand', 'POST', '/inventory/now/give', give({ quantity: '1' }), 409)
    const unknown = await refused('warehouse', 'POST', '/inventory/now/give', give({ orderId: newId(), quantity: '1' }), 409)
    expect(wall.paths).toContain('refusal/NO_WORK')
    expect(wall.error.message).toBe(unknown.error.message)
    expect(JSON.stringify(wall.error)).not.toMatch(/SEED-/)
  })

  it('THE WALL: what became of another customer’s act is not said: open or taken back, it answers as an act nobody knows', async () => {
    const done = await ok('warehouse', 'POST', '/inventory/now/give', give({ quantity: '1' }))
    const answers = async (actId: string) => {
      const theirs = await refused('otherBrand', 'POST', `/inventory/now/acts/${actId}/back`, {}, 404)
      const unknown = await refused('otherBrand', 'POST', `/inventory/now/acts/${newId()}/back`, {}, 404)
      expect([theirs.error.code, theirs.error.message, theirs.paths]).toEqual([unknown.error.code, unknown.error.message, unknown.paths])
    }
    await answers(done.actId)
    await back(done.actId)
    await answers(done.actId)
    // Of no work at all: a move from shelf to shelf asks for the whole warehouse, and says no more.
    const moved = await ok('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin, quantity: '1' })
    await answers(moved.actId)
    await back(moved.actId)
  })

  it('who gave it takes it back alone for some minutes; later it needs the right to reverse', async () => {
    const mine = await ok('helper', 'POST', '/inventory/now/give', give({ quantity: '2' }))
    // A colleague without the right sees it there, but may not.
    expect((await refused('quality', 'POST', `/inventory/now/acts/${mine.actId}/back`, {}, 404)).error.code).toBe('not_found')
    await back(mine.actId, 'helper')
    const other = await ok('helper', 'POST', '/inventory/now/give', give({ quantity: '2' }))
    vi.setSystemTime(new Date(Date.now() + 10 * 60_000))
    expect((await refused('helper', 'POST', `/inventory/now/acts/${other.actId}/back`, {}, 403)).paths).toContain('refusal/MAY_NOT')
    await back(other.actId, 'second', { note: 'It was for another order (made-up).' })
  })

  it('serves the tablet of the floor at its own site, with its own Undo', async () => {
    const done = await ok('floor', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: ZIP, workOrderId: A.workOrder, quantity: '3' })
    expect(done.given).toBe('3.0000')
    expect((await call('floorLead', 'POST', `/inventory/now/acts/${done.actId}/back`, {})).statusCode).toBe(403)
    await back(done.actId, 'floor')
  })
})

describe('move', { timeout: 120_000 }, () => {
  it('a part, to a place typed by its code; all of it; and back', async () => {
    const start = [await zipsAt(RACK), await zipsAt(A.bin)] as const
    const part = await ok('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toPlace: 'a1-store-01', quantity: '4' })
    expect(part).toMatchObject({ moved: '4.0000', to: { id: A.bin, code: 'A1-STORE-01' } })
    expect([await zipsAt(RACK), await zipsAt(A.bin)]).toEqual([start[0] - 4, start[1] + 4])
    const rest = await ok('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin })
    expect(await zipsAt(RACK)).toBe(0)
    expect((await refused('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin }, 409)).paths).toContain('refusal/NOTHING_THERE')
    await back(rest.actId)
    await back(part.actId)
    expect([await zipsAt(RACK), await zipsAt(A.bin)]).toEqual(start)
    const tooMuch = await refused('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin, quantity: '900' }, 409)
    expect(tooMuch.paths).toContain('refusal/NOT_ENOUGH')
    expect((await refused('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: RACK }, 409)).paths).toContain('refusal/SAME_PLACE')
  })

  it('what is at a workshop is ours but away: in no number, no count and no move of this page', async () => {
    const shop = newId()
    await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind, "partyId") VALUES ($1, $2, $3, $4, 'WS-1', 'Made-up workshop', 'SUBCONTRACTOR', $5)`, [shop, A.tenant, A.companyA, A.siteA1, A.supplier])
    const before = rowOf(await list(), ZIP, null)!
    const sent = await ok('warehouse', 'POST', '/inventory/transfers', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: shop, quantity: '5' })
    const row = rowOf(await list(), ZIP, null)!
    expect([Number(row.there), row.away]).toEqual([Number(before.there) - 5, '5.0000'])
    expect(Number(row.free)).toBeLessThanOrEqual(Number(before.free))
    const panel = await item(ZIP, null)
    expect(panel.numbers).toMatchObject({ there: row.there, away: '5.0000', free: row.free })
    expect(panel.lying.find((part: Json) => part.place.code === 'WS-1').place.away).toBe(true)
    // It is not on the count, and a count of the rest is not disturbed by it.
    const seen = await ok('warehouse', 'GET', `/inventory/now/count?siteId=${A.siteA1}&itemId=${ZIP}&itemColourId=none`)
    expect(seen.lines.map((line: Json) => line.place)).not.toContain('WS-1')
    const counted = await ok('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, itemId: ZIP, noColour: true, lines: (seen.lines as Json[]).map((line) => ({ locationId: line.locationId, itemId: ZIP, itemColourId: null, lotId: null, hideId: null, says: line.says, counted: line.says })) })
    expect(counted.differences).toBe(0)
    expect((await refused('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: shop, toLocationId: RACK }, 409)).paths).toContain('refusal/NOTHING_THERE')
    await ok('warehouse', 'POST', `/inventory/moves/${sent.move?.id ?? sent.id}/reverse`, { note: 'Back from the workshop (made-up).' })
  })

  it('a lot on hold goes only to a hold place', async () => {
    const lot = (await admin<{ lotId: string }>(`SELECT "lotId" FROM "Hide" WHERE id = $1`, [A.hide2]))[0]!.lotId
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [lot])
    const body = { siteId: A.siteA1, itemId: A.leather, itemColourId: A.leatherBLK, fromLocationId: A.bin, onHold: true }
    expect((await refused('warehouse', 'POST', '/inventory/now/move', { ...body, toLocationId: RACK }, 409)).paths).toContain('refusal/HOLD_ONLY')
    // Said without "on hold" there is nothing usable to move.
    expect((await refused('warehouse', 'POST', '/inventory/now/move', { ...body, onHold: false, toLocationId: RACK }, 409)).paths).toContain('refusal/NOTHING_THERE')
    const moved = await ok('warehouse', 'POST', '/inventory/now/move', { ...body, toLocationId: A.hold })
    expect(moved.hides).toBe(1)
    await back(moved.actId)
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED', "qualityNote" = NULL WHERE id = $1`, [lot])
  })
})

describe('what lies on hold without a lot', { timeout: 120_000 }, () => {
  it('no way gives it out: not the new press, not the old pick, not a move to an open shelf; only Quality says it is good', async () => {
    await adjust(A.hold, '30')
    const answer = await list()
    expect(rowOf(answer, ZIP, null, 'NOT_GOOD')).toMatchObject({ there: '30.0000', place: { code: 'A1-QUA' }, free: null })
    const usable = Number(rowOf(answer, ZIP, null)!.there)
    expect(usable).toBe((await zipsAt(RACK)) + (await zipsAt(A.bin)))
    // The page of today says the same.
    const overview = await ok('warehouse', 'GET', `/inventory/stock?siteId=${A.siteA1}&itemId=${ZIP}`)
    expect(overview.items[0]).toMatchObject({ held: '30.0000' })
    // The old pick: more than the open shelves hold is not there, and the hold place by its name is refused.
    const pick = `/inventory/picking/work-orders/${A.workOrder}/issue`
    expect((await refused('warehouse', 'POST', pick, { itemId: ZIP, quantity: String(usable + 1), overIssueReason: 'Made-up.' }, 409)).paths).toContain('refusal/MORE_THAN_ON_HAND')
    expect((await refused('warehouse', 'POST', pick, { itemId: ZIP, quantity: '1', fromLocationId: A.hold }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    expect((await refused('floor', 'POST', pick, { itemId: ZIP, quantity: '1', fromLocationId: A.hold }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    // The old move and the new one.
    const old = { siteId: A.siteA1, itemId: ZIP, fromLocationId: A.hold, toLocationId: RACK, quantity: '5' }
    expect((await refused('warehouse', 'POST', '/inventory/transfers', old, 409)).paths).toContain('warehouse/HOLD_PLACE')
    expect((await refused('warehouse', 'POST', '/inventory/now/move', { ...old, onHold: true }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    // Quality: asked for a word, then it is stock again; and that is taken back like any move.
    expect((await refused('quality', 'POST', '/inventory/now/move', { ...old, onHold: true }, 409)).paths).toEqual(['override/HOLD_PLACE'])
    const good = await ok('quality', 'POST', '/inventory/now/move', { ...old, onHold: true, override: { reason: 'Looked at, they are good (made-up).', codes: ['HOLD_PLACE'] } })
    expect(Number(rowOf(await list(), ZIP, null)!.there)).toBe(usable + 5)
    await back(good.actId)
    // It is still scrapped or corrected as ever.
    const gone = await ok('warehouse', 'POST', '/inventory/scraps', { siteId: A.siteA1, itemId: ZIP, fromLocationId: A.hold, quantity: '30', note: 'Broken (made-up).' })
    await back(gone.move.id)
    await ok('warehouse', 'POST', '/inventory/scraps', { siteId: A.siteA1, itemId: ZIP, fromLocationId: A.hold, quantity: '30', note: 'Broken (made-up).' })
  })
})

describe('a finished garment on a hold place', { timeout: 120_000 }, () => {
  const JACKET = newId()
  const SHELF = newId()
  const at = async (locationId: string) => Number((await admin<{ q: string }>(`SELECT coalesce(sum(CASE WHEN "toLocationId" = $2 THEN "baseQuantity" ELSE 0 END) - sum(CASE WHEN "fromLocationId" = $2 THEN "baseQuantity" ELSE 0 END), 0)::text AS q FROM "StockMove" WHERE "itemId" = $1`, [JACKET, locationId]))[0]!.q)
  const move = (from: string, to: string, over: Json = {}) => ({ siteId: A.siteA1, itemId: JACKET, fromLocationId: from, toLocationId: to, quantity: '1', ...over })

  it('leaves it by hand only by Quality’s word: by the page, by the old move, by a correction, by a count, by a way back; its own acts are not asked', async () => {
    await past(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-JKT-HOLD', 'name', 'Seed jacket that came back', 'kind', 'FINISHED'))).* FROM "Item" i WHERE i.id = $2`, [JACKET, ZIP])
    await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, 'FG-2', 'finished garments', 'FINISHED_GOODS')`, [SHELF, A.tenant, A.companyA, A.siteA1])
    await adjust(A.hold, '3', { itemId: JACKET })
    // The stock says that it is on hold, and Quality has it on Today; who may not say that stock is good does not.
    expect(rowOf(await list(), JACKET, null, 'NOT_GOOD')).toMatchObject({ there: '3.0000', place: { code: 'A1-QUA' } })
    const today = async (session: string) => ((await ok(session, 'GET', '/home/today')).items as Json[]).filter((entry) => entry.kind === 'GARMENT_ON_HOLD')
    expect(await today('quality')).toMatchObject([{ record: { type: 'Item', id: JACKET }, words: { sentence: { key: 'GARMENT_ON_HOLD.WAITS', params: { count: 3, place: 'A1-QUA' } } } }])
    expect(await today('warehouse')).toEqual([])
    // The warehouse, at every door where a hand moves it.
    expect((await refused('warehouse', 'POST', '/inventory/transfers', move(A.hold, SHELF), 409)).paths).toContain('warehouse/HOLD_PLACE')
    const page = await call('warehouse', 'POST', '/inventory/now/move', move(A.hold, SHELF, { onHold: true }))
    expect(page.statusCode, page.body).toBe(409)
    expect(page.body).toContain('warehouse/HOLD_PLACE')
    expect((await refused('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: JACKET, locationId: A.hold, direction: 'OUT', quantity: '1', note: 'It lies on the shelf (made-up).' }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    expect((await refused('warehouse', 'POST', '/inventory/counts', { siteId: A.siteA1, locationId: A.hold, note: 'Made-up.', lines: [{ itemId: JACKET, counted: '2' }] }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    const pick = `/inventory/picking/work-orders/${A.workOrder}/issue`
    // Work whose list of materials names the garment (a set, a garment that is finished again): it is given from a shelf, not from there.
    const needed = newId()
    await past(`INSERT INTO "WorkOrderMaterial" SELECT (jsonb_populate_record(NULL::"WorkOrderMaterial", to_jsonb(m) || jsonb_build_object('id', $1::text, 'itemId', $2::text))).* FROM "WorkOrderMaterial" m WHERE m."itemId" = $3 AND m."workOrderId" = $4 LIMIT 1`, [needed, JACKET, ZIP, A.workOrder])
    await adjust(SHELF, '1', { itemId: JACKET })
    const given = await call('warehouse', 'POST', pick, { itemId: JACKET, quantity: '1', fromLocationId: A.hold, overIssueReason: 'Made-up.' })
    expect([given.statusCode, given.body]).toEqual([409, expect.stringContaining('warehouse/HOLD_PLACE')])
    // Given from the shelf, and brought back from the work to the hold place: that way back asks too.
    await ok('warehouse', 'POST', pick, { itemId: JACKET, quantity: '1', fromLocationId: SHELF, overIssueReason: 'Made-up.' })
    const brought = await ok('warehouse', 'POST', `/inventory/picking/work-orders/${A.workOrder}/return`, { itemId: JACKET, quantity: '1', toLocationId: A.hold })
    const [came] = await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "itemId" = $1 AND reason = 'RETURN' ORDER BY "createdAt" DESC LIMIT 1`, [JACKET])
    expect(brought).toBeTruthy()
    expect((await refused('second', 'POST', `/inventory/picking/moves/${came!.id}/reverse`, { note: 'Made-up.' }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    await ok('quality', 'POST', '/inventory/transfers', { ...move(A.hold, SHELF), override: { reason: 'It is good (made-up).', codes: ['HOLD_PLACE'] } })
    await past(`DELETE FROM "WorkOrderMaterial" WHERE id = $1`, [needed])
    await adjust(SHELF, '1', { itemId: JACKET, direction: 'OUT' })
    // Wherever the hold place stands: inside the finished goods it is no finished-goods place, nor is what stands inside it.
    const [inner, cage] = [newId(), newId()]
    await past(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind, "parentId") VALUES ($1, $3, $4, $5, 'FG-2-HOLD', 'cage', 'QUARANTINE', $6), ($2, $3, $4, $5, 'FG-2-HOLD-1', 'cage, shelf 1', 'BIN', $1)`, [cage, inner, A.tenant, A.companyA, A.siteA1, SHELF])
    const good = await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => finishedPlaces(client, A.siteA1))
    // To another plant it does not go from there either: the transfer asks for the place, whatever lies on it (its lines and its departure).
    const held = await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => heldAtPlaces(client, [{ locationId: A.hold, lotId: null, hideId: null }, { locationId: SHELF, lotId: null, hideId: null }]))
    expect([...held]).toEqual([0])
    expect(good.map((place) => place.id)).toContain(SHELF)
    expect(good.map((place) => place.id).filter((id) => [cage, inner].includes(id))).toEqual([])
    await past(`DELETE FROM "Location" WHERE id IN ($1, $2)`, [inner, cage])
    const kind = (await admin<{ version: number }>(`SELECT version FROM "Location" WHERE id = $1`, [A.hold]))[0]!
    expect((await refused('warehouse', 'PATCH', `/inventory/locations/${A.hold}`, { version: kind.version, kind: 'BIN' }, 409)).paths).toContain('refusal/HOLD_GOODS_THERE')
    expect([await at(A.hold), await at(SHELF)]).toEqual([3, 0])

    // Quality is asked for a word, and it is kept.
    const old = move(A.hold, SHELF)
    expect((await refused('quality', 'POST', '/inventory/transfers', old, 409)).paths).toEqual(['override/HOLD_PLACE'])
    await ok('quality', 'POST', '/inventory/transfers', { ...old, override: { reason: 'Repaired and checked, it is good (made-up).', codes: ['HOLD_PLACE'] } })
    expect([await at(A.hold), await at(SHELF)]).toEqual([2, 1])

    // Onto the hold place anybody may; back again at once whoever put it there, later only Quality.
    const put = await ok('warehouse', 'POST', '/inventory/now/move', move(SHELF, A.hold))
    await back(put.actId)
    const again = await ok('warehouse', 'POST', '/inventory/now/move', move(SHELF, A.hold))
    expect((await refused('second', 'POST', `/inventory/moves/${again.actId}/reverse`, { note: 'Made-up.' }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    await ok('owner', 'POST', `/inventory/moves/${again.actId}/reverse`, { note: 'Looked at, it is good (made-up).' })
    expect([await at(A.hold), await at(SHELF)]).toEqual([2, 1])
    // Thrown away it may be by the warehouse, as ever; and between two good shelves nobody is asked.
    await ok('warehouse', 'POST', '/inventory/scraps', { siteId: A.siteA1, itemId: JACKET, fromLocationId: A.hold, quantity: '2', note: 'Broken (made-up).' })
    expect(await at(A.hold)).toBe(0)
    expect(await today('quality')).toEqual([])
  })
})

describe('a protective garment among the good garments', { timeout: 120_000 }, () => {
  const [JACKET, PLAIN, GOOD, SECOND, DOOR, CAGE_SHELF] = [newId(), newId(), newId(), newId(), newId(), newId()] as [string, string, string, string, string, string]
  const at = async (locationId: string, itemId = JACKET) => Number((await admin<{ q: string }>(`SELECT coalesce(sum(CASE WHEN "toLocationId" = $2 THEN "baseQuantity" ELSE 0 END) - sum(CASE WHEN "fromLocationId" = $2 THEN "baseQuantity" ELSE 0 END), 0)::text AS q FROM "StockMove" WHERE "itemId" = $1`, [itemId, locationId]))[0]!.q)
  const move = (from: string, to: string, over: Json = {}) => ({ siteId: A.siteA1, itemId: JACKET, fromLocationId: from, toLocationId: to, quantity: '1', ...over })
  const word = { override: { reason: 'Never worn, with its label (made-up).', codes: ['GOOD_GARMENTS'] } }
  const GATE = 'warehouse/GOOD_GARMENTS'
  let style = ''
  const put = async (id: string, code: string, kind: string, parentId: string | null = null) => admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind, "parentId") VALUES ($1, $2, $3, $4, $5, $5, $6::"LocationKind", $7)`, [id, A.tenant, A.companyA, A.siteA1, code, kind, parentId])

  beforeAll(async () => {
    // The jacket is the finished item of a SKU of a protective style; the other is an article of its own (no SKU of a product).
    const [variant] = await admin<{ id: string; style: string }>(`SELECT v.id, s.id AS style FROM "Variant" v JOIN "Style" s ON s.id = v."styleId" WHERE v."tenantId" = $1 AND s."ppeCategory" <> 'NOT_PPE' AND NOT EXISTS (SELECT 1 FROM "Item" i WHERE i."variantId" = v.id) ORDER BY v.sku LIMIT 1`, [A.tenant])
    style = variant!.style
    for (const [id, code, of] of [[JACKET, 'SEED-JKT-GOOD', variant!.id], [PLAIN, 'SEED-BELT-GOOD', null]])
      await past(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', $2::text, 'name', $2::text, 'kind', 'FINISHED', 'variantId', $3::text))).* FROM "Item" i WHERE i.id = $4`, [id, code, of, ZIP])
    await put(GOOD, 'FG-3', 'FINISHED_GOODS')
    await put(SECOND, 'SECOND-3', 'BIN')
    await put(DOOR, 'DOOR-3', 'RECEIVING')
    await put(CAGE_SHELF, 'QUA-SHELF-1', 'BIN', A.hold)
  })

  it('from a shelf outside them a hand puts it there only by Quality’s word: a move, a correction, a count, a way back; a garment that protects nobody is not asked', async () => {
    await adjust(SECOND, '3', { itemId: JACKET })
    await adjust(SECOND, '1', { itemId: PLAIN })
    expect((await refused('warehouse', 'POST', '/inventory/transfers', move(SECOND, GOOD), 409)).paths).toContain(GATE)
    expect((await refused('warehouse', 'POST', '/inventory/now/move', move(SECOND, GOOD), 409)).paths).toContain(GATE)
    expect((await refused('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: JACKET, locationId: GOOD, direction: 'IN', quantity: '1', note: 'Found (made-up).' }, 409)).paths).toContain(GATE)
    expect((await refused('warehouse', 'POST', '/inventory/counts', { siteId: A.siteA1, locationId: GOOD, note: 'Made-up.', lines: [{ itemId: JACKET, counted: '1' }] }, 409)).paths).toContain(GATE)
    await ok('warehouse', 'POST', '/inventory/now/move', { ...move(SECOND, GOOD), itemId: PLAIN })
    expect([await at(GOOD), await at(GOOD, PLAIN)]).toEqual([0, 1])
    // The same jacket, if its product protected nobody.
    const category = async (value: string) => past(`UPDATE "Style" SET "ppeCategory" = $2::"PpeCategory" WHERE id = $1`, [style, value])
    const [was] = await admin<{ value: string }>(`SELECT "ppeCategory"::text AS value FROM "Style" WHERE id = $1`, [style])
    await category('NOT_PPE')
    await back((await ok('warehouse', 'POST', '/inventory/now/move', move(SECOND, GOOD))).actId)
    // Kept as not protective, but nobody ever said it (running work of before): it asks.
    const [standard] = await admin<{ standard: string | null; class: string | null }>(`SELECT "ppeStandard" AS standard, "ppeClass" AS class FROM "Style" WHERE id = $1`, [style])
    await past(`UPDATE "Style" SET "protectionSaid" = false, "ppeStandard" = NULL, "ppeClass" = NULL WHERE id = $1`, [style])
    expect((await refused('warehouse', 'POST', '/inventory/now/move', move(SECOND, GOOD), 409)).paths).toContain(GATE)
    await past(`UPDATE "Style" SET "protectionSaid" = true, "ppeStandard" = $2, "ppeClass" = $3 WHERE id = $1`, [style, standard!.standard, standard!.class])
    await category(was!.value)
    expect(await at(GOOD)).toBe(0)

    // Quality is asked for the reason, once.
    expect((await refused('quality', 'POST', '/inventory/now/move', move(SECOND, GOOD), 409)).paths).toEqual(['override/GOOD_GARMENTS'])
    await ok('quality', 'POST', '/inventory/now/move', { ...move(SECOND, GOOD), ...word })
    expect(await at(GOOD)).toBe(1)

    // Out of them anybody may; back at once whoever took it, later only Quality. The page says it before the press.
    const out = await ok('warehouse', 'POST', '/inventory/now/move', move(GOOD, SECOND))
    const said = async (session: string) => (await ok(session, 'GET', `/inventory/now/history?siteId=${A.siteA1}&itemId=${JACKET}&limit=5`)).acts.find((act: Json) => act.id === out.actId).back
    expect([await said('warehouse'), await said('second')]).toEqual([{ way: 'PRESS' }, { way: 'NONE', why: 'QUALITY' }])
    expect((await refused('second', 'POST', `/inventory/moves/${out.actId}/reverse`, { note: 'Made-up.' }, 409)).paths).toContain(GATE)
    await back(out.actId)
    expect(await at(GOOD)).toBe(1)

    // A count that finds one more waits for a second person, whatever it is worth; between two good places nobody is asked.
    const seen = await ok('warehouse', 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${GOOD}`)
    const lines = (seen.lines as Json[]).map((line) => ({ locationId: line.locationId, itemId: line.item.id, itemColourId: line.colour?.id ?? null, lotId: line.lot?.id ?? null, hideId: line.hide?.id ?? null, says: line.says, counted: line.item.id === JACKET ? '2' : line.says }))
    const counted = await call('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: GOOD, lines })
    expect([counted.statusCode, counted.body]).toEqual([201, expect.stringContaining('SECOND_PERSON')])
    expect(await at(GOOD)).toBe(1)
  })

  it('straight from goods-in nobody is asked; as soon as another one lies among them, Quality is', async () => {
    // Three came with a delivery (planted: the seed has no order of finished garments).
    const [came] = await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "itemId" = $1 AND "toLocationId" = $2 AND reason = 'ADJUSTMENT' LIMIT 1`, [JACKET, SECOND])
    const planted = newId()
    const receipt = async (kind: string) => (await admin<{ id: string }>(`SELECT l.id FROM "GoodsReceiptLine" l JOIN "GoodsReceipt" r ON r.id = l."receiptId" WHERE r."tenantId" = $1 AND r.kind::text = $2 LIMIT 1`, [A.tenant, kind]))[0]?.id
    const ordered = await receipt('STANDARD')
    expect(ordered).toBeDefined()
    await past(`INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || jsonb_build_object('id', $2::text, 'idempotencyKey', $2::text, 'reason', 'RECEIPT', 'toLocationId', $3::text, 'receiptLineId', $4::text))).* FROM "StockMove" m WHERE m.id = $1`, [came!.id, planted, DOOR, null])
    // No order of ours behind it: it asks.
    expect((await refused('warehouse', 'POST', '/inventory/now/move', move(DOOR, GOOD), 409)).paths).toContain(GATE)
    await past(`UPDATE "StockMove" SET "receiptLineId" = $2 WHERE id = $1`, [planted, ordered])
    expect(await at(DOOR)).toBe(3)
    const before = await at(GOOD)
    await ok('warehouse', 'POST', '/inventory/now/move', move(DOOR, GOOD))
    expect(await at(GOOD)).toBe(before + 1)
    await ok('warehouse', 'POST', '/inventory/now/move', move(SECOND, DOOR))
    expect((await refused('warehouse', 'POST', '/inventory/now/move', move(DOOR, GOOD), 409)).paths).toContain(GATE)
    await past(`DELETE FROM "StockMove" WHERE id = $1`, [planted])
  })

  it('a shelf inside a hold place holds what lies on it: the list, the ledger, Today; and no place changes what lies on it', async () => {
    await adjust(SECOND, '1', { itemId: JACKET })
    await ok('warehouse', 'POST', '/inventory/now/move', move(SECOND, CAGE_SHELF))
    await adjust(CAGE_SHELF, '4')
    expect(rowOf(await list(), JACKET, null, 'NOT_GOOD')).toMatchObject({ there: '1.0000', place: { code: 'QUA-SHELF-1' } })
    for (const thing of [{}, { itemId: ZIP }]) expect((await refused('warehouse', 'POST', '/inventory/now/move', { ...move(CAGE_SHELF, SECOND, { onHold: true }), ...thing }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    expect((await refused('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: ZIP, locationId: CAGE_SHELF, direction: 'OUT', quantity: '1', note: 'Made-up.' }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    const today = ((await ok('quality', 'GET', '/home/today')).items as Json[]).filter((entry) => entry.kind === 'GARMENT_ON_HOLD')
    expect(today.map((entry) => entry.words.sentence.params.place)).toContain('QUA-SHELF-1')
    // Within the hold place it moves freely.
    await ok('warehouse', 'POST', '/inventory/now/move', move(CAGE_SHELF, A.hold, { onHold: true }))
    await ok('warehouse', 'POST', '/inventory/now/move', move(A.hold, CAGE_SHELF, { onHold: true }))
    // The shelf is not carried out of the hold place, and no shelf with such garments becomes a good one.
    const version = async (id: string) => (await admin<{ version: number }>(`SELECT version FROM "Location" WHERE id = $1`, [id]))[0]!.version
    expect((await refused('warehouse', 'POST', `/inventory/locations/${CAGE_SHELF}/move`, { version: await version(CAGE_SHELF), parentId: null }, 409)).paths).toContain('refusal/HOLD_GOODS_THERE')
    expect((await refused('warehouse', 'POST', `/inventory/locations/${SECOND}/move`, { version: await version(SECOND), parentId: GOOD }, 409)).paths).toContain('refusal/GARMENTS_THERE')
    expect((await refused('warehouse', 'PATCH', `/inventory/locations/${SECOND}`, { version: await version(SECOND), kind: 'FINISHED_GOODS' }, 409)).paths).toContain('refusal/GARMENTS_THERE')
    // Taken away again, for the tests that follow.
    for (const [itemId, quantity] of [[JACKET, '1'], [ZIP, '4']]) await ok('warehouse', 'POST', '/inventory/scraps', { siteId: A.siteA1, itemId, fromLocationId: CAGE_SHELF, quantity, note: 'Made-up.' })
  })
})

describe('count', { timeout: 120_000 }, () => {
  const window = (query: string, session = 'warehouse') => ok(session, 'GET', `/inventory/now/count?siteId=${A.siteA1}&${query}`)
  const linesOf = (seen: Json, change: (line: Json) => string = (line) => line.says) => (seen.lines as Json[]).map((line) => ({ locationId: line.locationId, itemId: line.item.id, itemColourId: line.colour?.id ?? null, lotId: line.lot?.id ?? null, hideId: line.hide?.id ?? null, says: line.says, counted: change(line) }))

  it('one press counts a place and corrects the stock; the whole count goes back in one press', async () => {
    const before = await zipsAt(RACK)
    const seen = await window(`locationId=${RACK}`)
    expect(seen).toMatchObject({ place: { code: 'A3-2' }, countedBy: [], mayCorrect: true, tooMany: false, lines: [{ place: 'A3-2', item: { id: ZIP }, says: `${before}.0000` }] })
    const done = await ok('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: RACK, lines: linesOf(seen, (line) => String(Number(line.says) - 6)) })
    expect(done).toMatchObject({ lines: 1, differences: 1, waits: null, count: { number: expect.stringMatching(/\d/) } })
    expect(await zipsAt(RACK)).toBe(before - 6)
    // It is a count like every other: its record, applied, who counted.
    expect((await ok('warehouse', 'GET', `/inventory/stock-counts/${done.count.id}`)).number ?? (await ok('warehouse', 'GET', `/inventory/stock-counts/${done.count.id}`)).count.number).toBe(done.count.number)
    expect(await admin(`SELECT status::text AS s, "differenceAmount" AS d FROM "StockCount" WHERE id = $1`, [done.count.id])).toEqual([{ s: 'APPLIED', d: 720 }])
    const [act] = (await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&limit=1`)).acts
    expect(act).toMatchObject({ kind: 'COUNTED', count: { id: done.count.id, number: done.count.number, place: 'A3-2' }, things: [{ quantity: '-6.0000' }], back: { way: 'PRESS' } })
    expect(await back(act.id)).toMatchObject({ kind: 'COUNTED', count: { id: done.count.id } })
    expect(await zipsAt(RACK)).toBe(before)
    // Nothing different: the count is written, nothing moves.
    const same = await ok('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: RACK, lines: linesOf(seen) })
    expect(same).toMatchObject({ differences: 0, waits: null, actId: null })
  })

  it('a move in between is never written as a difference; what was found where none was is', async () => {
    const countsOf = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StockCount" WHERE "itemId" = $1`, [ZIP]))[0]!.n
    const written = await countsOf()
    const seen = await window(`itemId=${ZIP}&itemColourId=none`)
    const other = await ok('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin, quantity: '1' })
    const changed = await refused('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, itemId: ZIP, noColour: true, lines: linesOf(seen) }, 409)
    expect(changed.paths[0]).toBe('refusal/CHANGED')
    // The shelf it left says less than the window did; the one it came to is new in the count.
    expect(changed.paths.filter((path) => path.endsWith('/says') || path.startsWith('changed/'))).toHaveLength(2)
    // Nothing of the refused count stays.
    expect(await countsOf()).toBe(written)
    await back(other.actId)
    const found = await ok('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, itemId: ZIP, noColour: true, lines: [...linesOf(await window(`itemId=${ZIP}&itemColourId=none`)), { locationId: A.store, itemId: ZIP, says: '0', counted: '2' }] })
    expect(found).toMatchObject({ differences: 1, waits: null })
    expect(await zipsAt(A.store)).toBe(2)
    await back(found.actId)
    expect(await zipsAt(A.store)).toBe(0)
  })

  it('a big difference waits for a second person; a person who may not correct leaves it to one who may', async () => {
    await adjust(RACK, '9000')
    const before = await zipsAt(RACK)
    const seen = await window(`locationId=${RACK}`)
    const big = await ok('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: RACK, lines: linesOf(seen, () => '10') })
    expect(big).toMatchObject({ waits: 'SECOND_PERSON', actId: null })
    expect(await zipsAt(RACK)).toBe(before)
    // Until it is decided nobody counts it a second time.
    expect((await window(`locationId=${RACK}`)).countedBy).toEqual([big.count.number])
    const version = async () => (await admin<{ version: number }>(`SELECT version FROM "StockCount" WHERE id = $1`, [big.count.id]))[0]!.version
    await refused('warehouse', 'POST', `/inventory/stock-counts/${big.count.id}/approve`, { version: await version() }, 409)
    await ok('second', 'POST', `/inventory/stock-counts/${big.count.id}/approve`, { version: await version() }, 200)
    await ok('second', 'POST', `/inventory/stock-counts/${big.count.id}/apply`, { version: await version() }, 200)
    expect(await zipsAt(RACK)).toBe(10)
    // The next big one in one press: the second person says yes and writes it, and takes that press back alone in the first minutes.
    const found = await ok('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: RACK, lines: linesOf(await window(`locationId=${RACK}`), () => '9000') })
    expect(found.waits).toBe('SECOND_PERSON')
    const at = (await admin<{ version: number }>(`SELECT version FROM "StockCount" WHERE id = $1`, [found.count.id]))[0]!.version
    await refused('warehouse', 'POST', `/inventory/stock-counts/${found.count.id}/approve`, { version: at, write: true }, 409)
    const yes = await ok('second', 'POST', `/inventory/stock-counts/${found.count.id}/approve`, { version: at, write: true }, 200)
    expect(yes).toMatchObject({ count: { status: 'APPLIED' }, moves: [{ direction: 'IN', baseQuantity: '8990.0000' }] })
    expect(await zipsAt(RACK)).toBe(9000)
    expect(await ok('second', 'POST', `/inventory/now/acts/${yes.moves[0].id}/back`, {}, 200)).toMatchObject({ waits: null, moves: 1 })
    expect(await zipsAt(RACK)).toBe(10)
    const small = await ok('counter', 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: RACK, lines: linesOf(await window(`locationId=${RACK}`, 'counter'), () => '9') })
    expect(small.waits).toBe('CORRECTION')
    expect(await zipsAt(RACK)).toBe(10)
  })
})

describe('the history', { timeout: 120_000 }, () => {
  it('pages without a gap or a double, narrows to a material and a kind, and says where the way back of a delivery is', async () => {
    const all: Json[] = []
    for (let cursor: string | null = null; ; ) {
      const page: Json = await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&limit=7${cursor ? `&cursor=${cursor}` : ''}`)
      all.push(...page.acts)
      cursor = page.next
      if (!cursor) break
    }
    expect(new Set(all.map((act) => act.id)).size).toBe(all.length)
    const moves = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StockMove" WHERE "siteId" = $1`, [A.siteA1]))[0]!.n
    expect(all.reduce((sum, act) => sum + act.moves, 0)).toBe(moves)
    expect(all.find((act) => act.kind === 'CAME')).toMatchObject({ receipt: { number: 'SEED-GR-0001' }, back: { way: 'DELIVERY' } })
    expect(all.find((act) => act.kind === 'START')).toMatchObject({ back: { way: 'NONE', why: 'ITS_PAGE' } })
    // The seed cut 20 ft² of the first hide: it does not come back to the shelf.
    expect(all.find((act) => act.kind === 'GIVEN' && act.orders.length > 0 && act.things[0].hides === 1 && act.back.why === 'CUT')).toBeDefined()
    const zips = await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&itemId=${ZIP}&itemColourId=none&kind=COUNTED&limit=100`)
    expect(new Set(zips.acts.map((act: Json) => act.kind))).toEqual(new Set(['COUNTED']))
    expect(zips.acts.length).toBeGreaterThan(2)
  })
})

describe('one order with two work orders', { timeout: 120_000 }, () => {
  it('the second work order gets what the first one left: the oldest lot is not offered twice', async () => {
    const tape = newId()
    const second = newId()
    const line = newId()
    const [older, newer] = [newId(), newId()]
    await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-TAPE', 'name', 'Seed tape', 'kind', 'TRIM', 'tracking', 'LOT', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', '1', 'consumptionUom', 'PCS', 'consumptionFactor', '1'))).* FROM "Item" i WHERE i.id = $2`, [tape, A.lining])
    const client = db.admin
    await client.query('BEGIN')
    await client.query(`SET LOCAL session_replication_role = replica`)
    await client.query(`INSERT INTO "WorkOrder" SELECT (jsonb_populate_record(NULL::"WorkOrder", to_jsonb(w) || jsonb_build_object('id', $1::text, 'number', 'T-WO-TWO', 'batchNumber', 'T-BATCH-TWO', 'dueDate', '2027-02-01'))).* FROM "WorkOrder" w WHERE w.id = $2`, [second, A.workOrder])
    await client.query(`INSERT INTO "WorkOrderSize" SELECT (jsonb_populate_record(NULL::"WorkOrderSize", to_jsonb(z) || jsonb_build_object('id', gen_random_uuid()::text, 'workOrderId', $1::text))).* FROM "WorkOrderSize" z WHERE z."workOrderId" = $2`, [second, A.workOrder])
    await client.query(`INSERT INTO "BomLine" SELECT (jsonb_populate_record(NULL::"BomLine", to_jsonb(b) || jsonb_build_object('id', $1::text, 'seq', 95, 'itemId', $2::text, 'itemColourId', NULL, 'qty', '3', 'uom', 'PCS', 'wastagePct', '0', 'colourDependent', false, 'sizeDependent', false, 'placement', 'Hem'))).* FROM "BomLine" b WHERE b."itemId" = $3 LIMIT 1`, [line, tape, ZIP])
    for (const id of [A.workOrder, second]) {
      await client.query(
        `INSERT INTO "WorkOrderMaterial" SELECT (jsonb_populate_record(NULL::"WorkOrderMaterial", to_jsonb(m) || jsonb_build_object('id', gen_random_uuid()::text, 'workOrderId', $1::text, 'workOrderSizeId', s.id::text, 'bomLineId', $2::text, 'itemId', $3::text, 'itemColourId', NULL, 'quantity', (3 * s.quantity)::text, 'baseQuantity', (3 * s.quantity)::text, 'uom', 'PCS'))).* FROM "WorkOrderSize" s CROSS JOIN LATERAL (SELECT * FROM "WorkOrderMaterial" WHERE "itemId" = $4 LIMIT 1) m WHERE s."workOrderId" = $1::uuid`,
        [id, line, tape, ZIP],
      )
    }
    await client.query('COMMIT')
    for (const [id, day] of [[older, '2026-10-01'], [newer, '2026-11-01']] as const) await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, 'RELEASED', now(), $7::timestamptz)`, [id, A.tenant, A.companyA, A.siteA1, tape, `T-TAPE-${day}-${run}`, day])
    for (const [lotId, quantity] of [[older, '10'], [newer, '100']] as const) await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: tape, lotId, locationId: RACK, direction: 'IN', quantity, note: 'Made-up lot.' })
    const left = async (lotId: string) => Number((await admin<{ q: string }>(`SELECT sum(CASE WHEN "toLocationId" IS NOT NULL THEN "baseQuantity" ELSE -"baseQuantity" END)::text AS q FROM "StockMove" WHERE "lotId" = $1`, [lotId]))[0]!.q)
    // Each work order needs 21: the first empties the old lot and takes 11 of the new one, the second takes 14 of the new one.
    const done = await ok('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: tape, orderId: order, quantity: '35' })
    expect(done).toMatchObject({ given: '35.0000', over: '0.0000', workOrders: ['SEED-WO-0001', 'T-WO-TWO'] })
    expect([await left(older), await left(newer)]).toEqual([0, 75])
    await back(done.actId)
    expect([await left(older), await left(newer)]).toEqual([10, 100])
    // A lot that is only half used by the first one: 8 there, 25 asked, the rest from the next lot.
    await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: tape, lotId: older, locationId: RACK, direction: 'IN', quantity: '19', note: 'Made-up lot.' })
    expect((await ok('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: tape, orderId: order, quantity: '42' })).given).toBe('42.0000')
    expect([await left(older), await left(newer)]).toEqual([0, 87])
    // The same lot also lies at a workshop and in a van whose codes come first: a hand here takes it only from our shelf.
    const [shop, van] = [newId(), newId()]
    await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind, "partyId") VALUES ($1, $3, $4, $5, 'A0-SHOP', 'Made-up workshop', 'SUBCONTRACTOR', $6), ($2, $3, $4, $5, 'A0-VAN', 'Made-up van', 'TRANSIT', NULL)`, [shop, van, A.tenant, A.companyA, A.siteA1, A.supplier])
    await ok('warehouse', 'POST', '/inventory/transfers', { siteId: A.siteA1, itemId: tape, lotId: newer, fromLocationId: RACK, toLocationId: shop, quantity: '30' })
    await client.query('BEGIN')
    await client.query(`SET LOCAL session_replication_role = replica`)
    await client.query(`INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || jsonb_build_object('id', $1::text, 'toLocationId', $2::text, 'quantity', '9', 'baseQuantity', '9', 'idempotencyKey', $1::text))).* FROM "StockMove" m WHERE m."lotId" = $3 AND m."toLocationId" = $4 LIMIT 1`, [newId(), van, newer, shop])
    await client.query('COMMIT')
    const at = async (place: string) => Number((await admin<{ q: string }>(`SELECT coalesce(sum(CASE WHEN "toLocationId" = $2 THEN "baseQuantity" ELSE 0 END) - sum(CASE WHEN "fromLocationId" = $2 THEN "baseQuantity" ELSE 0 END), 0)::text AS q FROM "StockMove" WHERE "lotId" = $1`, [newer, place]))[0]!.q)
    const [rackNow, shopNow, vanNow] = [await at(RACK), await at(shop), await at(van)]
    const give = await ok('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: tape, workOrderId: second, quantity: '5', overReason: 'Made-up.' })
    expect([await at(RACK), await at(shop), await at(van)]).toEqual([rackNow - 5, shopNow, vanNow])
    await back(give.actId)
    // The old pick too; and it does not count what is outside as there.
    const pick = `/inventory/picking/work-orders/${second}/issue`
    await ok('warehouse', 'POST', pick, { lotId: newer, quantity: '5', overIssueReason: 'Made-up.' })
    expect([await at(RACK), await at(shop), await at(van)]).toEqual([rackNow - 5, shopNow, vanNow])
    expect((await refused('warehouse', 'POST', pick, { lotId: newer, quantity: String(rackNow), overIssueReason: 'Made-up.' }, 409)).paths).toContain('refusal/MORE_THAN_ON_HAND')
    await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: tape, lotId: newer, locationId: RACK, direction: 'IN', quantity: '44', note: 'Made-up lot.' })
    // Work that a second order shares is not this order's own: it is given to by its number, as the panel shows it.
    const needs = async () => (await item(tape, null)).needs as Json[]
    expect((await needs()).map((row) => [row.orderId, row.workOrders.length])).toEqual([[order, 2]])
    const shared = (await admin<{ id: string }>(`SELECT id FROM "WorkOrderSize" WHERE "workOrderId" = $1 ORDER BY id LIMIT 1`, [second]))[0]!.id
    const [otherLine] = await admin<{ id: string }>(`SELECT l.id FROM "SalesOrderLine" l WHERE l."orderId" <> $1 AND l."tenantId" = $2 LIMIT 1`, [order, A.tenant])
    const own = (await admin<{ line: string }>(`SELECT "salesOrderLineId" AS line FROM "WorkOrderSize" WHERE id = $1`, [shared]))[0]!.line
    const setLine = async (lineId: string) => {
      await client.query('BEGIN')
      await client.query(`SET LOCAL session_replication_role = replica`)
      await client.query(`UPDATE "WorkOrderSize" SET "salesOrderLineId" = $2 WHERE id = $1`, [shared, lineId])
      await client.query('COMMIT')
    }
    await setLine(otherLine!.id)
    expect((await needs()).map((row) => [row.orderId, row.workOrderId, row.workOrders]).sort()).toEqual([[order, null, ['SEED-WO-0001']], [null, second, ['T-WO-TWO']]].sort())
    // The first work order has its 21 already: nothing more is this order's own.
    expect((await refused('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: tape, orderId: order, quantity: '1' }, 409)).facts.needs).toBe('0.0000')
    const byNumber = await ok('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: tape, workOrderId: second, quantity: '1', overReason: 'Made-up.' })
    expect(byNumber.workOrders).toEqual(['T-WO-TWO'])
    await back(byNumber.actId)
    await setLine(own)
    // All there is, and not one more.
    expect((await refused('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: tape, orderId: order, quantity: '90', overReason: 'Made-up.' }, 409)).facts.free).toBe('87.0000')
  })
})

describe('a count beside other hands', { timeout: 120_000 }, () => {
  const window = () => ok('warehouse', 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${RACK}`)
  const zipLine = (seen: Json, counted: string) => ({ siteId: A.siteA1, locationId: RACK, lines: (seen.lines as Json[]).map((line) => ({ locationId: line.locationId, itemId: line.item.id, itemColourId: line.colour?.id ?? null, lotId: line.lot?.id ?? null, hideId: line.hide?.id ?? null, says: line.says, counted: line.item.id === ZIP ? counted : line.says })) })
  const waiting = async (n: number) => {
    for (let turn = 0; turn < 200; turn += 1) {
      if (Number((await admin<{ n: string }>(`SELECT count(*)::text AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`))[0]!.n) >= n) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('Nobody waits.')
  }

  it('goods another person takes in the same moment are not taken out twice', async () => {
    // The count that waited for somebody who may correct is given up: it holds the shelf.
    for (const open of await admin<{ id: string; version: number }>(`SELECT id, version FROM "StockCount" WHERE "locationId" = $1 AND status = 'SUBMITTED'`, [RACK])) await ok('warehouse', 'POST', `/inventory/stock-counts/${open.id}/cancel`, { version: open.version, reason: 'Made-up.' }, 200)
    await adjust(RACK, '100')
    const start = await zipsAt(RACK)
    const seen = await window()
    // The other person's move stands before the shelf's lock, not written yet, when the count begins.
    await db.admin.query('BEGIN')
    await db.admin.query(`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.stock', $1::uuid, $2::uuid, $3::uuid, $4::uuid, '-', '-', '-'), 0))`, [A.tenant, A.siteA1, RACK, ZIP])
    const move = call('second', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin, quantity: '20' })
    let count: ReturnType<typeof call> | undefined
    try {
      await waiting(1)
      count = call('warehouse', 'POST', '/inventory/now/count', zipLine(seen, String(start - 20)))
      await waiting(2)
    } finally {
      await db.admin.query('COMMIT')
    }
    const [moved, counted] = await Promise.all([move, count])
    expect(moved.statusCode, moved.body).toBe(201)
    expect(counted.statusCode, counted.body).toBe(409)
    expect(counted.json().error.issues[0].path).toBe('refusal/CHANGED')
    // The shelf holds what the hand left there.
    expect(await zipsAt(RACK)).toBe(start - 20)
    await back(moved.json().actId, 'second')
  })

  it('two counts of one shelf, the one that began first is written second: the difference counts once', async () => {
    const start = await zipsAt(RACK)
    const seen = await window()
    const began = Date.now()
    vi.setSystemTime(new Date(began + 60_000))
    const first = await ok('warehouse', 'POST', '/inventory/now/count', zipLine(seen, String(start - 6)))
    expect(first.waits).toBeNull()
    vi.setSystemTime(new Date(began))
    const late = await refused('second', 'POST', '/inventory/now/count', zipLine(seen, String(start - 6)), 409)
    expect(late.paths[0]).toBe('refusal/CHANGED')
    expect(late.error.issues.find((issue: Json) => issue.path.endsWith('/says')).message).toBe(`${start - 6}.0000`)
    expect(await zipsAt(RACK)).toBe(start - 6)
    vi.setSystemTime(new Date(began + 120_000))
    await back(first.actId)
  })
})

describe('the hold shelf has no side door', { timeout: 120_000 }, () => {
  const version = async (id: string) => (await admin<{ version: number }>(`SELECT version FROM "StockCount" WHERE id = $1`, [id]))[0]!.version

  it('a count that takes goods without a lot off the hold place waits for a second person, however small its value', async () => {
    await adjust(A.hold, '30')
    const [rack, held] = [await zipsAt(RACK), await zipsAt(A.hold)]
    const seen = await ok('warehouse', 'GET', `/inventory/now/count?siteId=${A.siteA1}&itemId=${ZIP}&itemColourId=none`)
    const body = (rackBy: number) => ({ siteId: A.siteA1, itemId: ZIP, noColour: true, lines: (seen.lines as Json[]).map((line) => ({ locationId: line.locationId, itemId: ZIP, itemColourId: null, lotId: null, hideId: null, says: line.says, counted: line.locationId === A.hold ? '0' : line.locationId === RACK ? String(Number(line.says) + rackBy) : line.says })) })
    const both = await ok('warehouse', 'POST', '/inventory/now/count', body(held))
    expect(both).toMatchObject({ waits: 'SECOND_PERSON', actId: null })
    expect([await zipsAt(RACK), await zipsAt(A.hold)]).toEqual([rack, held])
    // The person who counted does not say yes to it.
    await refused('warehouse', 'POST', `/inventory/stock-counts/${both.count.id}/approve`, { version: await version(both.count.id) }, 409)
    await ok('second', 'POST', `/inventory/stock-counts/${both.count.id}/approve`, { version: await version(both.count.id) }, 200)
    await ok('second', 'POST', `/inventory/stock-counts/${both.count.id}/apply`, { version: await version(both.count.id) }, 200)
    expect([await zipsAt(RACK), await zipsAt(A.hold)]).toEqual([rack + held, 0])
  })

  it('the old correction and the old count of a place do not take them off alone either; Quality may', async () => {
    await adjust(A.hold, '30')
    const out = { siteId: A.siteA1, itemId: ZIP, locationId: A.hold, direction: 'OUT', quantity: '30', note: 'They lie on the rack (made-up).' }
    expect((await refused('warehouse', 'POST', '/inventory/adjustments', out, 409)).paths).toContain('warehouse/HOLD_PLACE')
    expect((await refused('warehouse', 'POST', '/inventory/counts', { siteId: A.siteA1, locationId: A.hold, note: 'Made-up.', lines: [{ itemId: ZIP, counted: '0' }] }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    expect(await zipsAt(A.hold)).toBe(30)
    // More found there needs nobody; and Quality corrects it alone.
    await ok('warehouse', 'POST', '/inventory/adjustments', { ...out, direction: 'IN', quantity: '1' })
    await ok('owner', 'POST', '/inventory/adjustments', { ...out, quantity: '31' })
    expect(await zipsAt(A.hold)).toBe(0)
  })

  it('the place itself does not become a shelf while goods without a lot lie there; empty, it may', async () => {
    await adjust(A.hold, '30')
    const placeNow = async () => (await admin<{ kind: string; version: number; name: string }>(`SELECT kind::text AS kind, version, name FROM "Location" WHERE id = $1`, [A.hold]))[0]!
    const before = await placeNow()
    const retype = async (kind: string, status = 200) => {
      const body = { version: (await placeNow()).version, kind }
      return status === 200 ? ok('warehouse', 'PATCH', `/inventory/locations/${A.hold}`, body, 200) : refused('warehouse', 'PATCH', `/inventory/locations/${A.hold}`, body, status)
    }
    expect((await retype('BIN', 409)).paths).toContain('refusal/HOLD_GOODS_THERE')
    expect(await placeNow()).toEqual(before)
    // Another name is not another kind.
    await ok('warehouse', 'PATCH', `/inventory/locations/${A.hold}`, { version: before.version, name: `${before.name} 2` }, 200)
    await ok('owner', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: ZIP, locationId: A.hold, direction: 'OUT', quantity: '30', note: 'They are good (made-up).' })
    await retype('BIN')
    await retype('QUARANTINE')
    expect((await placeNow()).kind).toBe('QUARANTINE')
  })

  it('what was put on hold comes back to the shelf only by Quality, or by the one who put it there a moment ago', async () => {
    const put = () => ok('quality', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.hold, quantity: '30' })
    const rack = await zipsAt(RACK)
    await back((await put()).actId, 'quality')
    const act = await put()
    vi.setSystemTime(new Date(Date.now() + 2 * 86_400_000))
    const [seen] = (await ok('second', 'GET', `/inventory/now/history?siteId=${A.siteA1}&limit=1`)).acts
    expect(seen).toMatchObject({ id: act.actId, back: { way: 'NONE', why: 'QUALITY' } })
    expect((await refused('second', 'POST', `/inventory/now/acts/${act.actId}/back`, {}, 409)).paths).toContain('refusal/QUALITY')
    expect((await refused('second', 'POST', `/inventory/moves/${act.actId}/reverse`, { note: 'Made-up.' }, 409)).paths).toContain('warehouse/HOLD_PLACE')
    expect([await zipsAt(RACK), await zipsAt(A.hold)]).toEqual([rack - 30, 30])
    expect((await ok('owner', 'GET', `/inventory/now/history?siteId=${A.siteA1}&limit=1`)).acts[0].back).toEqual({ way: 'PRESS' })
    await back(act.actId, 'owner', { note: 'Looked at, they are good (made-up).' })
    expect(await zipsAt(RACK)).toBe(rack)
  })
})

describe('the second person of a big count', { timeout: 120_000 }, () => {
  const version = async (id: string) => (await admin<{ version: number }>(`SELECT version FROM "StockCount" WHERE id = $1`, [id]))[0]!.version
  const countRack = async (session: string, to: number) => {
    const seen = await ok(session, 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${RACK}`)
    return ok(session, 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: RACK, lines: (seen.lines as Json[]).map((line) => ({ locationId: line.locationId, itemId: line.item.id, itemColourId: line.colour?.id ?? null, lotId: line.lot?.id ?? null, hideId: line.hide?.id ?? null, says: line.says, counted: line.item.id === ZIP ? String(to) : line.says })) })
  }
  const yes = async (id: string) => {
    await ok('second', 'POST', `/inventory/stock-counts/${id}/approve`, { version: await version(id) }, 200)
    await ok('second', 'POST', `/inventory/stock-counts/${id}/apply`, { version: await version(id) }, 200)
  }

  it('one person’s small differences of a material add up over a month', async () => {
    await adjust(RACK, '2000')
    const start = await zipsAt(RACK)
    // 400 zips are worth less than the limit, twice 400 are not.
    const first = await countRack('warehouse', start - 400)
    expect(first.waits).toBeNull()
    // The made-up clock stays behind the database's: it refuses a place blocked in the future.
    vi.setSystemTime(new Date(Date.now() + 86_400_000))
    const again = await countRack('warehouse', start - 800)
    expect(again.waits).toBe('SECOND_PERSON')
    expect(await zipsAt(RACK)).toBe(start - 400)
    await ok('warehouse', 'POST', `/inventory/stock-counts/${again.count.id}/cancel`, { version: await version(again.count.id), reason: 'Made-up.' }, 200)
    // Another person's count is their own; what was taken back does not count; and after a month it begins again.
    const other = await countRack('second', start - 500)
    expect(other.waits).toBeNull()
    await back(other.actId)
    await back(first.actId, 'second')
    expect((await countRack('warehouse', start - 300)).waits).toBeNull()
    vi.setSystemTime(new Date(Date.now() + 31 * 86_400_000))
    expect((await countRack('warehouse', start - 600)).waits).toBeNull()
  })

  it('a count that needed a yes goes back with a yes: one press asks, nothing moves before, and it is asked once', async () => {
    await adjust(RACK, '5000')
    const start = await zipsAt(RACK)
    const big = await countRack('warehouse', 100)
    expect(big.waits).toBe('SECOND_PERSON')
    await yes(big.count.id)
    expect(await zipsAt(RACK)).toBe(100)
    const actNow = async () => (await ok('warehouse', 'GET', `/inventory/now/history?siteId=${A.siteA1}&itemId=${ZIP}&kind=COUNTED&limit=20`)).acts.find((act: Json) => act.count?.id === big.count.id)
    const act = await actNow()
    expect(act.back).toEqual({ way: 'PRESS', second: true })
    // Somebody used some of it since: only the difference goes back.
    await ok('warehouse', 'POST', '/inventory/now/move', { siteId: A.siteA1, itemId: ZIP, fromLocationId: RACK, toLocationId: A.bin, quantity: '40' })
    // The old way back of a single move is closed for it: before the way back is asked, while it waits, and after the yes.
    const [move] = await admin<{ id: string }>(`SELECT "moveId" AS id FROM "StockCountLine" WHERE "countId" = $1 AND "moveId" IS NOT NULL`, [big.count.id])
    const oldWay = async () => (await refused('second', 'POST', `/inventory/moves/${move!.id}/reverse`, { note: 'Made-up.' }, 409)).paths
    expect(await oldWay()).toContain('refusal/COUNT_NEEDS_TWO')
    const onMovements = (await ok('warehouse', 'GET', `/inventory/ledger?siteId=${A.siteA1}&itemId=${ZIP}&reasons=COUNT&limit=100`)).moves as Json[]
    expect(onMovements.find((row) => row.id === move!.id)).toMatchObject({ needsTwo: true, reversedById: null })
    expect(onMovements.some((row) => !row.needsTwo)).toBe(true)
    const asked = await back(act.id, 'warehouse', { note: 'We counted the wrong shelf (made-up).' })
    expect(await oldWay()).toContain('refusal/COUNT_NEEDS_TWO')
    expect(asked).toMatchObject({ moves: 0, count: { id: big.count.id }, waits: { id: expect.any(String), number: expect.stringMatching(/\d/) } })
    expect(await zipsAt(RACK)).toBe(60)
    expect((await actNow()).back).toEqual({ way: 'NONE', why: 'WAITS' })
    expect((await refused('second', 'POST', `/inventory/now/acts/${act.id}/back`, {}, 409)).paths).toContain('refusal/WAITS')
    await refused('warehouse', 'POST', `/inventory/stock-counts/${asked.waits.id}/approve`, { version: await version(asked.waits.id) }, 409)
    await yes(asked.waits.id)
    expect(await zipsAt(RACK)).toBe(start - 40)
    expect((await actNow()).back).toEqual({ way: 'NONE', why: 'TAKEN_BACK' })
    // The shelf's number moved once.
    expect(await oldWay()).toContain('refusal/COUNT_NEEDS_TWO')
    expect(await zipsAt(RACK)).toBe(start - 40)
    // Who wrote that way back takes their own press back: the first count stands again, and its way back can be asked again.
    const [wrote] = await admin<{ id: string }>(`SELECT "moveId" AS id FROM "StockCountLine" WHERE "countId" = $1 AND "moveId" IS NOT NULL`, [asked.waits.id])
    expect(await back(wrote!.id, 'second')).toMatchObject({ waits: null, moves: 1 })
    expect(await zipsAt(RACK)).toBe(60)
    expect((await actNow()).back).toEqual({ way: 'PRESS', second: true })
    expect((await ok('second', 'GET', `/inventory/stock-counts/${asked.waits.id}`)).count).toMatchObject({ status: 'APPLIED', takenBackAt: expect.any(String) })
    expect((await ok('second', 'GET', `/inventory/stock-counts/${big.count.id}`)).count.takenBackAt).toBeNull()
  })
})

describe('who is told, and who is named', { timeout: 120_000 }, () => {
  const person = async (session: string, name: string, permissions: readonly Permission[], over: { sites?: string[]; parties?: string[] } = {}) => {
    const id = (SESSIONS[session] as { actorId: string }).actorId
    const role = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, A.tenant, `${session.toLowerCase()}-${id.slice(-6)}@example.com`, name])
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, audience, permissions, "updatedAt") VALUES ($1, $2, $3, $3, 'OFFICE', $4, now())`, [role, A.tenant, `told-${session.toLowerCase()}`, ['home.view', ...permissions]])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "siteIds", "partyIds", "validFrom") VALUES ($1, $2, $3, $4, true, $5::uuid[], $6::uuid[], '2026-01-01')`, [newId(), A.tenant, id, role, over.sites ?? [], over.parties ?? []])
  }
  const told = async (countId: string) => {
    for (const event of await admin<Json>(`SELECT id, type, payload, "companyId", "siteId" FROM "OutboxEvent" WHERE type LIKE 'inventory.count_%' AND payload->>'countId' = $1 ORDER BY "occurredAt", id`, [countId])) {
      const eventId = event.id as string
      await fanOut(callerFor(database, systemContext(A.tenant, `told-${eventId}`)), { eventId, type: event.type, payload: event.payload, companyId: event.companyId, siteId: event.siteId } as never)
    }
    return admin<Json>(`SELECT u."displayName" AS who, n."messageKey" AS key, n.category::text AS category, n."recordType" AS type, n."recordLabel" AS label, n.params, n."doneAt" IS NOT NULL AS done FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE n."recordId" = $1 ORDER BY u."displayName"`, [countId])
  }
  const version = async (id: string) => (await admin<{ version: number }>(`SELECT version FROM "StockCount" WHERE id = $1`, [id]))[0]!.version
  const countZips = async (session: string, to: number) => {
    const seen = await ok(session, 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${RACK}`)
    return ok(session, 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: RACK, lines: (seen.lines as Json[]).map((line) => ({ locationId: line.locationId, itemId: line.item.id, itemColourId: line.colour?.id ?? null, lotId: line.lot?.id ?? null, hideId: line.hide?.id ?? null, says: line.says, counted: line.item.id === ZIP ? String(to) : line.says })) })
  }

  beforeAll(async () => {
    await person('warehouse', 'Seed Walter', WAREHOUSE)
    await person('second', 'Seed Sofia', WAREHOUSE)
    await person('counter', 'Seed Carla', ['inventory.stock.view', 'inventory.counts.view', 'inventory.counts.manage'])
    await person('viewer', 'Seed Vito', ['inventory.stock.view'])
    await person('otherSite', 'Seed Bruno', WAREHOUSE, { sites: [A.siteB1] })
    await person('otherBrand', 'Seed Olga', WAREHOUSE, { parties: [A.supplier] })
  })

  it('a count that needs a second person tells the others who may say yes, once, until it is in the stock; the history names both', async () => {
    await adjust(RACK, '5000')
    const start = await zipsAt(RACK)
    const big = await countZips('warehouse', start - 4000)
    expect(big.waits).toBe('SECOND_PERSON')
    const notices = await told(big.count.id)
    expect(notices).toEqual([{ who: 'Seed Sofia', key: 'notifications.counts.second', category: 'APPROVAL', type: 'StockCount', label: big.count.number, params: expect.objectContaining({ title: 'A3-2' }), done: false }])
    expect(JSON.stringify(notices)).not.toMatch(/amount|value|EUR|price|cost/i)
    expect(await told(big.count.id)).toHaveLength(1)
    // A yes alone moves nothing: the question is answered, and the others who may correct the stock are told to write it, the counter too.
    await ok('second', 'POST', `/inventory/stock-counts/${big.count.id}/approve`, { version: await version(big.count.id) }, 200)
    const bells = async () => (await told(big.count.id)).map((row) => [row.key.split('.').at(-1), row.who, row.done]).sort()
    expect(await bells()).toEqual([['approved', 'Seed Walter', false], ['second', 'Seed Sofia', true]])
    await ok('second', 'POST', `/inventory/stock-counts/${big.count.id}/apply`, { version: await version(big.count.id) }, 200)
    expect((await bells()).map(([, , done]) => done)).toEqual([true, true])
    // Taken back a moment later: who counted it hears that it is in the stock no more.
    const [wrote] = await admin<{ id: string }>(`SELECT "moveId" AS id FROM "StockCountLine" WHERE "countId" = $1 AND "moveId" IS NOT NULL`, [big.count.id])
    await back(wrote!.id, 'second')
    expect((await bells()).filter(([key]) => key === 'takenBack')).toEqual([['takenBack', 'Seed Walter', false]])
    expect((await ok('warehouse', 'GET', `/inventory/stock-counts/${big.count.id}`)).count).toMatchObject({ takenBackAt: expect.any(String), people: { takenBackBy: 'Seed Sofia' } })
    const act = (await ok('viewer', 'GET', `/inventory/now/history?siteId=${A.siteA1}&itemId=${ZIP}&kind=COUNTED&limit=20`)).acts.find((row: Json) => row.count?.id === big.count.id)
    expect(act).toMatchObject({ by: 'Seed Sofia', count: { countedBy: ['Seed Walter'] } })
  })

  it('a small count tells nobody; one of a person who may not correct the stock tells those who may; sent back, it ends', async () => {
    const start = await zipsAt(RACK)
    const small = await countZips('second', start - 10)
    expect(small.waits).toBeNull()
    expect(await told(small.count.id)).toEqual([])
    const waiting = await countZips('counter', start - 20)
    expect(waiting.waits).toBe('CORRECTION')
    expect((await told(waiting.count.id)).map((row) => [row.who, row.key, row.done])).toEqual([
      ['Seed Sofia', 'notifications.counts.apply', false],
      ['Seed Walter', 'notifications.counts.apply', false],
    ])
    await ok('second', 'POST', `/inventory/stock-counts/${waiting.count.id}/send-back`, { version: await version(waiting.count.id), reason: 'Count the lower shelf too (made-up).' }, 200)
    expect((await told(waiting.count.id)).map((row) => row.done)).toEqual([true, true])
  })
})

describe('what a customer gives of a thing we keep without lots', { timeout: 120_000 }, () => {
  it('comes in as a lot of theirs, goes to their own order first, is counted and goes back, and is never ours nor for another customer', async () => {
    const [mine] = await admin<{ party: string }>(`SELECT "partyId" AS party FROM "WorkOrder" WHERE id = $1`, [A.workOrder])
    const [other] = await admin<{ party: string }>(`SELECT id AS party FROM "Party" WHERE "tenantId" = $1 AND 'CUSTOMER' = ANY(roles::text[]) AND id <> $2 ORDER BY code LIMIT 1`, [A.tenant, mine!.party])
    const SHELF = newId()
    await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, 'A3-9', 'rack for what customers give', 'BIN')`, [SHELF, A.tenant, A.companyA, A.siteA1])
    await adjust(SHELF, '10')
    const numbers = async () => (await item(ZIP, null)).numbers as Json
    const start = await numbers()
    const zips = await zipsAt(SHELF)
    const canGive = async () => Number((await refused('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: ZIP, orderId: order, quantity: '99999', overReason: 'Made-up: all there is' }, 409)).facts.free)
    const before = await canGive()
    const come = async (party: string, quantity: string) => ok('receiver', 'POST', '/inventory/receipts/customer', { siteId: A.siteA1, partyId: party, locationId: SHELF, lines: [{ itemId: ZIP, quantity, uom: 'PCS' }] })
    const theirs = await come(mine!.party, '6')
    const others = await come(other!.party, '9')
    const lotOf = async (receiptId: string) => (await admin<{ id: string; code: string; owner: string }>(`SELECT l.id, l.code, l."ownerPartyId" AS owner FROM "Lot" l JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1`, [receiptId]))[0]!
    const [lot, otherLot] = [await lotOf(theirs.receipt.id), await lotOf(others.receipt.id)]
    expect([lot.owner, otherLot.owner]).toEqual([mine!.party, other!.party])
    // Not ours: what is there, what is free and what is missing for orders are as before; theirs is said beside it.
    expect(await numbers()).toEqual({ ...start, ofCustomers: '15.0000' })
    const rows = ((await list()).rows as Json[]).filter((row) => row.item.id === ZIP && row.hold === null)
    expect(rows.filter((row) => row.owner !== null).map((row) => row.there).sort()).toEqual(['6.0000', '9.0000'])
    // Given to its own customer's order: theirs first, then ours, never the other customer's.
    const lotsGiven = async (actId: string) => (await admin<{ lot: string | null; q: string }>(`SELECT "lotId" AS lot, sum("baseQuantity")::float8::text AS q FROM "StockMove" WHERE "idempotencyKey" LIKE (SELECT split_part("idempotencyKey", ':', 1) || ':' || split_part("idempotencyKey", ':', 2) || '%' FROM "StockMove" WHERE id = $1) GROUP BY 1 ORDER BY 1 NULLS LAST`, [actId])).map((row) => [row.lot, row.q])
    const give = (quantity: string, over: Json = {}) => ok('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: ZIP, orderId: order, quantity, ...over })
    const done = await give('7')
    expect(await lotsGiven(done.actId)).toEqual([[lot.id, '6'], [null, '1']])
    await back(done.actId)
    // The scan of the thing at the old pick list, and what comes back unused, name no lot: theirs all the same.
    const picked = (await ok('warehouse', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { itemId: ZIP, quantity: '2' })).issue
    expect((await admin<{ lot: string }>(`SELECT "lotId" AS lot FROM "StockMove" WHERE id = $1`, [picked.id]))[0]!.lot).toBe(lot.id)
    const came = (await ok('warehouse', 'POST', `/inventory/picking/work-orders/${A.workOrder}/return`, { itemId: ZIP, quantity: '2', toLocationId: SHELF })).return
    expect(came.move.lotId).toBe(lot.id)
    // All that this order could get: ours as before and their six, none of the other customer's nine.
    expect(await canGive()).toBe(before + 6)
    // Another customer's lot, named: nobody knows it here.
    await refused('warehouse', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { lotId: otherLot.id, quantity: '1' }, 400)
    // Counted as theirs, on a line of its own.
    const window = await ok('warehouse', 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${SHELF}`)
    const lines = (window.lines as Json[]).filter((line) => line.item.id === ZIP)
    // Whose it is stands beside theirs, so nobody counts both on our line.
    expect(lines.map((line) => [line.lot?.code ?? null, line.owner !== null]).sort()).toEqual([[lot.code, true], [otherLot.code, true], [null, false]].sort())
    expect(lines.map((line) => [line.lot?.code ?? null, Number(line.says)]).sort()).toEqual([[lot.code, 6], [otherLot.code, 9], [null, zips]].sort())
    // In no value of ours, also where the thing has a usual cost; the old list says theirs beside ours, and so does "why this number".
    await admin(`UPDATE "Item" SET "standardCost" = 2, currency = 'EUR' WHERE id = $1`, [ZIP])
    const overview = await ok('owner', 'GET', `/inventory/stock?siteId=${A.siteA1}&itemId=${ZIP}`)
    const total = (overview.items as Json[]).find((entry) => entry.itemId === ZIP)!
    expect([Number(total.ofCustomers), total.value]).toEqual([15, (Number(total.onHand) - 15) * 200])
    expect((overview.rows as Json[]).filter((row) => row.ofCustomer).map((row) => [row.unitCost, row.value])).toEqual([[null, null], [null, null]])
    expect(Number((await ok('owner', 'GET', `/inventory/why?siteId=${A.siteA1}&itemId=${ZIP}`)).ofCustomers)).toBe(15)
    // Back to who gave it.
    await ok('receiver', 'POST', '/inventory/receipts/customer/returns', { siteId: A.siteA1, partyId: other!.party, lines: [{ lotId: otherLot.id, fromLocationId: SHELF, quantity: '9' }] })
    expect((await numbers()).ofCustomers).toBe('6.0000')
    // Whose it is never changes, and a thing of ours has no lot.
    await expect(admin(`UPDATE "Lot" SET "ownerPartyId" = NULL WHERE id = $1`, [lot.id])).rejects.toThrow(/never changed/)
    await expect(admin(`INSERT INTO "Lot" SELECT (jsonb_populate_record(NULL::"Lot", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid()::text, 'code', 'T-OURS', 'ownerPartyId', NULL, 'receiptLineId', NULL))).* FROM "Lot" l WHERE l.id = $1`, [lot.id])).rejects.toThrow(/or a customer's own goods, has lots/)
  })
})

describe('a few of theirs beside many of ours', { timeout: 120_000 }, () => {
  it('ours is given while theirs lies elsewhere or is on hold, by the tablet and by the office; a reservation counts theirs for nobody else', async () => {
    const [mine] = await admin<{ party: string; code: string }>(`SELECT w."partyId" AS party, i.code FROM "WorkOrder" w, "Item" i WHERE w.id = $1 AND i.id = $2`, [A.workOrder, ZIP])
    // Three customers: whose work it is, one who gives something too, and whose order keeps ours (the small world has one buyer: its other
    // order is a third one's for this test).
    const [other, third] = await admin<{ party: string }>(`SELECT id AS party FROM "Party" WHERE "tenantId" = $1 AND 'CUSTOMER' = ANY(roles::text[]) AND id <> $2 ORDER BY code LIMIT 2`, [A.tenant, mine!.party])
    const [line] = await admin<{ id: string }>(`SELECT l.id FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l."tenantId" = $1 AND o.id <> $2 AND o.status IN ('CONFIRMED', 'IN_PRODUCTION') AND l."companyId" = $3 AND (l."siteId" IS NULL OR l."siteId" = $4) ORDER BY o.number LIMIT 1`, [A.tenant, order, A.companyA, A.siteA1])
    const buyer = async (party: string) => {
      await admin('SET session_replication_role = replica')
      await admin(`UPDATE "SalesOrderLine" SET "partyId" = $2 WHERE id = $1`, [line!.id, party])
      await admin('SET session_replication_role = DEFAULT')
    }
    await buyer(third!.party)
    const [B1, A3] = [newId(), newId()]
    for (const [id, code] of [[B1, 'B9-1'], [A3, 'B9-3']]) await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, $5, 'a made-up shelf', 'BIN')`, [id, A.tenant, A.companyA, A.siteA1, code])
    await adjust(A3, '100')
    const come = async (party: string, quantity: string) => {
      const { receipt } = await ok('receiver', 'POST', '/inventory/receipts/customer', { siteId: A.siteA1, partyId: party, locationId: B1, lines: [{ itemId: ZIP, quantity, uom: 'PCS' }] })
      return (await admin<{ id: string; code: string }>(`SELECT l.id, l.code FROM "Lot" l JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1`, [receipt.id]))[0]!
    }
    // Nothing else of theirs is in the house: what the test before left goes home.
    for (const left of await admin<{ id: string; at: string; q: string }>(`SELECT l.id, m."toLocationId" AS at, sum(m."baseQuantity")::text AS q FROM "Lot" l JOIN "StockMove" m ON m."lotId" = l.id AND m."toLocationId" IS NOT NULL WHERE l."ownerPartyId" = $1 AND l."itemId" = $2 GROUP BY 1, 2`, [mine!.party, ZIP])) {
      const [{ here }] = (await admin<{ here: string }>(`SELECT (sum(CASE WHEN "toLocationId" = $2 THEN "baseQuantity" ELSE 0 END) - sum(CASE WHEN "fromLocationId" = $2 THEN "baseQuantity" ELSE 0 END))::text AS here FROM "StockMove" WHERE "lotId" = $1`, [left.id, left.at])) as [{ here: string }]
      if (Number(here) > 0) await ok('receiver', 'POST', '/inventory/receipts/customer/returns', { siteId: A.siteA1, partyId: mine!.party, lines: [{ lotId: left.id, fromLocationId: left.at, quantity: here }] })
    }
    const five = await come(mine!.party, '5')

    // The pick list: a stop for theirs with its lot, a stop for ours without one.
    const stops = async () => {
      const { stops: all } = await ok('floor', 'GET', `/inventory/pick-lists/work-orders/${A.workOrder}`)
      return (all as Json[]).filter((stop) => stop.itemId === ZIP).map((stop) => [stop.lotCode, Number(stop.quantity)])
    }
    const all = await stops()
    expect(all.filter(([lot]) => lot !== null)).toEqual([[five.code, 5]])
    expect(all.reduce((sum, [, quantity]) => sum + Number(quantity), 0)).toBe(7)

    const lotOf = async (moveId: string) => (await admin<{ lot: string | null; q: string }>(`SELECT "lotId" AS lot, "baseQuantity"::float8::text AS q FROM "StockMove" WHERE id = $1`, [moveId]))[0]!
    const tablet = async (body: Json) => {
      const { issue } = await ok('floor', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, body)
      const what = await lotOf(issue.id)
      await ok('warehouse', 'POST', `/inventory/picking/moves/${issue.moves[0].id}/reverse`, { note: 'Made-up: put back.' })
      return what
    }
    // The stop of ours sends the thing, its place and how many: ours, although five of theirs lie on another shelf.
    expect(await tablet({ code: mine!.code, fromLocationId: A3, quantity: '7' })).toEqual({ lot: null, q: '7' })
    expect(await tablet({ code: mine!.code, fromLocationId: A3, quantity: '3' })).toEqual({ lot: null, q: '3' })
    // Not said from where: theirs when there is enough of it, else ours.
    expect(await tablet({ code: mine!.code, quantity: '4' })).toEqual({ lot: five.id, q: '4' })
    expect(await tablet({ code: mine!.code, quantity: '7' })).toEqual({ lot: null, q: '7' })
    // The stop of theirs names their lot.
    expect(await tablet({ code: five.code, fromLocationId: B1, quantity: '5' })).toEqual({ lot: five.id, q: '5' })

    // Their five on hold: they are on no stop, and they stop nobody.
    const hold = newId()
    await admin(
      `INSERT INTO "QualityHold" (id, "tenantId", "companyId", "siteId", "subjectType", "subjectIds", "reasonCode", "reasonNote", "placedAt", number)
       SELECT $1, $2, $3, $4, 'Lot', ARRAY[$5]::uuid[], 'QUALITY_CHECK', 'A made-up hold.', now(), 'HLD-T-' || gen_random_uuid()`,
      [hold, A.tenant, A.companyA, A.siteA1, five.id],
    )
    expect((await stops()).every(([lot]) => lot === null)).toBe(true)
    expect(await tablet({ code: mine!.code, quantity: '4' })).toEqual({ lot: null, q: '4' })
    const given = await ok('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: ZIP, orderId: order, quantity: '7' })
    expect((await lotOf(given.actId)).lot).toBeNull()
    await back(given.actId)
    // Good again (the made-up row goes; a real one is released with a signature).
    await admin('SET session_replication_role = replica')
    await admin(`DELETE FROM "QualityHold" WHERE id = $1`, [hold])
    await admin('SET session_replication_role = DEFAULT')

    // What another customer gives is not free for us: the number of what can be kept is ours alone.
    const free = async () => Number((await ok('warehouse', 'GET', `/inventory/reservations/availability?siteId=${A.siteA1}&itemId=${ZIP}`)).figures.available)
    const ours = await free()
    await come(other!.party, '20')
    expect(await free()).toBe(ours)
    const keep = (quantity: string, over: Json = {}) => ({ siteId: A.siteA1, salesOrderLineId: line!.id, lines: [{ itemId: ZIP, quantity, ...over }] })
    await refused('receiver', 'POST', '/inventory/reservations', keep(String(ours + 1)), 409)
    // Another customer's lot, named: the reason is said to who reaches them both.
    await refused('receiver', 'POST', '/inventory/reservations', { siteId: A.siteA1, salesOrderLineId: line!.id, lines: [{ lotId: five.id, quantity: '1' }] }, 409)
    const kept = await ok('receiver', 'POST', '/inventory/reservations', keep(String(ours)))
    // All of ours is kept for that order: this one gets none of it, only its own five.
    await refused('floor', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { code: mine!.code, fromLocationId: A3, quantity: '7' }, 409)
    expect(await tablet({ code: mine!.code, quantity: '5' })).toEqual({ lot: five.id, q: '5' })
    const own = await refused('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: ZIP, orderId: order, quantity: '6' }, 409)
    expect(Number(own.facts.free)).toBe(5)
    await ok('receiver', 'POST', '/inventory/reservations/release', { reservations: kept.reservations.map((row: Json) => ({ id: row.id, version: row.version })), reason: 'Made-up.' }, 200)
    await buyer(mine!.party)

    // Two of theirs are not found: it has no cost of ours, so a second person is asked, and they read whose it is.
    const counted = await ok('warehouse', 'POST', '/inventory/now/count', { siteId: A.siteA1, locationId: B1, lines: ((await ok('warehouse', 'GET', `/inventory/now/count?siteId=${A.siteA1}&locationId=${B1}`)).lines as Json[]).map((entry) => ({ locationId: B1, itemId: entry.item.id, itemColourId: null, lotId: entry.lot.id, hideId: null, says: entry.says, counted: entry.lot.id === five.id ? '3' : entry.says })) })
    expect((await ok('second', 'GET', `/inventory/stock-counts/${counted.count.id}`)).count.status).toBe('SUBMITTED')
    const { lines: read } = await ok('second', 'GET', `/inventory/stock-counts/${counted.count.id}/lines`)
    expect((read as Json[]).map((entry) => [entry.lot.code, typeof entry.owner]).sort()).toEqual(expect.arrayContaining([[five.code, 'string']]))
    expect((read as Json[]).find((entry) => entry.lot.id === five.id)!.owner).toBe((await admin<{ name: string }>(`SELECT coalesce("tradeName", "legalName") AS name FROM "Party" WHERE id = $1`, [mine!.party]))[0]!.name)
  })
})

describe('what no order counts', { timeout: 60_000 }, () => {
  it('sewing thread says so: no number for orders and nothing missing, but what is here, and it can be given', async () => {
    const before = await item(ZIP, null)
    expect(Number(before.numbers.forOrders)).toBeGreaterThan(0)
    const kind = async (value: string) => {
      await admin('SET session_replication_role = replica')
      await admin(`UPDATE "Item" SET kind = $2::"ItemKind" WHERE id = $1`, [ZIP, value])
      await admin('SET session_replication_role = DEFAULT')
    }
    await kind('THREAD')
    try {
      const now = await item(ZIP, null)
      expect(now.numbers).toMatchObject({ there: before.numbers.there, forOrders: null, missing: null })
      expect(now.short).toBeNull()
      expect(now.needs).toEqual(before.needs)
      const row = ((await list()).rows as Json[]).find((entry) => entry.item.id === ZIP && entry.hold === null && entry.owner === null)!
      expect([row.forOrders, row.missing, row.there]).toEqual([null, null, before.numbers.there])
      const given = await ok('warehouse', 'POST', '/inventory/now/give', { siteId: A.siteA1, itemId: ZIP, orderId: order, quantity: '1' })
      await back(given.actId)
    } finally {
      await kind('TRIM')
    }
  })
})

describe('a very long act', { timeout: 120_000 }, () => {
  it('a count of more lines than one post of the ledger holds goes back in one press', async () => {
    const start = await zipsAt(RACK)
    const long = newId()
    await db.admin.query('BEGIN')
    await db.admin.query(`SET LOCAL session_replication_role = replica`)
    await db.admin.query(
      `INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || jsonb_build_object('id', gen_random_uuid()::text, 'reason', 'COUNT', 'fromLocationId', NULL, 'toLocationId', $1::text, 'quantity', '1', 'baseQuantity', '1', 'reversalOfId', NULL, 'note', 'Made-up count.', 'idempotencyKey', 'inventory.count:' || $2::text || ':' || n, 'createdAt', to_jsonb(now() - interval '40 days')))).* FROM (SELECT * FROM "StockMove" WHERE "itemId" = $3 AND "toLocationId" = $1::uuid AND reason = 'ADJUSTMENT' LIMIT 1) m CROSS JOIN generate_series(1, 730) n`,
      [RACK, long, ZIP],
    )
    await db.admin.query('COMMIT')
    expect(await zipsAt(RACK)).toBe(start + 730)
    const [one] = await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "idempotencyKey" = $1`, [`inventory.count:${long}:7`])
    expect(await back(one!.id)).toMatchObject({ kind: 'COUNTED', moves: 730 })
    expect(await zipsAt(RACK)).toBe(start)
    // It stays one act in the history, taken back as a whole.
    expect((await refused('warehouse', 'POST', `/inventory/now/acts/${one!.id}/back`, {}, 409)).paths).toContain('refusal/TAKEN_BACK')
  })
})
