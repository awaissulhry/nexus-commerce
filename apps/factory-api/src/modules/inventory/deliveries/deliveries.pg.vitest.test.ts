import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../../adapters/ses/fake'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { deliverOutbound, threadMailBuilder } from '../../../platform/email-out/outbound'
import { systemContext } from '../../../platform/outbox/system'
import { readPurchases } from '../../planning/store'
import { goodsFacts } from '../../payables/matching'
import { planInvoice, planReceipt } from '../../costing/ppv/post'
import { runCompleteOrders } from '../../purchasing/complete-orders'
import { valueGoodsOf } from '../../purchasing/price-after/value'
import { endLineFactsOf, reachOf } from '../../purchasing/revisions/reach'
import { deliveryTells } from './tell'

/**
 * "It came…" on the local stack: a throwaway PostgreSQL 17 database from the migrations (row-level security and the supply guards are
 * real), the app's real routes, the FAKE mailbox and file store, and the worker's handler called as the worker calls it when the Undo is
 * over. Purchase orders to the seed's supplier are made up here, CONFIRMED. Every name, number and price is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/inventory/deliveries`.
 */

let h: Harness
let app: FastifyInstance

const NS = 'deliveries'
const idOf = (key: string) => seedUuid(NS, key)
const A = {
  tenant: idOf('tenant'),
  actor: idOf('actor'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  supplier: idOf('party:P2'),
  brand: idOf('party:P1'),
  orderDesk: idOf('party-contact:P2:orders'),
  leather: idOf('product:item:leather'),
  leatherBLK: idOf('product:item-colour:leather:BLK'),
  lining: idOf('product:item:lining'),
  liningGRY: idOf('product:item-colour:lining:GRY'),
  dock: idOf('inventory:location:A1-RCV'),
  store: idOf('inventory:location:A1-STORE'),
  bin: idOf('inventory:location:A1-STORE-01'),
}
const ZIP = newId()

const RECEIVE: Permission[] = ['inventory.receive', 'inventory.stock.view', 'inventory.locations.view']
const PEOPLE: Record<string, readonly Permission[]> = {
  /** The warehouse: takes goods in and back, keeps bad deliveries; sees no money. */
  warehouse: [...RECEIVE, 'inventory.reverse', 'inventory.transfer', 'inventory.discrepancies.manage', 'inventory.discrepancies.report', 'purchasing.view', 'purchasing.claims.manage', 'files.read', 'files.upload', 'threads.read', 'home.view', 'tasks.manage'],
  /** A second one, told when the first can not act any more. */
  second: [...RECEIVE, 'inventory.reverse', 'inventory.discrepancies.manage', 'inventory.discrepancies.report', 'purchasing.view', 'purchasing.claims.manage', 'threads.read', 'home.view'],
  /** Takes goods in, may not write to a supplier. */
  operator: RECEIVE,
  viewer: ['inventory.stock.view'],
  buyer: ['inventory.stock.view', 'inventory.unplanned.decide', 'purchasing.view', 'threads.read', 'home.view', 'tasks.manage'],
}
const OTHER_PLANT = newId()
const IDS: Record<string, string> = Object.fromEntries(Object.keys(PEOPLE).map((key) => [key, newId()]))
const grantOf = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, SessionContext> = {
  ...Object.fromEntries(Object.entries(PEOPLE).map(([key, permissions]) => [key, { audience: 'office', tenantId: A.tenant, actorId: IDS[key]!, grants: [grantOf(permissions)] } satisfies SessionContext])),
  /** Kept to another party: this supplier does not exist for them. */
  otherParty: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grantOf([...RECEIVE, 'inventory.reverse'], [A.brand])] },
  /** Works in another plant of the same company. */
  otherPlant: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ ...grantOf(RECEIVE), sites: [OTHER_PLANT] }] },
  counter: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grantOf(['inventory.stock.view', 'inventory.counts.view', 'inventory.counts.manage'])] },
  counterOfOne: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grantOf(['inventory.stock.view', 'inventory.counts.view', 'inventory.counts.manage'], [A.brand])] },
  /** Kept to this supplier: no order of a customer is named. */
  kept: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grantOf(RECEIVE, [A.supplier])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let counter = 0
