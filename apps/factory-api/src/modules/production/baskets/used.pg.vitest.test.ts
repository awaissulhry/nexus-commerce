import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * What a work gets without a person choosing, on the local stack: "Give all to this work" in the office and "All used?" where a basket was
 * cut, with the app's real routes on a throwaway PostgreSQL 17 database (row-level security, the guards of the stock and of the scans are
 * real) and the factory-db seeds: SEED-WO-0001 makes seven jackets of black and red leather, a grey lining and protectors; one black hide
 * went to it already, one lies in the store with 120 m of the lining. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/baskets/used`.
 */

let h: Harness
let app: FastifyInstance

const ns = 'basket-used'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  brand: idOf('party:P1'),
  supplier: idOf('party:P2'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  leather: idOf('product:item:leather'),
  black: idOf('product:item-colour:leather:BLK'),
  lining: idOf('product:item:lining'),
  grey: idOf('product:item-colour:lining:GRY'),
  hide2: idOf('inventory:hide:H2'),
  bin: idOf('inventory:location:A1-STORE-01'),
  phone: newId(),
  leadPhone: newId(),
  tabletB: newId(),
}
const WAREHOUSE: Permission[] = ['workorders.view', 'inventory.stock.view', 'inventory.issue', 'inventory.adjust', 'inventory.reverse', 'inventory.reserve']
const grantOf = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId, siteId, deviceId, grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office([grantOf(WAREHOUSE)]),
  viewer: office([grantOf(['workorders.view', 'inventory.stock.view'])]),
  otherBrand: office([grantOf(WAREHOUSE, [A.supplier])]),
  // Who cuts reports baskets, and holds no right of the warehouse.
  cutter: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  other: floorAt(A.leadPhone, A.lead, ['floor.work', 'production.scan']),
  guest: floorAt(A.phone, A.operator, ['floor.work']),
  elsewhere: floorAt(A.tabletB, A.operator, ['floor.work', 'production.scan'], A.siteB1, A.companyB),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function past(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `use-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown, key = freshKey()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = method === 'POST' ? 201 : 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const giveAll = (session = 'warehouse', key?: string) => ok(session, 'POST', `/inventory/now/work/${A.wo1}/give-all`, {}, 201, key)
const back = (session: string, actId: string) => call(session, 'POST', `/inventory/now/acts/${actId}/back`, {})
const asks = async (bundleId = A.bundle1, session = 'cutter') => (await ok(session, 'GET', `/production/baskets/${bundleId}/used`)).asks as Json[]
const used = (bundleId: string, body: Json = {}, session = 'cutter', key?: string) => ok(session, 'POST', `/production/baskets/${bundleId}/used`, body, 201, key)
/** What the work holds of a material, and what lies in the store of it. */
const atWork = async (itemId: string, colourId: string) => Number((await admin<{ q: string }>(`SELECT coalesce(sum(CASE WHEN "fromLocationId" IS NOT NULL THEN "baseQuantity" ELSE -"baseQuantity" END), 0)::text AS q FROM "StockMove" WHERE "workOrderId" = $1 AND "itemId" = $2 AND "itemColourId" = $3`, [A.wo1, itemId, colourId]))[0]!.q)
const inStore = async (itemId: string, colourId: string) => Number((await admin<{ q: string }>(`SELECT coalesce(sum(CASE WHEN "toLocationId" = $1 THEN "baseQuantity" ELSE -"baseQuantity" END), 0)::text AS q FROM "StockMove" WHERE $1 IN ("toLocationId", "fromLocationId") AND "itemId" = $2 AND "itemColourId" = $3`, [A.bin, itemId, colourId]))[0]!.q)
const line = (answer: Json, list: 'given' | 'leftOut', itemId: string, colourId: string | null) => (answer[list] as Json[]).find((row) => row.itemId === itemId && row.itemColourId === colourId)
/** A made-up second lot of the lining, or a hide of the black leather, found in the store. */
async function lotOfLining(code: string, quantity: string): Promise<string> {
  const id = newId()
  await past(`INSERT INTO "Lot" SELECT (jsonb_populate_record(NULL::"Lot", to_jsonb(l) || jsonb_build_object('id', $1::text, 'code', $2::text, 'receiptLineId', NULL))).* FROM "Lot" l WHERE l."itemId" = $3 AND l."itemColourId" = $4 AND l.code = 'SEED-LOT-LIN-01'`, [id, code, A.lining, A.grey])
  await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: A.lining, itemColourId: A.grey, lotId: id, locationId: A.bin, direction: 'IN', quantity, note: 'Made-up stock.' })
  return id
}
async function hideOfBlack(code: string, area: string, lotId: string | null = null): Promise<string> {
  const id = newId()
  await past(`INSERT INTO "Hide" SELECT (jsonb_populate_record(NULL::"Hide", to_jsonb(x) || jsonb_build_object('id', $1::text, 'code', $2::text, 'area', $3::text, 'baseArea', $3::text, 'lotId', coalesce($5, x."lotId"::text)))).* FROM "Hide" x WHERE x.id = $4`, [id, code, area, A.hide2, lotId])
  await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: A.leather, itemColourId: A.black, lotId: (await admin<{ lotId: string }>('SELECT "lotId" FROM "Hide" WHERE id = $1', [id]))[0]!.lotId, hideId: id, locationId: A.bin, direction: 'IN', quantity: area, note: 'Made-up stock.' })
  return id
}
const codeOf = async (bundleId: string) => (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [bundleId]))[0]!.code
async function done(bundleId: string, good: number): Promise<void> {
  const clientScanId = freshKey()
  const response = await app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': 'cutter', 'idempotency-key': clientScanId }, payload: { code: await codeOf(bundleId), good, clientScanId } })
  expect(response.statusCode, response.body).toBeLessThan(300)
}

