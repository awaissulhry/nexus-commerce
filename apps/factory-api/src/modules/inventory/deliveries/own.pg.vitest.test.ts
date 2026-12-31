import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { systemContext } from '../../../platform/outbox/system'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * The first truck: goods without an order, from a supplier nobody wrote down, of materials nobody wrote down, in stock in one press; who may
 * not decide or not make them; the way back; no price until somebody says one; goods that waited aside and are kept. A throwaway PostgreSQL 17 database
 * from the migrations. Every name, number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/inventory/deliveries`.
 */

let h: Harness
let app: FastifyInstance

const idOf = (key: string) => seedUuid('own', key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1') }
const RECEIVE: Permission[] = ['inventory.receive', 'inventory.stock.view', 'inventory.locations.view']
const PEOPLE: Record<string, readonly Permission[]> = {
  owner: [...RECEIVE, 'inventory.reverse', 'inventory.unplanned.decide', 'inventory.issue', 'inventory.adjust', 'parties.view', 'parties.manage', 'product.materials.view', 'product.materials.manage', 'product.materials.cost', 'purchasing.view', 'files.read', 'files.upload', 'quality.lots.view', 'quality.lots.release'],
  /** Decides on goods without an order, makes neither a supplier nor a material, sees no cost. */
  warehouse: [...RECEIVE, 'inventory.reverse', 'inventory.unplanned.decide'],
  operator: RECEIVE,
}
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  Object.entries(PEOPLE).map(([key, permissions]) => [key, { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: [...permissions], companies: 'all', sites: 'all', parties: 'all' }] } satisfies SessionContext]),
)

type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
const run = randomBytes(4).toString('hex')
let counter = 0
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = `own-${run}-${++counter}`) => app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': key }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function refused(session: string, method: 'GET' | 'POST', url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}
const WITHOUT = '/inventory/deliveries/without-order'
const onHand = async (itemId: string) =>
  Number((await admin(`SELECT coalesce(sum(CASE WHEN "toLocationId" IS NOT NULL THEN "baseQuantity" ELSE 0 END - CASE WHEN "fromLocationId" IS NOT NULL THEN "baseQuantity" ELSE 0 END), 0) AS n FROM "StockMove" WHERE "itemId" = $1`, [itemId]))[0]!.n)
const itemOf = async (name: string) => (await admin(`SELECT * FROM "Item" WHERE name = $1`, [name]))[0]!
const count = async (table: 'Party' | 'Item' | 'GoodsReceipt') => Number((await admin(`SELECT count(*) AS n FROM "${table}" WHERE "tenantId" = $1`, [A.tenant]))[0]!.n)
const historyOf = async (recordId: string, action: string) => admin(`SELECT after, "actorId" FROM "AuditLog" WHERE "recordId" = $1 AND action = $2`, [recordId, action])
const TRUCK = {
  siteId: A.siteA1,
  newSupplier: { name: 'Conceria del Fiume' },
  keep: true,
  supplierDdtNumber: '77',
  lines: [
    { newItem: { name: 'Pelle nera', kind: 'LEATHER', uom: 'FT2' }, quantity: '520.5', uom: 'FT2', hideCount: 12 },
    { newItem: { name: 'Zip nera 60 cm', kind: 'TRIM', uom: 'PCS' }, quantity: '200', uom: 'PCS' },
    { newItem: { name: 'Fodera rete', kind: 'LINING', uom: 'M' }, quantity: '50', uom: 'M' },
  ],
}

beforeAll(async () => {
  h = await startHarness('own')
  await seedCore({ db: h.database, namespace: 'own' })
  await seedProduction({ db: h.database, namespace: 'own' })
  await seedNumbering({ db: h.database, namespace: 'own' })
  await seedFiles({ db: h.database, namespace: 'own' })
  for (const [key, session] of Object.entries(SESSIONS)) {
    const roleId = newId()
    const { actorId } = session as { actorId: string }
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [actorId, A.tenant, `${key}-${run}@example.com`, `Seed ${key}`])
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains) VALUES ($1, $2, $3, $4, $5, '{}')`, [roleId, A.tenant, `custom.own_${key}`, key, PEOPLE[key]])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "siteIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}', '{}', now() - interval '1 day')`, [newId(), A.tenant, actorId, roleId])
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the first truck', () => {
  let receiptId = ''

  it('one press: the supplier, three materials, twelve hides, all in stock; nothing asks for an order', async () => {
    const window = await ok('owner', 'GET', `${WITHOUT}?siteId=${A.siteA1}&q=Conceria`)
    expect(window).toMatchObject({ may: { keep: true, newSupplier: true, newMaterial: true, takeBack: true }, suppliers: [] })
    expect(window.usual.map((entry: Json) => entry.kind)).toEqual(expect.arrayContaining(['LEATHER', 'TRIM', 'LINING']))
    const done = await ok('owner', 'POST', WITHOUT, TRUCK, 201)
    receiptId = done.receipt.id
    expect(done).toMatchObject({ inStock: true, waitsAt: null, buyer: null, hides: 12, made: { supplier: true, materials: ['Pelle nera', 'Zip nera 60 cm', 'Fodera rete'] }, waitsCheck: ['Pelle nera'], tags: { printing: expect.any(Number) } })
    expect(done.places.length).toBeGreaterThan(0)

    const leather = await itemOf('Pelle nera')
    expect(leather).toMatchObject({ code: 'PELLE-NERA', kind: 'LEATHER', tracking: 'HIDE', tannage: null, animalSpecies: null, requiresCrViTest: true, standardCost: null })
    const hides = await admin(`SELECT h.area, h.code FROM "Hide" h WHERE h."itemId" = $1`, [leather.id])
    expect(hides).toHaveLength(12)
    expect(new Set(hides.map((hide) => hide.code)).size).toBe(12)
    expect(hides.reduce((sum, hide) => sum + Number(hide.area), 0)).toBeCloseTo(520.5, 4)
    expect([await onHand(leather.id), await onHand((await itemOf('Zip nera 60 cm')).id), await onHand((await itemOf('Fodera rete')).id)]).toEqual([520.5, 200, 50])
    // Nobody can use the leather before its test; the supplier gets no order before somebody approves it.
    expect((await admin(`SELECT "qualityStatus"::text AS q, "crViStatus"::text AS t FROM "Lot" WHERE "itemId" = $1`, [leather.id]))[0]).toEqual({ q: 'QUARANTINE', t: 'PENDING' })
    expect((await admin(`SELECT code, status::text AS status FROM "Party" WHERE "legalName" = 'Conceria del Fiume'`))[0]).toEqual({ code: 'CONCERIA-DEL-FIUME', status: 'PROSPECT' })
    expect((await admin(`SELECT count(*) AS n FROM "Task" WHERE "recordId" = $1`, [receiptId]))[0]!.n).toBe('0')
    expect(await historyOf(receiptId, 'inventory.stockedWithoutOrder')).toEqual([expect.objectContaining({ after: expect.objectContaining({ purchaseOrderId: null, hides: 12 }) })])
    expect((await ok('owner', 'GET', '/inventory/deliveries')).came.find((row: Json) => row.receiptId === receiptId)).toMatchObject({ state: 'WAITS_CHECK', order: null, asksWorth: true, mayTakeBack: true })
  })

  it('the second van: the same names are the same supplier and materials; each hide with its own area; the place chosen', async () => {
    const before = [await count('Party'), await count('Item')]
    const window = await ok('owner', 'GET', `${WITHOUT}?siteId=${A.siteA1}&q=pelle`)
    const known = window.items.find((item: Json) => item.name === 'Pelle nera')
    expect(known.placeId).toBeTruthy()
    const other = window.places.find((place: Json) => place.id !== known.placeId)
    const done = await ok('owner', 'POST', WITHOUT, { ...TRUCK, newSupplier: { name: ' conceria  DEL fiume ' }, lines: [{ newItem: { name: 'pelle nera', kind: 'LEATHER', uom: 'FT2' }, quantity: '90', uom: 'FT2', hideAreas: ['44.5', '45.5'], locationId: other.id }] }, 201)
    expect(done).toMatchObject({ hides: 2, made: { supplier: false, materials: [] }, places: [other.name] })
    expect([await count('Party'), await count('Item')]).toEqual(before)
  })

  it('has no price and says so, never 0, only to who keeps the costs', async () => {
    const zip = await itemOf('Zip nera 60 cm')
    expect(zip.standardCost).toBe(null)
    expect(await admin(`SELECT id FROM "StockValuation" WHERE "itemId" = $1`, [zip.id])).toEqual([])
    expect((await ok('warehouse', 'GET', '/inventory/deliveries')).came.find((row: Json) => row.receiptId === receiptId).asksWorth).toBe(false)
  })

  it('Undo: nothing of it is in stock; the names stay in the lists', async () => {
    const lining = await itemOf('Fodera rete')
    const done = await ok('owner', 'POST', WITHOUT, { siteId: A.siteA1, supplierId: (await admin(`SELECT id FROM "Party" WHERE code = 'CONCERIA-DEL-FIUME'`))[0]!.id, keep: true, lines: [{ itemId: lining.id, quantity: '7', uom: 'M' }] }, 201)
    expect(await onHand(lining.id)).toBe(57)
    expect(await ok('owner', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, {})).toMatchObject({ receipt: { status: 'REVERSED' }, waitsAgain: null })
    expect(await onHand(lining.id)).toBe(50)
  })

  it('its lot says what is missing and that nobody else may release it; a second person ends that, never the four eyes', async () => {
    const [lot] = await admin(`SELECT l.id, l.code, l.version FROM "Lot" l JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1`, [receiptId])
    const seen = await ok('owner', 'GET', `/quality/lots/${lot!.id}`)
    expect(seen).toMatchObject({ leatherMissing: ['animalSpecies', 'tannage', 'grade', 'thicknessMinMm', 'thicknessMaxMm'], onlyReleaser: true, protects: false })
    // The receipt says it at once, where the goods were taken in, and what this person may do about it.
    const waits = async () => (await ok('owner', 'GET', `/inventory/receipts/${receiptId}`)).receipt.ownLots
    expect(await waits()).toEqual({ alone: seen.alone, lots: [{ id: lot!.id, code: lot!.code, protects: false }] })
    const no = await refused('owner', 'POST', `/quality/lots/${lot!.id}/release`, { version: lot!.version, confirmCode: lot!.code }, 409)
    expect(no.issues.map((issue: Json) => issue.path)).toEqual(['checks/MATERIAL', 'checks/CR_VI', 'checks/RELEASER'])
    await admin(`UPDATE "Role" SET permissions = array_append(permissions, 'quality.lots.release') WHERE key = 'custom.own_operator'`)
    expect(await ok('owner', 'GET', `/quality/lots/${lot!.id}`)).toMatchObject({ onlyReleaser: false, alone: null })
    expect(await waits()).toBeNull()
    expect((await refused('owner', 'POST', `/quality/lots/${lot!.id}/release`, { version: lot!.version, confirmCode: lot!.code }, 409)).issues.map((issue: Json) => issue.path)).toContain('checks/RELEASER')
  })

  it('the leather says later what it is: one fact after the other; without its test only when it is whole', async () => {
    const leather = await itemOf('Pelle nera')
    const patch = (payload: Json) => app.inject({ method: 'PATCH', url: `/product/materials/${leather.id}`, headers: { 'x-test-session': 'owner', 'idempotency-key': `own-${run}-${++counter}` }, payload })
    const one = await patch({ version: leather.version, tannage: 'VEGETABLE' })
    expect(one.statusCode, one.body).toBe(200)
    const version = one.json().material.version
    expect((await patch({ version, requiresCrViTest: false })).statusCode).toBe(400)
    const whole = await patch({ version, requiresCrViTest: false, animalSpecies: 'bovine', grade: 'A', thicknessMinMm: '1', thicknessMaxMm: '1.2' })
    expect(whole.statusCode, whole.body).toBe(200)
  })
})