const call = (session: string, method: Method, url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': `deliveries-${run}-${++counter}` }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}

interface LineSpec {
  readonly itemId: string
  readonly colourId: string | null
  readonly quantity: string
  readonly uom: string
  readonly hides?: number
  /** What it measures in the base unit; absent: the same number. */
  readonly base?: string
}
const zips = (quantity: string): LineSpec => ({ itemId: ZIP, colourId: null, quantity, uom: 'PCS' })
const lining = (quantity: string): LineSpec => ({ itemId: A.lining, colourId: A.liningGRY, quantity, uom: 'M' })
const leather = (quantity: string, hides: number): LineSpec => ({ itemId: A.leather, colourId: A.leatherBLK, quantity, uom: 'FT2', hides })
let orders = 0
/** A CONFIRMED purchase order to the seed's supplier; its goods are wanted in `days` days. */
async function makeOrder(lines: readonly LineSpec[], days = 0): Promise<{ id: string; number: string; lines: string[] }> {
  const id = newId()
  const number = `T-PO-${run}-${++orders}`
  await admin(`INSERT INTO "PurchaseOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "orderDate", "createdById") VALUES ($1, $2, $3, $4, $5, $6, current_date, $7)`, [id, A.tenant, A.companyA, A.siteA1, number, A.supplier, A.actor])
  const lineIds: string[] = []
  for (const [index, line] of lines.entries()) {
    const lineId = newId()
    lineIds.push(lineId)
    await admin(
      `INSERT INTO "PurchaseOrderLine" (id, "tenantId", "purchaseOrderId", "partyId", "siteId", seq, "itemId", "itemColourId", quantity, uom, "baseQuantity", "unitPrice", "netAmount", "needDate", "supplierArticleCode", "requiresCrViTest", "estimatedHides")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::"Uom", $16, 2, $11, (now() AT TIME ZONE 'Europe/Rome')::date + $12::int, $13, $14, $15)`,
      [lineId, A.tenant, id, A.supplier, A.siteA1, (index + 1) * 10, line.itemId, line.colourId, line.quantity, line.uom, Number(line.quantity) * 200, days, line.itemId === ZIP ? 'Z-40' : null, line.itemId === A.leather, line.hides ?? null, line.base ?? line.quantity],
    )
  }
  await admin(`UPDATE "PurchaseOrder" SET status = 'SENT', "sentAt" = now(), "sentById" = $2, "netAmount" = $3, version = 2 WHERE id = $1`, [id, A.actor, lines.reduce((sum, line) => sum + Number(line.quantity) * 200, 0)])
  await admin(`UPDATE "PurchaseOrder" SET status = 'CONFIRMED', "confirmedAt" = now(), "confirmedVia" = 'OFFICE', version = 3 WHERE id = $1`, [id])
  return { id, number, lines: lineIds }
}
/** What only a database owner may do, in this throwaway one: the triggers off. */
async function bare(sql: string, values: unknown[]): Promise<void> {
  await admin('BEGIN')
  await admin('SET LOCAL session_replication_role = replica')
  await admin(sql, values)
  await admin('COMMIT')
}
const statusOf = async (id: string) => (await admin<{ status: string }>(`SELECT status::text AS status FROM "PurchaseOrder" WHERE id = $1`, [id]))[0]!.status
const windowOf = (order: { id: string }, session = 'warehouse') => ok(session, 'GET', `/inventory/deliveries/window?purchaseOrderId=${order.id}`)
/** The press, with everything as the window filled it in unless said otherwise. */
async function press(order: { id: string }, over: Json = {}, session = 'warehouse', status = 201): Promise<Json> {
  const seen = await windowOf(order, session)
  const lines = (seen.lines as Json[]).map((line) => ({ purchaseOrderLineId: line.purchaseOrderLineId, ...(line.item.tracking === 'HIDE' ? { sum: { area: line.open, hides: line.hides ?? 1 } } : { came: line.open }) }))
  const body = { purchaseOrderId: order.id, version: seen.order.version, contactId: seen.contact?.id ?? null, lines, ...over }
  return status === 201 ? ok(session, 'POST', '/inventory/deliveries', body, 201) : refused(session, 'POST', '/inventory/deliveries', body, status)
}
const system = () => callerFor(h.database, systemContext(A.tenant, `test-deliveries-${newId()}`))
/** The worker's job of a delivery, as it runs when the Undo is over. */
async function tells(receiptId: string) {
  const [event] = await admin<{ id: string; occurredAt: Date; payload: Json }>(`SELECT id, "occurredAt", payload FROM "OutboxEvent" WHERE type = 'inventory.delivery_telling' AND subject = $1`, [receiptId])
  const told = await deliveryTells(system(), { eventId: event!.id, occurredAt: event!.occurredAt.toISOString(), payload: event!.payload })
  // The worker delivers what was queued (the FAKE mailbox keeps it).
  for (const mail of await admin<{ id: string }>(`SELECT id FROM "EmailOutbound" WHERE "tenantId" = $1 AND status = 'QUEUED' ORDER BY id`, [A.tenant])) await deliverOutbound(h.email, system(), mail.id, { retry: true, build: threadMailBuilder(h.email, system()) })
  return told
}
const onHand = async (itemId: string, place?: string) => {
  const rows = await admin<{ code: string; q: string }>(
    `SELECT l.code, sum(CASE WHEN m."toLocationId" = l.id THEN m."baseQuantity" ELSE -m."baseQuantity" END)::text AS q FROM "StockMove" m JOIN "Location" l ON l.id IN (m."toLocationId", m."fromLocationId") WHERE m."itemId" = $1 GROUP BY l.code HAVING sum(CASE WHEN m."toLocationId" = l.id THEN m."baseQuantity" ELSE -m."baseQuantity" END) <> 0 ORDER BY l.code`,
    [itemId],
  )
  return place === undefined ? Object.fromEntries(rows.map((row) => [row.code, Number(row.q)])) : Number(rows.find((row) => row.code === place)?.q ?? 0)
}
const claimOf = async (id: string) => (await admin(`SELECT status::text AS status, "sentAt" IS NOT NULL AS sent, remedy::text AS remedy FROM "SupplierClaim" WHERE id = $1`, [id]))[0]!

beforeAll(async () => {
  h = await startHarness('deliveries')
  await seedCore({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedEmail({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000`)
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT00000003038', "fiscalCode" = '00000003038', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [A.companyA])
  // A zip: counted, without lots.
  await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-ZIP-40', 'name', 'Seed zip red, 40 cm', 'kind', 'TRIM', 'tracking', 'NONE', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', '1', 'consumptionUom', 'PCS', 'consumptionFactor', '1'))).* FROM "Item" i WHERE i.id = $2`, [ZIP, A.lining])
  for (const [key, permissions] of Object.entries(PEOPLE)) {
    const roleId = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [IDS[key], A.tenant, `${key}-${run}@example.com`, `Seed ${key}`])
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains) VALUES ($1, $2, $3, $4, $5, '{}')`, [roleId, A.tenant, `custom.deliveries_${key}`, key, permissions])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "siteIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}', '{}', now() - interval '1 day')`, [newId(), A.tenant, IDS[key], roleId])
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

describe('the window', () => {
  it('fills in what is still to come, where it goes and who reads our message; no price anywhere', async () => {
    const order = await makeOrder([zips('60'), lining('30'), leather('100', 2)])
    const seen = await windowOf(order)
    expect(seen).toMatchObject({ order: { number: order.number, version: 3 }, supplier: { id: A.supplier }, contact: { id: A.orderDesk, email: expect.stringContaining('@') }, language: 'it', mail: { ready: true, why: null }, holdPlace: expect.stringMatching(/ \(A1-QUA\)$/), may: { tell: true, takeBack: true, photos: true, letter: true } })
    expect(seen.lines.map((line: Json) => [line.item.tracking, line.open, line.uom, line.hides, line.waitsTest])).toEqual([['NONE', '60.0000', 'PCS', null, false], ['LOT', '30.0000', 'M', null, false], ['HIDE', '100.0000', 'FT2', 2, true]])
    // The seed's lining and leather lie on the leather rack; the zip was never here: the store.
    expect(seen.lines.map((line: Json) => line.place.why)).toEqual(['STORE', 'LAST', 'LAST'])
    expect(JSON.stringify(seen)).not.toMatch(/price|amount|cost/i)
  })

  it('REFUSED: a viewer, a person of another party, an order of which everything came', async () => {
    const order = await makeOrder([zips('5')])
    const url = `/inventory/deliveries/window?purchaseOrderId=${order.id}`
    await refused('viewer', 'GET', url, undefined, 403)
    await refused('otherParty', 'GET', url, undefined, 404)
    await press(order)
    await refused('warehouse', 'GET', url, undefined, 404)
  })
})

describe('put in stock', () => {
  it('one press puts each thing in its place; the next delivery finds the place by itself; back and forward again', async () => {
    const before = await onHand(ZIP)
    const order = await makeOrder([zips('60'), lining('30')])
    const zipLine = order.lines[0]!
    const seen = await windowOf(order)
    const lines = [{ purchaseOrderLineId: zipLine, came: '60', locationId: A.bin }, { purchaseOrderLineId: order.lines[1], came: '30', theirLot: 'R-77' }]
    const done = await press(order, { lines, supplierDdtNumber: 'DN 4471' })
    expect(done).toMatchObject({ receipt: { status: 'POSTED' }, order: { number: order.number, done: true }, things: 2, onHold: [], missing: [], badDelivery: null, telling: null, waitsForYes: false })
    expect(await statusOf(order.id)).toBe('RECEIVED')
    expect((await onHand(ZIP, 'A1-STORE-01')) as number).toBe(((before as Record<string, number>)['A1-STORE-01'] ?? 0) + 60)
    // The window of before is old now.
    expect((await refused('warehouse', 'POST', '/inventory/deliveries', { purchaseOrderId: order.id, version: seen.order.version, lines }, 409)).code).toMatch(/conflict|invalid_state/)

    const back = await ok('warehouse', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, {})
    expect(back).toEqual({ receipt: { id: done.receipt.id, number: done.receipt.number, status: 'REVERSED' }, told: null, waitsAgain: null })
    expect(await statusOf(order.id)).toBe('CONFIRMED')
    expect(await onHand(ZIP)).toEqual(before)
    // Last time it was put on the rack, and that move was taken back: the place is still the one people chose.
    const again = await windowOf(order)
    expect(again.lines[0].place).toMatchObject({ code: 'A1-STORE-01', why: 'LAST' })
    expect((await press(order)).order.done).toBe(true)
  })

  it('less than ordered keeps the order open; told as somebody told them by phone it is noted, not mailed', async () => {
    const order = await makeOrder([zips('300')])
    const mails = h.ses.mails.length
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], came: '280' }], tell: 'OUTSIDE' })
    expect(done).toMatchObject({ order: { done: false }, missing: [{ name: 'Seed zip red, 40 cm', quantity: '20.0000', uom: 'PCS' }], badDelivery: null, telling: { how: 'OUTSIDE' } })
    expect(await statusOf(order.id)).toBe('PARTLY_RECEIVED')
    expect(await tells(done.receipt.id)).toBe('TOLD')
    expect(await admin(`SELECT kind::text AS kind, status::text AS status, quantity::text AS q FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1`, [done.receipt.id])).toEqual([{ kind: 'SHORT', status: 'SENT', q: '20.0000' }])
    expect(h.ses.mails.length).toBe(mails)
    // The rest comes later: only the rest is filled in.
    expect((await windowOf(order)).lines[0]).toMatchObject({ open: '20.0000', cameBefore: '280.0000' })
    // Nobody told: nothing is noted, the order just stays open.
    const later = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], came: '5' }] })
    expect(later).toMatchObject({ telling: null, missing: [{ quantity: '15.0000' }] })
    expect(await admin(`SELECT id FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1`, [later.receipt.id])).toEqual([])
  })

  it('only missing, by mail: the report goes with the words of the window', async () => {
    const order = await makeOrder([zips('40'), lining('10')])
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], came: '40' }, { purchaseOrderLineId: order.lines[1], came: '0' }], tell: 'MAIL', word: 'Ci serve lunedì (made-up).' })
    expect(done).toMatchObject({ things: 1, missing: [{ name: 'Seed mesh lining, Grey', quantity: '10.0000', uom: 'M' }] })
    expect(await tells(done.receipt.id)).toBe('TOLD')
    const mail = textOf(h.ses.mails.at(-1)!.raw)
    for (const text of [order.number, 'Manca:', '10 m Seed mesh lining, Grey', 'Ci serve lunedì (made-up).']) expect(mail).toContain(text)
    expect(mail).not.toMatch(/€|EUR|SEED-SO-/)
  })

  it('REFUSED: more than ordered without a word why, nothing at all, a place that keeps no material, who may not', async () => {
    const order = await makeOrder([zips('10')])
    const line = { purchaseOrderLineId: order.lines[0]! }
    expect((await press(order, { lines: [{ ...line, came: '25' }] }, 'warehouse', 409)).issues[0].path).toBe('body/lines/0/differenceReason')
    await press(order, { lines: [{ ...line, came: '0' }] }, 'warehouse', 400)
    await press(order, { lines: [{ ...line, came: '10', notGood: { fault: 'BROKEN', quantity: '11' } }] }, 'warehouse', 400)
    await press(order, { lines: [{ ...line, came: '10', locationId: idOf('inventory:location:A1-CUT') }] }, 'warehouse', 400)
    await refused('viewer', 'POST', '/inventory/deliveries', { purchaseOrderId: order.id, version: 3, lines: [{ ...line, came: '10' }] }, 403)
    await refused('otherParty', 'POST', '/inventory/deliveries', { purchaseOrderId: order.id, version: 3, lines: [{ ...line, came: '10' }] }, 404)
    expect(await statusOf(order.id)).toBe('CONFIRMED')
    expect((await press(order, { lines: [{ ...line, came: '25', moreReason: 'They sent more, we keep them (made-up).' }] })).order.done).toBe(true)
  })
})