beforeAll(async () => {
  h = await startHarness('basket_used')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduction({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  // Site A1 names workers: the team leader acknowledged the information notice too (the seeds acknowledge it for the operator only).
  for (const [id, siteId, companyId, name] of [[A.phone, A.siteA1, A.companyA, 'Cutting tablet'], [A.leadPhone, A.siteA1, A.companyA, 'Second tablet'], [A.tabletB, A.siteB1, A.companyB, 'Tablet of B1']] as const)
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', $5, 'TABLET', 'ACTIVE', now())`, [id, A.tenant, companyId, siteId, name])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('give all to this work', { timeout: 120_000 }, () => {
  it('gives what is here in one lot, names what is short or not here, and goes back whole in one press', async () => {
    const answer = await giveAll()
    expect(answer.nothing).toBe(false)
    expect(answer.given).toEqual([{ itemId: A.lining, itemColourId: A.grey, name: expect.any(String), colour: expect.any(String), uom: 'M', quantity: '13.2300', hides: 0, hideCodes: [], lots: ['SEED-LOT-LIN-01'], places: ['A1-STORE-01'], short: '0.0000' }])
    expect(line(answer, 'leftOut', A.leather, A.black)).toMatchObject({ why: 'SHORT', needs: '148.9600', here: '51.8000' })
    expect(answer.leftOut).toHaveLength(3)
    expect((answer.leftOut as Json[]).filter((row) => row.why === 'NONE_HERE')).toHaveLength(2)
    expect(JSON.stringify(answer)).not.toMatch(/price|cost|value/i)
    expect([await atWork(A.lining, A.grey), await inStore(A.lining, A.grey)]).toEqual([13.23, 106.77])
    expect((await back('warehouse', answer.actId)).statusCode).toBe(200)
    expect([await atWork(A.lining, A.grey), await inStore(A.lining, A.grey)]).toEqual([0, 120])
  })

  it('leather: as many whole hides of the one lot as it takes; one act with the lining, and one way back', async () => {
    await hideOfBlack('T-HIDE-A', '60')
    await hideOfBlack('T-HIDE-B', '50')
    await hideOfBlack('T-HIDE-C', '45')
    const key = freshKey()
    const answer = await giveAll('warehouse', key)
    expect(line(answer, 'given', A.leather, A.black)).toMatchObject({ hides: 3, uom: 'FT2', places: ['A1-STORE-01'], short: '0.0000' })
    // Who fetches it reads which hides, and where they lie.
    expect(line(answer, 'given', A.leather, A.black)!.hideCodes).toEqual(expect.arrayContaining(['T-HIDE-A', 'T-HIDE-B']))
    expect(line(answer, 'leftOut', A.leather, A.black)).toBeUndefined()
    const given = await atWork(A.leather, A.black)
    expect(given).toBeGreaterThanOrEqual(202.16)
    // The answer was lost and the press sent again: the same act, nothing twice.
    expect(await giveAll('warehouse', key)).toEqual(answer)
    // Pressed again: it has all that is here for it.
    expect(await giveAll()).toMatchObject({ actId: null, given: [] })
    expect(await atWork(A.leather, A.black)).toBe(given)
    expect((await back('warehouse', answer.actId)).statusCode).toBe(200)
    expect([await atWork(A.leather, A.black), await inStore(A.leather, A.black), await atWork(A.lining, A.grey)]).toEqual([53.2, 206.8, 0])
  })

  it('several lots: nobody guesses, it is named; a lot on hold is none to choose', async () => {
    const second = await lotOfLining('T-LOT-LIN-2', '30')
    const asked = await giveAll()
    expect(line(asked, 'leftOut', A.lining, A.grey)).toMatchObject({ why: 'SEVERAL_LOTS', needs: '13.2300', here: '150.0000' })
    // The leather went all the same: one material that waits for a person stops no other.
    expect(line(asked, 'given', A.leather, A.black)).toMatchObject({ hides: 3 })
    expect((await back('warehouse', asked.actId)).statusCode).toBe(200)
    await past(`UPDATE "Lot" SET "qualityStatus" = 'QUARANTINE' WHERE id = $1`, [second])
    const answer = await giveAll()
    expect(line(answer, 'given', A.lining, A.grey)).toMatchObject({ quantity: '13.2300' })
    expect(await admin('SELECT 1 FROM "StockMove" WHERE "lotId" = $1 AND "workOrderId" = $2', [second, A.wo1])).toEqual([])
    expect((await back('warehouse', answer.actId)).statusCode).toBe(200)
    await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: A.lining, itemColourId: A.grey, lotId: second, locationId: A.bin, direction: 'OUT', quantity: '30', note: 'Made-up stock, gone again.' })
  })

  it('what an approved substitute stands for is not needed any more: neither here nor where it is cut', async () => {
    const plan = (await admin<{ bomLineId: string; styleRevisionId: string }>('SELECT m."bomLineId", w."styleRevisionId" FROM "WorkOrderMaterial" m JOIN "WorkOrder" w ON w.id = m."workOrderId" WHERE m."workOrderId" = $1 AND m."itemId" = $2 LIMIT 1', [A.wo1, A.lining]))[0]!
    const other = newId()
    await past(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'T-LIN-OTHER'))).* FROM "Item" i WHERE i.id = $2`, [other, A.lining])
    const substitute = newId()
    await past(
      `INSERT INTO "MaterialSubstitution" (id, "tenantId", "siteId", "workOrderId", "styleRevisionId", "bomLineId", "fromItemId", "toItemId", quantity, uom, "baseQuantity", reason, "ruleAnswer", status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 13.23, 'M', 13.23, 'Made-up substitute.', '{}', 'APPROVED')`,
      [substitute, A.tenant, A.siteA1, A.wo1, plan.styleRevisionId, plan.bomLineId, A.lining, other],
    )
    const answer = await giveAll()
    expect(line(answer, 'given', A.lining, A.grey)).toBeUndefined()
    expect(line(answer, 'leftOut', A.lining, A.grey)).toBeUndefined()
    expect((await back('warehouse', answer.actId)).statusCode).toBe(200)
    const cut = (await ok('cutter', 'GET', `/production/baskets/${A.bundle1}/cut-from`)).materials as Json[]
    expect(cut.find((row) => row.itemId === A.lining)).toMatchObject({ given: false, lots: [], places: [], why: null, instead: [expect.any(String)] })
    await past('DELETE FROM "MaterialSubstitution" WHERE id = $1', [substitute])
    const again = await giveAll()
    expect(line(again, 'given', A.lining, A.grey)).toMatchObject({ quantity: '13.2300' })
    expect((await back('warehouse', again.actId)).statusCode).toBe(200)
  })

  it('needs the right of the warehouse, and the work of a customer one reaches', async () => {
    expect((await call('viewer', 'POST', `/inventory/now/work/${A.wo1}/give-all`, {})).statusCode).toBe(403)
    expect((await call('otherBrand', 'POST', `/inventory/now/work/${A.wo1}/give-all`, {})).statusCode).toBe(404)
    expect((await call('cutter', 'POST', `/inventory/now/work/${A.wo1}/give-all`, {})).statusCode).toBe(403)
    expect((await call('warehouse', 'POST', `/inventory/now/work/${newId()}/give-all`, {})).statusCode).toBe(404)
  })
})

/** The order of the work is for named people while `work` runs; `named`: the cutter was given the whole cutting step today. */
async function forNamedPeople(named: boolean, work: () => Promise<void>): Promise<void> {
  const [order] = await admin<{ id: string }>('SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1', [A.bundle1])
  const [step] = await admin<{ id: string }>('SELECT id::text AS id FROM "WorkOrderOperation" WHERE "workOrderId" = $1 ORDER BY seq LIMIT 1', [A.wo1])
  const give = newId()
  await past('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order!.id])
  if (named) await past(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "workOrderOperationId", "bundleIds", "workerId", "updatedAt") VALUES ($1, $2, $3, (now() AT TIME ZONE 'Europe/Rome')::date, $4, $5, '{}', $6, now())`, [give, A.tenant, A.siteA1, A.wo1, step!.id, A.operator])
  try {
    await work()
  } finally {
    await past('DELETE FROM "DispatchAssignment" WHERE id = $1', [give])
    await past('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order!.id])
  }
}
const NAMED_ONLY = { code: 'forbidden', message: 'This order is need to know: ask your team leader for its materials.', words: { it: 'Quest’ordine è solo per le persone indicate: chiedi i materiali al tuo capo squadra.' } }

describe('what is cut, before the first cut', { timeout: 120_000 }, () => {
  const cutFrom = async (session = 'cutter') => (await ok(session, 'GET', `/production/baskets/${A.bundle1}/cut-from`)).materials as Json[]

  it('names the material, this basket\'s share, its lot, its hide and the shelf; no price and no protector', async () => {
    const rows = await cutFrom()
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.itemId === A.leather)).toMatchObject({ quantity: '48.1600', given: false, hides: 1, lots: ['SEED-LOT-LEA-01'], places: ['A1-STORE-01'], why: null })
    expect(rows.find((row) => row.itemId === A.leather)!.hideCodes).toHaveLength(1)
    expect(rows.find((row) => row.itemId === A.lining)).toMatchObject({ quantity: '1.8900', given: false, hides: 0, lots: ['SEED-LOT-LIN-01'], hideCodes: [], why: null })
    expect(JSON.stringify(rows)).not.toMatch(/price|cost|value/i)
  })

  it('what the work was given already says so, with its own lots', async () => {
    const all = await giveAll()
    expect((await cutFrom()).find((row) => row.itemId === A.lining)).toMatchObject({ quantity: '1.8900', given: true, lots: ['SEED-LOT-LIN-01'], places: [] })
    // Stopped by quality since: it is not cut, though it is with the work.
    await past(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED' WHERE code = 'SEED-LOT-LIN-01' AND "itemId" = $1`, [A.lining])
    expect((await cutFrom()).find((row) => row.itemId === A.lining)).toMatchObject({ given: true, why: 'ON_HOLD' })
    await past(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED' WHERE code = 'SEED-LOT-LIN-01' AND "itemId" = $1`, [A.lining])
    expect((await back('warehouse', all.actId)).statusCode).toBe(200)
  })

  it('needs who reports baskets, at the basket\'s own site', async () => {
    expect((await call('guest', 'GET', `/production/baskets/${A.bundle1}/cut-from`)).statusCode).toBe(403)
    expect((await call('elsewhere', 'GET', `/production/baskets/${A.bundle1}/cut-from`)).statusCode).toBe(404)
  })

  it('the materials of an order for named people are said to who was named for it, and to nobody else', async () => {
    await forNamedPeople(false, async () => {
      const refused = await call('cutter', 'GET', `/production/baskets/${A.bundle1}/cut-from`)
      expect([refused.statusCode, refused.json().error]).toMatchObject([403, NAMED_ONLY])
    })
    await forNamedPeople(true, async () => expect(await cutFrom()).toHaveLength(2))
  })
})

describe('all used? asked where the basket was cut', { timeout: 120_000 }, () => {
  it('asks nothing before the basket is cut; then its own share of the plan, what is cut and nothing else', async () => {
    expect(await asks()).toEqual([])
    expect((await call('cutter', 'POST', `/production/baskets/${A.bundle1}/used`, {})).statusCode).toBe(409)
    await done(A.bundle1, 1)
    expect((await ok('cutter', 'GET', `/production/baskets/${A.bundle1}/cut-from`)).materials).toEqual([])
    // One jacket of size 50: no protectors, no red leather.
    const rows = await asks()
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.itemId === A.leather)).toMatchObject({ itemColourId: A.black, planned: '48.1600', byHide: true, uom: 'FT2' })
    expect(rows.find((row) => row.itemId === A.lining)).toMatchObject({ planned: '1.8900', quantity: '1.8900', byHide: false, hideIds: [], hides: [], uom: 'M' })
    // A hide goes whole: the question says its number, its whole size and where it lies.
    const leather = rows.find((row) => row.itemId === A.leather)!
    expect(leather.hideIds).toHaveLength(1)
    expect(leather.hides[0]).toMatchObject({ hideId: leather.hideIds[0], quantity: leather.quantity, place: 'A1-STORE-01' })
    expect(leather.hides.length).toBeGreaterThan(3)
    expect(Number(leather.quantity)).toBeGreaterThan(48.16)
  })

  it('of an order for named people only they are asked, also when the basket stands at the next step already', async () => {
    await forNamedPeople(false, async () => {
      for (const refused of [await call('cutter', 'GET', `/production/baskets/${A.bundle1}/used`), await call('cutter', 'POST', `/production/baskets/${A.bundle1}/used`, {})]) expect([refused.statusCode, refused.json().error]).toMatchObject([403, NAMED_ONLY])
    })
    await forNamedPeople(true, async () => expect(await asks()).toHaveLength(2))
    expect(await asks()).toHaveLength(2)
  })

  it('yes: it leaves the stock, and no tablet asks for this basket again; who said it takes it back', async () => {
    const [store, work] = [await inStore(A.leather, A.black), await atWork(A.leather, A.black)]
    const key = freshKey()
    const answer = await used(A.bundle1, {}, 'cutter', key)
    expect(answer).toMatchObject({ before: false, leftOut: [] })
    expect(line(answer, 'given', A.lining, A.grey)).toMatchObject({ quantity: '1.8900' })
    const hide = line(answer, 'given', A.leather, A.black)!
    expect(hide.hides).toBe(1)
    expect(await inStore(A.leather, A.black)).toBe(store - Number(hide.quantity))
    expect(await atWork(A.leather, A.black)).toBe(work + Number(hide.quantity))
    expect(await used(A.bundle1, {}, 'cutter', key)).toEqual(answer)
    expect(await asks()).toEqual([])
    expect(await asks(A.bundle1, 'other')).toEqual([])
    expect(await ok('other', 'GET', `/production/baskets/${A.bundle1}/used`)).toMatchObject({ answered: true })
    // Two tablets: the first answer stands.
    expect(await used(A.bundle1, {}, 'other')).toEqual({ actId: null, given: [], leftOut: [], before: true })
    expect((await back('other', answer.actId)).statusCode).toBe(403)
    expect((await back('cutter', answer.actId)).statusCode).toBe(200)
    expect([await inStore(A.leather, A.black), await atWork(A.lining, A.grey)]).toEqual([store, 0])
    expect(await asks()).toHaveLength(2)
  })

  it('another hide: the one that was cut leaves, by its number; one that is not free here is refused, and nothing leaves', async () => {
    const { hides, hideIds } = (await asks()).find((row) => row.itemId === A.leather)!
    const mine = (hides as Json[]).find((hide) => hide.code === 'T-HIDE-C')!
    expect(hideIds).not.toContain(mine.hideId)
    const answer = await used(A.bundle1, { materials: [{ itemId: A.leather, itemColourId: A.black, hideIds: [mine.hideId] }] })
    expect(line(answer, 'given', A.leather, A.black)).toMatchObject({ hides: 1, hideCodes: ['T-HIDE-C'], quantity: '45.0000' })
    expect(line(answer, 'given', A.lining, A.grey)).toMatchObject({ quantity: '1.8900' })
    expect((await back('cutter', answer.actId)).statusCode).toBe(200)
    const before = await inStore(A.lining, A.grey)
    const refused = await call('cutter', 'POST', `/production/baskets/${A.bundle1}/used`, { materials: [{ itemId: A.leather, itemColourId: A.black, hideIds: [newId()] }] })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(await inStore(A.lining, A.grey)).toBe(before)
    // Leather kept hide by hide is no number of square feet.
    const number = await call('cutter', 'POST', `/production/baskets/${A.bundle1}/used`, { materials: [{ itemId: A.leather, itemColourId: A.black, quantity: '50' }] })
    expect(number.statusCode, number.body).toBe(400)
    expect(number.json().error.issues).toMatchObject([{ path: 'body/materials/0/hideIds', words: { it: expect.stringContaining('pelle') } }])
  })

  it('hides of several lots: nobody guesses which was cut; the person says it', async () => {
    const lot = newId()
    await past(`INSERT INTO "Lot" SELECT (jsonb_populate_record(NULL::"Lot", to_jsonb(l) || jsonb_build_object('id', $1::text, 'code', 'T-LOT-LEA-2', 'receiptLineId', NULL))).* FROM "Lot" l JOIN "Hide" x ON x."lotId" = l.id WHERE x.id = $2`, [lot, A.hide2])
    const hide = await hideOfBlack('T-HIDE-D', '40', lot)
    // The work holds a hide of the first lot already: it stays with that lot, and the other hide can be said.
    const going = (await asks()).find((entry) => entry.itemId === A.leather)!
    expect((going.hides as Json[]).find((entry) => entry.hideId === going.hideIds[0])!.lot).not.toBe('T-LOT-LEA-2')
    expect((going.hides as Json[]).map((entry) => entry.hideId)).toContain(hide)
    // It holds none of it: nobody can say which hide it was but the person.
    const held = (await admin<{ id: string }>('SELECT id FROM "StockMove" WHERE "workOrderId" = $1 AND "itemId" = $2', [A.wo1, A.leather])).map((move) => move.id)
    await past('UPDATE "StockMove" SET "workOrderId" = $1 WHERE id = ANY($2::uuid[])', [newId(), held])
    const row = (await asks()).find((entry) => entry.itemId === A.leather)!
    expect(row).toMatchObject({ planned: '48.1600', quantity: '0.0000', hideIds: [] })
    expect((row.hides as Json[]).find((entry) => entry.hideId === hide)).toMatchObject({ code: 'T-HIDE-D', lot: 'T-LOT-LEA-2' })
    expect(line(await used(A.bundle1), 'leftOut', A.leather, A.black)).toMatchObject({ why: 'SEVERAL_LOTS' })
    const lining = (await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "workOrderId" = $1 AND "itemId" = $2 AND "reversalOfId" IS NULL ORDER BY "occurredAt" DESC, id DESC LIMIT 1`, [A.wo1, A.lining]))[0]!.id
    expect((await back('cutter', lining)).statusCode).toBe(200)
    const answer = await used(A.bundle1, { materials: [{ itemId: A.leather, itemColourId: A.black, hideIds: [hide] }, { itemId: A.lining, itemColourId: A.grey, quantity: '0' }] })
    expect(answer.given).toEqual([expect.objectContaining({ hideCodes: ['T-HIDE-D'], lots: ['T-LOT-LEA-2'], quantity: '40.0000' })])
    expect((await back('cutter', answer.actId)).statusCode).toBe(200)
    await past('UPDATE "StockMove" SET "workOrderId" = $1 WHERE id = ANY($2::uuid[])', [A.wo1, held])
    await ok('warehouse', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: A.leather, itemColourId: A.black, lotId: lot, hideId: hide, locationId: A.bin, direction: 'OUT', quantity: '40', note: 'Made-up stock, gone again.' })
  })

  it('a comma that slipped: more than twice the plan is refused until the person says it is right', async () => {
    const slip = { materials: [{ itemId: A.lining, itemColourId: A.grey, quantity: '18.9' }, { itemId: A.leather, itemColourId: A.black, hideIds: [] }] }
    const refused = await call('cutter', 'POST', `/production/baskets/${A.bundle1}/used`, slip)
    expect(refused.statusCode, refused.body).toBe(400)
    expect(refused.json().error.issues).toMatchObject([{ path: 'body/materials/0/quantity', words: { it: expect.stringContaining('doppio') } }])
    const answer = await used(A.bundle1, { ...slip, sure: true })
    expect(answer.given).toEqual([expect.objectContaining({ itemId: A.lining, quantity: '18.9000' })])
    expect((await back('cutter', answer.actId)).statusCode).toBe(200)
  })

  it('another number: as said, also more than the plan of the whole work, and without a right of the warehouse', async () => {
    const answer = await used(A.bundle1, { materials: [{ itemId: A.lining, itemColourId: A.grey, quantity: '20' }, { itemId: A.leather, itemColourId: A.black, quantity: '0' }], sure: true })
    expect(answer.given).toEqual([expect.objectContaining({ itemId: A.lining, quantity: '20.0000' })])
    expect(await admin<{ note: string }>('SELECT note FROM "StockMove" WHERE id = $1', [answer.actId])).toEqual([{ note: 'Over-issue: Said used where it was cut.' }])
    expect((await back('cutter', answer.actId)).statusCode).toBe(200)
  })

  it('what the office gave before is not asked again', async () => {
    const all = await giveAll()
    expect(await asks()).toEqual([])
    expect((await back('warehouse', all.actId)).statusCode).toBe(200)
    expect(await asks()).toHaveLength(2)
  })

  it('a part of a protective garment is traced by its lot: with two lots here it is not guessed; another material goes the oldest first', async () => {
    const second = await lotOfLining('T-LOT-LIN-3', '30')
    await past(`UPDATE "Lot" SET "receivedAt" = now() WHERE id = $1`, [second])
    expect((await asks()).map((row) => row.itemId).sort()).toEqual([A.leather, A.lining].sort())
    await past('UPDATE "Item" SET "isPpeComponent" = true WHERE id = $1', [A.lining])
    expect((await asks()).map((row) => row.itemId)).toEqual([A.leather])
    const answer = await used(A.bundle1)
    expect(line(answer, 'leftOut', A.lining, A.grey)).toMatchObject({ why: 'SEVERAL_LOTS', needs: '1.8900' })
    expect((await back('cutter', answer.actId)).statusCode).toBe(200)
    await past('UPDATE "Item" SET "isPpeComponent" = false WHERE id = $1', [A.lining])
    const oldest = await used(A.bundle1)
    expect(await admin('SELECT 1 FROM "StockMove" WHERE "lotId" = $1 AND "workOrderId" = $2', [second, A.wo1])).toEqual([])
    expect((await back('cutter', oldest.actId)).statusCode).toBe(200)
  })

  it('less is here than was cut: what is here goes, and the rest is said', async () => {
    const lot = (await admin<{ id: string }>(`SELECT id FROM "Lot" WHERE "itemId" = $1 AND code LIKE 'SEED-LOT-LIN%'`, [A.lining]))[0]!.id
    const answer = await used(A.bundle1, { materials: [{ itemId: A.lining, itemColourId: A.grey, quantity: '500' }, { itemId: A.leather, itemColourId: A.black, quantity: '0' }], sure: true })
    expect(answer.given).toEqual([expect.objectContaining({ itemId: A.lining, quantity: '150.0000', short: '350.0000' })])
    expect(await inStore(A.lining, A.grey)).toBe(0)
    expect(lot).toBeTruthy()
    expect((await back('cutter', answer.actId)).statusCode).toBe(200)
  })

  it('needs who reports baskets, at the basket\'s own site', async () => {
    expect((await call('guest', 'GET', `/production/baskets/${A.bundle1}/used`)).statusCode).toBe(403)
    expect((await call('guest', 'POST', `/production/baskets/${A.bundle1}/used`, {})).statusCode).toBe(403)
    expect((await call('elsewhere', 'GET', `/production/baskets/${A.bundle1}/used`)).statusCode).toBe(404)
    expect((await call('elsewhere', 'POST', `/production/baskets/${A.bundle1}/used`, {})).statusCode).toBe(404)
    expect((await call('warehouse', 'GET', `/production/baskets/${A.bundle1}/used`)).statusCode).toBe(403)
    expect((await call('cutter', 'GET', '/production/baskets/not-a-basket/used')).statusCode).toBe(400)
  })
})