describe('hides typed in another unit than the leather is counted in', () => {
  const byMetre = (over: Json = {}) => ({ ...TRUCK, lines: [{ newItem: { name: 'Pelle a metri quadri', kind: 'LEATHER', uom: 'M2' }, quantity: '520', uom: 'FT2', hideCount: 12, ...over }] })
  const sums = async (receiptId: string) =>
    (await admin(`SELECT l."baseQuantity"::float8 AS line, (SELECT sum(h."baseArea")::float8 FROM "Hide" h JOIN "Lot" t ON t.id = h."lotId" WHERE t."receiptLineId" = l.id) AS hides FROM "GoodsReceiptLine" l WHERE l."receiptId" = $1`, [receiptId]))[0]!

  it('come in through the window, as a sum and each on its own; the line is what its hides are together', async () => {
    const sum = await ok('owner', 'POST', WITHOUT, byMetre(), 201)
    expect(await sums(sum.receipt.id)).toEqual({ line: 48.3097, hides: 48.3097 })
    const each = await ok('owner', 'POST', WITHOUT, byMetre({ quantity: '132.7', hideCount: 3, hideAreas: ['44.5', '43', '45.2'] }), 201)
    const both = await sums(each.receipt.id)
    expect(both.line).toBe(both.hides)
  })

  it('areas that are not the sum that was sent are refused in words', async () => {
    const no = await refused('owner', 'POST', WITHOUT, byMetre({ quantity: '140', hideAreas: ['44.5', '43', '45.2'], hideCount: 3 }), 400)
    expect(no.issues[0].path).toBe('body/lines/0/hideAreas')
  })

  it('and when they waited aside', async () => {
    const came = await ok('operator', 'POST', WITHOUT, { siteId: A.siteA1, supplierId: (await admin(`SELECT id FROM "Party" WHERE code = 'CONCERIA-DEL-FIUME'`))[0]!.id, lines: [{ itemId: (await itemOf('Pelle a metri quadri')).id, quantity: '520', uom: 'FT2', hideCount: 12 }] }, 201)
    const seen = await ok('warehouse', 'GET', `/inventory/unplanned/${came.receipt.id}`)
    await ok('warehouse', 'POST', `/inventory/unplanned/${came.receipt.id}/keep`, { version: seen.receipt.version })
    expect(await sums(came.receipt.id)).toEqual({ line: 48.3097, hides: 48.3097 })
  })
})