/** A picture's bytes (made up) announced on the bad delivery, sent to the local store and confirmed. */
async function photo(claimId: string): Promise<void> {
  // As a phone writes it: with the place and the camera in it.
  const body = await sharp({ create: { width: 320, height: 200, channels: 3, background: { r: 120, g: 30, b: counter % 200 } } })
    .withExif({ IFD0: { Make: 'Made-up phone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '45/1 27/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '9/1 11/1 0/1' } })
    .jpeg()
    .toBuffer()
  const url = `/purchasing/claims/${claimId}/photos`
  const announced = await ok('warehouse', 'POST', url, { originalName: 'Brand_0104_zip.jpg', contentType: 'image/jpeg', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201)
  const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
  expect(sent.statusCode, sent.body).toBe(200)
  await ok('warehouse', 'POST', `${url}/${announced.file.id}/complete`)
}

describe('not good', () => {
  it('the bad part is on hold and the supplier reads what is wrong, with the photo, when the Undo is over', async () => {
    const order = await makeOrder([zips('60'), lining('30')])
    const before = { zips: (await onHand(ZIP, 'A1-QUA')) as number, lining: (await onHand(A.lining, 'A1-QUA')) as number }
    const done = await press(order, {
      lines: [
        { purchaseOrderLineId: order.lines[0], came: '60', notGood: { fault: 'BROKEN', quantity: '12', word: 'Il cursore si stacca (made-up).' } },
        { purchaseOrderLineId: order.lines[1], came: '30', notGood: { fault: 'WRONG_COLOUR', quantity: '5' } },
      ],
      supplierDdtNumber: 'DN 4472',
      tell: 'MAIL',
      photos: 1,
    })
    expect(done.onHold.map((part: Json) => [part.quantity, part.uom, part.place])).toEqual([['12.0000', 'PCS', 'A1-QUA'], ['5.0000', 'M', 'A1-QUA']])
    expect((await onHand(ZIP, 'A1-QUA')) as number).toBe(before.zips + 12)
    expect((await onHand(A.lining, 'A1-QUA')) as number).toBe(before.lining + 5)
    // The bad metres are a lot of their own that nobody can take.
    expect(await admin(`SELECT "qualityStatus"::text AS status, "qualityNote" AS note FROM "Lot" l JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1 ORDER BY l.code`, [done.receipt.id])).toEqual([
      { status: 'RELEASED', note: expect.any(String) },
      { status: 'QUARANTINE', note: expect.stringMatching(/colou?r/i) },
    ])
    expect(await claimOf(done.badDelivery.id)).toEqual({ status: 'DRAFT', sent: false, remedy: 'REPLACEMENT' })
    await photo(done.badDelivery.id)
    // A second picture that came from another customer's order (used on this bad delivery): it stays here.
    await photo(done.badDelivery.id)
    const [theirs] = await admin<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "recordId" = $1 AND kind = 'PHOTO' ORDER BY "createdAt" DESC, id DESC LIMIT 1`, [done.badDelivery.id])
    const original = newId()
    await admin('BEGIN')
    try {
      await admin('SET LOCAL session_replication_role = replica')
      await admin(`INSERT INTO "StoredFile" SELECT (jsonb_populate_record(NULL::"StoredFile", to_jsonb(f) || jsonb_build_object('id', $1::text, 'recordType', 'SalesOrder', 'recordId', (SELECT id::text FROM "SalesOrder" WHERE number = 'SEED-SO-0002' LIMIT 1), 'category', NULL, 'storageKey', f."storageKey" || '-original'))).* FROM "StoredFile" f WHERE f.id = $2`, [original, theirs!.id])
      await admin(`UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, [theirs!.id, original])
    } finally {
      await admin('COMMIT')
    }
    expect(await tells(done.receipt.id)).toBe('TOLD')
    expect(await claimOf(done.badDelivery.id)).toEqual({ status: 'SENT', sent: true, remedy: 'REPLACEMENT' })
    const sent = h.ses.mails.at(-1)!
    const mail = textOf(sent.raw)
    for (const text of [order.number, 'DN 4472', '12 pz Seed zip red, 40 cm (cod. Z-40): rotto o difettoso', 'Il cursore si stacca (made-up).', 'colore sbagliato', 'Vi chiediamo di mandarci pezzi nuovi.']) expect(mail).toContain(text)
    expect(mail).not.toMatch(/€|EUR|SEED-SO-/)
    // The picture alone, by a name in the supplier's language: not how our file was called, nor where it was taken.
    const raw = sent.raw.toString()
    expect(raw).not.toContain('Brand_0104')
    const part = /Foto 1\.jpg[\s\S]*?\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/.exec(raw.slice(raw.lastIndexOf('Foto 1.jpg')))!
    const picture = await sharp(Buffer.from(part[1]!, 'base64')).metadata()
    expect(picture).toMatchObject({ format: 'jpeg', width: 320, height: 200 })
    expect(picture.exif).toBeUndefined()
    expect(await admin(`SELECT "originalName" AS name FROM "StoredFile" WHERE "recordId" = $1 AND kind = 'ATTACHMENT' AND 'PARTNER' = ANY(visibility::text[])`, [done.badDelivery.id])).toEqual([{ name: 'photo-1.jpg' }])
    expect(await admin(`SELECT DISTINCT status::text AS status FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1`, [done.receipt.id])).toEqual([{ status: 'SENT' }])
    // The same job once more tells nobody twice.
    const mails = h.ses.mails.length
    expect(await tells(done.receipt.id)).toBe('SETTLED')
    expect(h.ses.mails.length).toBe(mails)
    // Taken back later: the goods leave, what the supplier heard stays and is named.
    expect(await ok('warehouse', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, { reason: 'The wrong delivery (made-up).' })).toMatchObject({ told: { id: done.badDelivery.id, number: done.badDelivery.number } })
    expect((await onHand(ZIP, 'A1-QUA')) as number).toBe(before.zips)
  })

  it('taken back in time nobody hears it, and the bad delivery goes with it', async () => {
    const order = await makeOrder([zips('20')])
    const mails = h.ses.mails.length
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], came: '20', notGood: { fault: 'WRONG_THING', quantity: '20' } }], tell: 'MAIL', ask: 'CREDIT' })
    expect(done.badDelivery).not.toBeNull()
    expect(await ok('warehouse', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, {})).toMatchObject({ told: null })
    expect((await claimOf(done.badDelivery.id)).status).toBe('CANCELLED')
    expect(await tells(done.receipt.id)).toBe('SETTLED')
    expect(h.ses.mails.length).toBe(mails)
    expect(await admin(`SELECT status::text AS status FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1`, [done.receipt.id])).toEqual([{ status: 'CLOSED' }])
  })

  it('taken back on the old record’s page its unsent bad delivery goes too, and nothing is told later', async () => {
    const order = await makeOrder([zips('20')])
    const mails = h.ses.mails.length
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], came: '20', notGood: { fault: 'BROKEN', quantity: '3' } }], tell: 'MAIL' })
    expect((await claimOf(done.badDelivery.id)).status).toBe('DRAFT')
    const [row] = await admin<{ version: number }>(`SELECT version FROM "GoodsReceipt" WHERE id = $1`, [done.receipt.id])
    await ok('warehouse', 'POST', `/inventory/receipts/${done.receipt.id}/reverse`, { version: row!.version, reason: 'The wrong delivery (made-up).' }, 201)
    expect((await claimOf(done.badDelivery.id)).status).toBe('CANCELLED')
    expect(await admin(`SELECT DISTINCT status::text AS status FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1`, [done.receipt.id])).toEqual([{ status: 'CLOSED' }])
    expect(await tells(done.receipt.id)).toBe('SETTLED')
    expect(h.ses.mails.length).toBe(mails)
  })

  it('a person who may not write to a supplier: the part is on hold, nobody is told, telling is refused', async () => {
    const order = await makeOrder([lining('20')])
    const line = { purchaseOrderLineId: order.lines[0], came: '20', notGood: { fault: 'BROKEN', quantity: '4' } }
    expect((await windowOf(order, 'operator')).may).toEqual({ tell: false, takeBack: false, photos: false, letter: false })
    await press(order, { lines: [line], tell: 'MAIL' }, 'operator', 403)
    const done = await press(order, { lines: [line] }, 'operator')
    expect(done).toMatchObject({ onHold: [{ quantity: '4.0000' }], badDelivery: null, telling: null })
    await refused('operator', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, {}, 403)
    await refused('otherParty', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, {}, 404)
  })

  it('the person is closed before the supplier hears it: nothing goes, a colleague who may tell them reads it', async () => {
    const order = await makeOrder([zips('8')])
    const mails = h.ses.mails.length
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], came: '8', notGood: { fault: 'OTHER', quantity: '3' } }], tell: 'MAIL' })
    await admin(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = $1`, [IDS.warehouse])
    try {
      expect(await tells(done.receipt.id)).toBe('HELD')
    } finally {
      await admin(`UPDATE "User" SET status = 'ACTIVE' WHERE id = $1`, [IDS.warehouse])
    }
    expect(h.ses.mails.length).toBe(mails)
    expect((await claimOf(done.badDelivery.id)).status).toBe('DRAFT')
    expect((await admin<{ userId: string }>(`SELECT "userId" FROM "MessageMention" WHERE "recordId" = $1`, [done.receipt.id])).map((row) => row.userId)).toEqual([IDS.second])
  })
})

describe('leather', () => {
  it('one line for each hide, the bad one on hold; each hide has its own number', async () => {
    const order = await makeOrder([leather('150', 3)])
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], hides: [{ area: '50.5', grade: 'A', supplierCode: 'T-1' }, { area: '49.5', grade: 'B', supplierCode: 'T-2', notGood: { fault: 'BROKEN', word: 'Buco al centro (made-up).' } }, { area: '50', grade: 'A', supplierCode: 'T-3' }] }], tell: 'OUTSIDE' })
    expect(done).toMatchObject({ hides: 3, onHold: [{ quantity: '49.5000', uom: 'FT2', place: 'A1-QUA' }], missing: [] })
    const hides = await admin(`SELECT h."supplierCode" AS own, h.area::text AS area, l."qualityNote" IS NOT NULL AS held FROM "Hide" h JOIN "Lot" l ON l.id = h."lotId" JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1 ORDER BY h."supplierCode"`, [done.receipt.id])
    expect(hides).toEqual([{ own: 'T-1', area: '50.5000', held: false }, { own: 'T-2', area: '49.5000', held: true }, { own: 'T-3', area: '50.0000', held: false }])
    expect(await admin(`SELECT h."supplierCode" AS own FROM "SupplierClaimLine" c JOIN "Hide" h ON h.id = c."hideId" WHERE c."claimId" = $1`, [done.badDelivery.id])).toEqual([{ own: 'T-2' }])
  })

  it('an order that counts hides: their area is measured in the leather’s own unit, in the window, in stock and in what is missing or not good', async () => {
    const order = await makeOrder([{ ...leather('2', 2), uom: 'HIDE', base: '105' }])
    const due = async () => ((await ok('warehouse', 'GET', '/inventory/deliveries')).coming as Json[]).find((entry) => entry.purchaseOrderId === order.id)!.first
    expect(await due()).toEqual([expect.objectContaining({ quantity: '2.0000', uom: 'HIDE', hides: 2 })])
    expect((await windowOf(order)).lines).toEqual([expect.objectContaining({ uom: 'FT2', ordered: '105.0000', open: '105.0000', cameBefore: '0.0000', hides: 2 })])
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], hides: [{ area: '51.5' }, { area: '40', notGood: { fault: 'BROKEN', word: null } }] }] })
    expect(done).toMatchObject({ hides: 2, onHold: [{ quantity: '40.0000', uom: 'FT2', place: 'A1-QUA' }], missing: [] })
    expect(await admin(`SELECT h.area::text AS area, h."areaUom"::text AS uom FROM "Hide" h JOIN "Lot" l ON l.id = h."lotId" JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1 ORDER BY h.area DESC`, [done.receipt.id])).toEqual([{ area: '51.5000', uom: 'FT2' }, { area: '40.0000', uom: 'FT2' }])
    // Both hides are here: nothing is still to come, whatever they measured.
    expect((await refused('warehouse', 'GET', `/inventory/deliveries/window?purchaseOrderId=${order.id}`, undefined, 404)).message).toContain('still to come')
    expect(await statusOf(order.id)).toBe('RECEIVED')
  })

  it('an order that counts hides is complete with its last hide, not with its last square foot: one of them is still to come, one too many asks why', async () => {
    const order = await makeOrder([{ ...leather('20', 20), uom: 'HIDE', base: '1000' }])
    expect((await windowOf(order)).lines).toEqual([expect.objectContaining({ uom: 'FT2', open: '1000.0000', hides: 20 })])
    const most = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], sum: { area: '931', hides: 19 } }] })
    expect(most).toMatchObject({ hides: 19, missing: [{ quantity: '1.0000', uom: 'HIDE' }] })
    expect((await windowOf(order)).lines).toEqual([expect.objectContaining({ uom: 'FT2', open: '50.0000', cameBefore: '931.0000', hides: 1 })])
    expect(await statusOf(order.id)).toBe('PARTLY_RECEIVED')
    const row = ((await ok('warehouse', 'GET', '/inventory/deliveries')).coming as Json[]).find((entry) => entry.purchaseOrderId === order.id)!
    expect(row.first).toEqual([expect.objectContaining({ quantity: '1.0000', uom: 'HIDE', hides: 1 })])
    const last = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], sum: { area: '61', hides: 1 } }] })
    expect(last).toMatchObject({ hides: 1, missing: [] })
    expect(await statusOf(order.id)).toBe('RECEIVED')
    // Their invoice is held against the hides that came, never against the number of their square feet.
    const facts = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => goodsFacts(client, newId(), order.lines[0]!))
    expect(facts!.facts).toMatchObject({ orderUom: 'HIDE', orderedQuantity: '20.0000', received: '20.0000' })
    // It counts in stock with what was measured.
    expect(await admin(`SELECT sum("baseQuantity")::float8::text AS area, sum("hideCount")::int AS hides FROM "GoodsReceiptLine" WHERE "purchaseOrderLineId" = $1`, [order.lines[0]])).toEqual([{ area: '992', hides: 20 }])
  })

  it('beside another line that is still open: the plan counts on no more of it, the page of the order says it is complete, and no tolerance of area swallows a hide', async () => {
    const order = await makeOrder([{ ...leather('20', 20), uom: 'HIDE', base: '1000' }, zips('5')])
    // Five percent of its area: that is for the size of hides, never for one that did not come.
    await bare(`UPDATE "PurchaseOrderLine" SET "areaTolerancePct" = 5 WHERE id = $1`, [order.lines[0]])
    const lineOnly = (area: string, hides: number) => press(order, { lines: [{ purchaseOrderLineId: order.lines[0], sum: { area, hides } }] })
    const plan = () => h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => (await readPurchases(client, A.siteA1, [A.leather])).filter((row) => row.purchaseOrderId === order.id).map((row) => row.openQuantity))
    expect(await lineOnly('950', 19)).toMatchObject({ missing: [{ quantity: '1.0000', uom: 'HIDE' }] })
    expect(await plan()).toEqual(['50.0000'])
    expect(await lineOnly('42', 1)).toMatchObject({ missing: [] })
    expect(await plan()).toEqual(['0.0000'])
    expect(await statusOf(order.id)).toBe('PARTLY_RECEIVED')
    const page = (await ok('buyer', 'GET', `/purchasing/orders/${order.id}`)).order.lines as Json[]
    expect(page.find((line) => line.id === order.lines[0])).toMatchObject({ receivedBaseQuantity: '992.0000', expectedBaseQuantity: '992.0000' })
    const depth = (await ok('buyer', 'GET', `/purchasing/orders/${order.id}/depth`)).depth.lines as Json[]
    expect(depth.find((line) => line.id === order.lines[0])!.tolerance).toMatchObject({ source: 'NONE' })
  })

  it('an order that counts hides: the stock holds what is paid for the hides that came, delivery by delivery; the worker and the price difference say the same, and the bill leaves nothing', async () => {
    // Twenty hides at 2.00, thought to be 1,000 ft²; they measure 930.
    const order = await makeOrder([{ ...leather('20', 20), uom: 'HIDE', base: '1000' }])
    const came = async (area: string, hides: number) => (await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], sum: { area, hides } }] })).receipt.id as string
    const receipts = [await came('500', 12), await came('430', 8)]
    const worth = () =>
      admin(
        `SELECT sum(v."valueAmount")::int AS cents, count(*)::int AS hides, count(DISTINCT v."unitCost")::int AS costs, max(v.method::text) AS method FROM "StockValuation" v JOIN "StockMove" m ON m.id = v."moveId" JOIN "GoodsReceiptLine" l ON l.id = m."receiptLineId" WHERE l."receiptId" = ANY($1::uuid[]) GROUP BY l."receiptId" ORDER BY cents DESC`,
        [receipts],
      )
    const paid = [
      { cents: 2400, hides: 12, costs: 1, method: 'PURCHASE_PRICE' },
      { cents: 1600, hides: 8, costs: 1, method: 'PURCHASE_PRICE' },
    ]
    expect(await worth()).toEqual(paid)
    // Taken in at the door, where nobody sees a price, the worker gives the worth after: the same.
    await bare(`DELETE FROM "StockValuation" WHERE "moveId" IN (SELECT m.id FROM "StockMove" m JOIN "GoodsReceiptLine" l ON l.id = m."receiptLineId" WHERE l."receiptId" = ANY($1::uuid[]))`, [receipts])
    expect(await valueGoodsOf(system(), order.id, newId(), true)).toBe(20)
    expect(await worth()).toEqual(paid)
    // Against the usual cost: at the receipt, and at the bill for all twenty.
    await bare(`INSERT INTO "StandardCost" (id, "tenantId", "companyId", "itemId", "validFrom", source, "unitCost", currency, status, "createdAt", "updatedAt") SELECT $1, $2, $3, $4, '2020-01-01', 'MANUAL', 0.04, 'EUR', 'FROZEN', now(), now()`, [newId(), A.tenant, A.companyA, A.leather])
    const invoiceId = newId()
    await bare(`INSERT INTO "SupplierInvoice" (id, "tenantId", "companyId", "partyId", source, number, "issueDate", "receivedOn", status, kind, currency, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'MANUAL', $5, now(), now(), 'APPROVED', 'INVOICE', 'EUR', now(), now())`, [invoiceId, A.tenant, A.companyA, A.supplier, `SEED-${invoiceId.slice(-6)}`])
    await bare(`INSERT INTO "SupplierInvoiceLine" (id, "tenantId", "partyId", "invoiceId", seq, kind, description, quantity, "netAmount", "vatRatePct", "purchaseOrderLineId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 1, 'GOODS', 'Made up', 20, 4000, 22, $5, now(), now())`, [newId(), A.tenant, A.supplier, invoiceId, order.lines[0]])
    const plans = await system().withClient(async (client) => ({ first: await planReceipt(client, receipts[0]!), second: await planReceipt(client, receipts[1]!), bill: await planInvoice(client, invoiceId) }))
    const said = (plan: Json | null) => plan!.drafts.map((draft: Json) => [draft.quantity, draft.paidUnitCost, draft.differenceAmount])
    expect([said(plans.first), said(plans.second), said(plans.bill)]).toEqual([[['500.0000', '0.048000', 400]], [['430.0000', '0.037209', -120]], [['930.0000', '0.043011', 280]]])
    await bare(`DELETE FROM "StandardCost" WHERE "itemId" = $1 AND "validFrom" = '2020-01-01'`, [A.leather])
  })

  it('an order that counts hides, billed in parts: each bill takes the area no bill took before, and the last one closes the line', async () => {
    const order = await makeOrder([{ ...leather('20', 20), uom: 'HIDE', base: '1000' }])
    await bare(`INSERT INTO "StandardCost" (id, "tenantId", "companyId", "itemId", "validFrom", source, "unitCost", currency, status, "createdAt", "updatedAt") SELECT $1, $2, $3, $4, '2020-01-01', 'MANUAL', 0.04, 'EUR', 'FROZEN', now(), now()`, [newId(), A.tenant, A.companyA, A.leather])
    const came = (area: string, hides: number) => press(order, { lines: [{ purchaseOrderLineId: order.lines[0], sum: { area, hides } }] })
    /** A bill for so many hides, and what its price difference says; it is kept, as the worker keeps it. */
    const bill = async (hides: number, cents: number) => {
      const id = newId()
      await bare(`INSERT INTO "SupplierInvoice" (id, "tenantId", "companyId", "partyId", source, number, "issueDate", "receivedOn", status, kind, currency, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'MANUAL', $5, now(), now(), 'APPROVED', 'INVOICE', 'EUR', now(), now())`, [id, A.tenant, A.companyA, A.supplier, `SEED-${id.slice(-6)}`])
      await bare(`INSERT INTO "SupplierInvoiceLine" (id, "tenantId", "partyId", "invoiceId", seq, kind, description, quantity, "netAmount", "vatRatePct", "purchaseOrderLineId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 1, 'GOODS', 'Made up', $5, $6, 22, $7, now(), now())`, [newId(), A.tenant, A.supplier, id, hides, cents, order.lines[0]])
      const [draft] = (await system().withClient((client) => planInvoice(client, id)))!.drafts
      // (The company's own figures are switched off in the seeds: the row is laid down beside the switch.)
      const row = draft as unknown as Json
      await bare(
        `INSERT INTO "PurchasePriceVariance" (id, "tenantId", "companyId", "partyId", at, "supplierInvoiceLineId", "itemId", quantity, "standardUnitCost", "standardCostId", "paidUnitCost", "differenceAmount", currency, "idempotencyKey", "postedAt") VALUES ($1, $2, $3, $4, 'INVOICE', $5, $6, $7, $8, $9, $10, $11, $12, $13, now())`,
        [row.id, A.tenant, row.companyId, row.partyId, row.supplierInvoiceLineId, row.itemId, row.quantity, row.standardUnitCost, row.standardCostId, row.paidUnitCost, row.differenceAmount, row.currency, row.idempotencyKey],
      )
      return [draft!.quantity, draft!.differenceAmount]
    }
    await came('500', 12)
    expect(await bill(12, 2400)).toEqual(['500.0000', 400])
    await came('430', 8)
    expect(await bill(8, 1600)).toEqual(['430.0000', -120])
    await bare(`DELETE FROM "StandardCost" WHERE "itemId" = $1 AND "validFrom" = '2020-01-01'`, [A.leather])
  })

  it('leather ordered by its area: what the company lets differ is no difference; less than that still waits, more asks why', async () => {
    // Nothing is agreed on the line nor with the supplier: the company's own two percent.
    const order = await makeOrder([leather('150', 3)])
    expect((await windowOf(order)).lines).toEqual([expect.objectContaining({ toleranceFrom: 'LEATHER', overPct: '2', underPct: '2' })])
    const came = (area: string, extra = {}) => ({ lines: [{ purchaseOrderLineId: order.lines[0], sum: { area, hides: 3 }, ...extra }] })
    expect(await press(order, came('149.25'))).toMatchObject({ missing: [] })
    expect(await statusOf(order.id)).toBe('RECEIVED')
    const short = await makeOrder([leather('150', 3)])
    expect(await press(short, { lines: [{ purchaseOrderLineId: short.lines[0], sum: { area: '145', hides: 3 } }] })).toMatchObject({ missing: [{ quantity: '5.0000', uom: 'FT2' }] })
    expect(await statusOf(short.id)).toBe('PARTLY_RECEIVED')
  })

  it('an order that is complete once less may be missing is received without another receipt; one that still waits is left alone', async () => {
    // The supplier's rule says: exactly as ordered.
    const rule = newId()
    await admin(`INSERT INTO "DeliveryTolerance" (id, "tenantId", "companyId", "supplierId", "overPct", "underPct", "whenBeyond") VALUES ($1, $2, $3, $4, 0, 0, 'APPROVAL')`, [rule, A.tenant, A.companyA, A.supplier])
    const [near, short] = [await makeOrder([leather('150', 3)]), await makeOrder([leather('150', 3)])]
    await press(near, { lines: [{ purchaseOrderLineId: near.lines[0], sum: { area: '149.25', hides: 3 } }] })
    await press(short, { lines: [{ purchaseOrderLineId: short.lines[0], sum: { area: '145', hides: 3 } }] })
    const rest = async (id: string) => h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => {
      const order = await client.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { id: true, siteId: true, revision: true, companyId: true, partyId: true } })
      return (await reachOf(client, order, await endLineFactsOf(client, order))).lines.map((line) => line.outstandingBase)
    })
    const sweep = () => runCompleteOrders({ database: h.database, log: { info() {}, error(facts) { throw new Error(String((facts as { err?: unknown }).err)) } } })
    await sweep()
    expect([await statusOf(near.id), await statusOf(short.id), await rest(near.id)]).toEqual(['PARTLY_RECEIVED', 'PARTLY_RECEIVED', ['0.7500']])
    // The rule goes; the company's own two percent count again, and no receipt comes to say so.
    await admin(`UPDATE "DeliveryTolerance" SET status = 'ARCHIVED' WHERE id = $1`, [rule])
    expect([await rest(near.id), await rest(short.id)]).toEqual([['0.0000'], ['5.0000']])
    await sweep()
    expect([await statusOf(near.id), await statusOf(short.id)]).toEqual(['RECEIVED', 'PARTLY_RECEIVED'])
    const said = await admin<{ after: unknown }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'purchasing.received' AND after->>'fromReceipts' = 'true'`, [near.id])
    expect(said).toHaveLength(1)
    // It was a wrong number, put right: what the job closed waits again; what a receipt closed stays.
    const byReceipt = await makeOrder([leather('150', 3)])
    await press(byReceipt, { lines: [{ purchaseOrderLineId: byReceipt.lines[0], sum: { area: '149.25', hides: 3 } }] })
    expect(await statusOf(byReceipt.id)).toBe('RECEIVED')
    await admin(`UPDATE "DeliveryTolerance" SET status = 'ACTIVE' WHERE id = $1`, [rule])
    expect(await sweep()).toMatchObject({ completed: 0, opened: 1 })
    expect([await statusOf(near.id), await statusOf(byReceipt.id)]).toEqual(['PARTLY_RECEIVED', 'RECEIVED'])
    expect(await sweep()).toEqual({ completed: 0, opened: 0 })
    await admin(`UPDATE "DeliveryTolerance" SET status = 'ARCHIVED' WHERE id = $1`, [rule])
    await sweep()
    expect(await statusOf(near.id)).toBe('RECEIVED')
  })

  it('only the sum: as many hides as came, together exactly the sum, each saying it was not measured', async () => {
    const order = await makeOrder([leather('100', 3)])
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], sum: { area: '100', hides: 3 } }] })
    expect(done.hides).toBe(3)
    const rows = await admin<{ area: string; defects: string }>(`SELECT h.area::text AS area, h.defects FROM "Hide" h JOIN "Lot" l ON l.id = h."lotId" JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1 ORDER BY h.code`, [done.receipt.id])
    expect(rows.map((row) => row.area)).toEqual(['33.3300', '33.3300', '33.3400'])
    expect(rows.every((row) => /not measured/.test(row.defects))).toBe(true)
  })
})

describe('take back', () => {
  it('REFUSED once something of it was moved on, with where it lies', async () => {
    const order = await makeOrder([lining('12')])
    const done = await press(order, { lines: [{ purchaseOrderLineId: order.lines[0], came: '12', locationId: A.bin }] })
    const [lot] = await admin<{ id: string; code: string }>(`SELECT l.id, l.code FROM "Lot" l JOIN "GoodsReceiptLine" g ON g.id = l."receiptLineId" WHERE g."receiptId" = $1`, [done.receipt.id])
    await ok('warehouse', 'POST', '/inventory/transfers', { siteId: A.siteA1, itemId: A.lining, itemColourId: A.liningGRY, lotId: lot!.id, quantity: '2', fromLocationId: A.bin, toLocationId: A.store }, 201)
    const error = await refused('warehouse', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, {}, 409)
    expect(error.message).toContain(lot!.code)
    expect(error.message).toContain('A1-STORE')
  })
})

describe('goods without an order', () => {
  it('the window names the orders of that supplier that still wait here', async () => {
    const order = await makeOrder([zips('5')])
    const [supplier] = (await ok('operator', 'GET', `/inventory/deliveries/without-order?siteId=${A.siteA1}`)).suppliers.filter((row: Json) => row.id === A.supplier)
    expect(supplier.openOrders[0]).toEqual({ id: expect.any(String), number: expect.any(String) })
    expect(supplier.openOrders.length).toBeLessThanOrEqual(3)
    expect(supplier.openOrders.map((row: Json) => row.id)).toContain(order.id)
  })

  it('wait on the hold shelf for the buyer; nothing of them is in stock; a person of another party can not take them in', async () => {
    const start = await ok('operator', 'GET', `/inventory/deliveries/without-order?siteId=${A.siteA1}&q=zip`)
    expect(start).toMatchObject({ waitsAt: { code: 'A1-QUA' }, items: [{ id: ZIP, tracking: 'NONE', uoms: ['PCS', 'PAIR'] }] })
    const before = await onHand(ZIP)
    const body = { siteId: A.siteA1, supplierId: A.supplier, supplierDdtNumber: 'DN 9', lines: [{ itemId: ZIP, quantity: '25' }] }
    const done = await ok('operator', 'POST', '/inventory/deliveries/without-order', body, 201)
    expect(done).toMatchObject({ receipt: { number: expect.any(String) }, waitsAt: 'A1-QUA', buyer: 'Seed buyer' })
    expect(await onHand(ZIP)).toEqual(before)
    await refused('viewer', 'POST', '/inventory/deliveries/without-order', body, 403)
    // A supplier they do not reach answers as one that is not there.
    const [hidden, unknown] = [await refused('otherParty', 'POST', '/inventory/deliveries/without-order', body, 400), await refused('otherParty', 'POST', '/inventory/deliveries/without-order', { ...body, supplierId: newId() }, 400)]
    expect([hidden.message, hidden.issues]).toEqual([unknown.message, unknown.issues])
    const row = (await ok('warehouse', 'GET', '/inventory/deliveries')).came.find((entry: Json) => entry.receiptId === done.receipt.id)
    expect(row).toMatchObject({ state: 'NO_ORDER', order: null, mayTakeBack: false })
    // Its way back: the buyer sends them back.
    await ok('buyer', 'POST', `/inventory/unplanned/${done.receipt.id}/return`, { version: row.version, reason: 'Not ours (made-up).' })
  })
})

describe('the tab', () => {
  it('says what is late, what comes today and what came; a supplier wall holds; no price', async () => {
    const [late, now, next] = [await makeOrder([zips('7')], -2), await makeOrder([lining('7')], 0), await makeOrder([zips('9')], 6)]
    const list = await ok('warehouse', 'GET', '/inventory/deliveries')
    const row = (order: { id: string }) => list.coming.find((entry: Json) => entry.purchaseOrderId === order.id)
    expect(row(late)).toMatchObject({ daysLate: 2, dayFrom: 'WANTED', things: 1, first: [{ name: 'Seed zip red, 40 cm', quantity: '7.0000', uom: 'PCS' }], mayReceive: true, waiting: expect.any(Array) })
    expect(row(now)).toMatchObject({ daysLate: 0, day: list.today })
    expect(list.coming.indexOf(row(late))).toBeLessThan(list.coming.indexOf(row(next)))
    const bad = list.came.find((entry: Json) => entry.state === 'NOT_GOOD')
    expect(bad).toMatchObject({ notGood: expect.any(Number), by: expect.stringContaining('Seed '), places: expect.arrayContaining(['A1-QUA']) })
    expect(list.came.some((entry: Json) => entry.state === 'IN_STOCK')).toBe(true)
    expect(JSON.stringify(list)).not.toMatch(/price|amount|cost/i)
    const kept = await ok('kept', 'GET', '/inventory/deliveries')
    expect(kept.coming.length).toBeGreaterThan(0)
    expect(kept.coming.every((entry: Json) => entry.waiting === null && entry.supplier.id === A.supplier)).toBe(true)
    expect(kept.came.every((entry: Json) => entry.badDelivery === null)).toBe(true)
    const other = await ok('otherParty', 'GET', '/inventory/deliveries')
    expect(other.coming.some((entry: Json) => entry.supplier.id === A.supplier)).toBe(false)
    expect(other.came.some((entry: Json) => entry.from.id === A.supplier)).toBe(false)
    expect((await ok('viewer', 'GET', '/inventory/deliveries')).coming.every((entry: Json) => entry.mayReceive === false)).toBe(true)
    expect((await ok('warehouse', 'GET', '/inventory/deliveries/counts')).deliveries).toBeGreaterThanOrEqual(2)
    // How many counts are open is for who may open their list: a person kept to one customer may not.
    await ok('counter', 'POST', '/inventory/stock-counts', { siteId: A.siteA1, kind: 'CYCLE', itemId: A.lining, start: true }, 201)
    expect((await ok('counter', 'GET', '/inventory/deliveries/counts')).counts).toBeGreaterThanOrEqual(1)
    expect((await ok('counterOfOne', 'GET', '/inventory/deliveries/counts')).counts).toBe(0)
    expect((await ok('warehouse', 'GET', `/inventory/deliveries?q=${late.number}`)).coming.map((entry: Json) => entry.purchaseOrderId)).toEqual([late.id])
  })
})

describe('what customers send themselves', () => {
  const asSeed = async (sql: string, values: unknown[]) => {
    await admin('BEGIN')
    try {
      await admin('SET LOCAL session_replication_role = replica')
      await admin(sql, values)
    } finally {
      await admin('COMMIT')
    }
  }
  it('is named only to who works where it is made; what no plant makes yet, to every plant of the company', async () => {
    await admin(`INSERT INTO "Site" SELECT (jsonb_populate_record(NULL::"Site", to_jsonb(s) || jsonb_build_object('id', $1::text, 'code', 'A9', 'name', 'Made-up second plant'))).* FROM "Site" s WHERE s.id = $2`, [OTHER_PLANT, A.siteA1])
    const [line] = await admin<{ id: string; order: string; party: string; number: string; bom: string; revision: string }>(
      `SELECT l.id, o.id AS "order", o."partyId" AS party, o.number, b.id AS bom, b."revisionId" AS revision FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" CROSS JOIN LATERAL (SELECT * FROM "BomLine" WHERE "itemId" = $1 LIMIT 1) b WHERE o.number = 'SEED-SO-0002' ORDER BY l.seq LIMIT 1`,
      [A.lining],
    )
    await asSeed(`INSERT INTO "CustomerMaterial" (id, "tenantId", "companyId", "partyId", "orderId", "orderLineId", "bomRevisionId", "bomLineId", "itemId", "itemColourId", uom, "expectedQuantity", "receivedQuantity", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'M', 7, 3, now())`, [newId(), A.tenant, A.companyA, line!.party, line!.order, line!.id, line!.revision, line!.bom, A.lining, A.liningGRY])
    const seen = async (session: string) => ((await ok(session, 'GET', '/inventory/deliveries')).fromCustomers as Json[]).map((row) => [row.number, row.mayReceive])
    await asSeed(`UPDATE "SalesOrderLine" SET "siteId" = $2 WHERE id = $1`, [line!.id, A.siteA1])
    expect(await seen('operator')).toEqual([[line!.number, true]])
    expect(await seen('viewer')).toEqual([[line!.number, false]])
    expect(await seen('otherPlant')).toEqual([])
    await asSeed(`UPDATE "SalesOrderLine" SET "siteId" = NULL WHERE id = $1`, [line!.id])
    expect(await seen('otherPlant')).toEqual([[line!.number, true]])
  })

  it('"that is all, go on": it is not waited for any more, with who and when; it is taken back, and only who may take goods in says it', async () => {
    const row = async () => ((await ok('operator', 'GET', '/inventory/deliveries')).fromCustomers as Json[])[0]!
    const { orderId, number } = await row()
    expect(await row()).toMatchObject({ saidAll: null, things: 1 })
    const all = '/inventory/receipts/customer/all'
    await refused('viewer', 'POST', all, { orderId, all: true }, 403)
    // Kept to a supplier, or to another customer: this order is not there for them.
    await refused('kept', 'POST', all, { orderId, all: true }, 404)
    await refused('operator', 'POST', all, { orderId, all: false }, 409)
    await ok('operator', 'POST', all, { orderId, all: true })
    const [kept] = await admin<{ expected: string; received: string; by: string; at: Date | null }>(`SELECT "expectedQuantity"::text AS expected, "receivedQuantity"::text AS received, "saidAllById" AS by, "saidAllAt" AS at FROM "CustomerMaterial" WHERE "orderId" = $1`, [orderId])
    expect(kept).toMatchObject({ expected: '7.0000', received: '3.0000', by: IDS.operator, at: expect.any(Date) })
    expect(await row()).toMatchObject({ number, things: 1, saidAll: { at: expect.any(String) }, mayReceive: true })
    // There is nothing to take in for it, and it is not said twice.
    await refused('operator', 'GET', `/inventory/deliveries/from-customer?orderId=${orderId}`, undefined, 409)
    await refused('operator', 'POST', all, { orderId, all: true }, 409)
    await ok('second', 'POST', all, { orderId, all: false })
    expect(await row()).toMatchObject({ saidAll: null })
    expect((await ok('operator', 'GET', `/inventory/deliveries/from-customer?orderId=${orderId}`)).lines).toHaveLength(1)
    expect((await admin<{ action: string; actor: string }>(`SELECT action, "actorId" AS actor FROM "AuditLog" WHERE "recordId" = $1 AND action LIKE 'inventory.customerSen%' ORDER BY at`, [orderId])).map((entry) => [entry.action, entry.actor])).toEqual([
      ['inventory.customerSentAll', IDS.operator],
      ['inventory.customerSendsMore', IDS.second],
    ])
    expect((await admin<{ change: string }>(`SELECT payload->>'change' AS change FROM "OutboxEvent" WHERE type = 'customer_material.changed' AND subject = $1 ORDER BY "occurredAt", id`, [orderId])).map((event) => event.change)).toEqual(['SAID_ALL', 'MORE_COMES'])
  })

  it('goods and "that is all" in one press; the delivery taken back, it is waited for again; a closed order waits for nothing', async () => {
    const row = async () => ((await ok('operator', 'GET', '/inventory/deliveries')).fromCustomers as Json[])[0]!
    const { orderId, customer } = await row()
    const window = await ok('operator', 'GET', `/inventory/deliveries/from-customer?orderId=${orderId}`)
    const goods = { siteId: A.siteA1, partyId: customer.id, orderId, locationId: window.places[0].id, thatIsAll: true, lines: [{ itemId: A.lining, itemColourId: A.liningGRY, quantity: '2', uom: 'M' }] }
    const came = (await ok('warehouse', 'POST', '/inventory/receipts/customer', goods, 201)).receipt
    const kept = async () => (await admin<{ received: string; said: boolean }>(`SELECT "receivedQuantity"::text AS received, "saidAllAt" IS NOT NULL AS said FROM "CustomerMaterial" WHERE "orderId" = $1`, [orderId]))[0]
    expect(await kept()).toEqual({ received: '2.0000', said: true })
    expect(await row()).toMatchObject({ saidAll: { at: expect.any(String) } })
    await ok('warehouse', 'POST', `/inventory/deliveries/${came.id}/back`, { reason: 'Made-up.' })
    expect(await kept()).toEqual({ received: '0.0000', said: false })
    expect(await row()).toMatchObject({ saidAll: null, mayReceive: true })
    const [was] = await admin<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [orderId])
    await asSeed(`UPDATE "SalesOrder" SET status = 'CLOSED' WHERE id = $1`, [orderId])
    await refused('operator', 'POST', '/inventory/receipts/customer/all', { orderId, all: true }, 409)
    await asSeed(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, [orderId, was!.status])
  })

  it('two orders of one customer: the one that ended takes nothing of what comes for the other; its delivery taken back, it is waited for again', async () => {
    const { orderId, customer } = ((await ok('operator', 'GET', '/inventory/deliveries')).fromCustomers as Json[])[0]!
    const [second, line, row] = [newId(), newId(), newId()]
    await asSeed(`INSERT INTO "SalesOrder" SELECT (jsonb_populate_record(NULL::"SalesOrder", to_jsonb(o) || jsonb_build_object('id', $2::text, 'number', 'SEED-SO-9002', 'customerSeq', 9002, 'createdAt', now() + interval '1 day'))).* FROM "SalesOrder" o WHERE o.id = $1`, [orderId, second])
    await asSeed(`INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(NULL::"SalesOrderLine", to_jsonb(l) || jsonb_build_object('id', $2::text, 'orderId', $3::text))).* FROM "SalesOrderLine" l WHERE l.id = (SELECT "orderLineId" FROM "CustomerMaterial" WHERE "orderId" = $1)`, [orderId, line, second])
    await asSeed(`INSERT INTO "CustomerMaterial" SELECT (jsonb_populate_record(NULL::"CustomerMaterial", to_jsonb(m) || jsonb_build_object('id', $2::text, 'orderId', $3::text, 'orderLineId', $4::text, 'expectedQuantity', '5', 'receivedQuantity', '0'))).* FROM "CustomerMaterial" m WHERE m."orderId" = $1`, [orderId, row, second, line])
    const [place] = (await ok('operator', 'GET', `/inventory/deliveries/from-customer?orderId=${orderId}`)).places
    const give = async (order: string, quantity: string, thatIsAll = false) =>
      (await ok('warehouse', 'POST', '/inventory/receipts/customer', { siteId: A.siteA1, partyId: customer.id, orderId: order, locationId: place.id, thatIsAll, lines: [{ itemId: A.lining, itemColourId: A.liningGRY, quantity, uom: 'M' }] }, 201)).receipt.id as string
    const kept = async () => (await admin<{ received: string; said: boolean }>(`SELECT "receivedQuantity"::float8::text AS received, "saidAllAt" IS NOT NULL AS said FROM "CustomerMaterial" WHERE "orderId" = ANY($1::uuid[]) ORDER BY "orderId" = $2 DESC`, [[orderId, second], orderId])).map((entry) => [entry.received, entry.said])
    const first = await give(orderId, '6', true)
    expect(await kept()).toEqual([['6', true], ['0', false]])
    const other = await give(second, '5')
    expect(await kept()).toEqual([['6', true], ['5', false]])
    // Something of the first one comes after all: it is the first one's.
    const late = await give(orderId, '0.5', true)
    expect(await kept()).toEqual([['6.5', true], ['5', false]])
    await ok('warehouse', 'POST', `/inventory/deliveries/${late}/back`, { reason: 'Made-up.' })
    expect(await kept()).toEqual([['6', false], ['5', false]])
    // What came for the second one lies here still, so it stays its own: the older one waits, not the second.
    await ok('warehouse', 'POST', `/inventory/deliveries/${first}/back`, { reason: 'Made-up.' })
    expect(await kept()).toEqual([['0', false], ['5', false]])
    await ok('warehouse', 'POST', `/inventory/deliveries/${other}/back`, { reason: 'Made-up.' })
    // The same with no way back in it: the older one still waits when something comes for the second.
    const again = await give(second, '4')
    expect(await kept()).toEqual([['0', false], ['4', false]])
    // More than the second one asks: what is over goes to the oldest that waits.
    const more = await give(second, '3')
    expect(await kept()).toEqual([['2', false], ['5', false]])
    // Taken back, that goes too: the 4 that lie here came for the second one, and stay its own.
    await ok('warehouse', 'POST', `/inventory/deliveries/${more}/back`, { reason: 'Made-up.' })
    expect(await kept()).toEqual([['0', false], ['4', false]])
    await ok('warehouse', 'POST', `/inventory/deliveries/${again}/back`, { reason: 'Made-up.' })
    expect(await kept()).toEqual([['0', false], ['0', false]])
    await asSeed(`DELETE FROM "CustomerMaterial" WHERE id = $1`, [row])
  })

  it('"that is all" ends what came short, never a material of which nothing came: that one stays asked', async () => {
    const row = async () => ((await ok('operator', 'GET', '/inventory/deliveries')).fromCustomers as Json[])[0]!
    const { orderId, customer } = await row()
    const zip = newId()
    await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $2::text, 'code', 'SEED-THEIR-ZIP', 'name', 'Seed zip of the customer', 'createdAt', now(), 'updatedAt', now()))).* FROM "Item" i WHERE i.id = $1`, [A.lining, zip])
    await asSeed(`INSERT INTO "CustomerMaterial" SELECT (jsonb_populate_record(NULL::"CustomerMaterial", to_jsonb(m) || jsonb_build_object('id', $2::text, 'itemId', $3::text, 'itemColourId', NULL, 'bomLineId', $2::text, 'expectedQuantity', '30', 'receivedQuantity', '0'))).* FROM "CustomerMaterial" m WHERE m."orderId" = $1`, [orderId, newId(), zip])
    const all = '/inventory/receipts/customer/all'
    // Nothing of either came yet.
    const no = await refused('operator', 'POST', all, { orderId, all: true }, 409)
    expect((no.issues as Json[]).map((issue) => issue.path)).toEqual(['refusal/NOTHING_CAME'])
    const window = await ok('operator', 'GET', `/inventory/deliveries/from-customer?orderId=${orderId}`)
    expect(window.lines.map((line: Json) => [line.item.name, line.came])).toEqual(expect.arrayContaining([['Seed zip of the customer', false]]))
    const came = (await ok('warehouse', 'POST', '/inventory/receipts/customer', { siteId: A.siteA1, partyId: customer.id, orderId, locationId: window.places[0].id, thatIsAll: true, lines: [{ itemId: A.lining, itemColourId: A.liningGRY, quantity: '2', uom: 'M' }] }, 201)).receipt
    expect(await row()).toMatchObject({ things: 1, first: [{ name: 'Seed zip of the customer', quantity: '30.0000' }], waits: true, saidAll: { at: expect.any(String) } })
    expect((await ok('operator', 'GET', `/inventory/deliveries/from-customer?orderId=${orderId}`)).lines.map((line: Json) => line.item.name)).toEqual(['Seed zip of the customer'])
    await ok('warehouse', 'POST', `/inventory/deliveries/${came.id}/back`, { reason: 'Made-up.' })
    expect(await row()).toMatchObject({ things: 2, saidAll: null })
    await asSeed(`DELETE FROM "CustomerMaterial" WHERE "itemId" = $1`, [zip])
  })
})