describe('REFUSED', () => {
  const plain = { siteId: A.siteA1, lines: [{ newItem: { name: 'Filo rosso', kind: 'THREAD', uom: 'M' }, quantity: '5' }] }
  it('who may not decide puts nothing in stock; who may not make them makes no supplier and no material; nothing is left behind', async () => {
    const before = [await count('Party'), await count('Item'), await count('GoodsReceipt')]
    await refused('operator', 'POST', WITHOUT, { ...TRUCK }, 403)
    await refused('warehouse', 'POST', WITHOUT, { ...TRUCK }, 403)
    const supplierId = (await admin(`SELECT id FROM "Party" WHERE code = 'CONCERIA-DEL-FIUME'`))[0]!.id
    await refused('warehouse', 'POST', WITHOUT, { ...plain, supplierId, keep: true }, 403)
    // The supplier would have been new too: a refusal of the material takes it back with it.
    await refused('owner', 'POST', WITHOUT, { ...TRUCK, newSupplier: { name: 'Mai Vista' }, lines: [{ newItem: { name: 'Pelle a pezzi', kind: 'LEATHER', uom: 'PCS' }, quantity: '5', hideCount: 1 }] }, 400)
    expect([await count('Party'), await count('Item'), await count('GoodsReceipt')]).toEqual(before)
    expect((await ok('operator', 'GET', `${WITHOUT}?siteId=${A.siteA1}`)).may).toMatchObject({ keep: false, newSupplier: false, newMaterial: false })
  })

  it('too many hides in one press, before a number is taken; a known name as something else; one in the archive', async () => {
    const numbers = async () => Number((await admin(`SELECT count(*) AS n FROM "GoodsReceipt"`))[0]!.n)
    const before = await numbers()
    const leather = (name: string) => ({ newItem: { name, kind: 'LEATHER', uom: 'FT2' }, quantity: '900', uom: 'FT2', hideCount: 300 })
    expect((await refused('owner', 'POST', WITHOUT, { ...TRUCK, lines: [leather('Pelle uno'), leather('Pelle due')] }, 400)).issues[0].path).toBe('body/lines')
    const other = { ...TRUCK, lines: [{ newItem: { name: 'fodera RETE', kind: 'TEXTILE', uom: 'M' }, quantity: '1' }] }
    expect((await refused('owner', 'POST', WITHOUT, other, 409)).issues[0].path).toBe('body/lines/0/newItem/OTHER')
    await admin(`UPDATE "Item" SET status = 'ARCHIVED' WHERE name = 'Fodera rete'`)
    expect((await refused('owner', 'POST', WITHOUT, other, 409)).issues[0].path).toBe('body/lines/0/newItem/ARCHIVED')
    await admin(`UPDATE "Item" SET status = 'ACTIVE' WHERE name = 'Fodera rete'`)
    expect(await numbers()).toBe(before)
  })

  it('a name of somebody blocked, leather without its hides, both answers at once', async () => {
    await admin(`UPDATE "Party" SET status = 'ACTIVE' WHERE code = 'CONCERIA-DEL-FIUME'`)
    await admin(`UPDATE "Party" SET status = 'BLOCKED' WHERE code = 'CONCERIA-DEL-FIUME'`)
    expect((await refused('owner', 'POST', WITHOUT, TRUCK, 409)).issues[0].path).toBe('body/newSupplier/BLOCKED')
    await admin(`UPDATE "Party" SET status = 'ACTIVE' WHERE code = 'CONCERIA-DEL-FIUME'`)
    expect((await refused('owner', 'POST', WITHOUT, { ...TRUCK, lines: [{ ...TRUCK.lines[0], hideCount: undefined }] }, 400)).issues[0].path).toBe('body/lines/0/hideCount')
    await refused('owner', 'POST', WITHOUT, { ...TRUCK, supplierId: newId() }, 400)
  })
})

describe('goods that wait aside', () => {
  it('kept without an order: in stock, the task done; taken back they wait again under a new number', async () => {
    const lining = await itemOf('Fodera rete')
    const supplierId = (await admin(`SELECT id FROM "Party" WHERE code = 'CONCERIA-DEL-FIUME'`))[0]!.id
    const before = await onHand(lining.id)
    const came = await ok('operator', 'POST', WITHOUT, { siteId: A.siteA1, supplierId, supplierDdtNumber: '88', lines: [{ itemId: lining.id, quantity: '12', uom: 'M' }] }, 201)
    expect(came).toMatchObject({ inStock: false, waitsAt: expect.any(String), hides: 0 })
    expect(await onHand(lining.id)).toBe(before)
    const seen = await ok('warehouse', 'GET', `/inventory/unplanned/${came.receipt.id}`)
    await refused('operator', 'POST', `/inventory/unplanned/${came.receipt.id}/keep`, { version: seen.receipt.version }, 403)
    const kept = await ok('warehouse', 'POST', `/inventory/unplanned/${came.receipt.id}/keep`, { version: seen.receipt.version })
    expect(kept).toMatchObject({ number: came.receipt.number, hides: 0, waitsCheck: [] })
    expect(await onHand(lining.id)).toBe(before + 12)
    expect((await ok('warehouse', 'GET', `/inventory/unplanned/${came.receipt.id}`)).receipt).toMatchObject({ state: 'KEPT', status: 'POSTED', purchaseOrder: null })
    expect((await admin(`SELECT status::text AS s FROM "Task" WHERE "recordId" = $1`, [came.receipt.id])).every((task) => task.s === 'DONE')).toBe(true)

    // It entered stock when it was decided, not when it came; the history says who put it there without an order.
    expect((await admin(`SELECT count(*)::int AS n FROM "StockMove" m JOIN "GoodsReceiptLine" l ON l.id = m."receiptLineId" JOIN "GoodsReceipt" r ON r.id = l."receiptId" WHERE r.id = $1 AND m."occurredAt" > r."receivedAt"`, [came.receipt.id]))[0]!.n).toBe(1)
    expect(await historyOf(came.receipt.id, 'inventory.stockedWithoutOrder')).toHaveLength(1)

    // Its material went to the archive meanwhile: the goods lie here all the same.
    await admin(`UPDATE "Item" SET status = 'ARCHIVED' WHERE id = $1`, [lining.id])
    const back = await ok('warehouse', 'POST', `/inventory/deliveries/${came.receipt.id}/back`, {})
    await admin(`UPDATE "Item" SET status = 'ACTIVE' WHERE id = $1`, [lining.id])
    expect((await historyOf(came.receipt.id, 'inventory.waitsAgain'))[0]!.after.number).toBe(back.waitsAgain)
    expect(back.waitsAgain).toEqual(expect.any(String))
    expect(await onHand(lining.id)).toBe(before)
    const again = (await ok('warehouse', 'GET', '/inventory/deliveries')).came.find((row: Json) => row.number === back.waitsAgain)
    expect(again).toMatchObject({ state: 'NO_ORDER', things: 1 })
  })

  it('an order written afterwards with their price changes nothing: taken back, they still wait aside; a usual cost is no price', async () => {
    const lining = await itemOf('Fodera rete')
    const supplierId = (await admin(`SELECT id FROM "Party" WHERE code = 'CONCERIA-DEL-FIUME'`))[0]!.id
    await admin(`UPDATE "Item" SET "standardCost" = 2 WHERE id = $1`, [lining.id])
    const came = await ok('operator', 'POST', WITHOUT, { siteId: A.siteA1, supplierId, lines: [{ itemId: lining.id, quantity: '5', uom: 'M' }] }, 201)
    await ok('warehouse', 'POST', `/inventory/unplanned/${came.receipt.id}/keep`, { version: (await ok('warehouse', 'GET', `/inventory/unplanned/${came.receipt.id}`)).receipt.version })
    expect((await ok('owner', 'GET', '/inventory/deliveries')).came.find((row: Json) => row.receiptId === came.receipt.id).asksWorth).toBe(true)
    // As the later price does it: the receipt names an order that did not exist when the goods came.
    const orderId = newId()
    await admin(`INSERT INTO "PurchaseOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "orderDate") VALUES ($1, $2, $3, $4, $5, $6, current_date)`, [orderId, A.tenant, A.companyA, A.siteA1, `T-LATER-${run}`, supplierId])
    await admin('BEGIN')
    await admin(`SET LOCAL session_replication_role = replica`)
    await admin(`UPDATE "GoodsReceipt" SET "purchaseOrderId" = $2 WHERE id = $1`, [came.receipt.id, orderId])
    await admin('COMMIT')
    expect((await ok('owner', 'GET', '/inventory/deliveries')).came.find((row: Json) => row.receiptId === came.receipt.id).asksWorth).toBe(false)
    const { waitAgain } = await import('../unplanned/again')
    const caller = callerFor(h.database, systemContext(A.tenant, 'own-later'))
    const { result } = await command(caller, { name: 'inventory.testWaitAgain', idempotencyKey: `own-later-${run}`, input: {} }, async (tools) => ({ again: await waitAgain(tools, { id: came.receipt.id, kind: 'UNPLANNED', purchaseOrderId: orderId }, null) }))
    expect(result.again).toEqual(expect.any(String))
    await admin(`UPDATE "Item" SET "standardCost" = NULL WHERE id = $1`, [lining.id])
  })

  it('"Reverse" on the paper puts them aside again too, and the new one names the old one', async () => {
    const lining = await itemOf('Fodera rete')
    const supplierId = (await admin(`SELECT id FROM "Party" WHERE code = 'CONCERIA-DEL-FIUME'`))[0]!.id
    const came = await ok('operator', 'POST', WITHOUT, { siteId: A.siteA1, supplierId, lines: [{ itemId: lining.id, quantity: '3', uom: 'M' }] }, 201)
    await ok('warehouse', 'POST', `/inventory/unplanned/${came.receipt.id}/keep`, { version: (await ok('warehouse', 'GET', `/inventory/unplanned/${came.receipt.id}`)).receipt.version })
    const { version } = (await ok('warehouse', 'GET', `/inventory/unplanned/${came.receipt.id}`)).receipt
    const said = await ok('warehouse', 'POST', `/inventory/receipts/${came.receipt.id}/reverse`, { version, reason: 'Made-up.' }, 201)
    expect(said.waitsAgain).toBe((await historyOf(came.receipt.id, 'inventory.waitsAgain'))[0]!.after.number)
    const [again] = await admin(`SELECT status::text AS status, note FROM "GoodsReceipt" WHERE number = $1`, [(await historyOf(came.receipt.id, 'inventory.waitsAgain'))[0]!.after.number])
    expect(again).toEqual({ status: 'OPEN', note: `↩ ${came.receipt.number}` })
  })
})
