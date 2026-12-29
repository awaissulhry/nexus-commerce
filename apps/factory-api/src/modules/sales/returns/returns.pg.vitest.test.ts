import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withoutCustomerWords } from '@nexus/factory-domain/compliance/recall/register-words'
import { RETURN_LIMITS } from '@nexus/factory-domain/sales/returns/rules'
import { newId } from '@nexus/factory-domain/core/ids'
// B-CP-011: the Owner's grants, from his template.
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import type { Actor, Grant, Permission } from '@nexus/factory-domain/core/permissions'
// B-SA-004b: the office's live wall.
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { liveMessageFor, liveViewFor } from '@nexus/factory-domain/events/live'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../../packages/factory-db/seed/returns'
import { seed as seedSchedule } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { madeUpJpeg } from '../../../testing/pictures'
import { NOT_FOR_THE_FLOOR } from '../../../platform/files/floor-view' // owr-f1-wall3
import { fileStateOf, officeOnlyFile } from '../../../platform/files/testing/office-only' // owr-f1-wall3

/**
 * Customer returns (B-W2a-43; SAL-333, SAL-335, SAL-340, SAL-341, SAL-352, SAL-362, LOG-114, QHS-117) on the local stack:
 * a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security, the floor's column
 * grants and the …_sales_w2a_guards triggers are real), the real app with test sessions, the files platform on its
 * FAKE R2 (a local file store). One made-up tenant from the factory-db seeds up to returns, reasons and the finished-goods
 * place: P1 was invoiced two sample jackets on FT-2026-00001 (SEED-RMA-0001 takes one back), and SEED-SO-0002's SH-0001
 * shipped one BLK 50 (SEED-RMA-0002 took it back, INSPECTED) and one RED 52 of SEED-JKT-02 (a PPE garment, 400.00); the
 * return policy is 30 / 15 days, BY_CAUSE. Every name, price and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/returns`.
 */

let h: Harness
let app: FastifyInstance
let seeded: ReturnsSeed

const NS = 'w2a43-returns-a'
const idIn = (key: string) => seedUuid(NS, key)
const T = idIn('tenant')
const companyA = idIn('company:A')
const siteA = idIn('site:A1')
const P1 = idIn('party:P1')
const RED_LINE = idIn('production:sales-order:SO-0002:20')
const BLK_LINE = idIn('production:sales-order:SO-0002:10')
const SAMPLE_LINE = idIn('money:line:FT-2026-00001:1')
const TODAY = businessDate(new Date())
const YEAR = TODAY.slice(0, 4)

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
let counter = 0
const key = (label = 'k'): string => `returns-${label}-${++counter}-${newId()}`
const sha = (body: Buffer): string => createHash('sha256').update(body).digest('hex')

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[], actorId = newId()): (() => SessionContext) => () => ({ audience: 'office', tenantId: T, actorId, grants: [grant(permissions)] })
// B-CP-011 (the money wall): Sales holds no price grain any more (was money.price here): the values and credits are the
// Owner's to read and send; Sales still makes, receives and decides returns (the default credit, unseen).
const SALES: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.decide', 'sales.returns.receive', 'sales.returns.inspect', 'orders.view', 'orders.manage', 'files.upload', 'files.read']
const OWNER = templateOf('owner')!
const OTHER_SITE = newId()
const floorSession = (siteId: string, permissions: Permission[]) => () => ({ audience: 'floor' as const, tenantId: T, actorId: newId(), siteId, deviceId: newId(), grants: [{ permissions: ['floor.work' as Permission, ...permissions], companies: [companyA], sites: [siteId], parties: 'all' as const }] })
const SESSIONS: Record<string, () => SessionContext> = {
  sales: office(SALES),
  // B-CP-011: the price holder.
  owner: office([...OWNER.permissions, ...OWNER.grains.map((grain) => `money.${grain}` as Permission)]),
  noPrice: office(SALES.filter((permission) => permission !== 'money.price')), // B-CP-011: the same as Sales now
  viewer: office(['sales.returns.view']),
  settings: office(['sales.returns.view', 'sales.settings.manage']),
  warehouse: office(['inventory.stock.view', 'inventory.transfer', 'inventory.reverse']),
  dock: floorSession(siteA, ['sales.returns.receive', 'sales.returns.inspect']),
  dockElsewhere: floorSession(OTHER_SITE, ['sales.returns.receive', 'sales.returns.inspect']),
  dockReceiveOnly: floorSession(siteA, ['sales.returns.receive']),
  /** Finance's standards (B-W2a-21): the returned garment's frozen standard. */
  costing: office(['costing.view', 'costing.standards.manage', 'money.cost']),
}

async function call(session: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, idempotencyKey = key(session)) {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': idempotencyKey }) }, ...(body === undefined ? {} : { payload: body as object }) })
  return { status: response.statusCode, body: response.json() as Json }
}
async function ok(session: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(session, method, url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body
}
async function refused(session: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body: unknown, status: number): Promise<Json> {
  const answer = await call(session, method, url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body.error
}
const events = (type: string, subject: string) => admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id`, [type, subject])
const recordOf = async (returnId: string, session = 'sales') => (await ok(session, 'GET', `/sales/returns/${returnId}`)).return
/** A write past the database's guards (the seed's facts only: never what the test then proves). */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
/** The value the stock ledger gave a move (none: not valued). */
const valuationOf = async (moveId: string) => (await admin<{ method: string; unitCost: string; valueAmount: number }>(`SELECT method::text, "unitCost"::text AS "unitCost", "valueAmount" FROM "StockValuation" WHERE "moveId" = $1`, [moveId]))[0] ?? null

async function photo(session: string, url: string, name: string): Promise<Json> {
  const body = madeUpJpeg(`made-up jpeg bytes ${name} ${newId()}`)
  const announced = await ok(session, 'POST', url, { originalName: name, contentType: 'image/jpeg', sizeBytes: body.length, sha256: sha(body) }, 201)
  const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
  expect(sent.statusCode, sent.body).toBe(200)
  return (await ok(session, 'POST', `${url}/${announced.file.id}/complete`)).file
}

beforeAll(async () => {
  h = await startHarness('sales_returns')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  seeded = await seedReturns({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedSchedule({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'R2'`)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the return policy (design ssettings.returns)', () => {
  it('reads the tenant’s policy in force and keeps it with the sales settings’ permission', async () => {
    const read = await ok('viewer', 'GET', `/sales/returns/policy?companyId=${companyA}`)
    expect(read.policy).toMatchObject({ inForce: { windowDays: 30, goodsDueDays: 15, freightPaidBy: 'BY_CAUSE', restockingFeePct: '10' }, followsTenant: true, canManage: false })
    const tenant = read.policy.tenant
    const saved = await ok('settings', 'PUT', '/sales/returns/policy', { version: tenant.version, windowDays: 30, goodsDueDays: 20, freightPaidBy: 'BY_CAUSE', restockingFeePct: '10', conditions: tenant.conditions })
    expect(saved.policy).toMatchObject({ goodsDueDays: 20, version: tenant.version + 1 })
    expect((await events('return_policy.changed', saved.policy.id)).at(-1)?.payload).toEqual({ companyId: null, fields: ['goodsDueDays'] })
    // A company that follows the tenant's sales settings is changed there; a stale version and a bad range are refused.
    expect((await refused('settings', 'PUT', '/sales/returns/policy', { companyId: companyA, windowDays: 14, goodsDueDays: 10, freightPaidBy: null, restockingFeePct: null, conditions: null }, 400)).issues).toMatchObject([{ path: 'body/companyId', message: 'No sales settings of its own.' }])
    expect((await refused('settings', 'PUT', '/sales/returns/policy', { version: tenant.version, windowDays: 30, goodsDueDays: 20, freightPaidBy: null, restockingFeePct: null, conditions: null }, 409)).code).toBe('conflict')
    expect((await refused('viewer', 'PUT', '/sales/returns/policy', { windowDays: 30, goodsDueDays: 20, freightPaidBy: null, restockingFeePct: null, conditions: null }, 403)).code).toBe('forbidden')
  })
})

let rma1: Json
let rma2: Json

describe('an RMA from what the customer was invoiced or shipped (SAL-333, SAL-335, SAL-340)', () => {
  it('lists what may come back: sold, already on other returns, left', async () => {
    // B-CP-011: the prices are read as the Owner (was Sales).
    const { lines } = await ok('owner', 'GET', `/sales/returns/returnable?companyId=${companyA}&partyId=${P1}`)
    const sample = lines.find((line: Json) => line.invoiceLineId === SAMPLE_LINE)
    expect(sample).toMatchObject({ kind: 'INVOICED', sold: 2, taken: 1, left: 1, unitPrice: '250', pieceValue: 25_000, ppe: false })
    const red = lines.find((line: Json) => line.salesOrderLineId === RED_LINE)
    expect(red).toMatchObject({ kind: 'SHIPPED', size: '52', sold: 1, taken: 0, left: 1, ppe: true, batchNumbers: ['SEED-BT-0001'], siteId: siteA, pieceValue: 40_000 })
    expect(lines.find((line: Json) => line.salesOrderLineId === BLK_LINE && line.size === '50')).toMatchObject({ sold: 1, taken: 1, left: 0 })
    // Prices only with the price grain (B-CP-011: Sales holds none).
    for (const who of ['noPrice', 'sales']) {
      const blind = (await ok(who, 'GET', `/sales/returns/returnable?companyId=${companyA}&partyId=${P1}`)).lines.find((line: Json) => line.salesOrderLineId === RED_LINE)
      expect(blind, who).not.toHaveProperty('unitPrice')
      expect(blind, who).not.toHaveProperty('pieceValue')
    }
  })

  it('refuses more than was sold, with the sold number, at the cell', async () => {
    const body = { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 2, reasonCode: 'DEFECT' }] }
    const preview = await ok('sales', 'POST', '/sales/returns/preview', body)
    expect(preview).toMatchObject({ ok: false, problems: [{ path: 'body/lines/0/quantity', message: 'At most 1 can come back: 1 sold.' }] })
    expect((await refused('sales', 'POST', '/sales/returns', body, 409)).issues).toMatchObject([{ path: 'body/lines/0/quantity', message: 'At most 1 can come back: 1 sold.' }])
    const taken = await refused('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: BLK_LINE, size: '50', quantity: 1, reasonCode: 'DEFECT' }] }, 409)
    expect(taken.message).toBe('Nothing of it can come back: 1 sold, 1 already on other returns.')
    expect((await refused('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'NOT_A_REASON' }] }, 400)).issues).toMatchObject([{ path: 'body/lines/0/reasonCode', message: 'Pick an active reason of the return list.' }])
    expect((await refused('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'OTHER' }] }, 400)).issues).toMatchObject([{ path: 'body/lines/0/reasonNote', message: 'Other needs a note: say what is wrong.' }])
    expect((await refused('viewer', 'POST', '/sales/returns', body, 403)).code).toBe('forbidden')
  })

  it('makes it AUTHORISED and numbered, due by the policy, and opens the PPE register entry of a protective garment returned for a defect', async () => {
    const body = { companyId: companyA, partyId: P1, customerRef: 'P1-RET-9', lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'DEFECT', reasonNote: 'The zip pulled out of the seam.' }] }
    const idem = key('create')
    const first = await call('sales', 'POST', '/sales/returns', body, idem)
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    rma1 = first.body.return
    expect(rma1).toMatchObject({ number: `RMA-${YEAR}-0001`, status: 'AUTHORISED', siteId: siteA, goodsDueBy: addDays(TODAY, 20), salesOrder: { number: 'SEED-SO-0002' }, customerRef: 'P1-RET-9', version: 1 })
    expect(rma1.lines).toMatchObject([{ seq: 10, size: '52', quantity: 1, ppe: true, safety: true, batchNumber: 'SEED-BT-0001', reason: { code: 'DEFECT', labelEn: 'Defect' } }])
    // B-CP-011: Sales' answer holds no price; the Owner reads the line's 400.
    expect(rma1.lines[0]).not.toHaveProperty('unitPrice')
    expect((await recordOf(rma1.id, 'owner')).lines[0].unitPrice).toBe('400')
    expect(rma1.tracking.map((row: Json) => [row.step, row.state])).toEqual([['REQUESTED', 'DONE'], ['AUTHORISED', 'DONE'], ['GOODS_BACK', 'CURRENT'], ['INSPECTED', 'WAITING'], ['OUTCOME', 'WAITING']])
    expect(first.body.registerEntries).toMatchObject([{ seq: 10, opened: true }])
    const [entry] = await admin(`SELECT kind, "sourceType", "sourceId", "partyId", "styleId", "shipmentIds"::text[] AS "shipmentIds" FROM "PpeRegisterEntry" WHERE id = $1`, [first.body.registerEntries[0].entryId])
    // B-W2b-F1 (Z4:02): the return is the entry's source; the shipment the garment left on is in its list.
    expect(entry).toMatchObject({ kind: 'COMPLAINT', sourceType: 'ReturnAuthorisation', sourceId: rma1.id, partyId: P1, shipmentIds: [seeded.money.shipping.shipmentId] })
    // The same key answers the same RMA; the next one takes nothing more.
    expect((await call('sales', 'POST', '/sales/returns', body, idem)).body.return.id).toBe(rma1.id)
    expect((await refused('sales', 'POST', '/sales/returns', body, 409)).message).toBe('Nothing of it can come back: 1 sold, 1 already on other returns.')
    expect((await events('return.authorised', rma1.id))[0]?.payload).toMatchObject({ number: rma1.number, partyId: P1, lineIds: [rma1.lines[0].id], goodsDueBy: addDays(TODAY, 20) })
    expect(await admin(`SELECT "recordType" FROM "NumberAllocation" WHERE "recordId" = $1`, [rma1.id])).toEqual([{ recordType: 'ReturnAuthorisation' }])
  })

  it('changes what comes back only before the goods arrive, never above sold, never the last line', async () => {
    const made = await ok('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, siteId: siteA, lines: [{ invoiceLineId: SAMPLE_LINE, quantity: 1, reasonCode: 'WRONG_ITEM' }] }, 201)
    rma2 = made.return
    const line = rma2.lines[0]
    // Billed without a product: it counts as a protective garment until somebody says it.
    expect(line).toMatchObject({ invoice: { number: 'FT-2026-00001' }, ppe: true, asksWhich: true })
    // B-CP-011: the value is a price: the Owner reads it; Sales' answer holds none.
    expect(line).not.toHaveProperty('receivedValue')
    expect((await recordOf(rma2.id, 'owner')).lines[0].receivedValue).toBe(0)
    expect((await refused('sales', 'PATCH', `/sales/returns/${rma2.id}/lines/${line.id}`, { version: rma2.version, quantity: 2 }, 409)).issues).toMatchObject([{ path: 'body/quantity', message: 'At most 1 can come back: 2 sold, 1 already on other returns.' }])
    const changed = await ok('sales', 'PATCH', `/sales/returns/${rma2.id}/lines/${line.id}`, { version: rma2.version, reasonCode: 'WRONG_SIZE', serial: 'S-0042' })
    expect(changed.return.lines[0]).toMatchObject({ reasonCode: 'WRONG_SIZE', serial: 'S-0042' })
    expect(changed.return.version).toBe(rma2.version + 1)
    expect((await refused('sales', 'PATCH', `/sales/returns/${rma2.id}/lines/${line.id}`, { version: rma2.version, reasonCode: 'DEFECT' }, 409)).code).toBe('conflict')
    expect((await refused('sales', 'DELETE', `/sales/returns/${rma2.id}/lines/${line.id}?version=${changed.return.version}`, undefined, 409)).message).toBe('The last row of a return is never taken out: cancel the return instead.') // s4 (C1): LAST_LIVE_ROW_WORDS
    rma2 = changed.return
  })
})

describe('the dock: find, receive with photos, grade (LOG-114, QHS-117)', () => {
  it('finds the open RMA by its number at the device’s site only, in the design’s words', async () => {
    const found = await ok('dock', 'GET', `/sales/returns/dock?code=${encodeURIComponent(rma1.number.toLowerCase())}`)
    expect(found.return).toMatchObject({ id: rma1.id, status: 'AUTHORISED', lines: [{ seq: 10, expected: 1, receivedQuantity: 0, ppe: true }], places: { inspection: { code: 'A1-QUA' }, finishedGoods: { code: 'A1-FG' } } })
    expect(JSON.stringify(found)).not.toMatch(/unitPrice|creditAmount|discountPct|internalNote/)
    expect((await refused('dockElsewhere', 'GET', `/sales/returns/dock?code=${rma1.number}`, undefined, 404)).message).toBe('No open return with this code. Put the parcel aside and tell customer service.')
    expect((await refused('dock', 'GET', '/sales/returns/dock?code=RMA-NOPE', undefined, 404)).message).toBe('No open return with this code. Put the parcel aside and tell customer service.')
  })

  it('records the receipt and the pieces on the tablet, and refuses more than the line expects', async () => {
    const received = await ok('dock', 'POST', `/sales/returns/${rma1.id}/receipts`, { version: rma1.version, parcels: 1, parcelCondition: 'DAMAGED', carrierName: 'Made-up Express', customerDdtNumber: 'P1-DDT-77', customerDdtDate: TODAY, lines: [{ lineId: rma1.lines[0].id, quantity: 1 }] }, 201)
    expect(received.return).toMatchObject({ status: 'RECEIVED', lines: [{ receivedQuantity: 1, expected: 0, place: 'A1-QUA' }], receipts: [{ parcels: 1, parcelCondition: 'DAMAGED', customerDdtNumber: 'P1-DDT-77' }] })
    const [receipt] = await admin(`SELECT "requestId", "createdById" FROM "ReturnReceipt" WHERE id = $1`, [received.receiptId])
    expect(receipt?.requestId).toBeTruthy()
    expect((await events('return.received', rma1.id))[0]?.payload).toMatchObject({ receiptId: received.receiptId, pieces: 1, first: true })
    expect((await events('return.status_changed', rma1.id))[0]?.payload).toMatchObject({ from: 'AUTHORISED', to: 'RECEIVED' })
    const again = await refused('dock', 'POST', `/sales/returns/${rma1.id}/receipts`, { version: received.return.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: rma1.lines[0].id, quantity: 1 }] }, 400)
    expect(again.message).toBe('Every piece of line 10 arrived already.')
    // The parcel's photo from the tablet (OFFICE + FLOOR at the site), and the garment's.
    const file = await photo('dock', `/sales/returns/${rma1.id}/receipts/${received.receiptId}/photos`, 'parcel.jpg')
    expect(file).toMatchObject({ status: 'AVAILABLE', kind: 'PHOTO' })
    const [stored] = await admin(`SELECT visibility::text[] AS visibility, "floorSiteId", "recordType" FROM "StoredFile" WHERE id = $1`, [file.id])
    expect(stored).toEqual({ visibility: ['OFFICE', 'FLOOR'], floorSiteId: siteA, recordType: 'ReturnReceipt' })
    await photo('dock', `/sales/returns/${rma1.id}/lines/${rma1.lines[0].id}/photos`, 'zip.jpg')
    await refused('dockReceiveOnly', 'POST', `/sales/returns/${rma1.id}/lines/${rma1.lines[0].id}/photos`, { originalName: 'x.jpg', contentType: 'image/jpeg', sizeBytes: 3, sha256: 'a'.repeat(64) }, 403)
  })

  it('bad Wi-Fi: a photo sent again is the same photo, and those that never came give their places back', async () => {
    const receiptId = (await admin<{ id: string }>('SELECT id::text AS id FROM "ReturnReceipt" WHERE "returnId" = $1 ORDER BY "createdAt" LIMIT 1', [rma1.id]))[0]!.id
    const url = `/sales/returns/${rma1.id}/receipts/${receiptId}/photos`
    const announce = (name: string, key = `wifi-${newId()}`) => {
      const body = madeUpJpeg(`made-up ${name}`)
      return app.inject({ method: 'POST', url, headers: { 'x-test-session': 'dock', 'idempotency-key': key }, payload: { originalName: `${name}.jpg`, contentType: 'image/jpeg', sizeBytes: body.length, sha256: sha(body) } })
    }
    const held = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordId" = $1 AND kind = 'PHOTO'`, [receiptId]))[0]!.n
    const key = `wifi-${newId()}`
    const first = await announce('last', key)
    for (let n = held + 1; n < RETURN_LIMITS.photos; n++) expect((await announce(`lost-${n}`)).statusCode, `photo ${n}`).toBe(201)
    // All places are taken, and none of them came.
    const full = await announce('one-more')
    expect([full.statusCode, full.json().error.message]).toEqual([409, `It holds ${RETURN_LIMITS.photos} photos already.`])
    // One of them pressed again: the same file with a fresh address, though every place is taken.
    const again = await announce('last', key)
    expect([again.statusCode, again.json().file.id]).toEqual([201, first.json().file.id])
    // A quarter of an hour later.
    await force(`UPDATE "StoredFile" SET "createdAt" = "createdAt" - interval '16 minutes' WHERE "recordId" = $1 AND status = 'PENDING_UPLOAD'`, [receiptId])
    expect((await announce('one-more')).statusCode).toBe(201)
    // Late, and it still comes: once.
    const body = madeUpJpeg('made-up last')
    const late = await announce('last', key)
    expect((await app.inject({ method: 'PUT', url: late.json().upload.url, headers: late.json().upload.headers, payload: body })).statusCode).toBe(200)
    for (let press = 0; press < 2; press++) expect((await ok('dock', 'POST', `${url}/${late.json().file.id}/complete`)).file).toMatchObject({ id: first.json().file.id, status: 'AVAILABLE' })
  })

  // ---- owr-f1-wall3 (the floor file walls, row 6): the dock completes only a photo shared with ITS floor; the office as before -----------
  // Before: the complete asked id, the receipt or line and PHOTO only — for the dock through the site's SYSTEM uploader — and answered the
  // office view. On the RECEIPT (its line's photos are counted by the grade below).
  it('owr-f1-wall3: the dock and an OFFICE-ONLY photo of the receipt (available or pending) → 404 as an unknown id, unnamed, unchanged; its own the floor view; the office as before', async () => {
    const receiptId = (await admin<{ id: string }>('SELECT id::text AS id FROM "ReturnReceipt" WHERE "returnId" = $1 ORDER BY "createdAt" LIMIT 1', [rma1.id]))[0]!.id
    const url = `/sales/returns/${rma1.id}/receipts/${receiptId}/photos`
    const query = (sql: string, values: unknown[]) => admin(sql, values)
    const spec = { tenantId: T, companyId: companyA, recordType: 'ReturnReceipt', recordId: receiptId, kind: 'PHOTO' } as const
    const unknown = await call('dock', 'POST', `${url}/${newId()}/complete`)
    expect(unknown.status).toBe(404)
    for (const status of ['AVAILABLE', 'PENDING_UPLOAD'] as const) {
      const office = await officeOnlyFile(query, { ...spec, status })
      const before = await fileStateOf(query, office.id)
      const refusedNow = await call('dock', 'POST', `${url}/${office.id}/complete`)
      expect(refusedNow.status, `${status}: ${JSON.stringify(refusedNow.body)}`).toBe(404)
      expect(refusedNow.body.error.message, status).toBe(unknown.body.error.message)
      for (const secret of [office.name, office.sha]) expect(JSON.stringify(refusedNow.body), status).not.toContain(secret)
      expect(await fileStateOf(query, office.id), status).toEqual(before)
    }
    const own = await photo('dock', url, 'parcel-2.jpg')
    expect(own).toMatchObject({ status: 'AVAILABLE', visibility: ['OFFICE', 'FLOOR'] })
    for (const column of NOT_FOR_THE_FLOOR) expect(own, column).not.toHaveProperty(column)
    // The office: its own photo and an office-only one of the receipt complete as before, with the office's view.
    const officeOwn = await photo('sales', url, 'parcel-office.jpg')
    expect(officeOwn).toMatchObject({ status: 'AVAILABLE', visibility: ['OFFICE'] })
    expect(officeOwn).toHaveProperty('legalHold')
    const officeOnly = await officeOnlyFile(query, { ...spec, status: 'AVAILABLE', priced: false })
    expect((await ok('sales', 'POST', `${url}/${officeOnly.id}/complete`)).file).toMatchObject({ id: officeOnly.id, originalName: officeOnly.name, visibility: ['OFFICE'] })
  })
  // ---- end owr-f1-wall3

  it('grades the garment: the suggested outcome and why it is held from restock', async () => {
    const current = (await ok('dock', 'GET', `/sales/returns/${rma1.id}/dock`)).return
    const graded = await ok('dock', 'POST', `/sales/returns/${rma1.id}/grades`, { version: current.version, lines: [{ lineId: rma1.lines[0].id, grade: 'DAMAGED', cause: 'OUR_DEFECT', conditionNote: 'Zip tape torn out of the left front seam.' }] })
    expect(graded.return.lines[0]).toMatchObject({ grade: 'DAMAGED', cause: 'OUR_DEFECT', suggestedOutcome: 'REPAIR', photos: 1, restockHeld: expect.stringMatching(/safety check/) })
    const [line] = await admin(`SELECT "inspectedById", "inspectedAt" FROM "ReturnLine" WHERE id = $1`, [rma1.lines[0].id])
    expect(line?.inspectedById).toBeTruthy()
    expect((await events('return.graded', rma1.id)).length).toBe(1)
    // A grade is put right while the line is not decided: the new one stands, and the history keeps both.
    const wrong = await ok('dock', 'POST', `/sales/returns/${rma1.id}/grades`, { version: graded.return.version, lines: [{ lineId: rma1.lines[0].id, grade: 'LIKE_NEW', cause: null, conditionNote: null }] })
    expect(wrong.return.lines[0]).toMatchObject({ grade: 'LIKE_NEW', cause: null })
    const right = await ok('dock', 'POST', `/sales/returns/${rma1.id}/grades`, { version: wrong.return.version, lines: [{ lineId: rma1.lines[0].id, grade: 'DAMAGED', cause: 'OUR_DEFECT', conditionNote: 'Zip tape torn out of the left front seam.' }] })
    expect(right.return.lines[0]).toMatchObject({ grade: 'DAMAGED', cause: 'OUR_DEFECT', suggestedOutcome: 'REPAIR' })
    const kept = await admin(`SELECT before->>'grade' AS b, after->>'grade' AS a FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.gradeLine' ORDER BY at, id`, [rma1.lines[0].id])
    expect(kept).toEqual([{ b: null, a: 'DAMAGED' }, { b: 'DAMAGED', a: 'LIKE_NEW' }, { b: 'LIKE_NEW', a: 'DAMAGED' }])
    // The floor decides nothing.
    expect((await refused('dock', 'POST', `/sales/returns/${rma1.id}/decisions`, { version: right.return.version, lines: [{ lineId: rma1.lines[0].id, disposition: 'REPAIR' }] }, 403)).code).toBe('forbidden')
  })
})

describe('the decision: money, stock and work in one step (SAL-341), the replacement order (SAL-352)', () => {
  it('previews each line: the effect in words, every disposition with its held outcomes', async () => {
    const record = await recordOf(rma1.id)
    const preview = await ok('sales', 'POST', `/sales/returns/${rma1.id}/decisions/preview`, { lines: [{ lineId: record.lines[0].id, disposition: 'REPLACE', goodsOutcome: 'SECOND_QUALITY' }] })
    expect(preview.ok).toBe(false)
    expect(preview.lines[0].problems.map((problem: Json) => problem.path)).toEqual(expect.arrayContaining(['body/lines/0/goodsOutcome']))
    const replace = preview.lines[0].options.find((option: Json) => option.disposition === 'REPLACE')
    expect(replace.outcomes.find((entry: Json) => entry.outcome === 'QUARANTINE').held).toBeNull()
    expect(replace.outcomes.find((entry: Json) => entry.outcome === 'RESTOCK').held).toMatch(/safety check/)
    expect(preview.lines[0].options.map((option: Json) => option.disposition)).not.toContain('REMAKE')
  })

  it('decides REPLACE with the goods to quarantine: the stock move, INSPECTED, then the replacement order', async () => {
    const record = await recordOf(rma1.id)
    const decided = await ok('sales', 'POST', `/sales/returns/${rma1.id}/decisions`, { version: record.version, lines: [{ lineId: record.lines[0].id, disposition: 'REPLACE', goodsOutcome: 'QUARANTINE' }] })
    expect(decided.return).toMatchObject({ status: 'INSPECTED', lines: [{ disposition: 'REPLACE', goodsOutcome: 'QUARANTINE', followUp: 'REPLACEMENT_ORDER', stock: [{ locationCode: 'A1-QUA', quantity: '1' }] }] })
    // Whoever says that stock is good has it on Today, with the return it came from.
    const held = ((await ok('owner', 'GET', '/home/today', undefined, 200)).items as Json[]).filter((item) => item.kind === 'GARMENT_ON_HOLD')
    expect(held).toMatchObject([{ record: { type: 'Item' }, words: { sentence: { key: 'GARMENT_ON_HOLD.RETURNED', params: { count: 1, place: 'A1-QUA', returns: record.number } } } }])
    // The plain way back of a stock move does not take it from there: the garment is Quality's now.
    const back = await refused('warehouse', 'POST', `/inventory/moves/${decided.moves[0].moveId}/reverse`, { note: 'Made-up.' }, 409)
    expect(back.issues.map((issue: Json) => issue.path)).toContain('warehouse/HOLD_PLACE')
    // Another return brought the same garment, and one of the two left: the ledger does not know which, so both are named.
    const [other] = (await admin(`SELECT l.id, r.number FROM "ReturnLine" l JOIN "ReturnAuthorisation" r ON r.id = l."returnId" WHERE r."siteId" = $1 AND r.id <> $2 ORDER BY r.number LIMIT 1`, [siteA, rma1.id])) as [{ id: string; number: string }]
    const [second, left] = [newId(), newId()]
    const copy = `INSERT INTO "StockMove" SELECT (jsonb_populate_record(NULL::"StockMove", to_jsonb(m) || $2::jsonb)).* FROM "StockMove" m WHERE m.id = $1`
    await force(copy, [decided.moves[0].moveId, JSON.stringify({ id: second, idempotencyKey: `made-up-${second}`, returnLineId: other.id })])
    const [{ at: place }] = (await admin(`SELECT "toLocationId" AS at FROM "StockMove" WHERE id = $1`, [second])) as [{ at: string }]
    await force(copy, [decided.moves[0].moveId, JSON.stringify({ id: left, idempotencyKey: `made-up-${left}`, returnLineId: null, returnPartyId: null, reason: 'SCRAP', fromLocationId: place, toLocationId: null })])
    const [maybe] = ((await ok('owner', 'GET', '/home/today')).items as Json[]).filter((item) => item.kind === 'GARMENT_ON_HOLD')
    expect(maybe!.words.sentence).toMatchObject({ key: 'GARMENT_ON_HOLD.MAYBE', params: { count: 1 } })
    expect(maybe!.words.sentence.params.returns.split(', ').sort()).toEqual([record.number, other.number].sort())
    // Somebody said which one left: the row names the other one only.
    await force(`UPDATE "StockMove" SET "ofMoveId" = $2 WHERE id = $1`, [left, decided.moves[0].moveId])
    const [known] = ((await ok('owner', 'GET', '/home/today')).items as Json[]).filter((item) => item.kind === 'GARMENT_ON_HOLD')
    expect(known!.words.sentence).toMatchObject({ key: 'GARMENT_ON_HOLD.RETURNED', params: { count: 1, returns: other.number } })
    await force(`DELETE FROM "StockMove" WHERE id = ANY($1::uuid[])`, [[second, left]])
    // B-CP-011: no credit, read as the Owner (Sales' answer holds no amount).
    expect(decided.return.lines[0]).not.toHaveProperty('creditAmount')
    expect((await recordOf(rma1.id, 'owner')).lines[0].creditAmount).toBe(0)
    expect(decided.return.lines[0].effect).toBe('No credit; goods are held in quarantine at A1-QUA; on the replacement order')
    // B-W2b-16: a CUSTOMER_RETURN move of its own, naming the return line and its customer (an ADJUSTMENT before W2b).
    const [move] = await admin(`SELECT m.reason, m.quantity::text, m.reference, m."returnLineId", m."returnPartyId", i.code, i.kind FROM "StockMove" m JOIN "Item" i ON i.id = m."itemId" WHERE m.id = $1`, [decided.moves[0].moveId])
    expect(move).toEqual({ reason: 'CUSTOMER_RETURN', quantity: '1.0000', reference: rma1.number, returnLineId: record.lines[0].id, returnPartyId: rma1.partyId, code: 'SEED-JKT-02-RED-52', kind: 'FINISHED' })
    expect((await events('return.decided', rma1.id))[0]?.payload).toMatchObject({ inspected: true, moveIds: [decided.moves[0].moveId] })
    expect(await events('return.credit_due', rma1.id)).toEqual([])
    // B-W2b-16: the record says before the close what it would leave behind (the Replace line without its order).
    expect(decided.return.closeWarnings).toEqual([{ code: 'REPLACE_WITHOUT_ORDER', path: 'replacementOrder', lineIds: [record.lines[0].id], seqs: [10], message: 'Line 10 is decided Replace and no replacement order was made.' }])
    // Decided lines are final; closing waits for nothing but says what the outcome still lacks.
    expect((await refused('sales', 'POST', `/sales/returns/${rma1.id}/decisions`, { version: decided.return.version, lines: [{ lineId: record.lines[0].id, disposition: 'SCRAP' }] }, 400)).issues[0].message).toBe('Line 10 is decided already (REPLACE).')

    const made = await ok('sales', 'POST', `/sales/returns/${rma1.id}/replacement-order`, { version: decided.return.version }, 201)
    expect(made.order.number).toBe(`SO-${YEAR}-0001`)
    expect(made.return).toMatchObject({ replacementOrder: { id: made.order.id, number: made.order.number, status: 'CONFIRMED' } })
    const [orderLine] = await admin(`SELECT l.quantity, l."unitPrice"::text AS "unitPrice", l.description, o."customerRef", o."depositRequired" FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l.id = $1`, [made.return.lines[0].replacementLineId])
    // The customer reads its order's reference and lines: its own number of the return, never the office's series (the brand wall).
    const [{ customerSeq }] = (await admin(`SELECT "customerSeq" FROM "ReturnAuthorisation" WHERE id = $1`, [rma1.id])) as [{ customerSeq: number }]
    expect(orderLine).toMatchObject({ quantity: 1, unitPrice: '0.000000', customerRef: `#${customerSeq}`, depositRequired: false })
    expect(orderLine?.description).toMatch(new RegExp(`^Replacement for return #${customerSeq} line 10`))
    expect(String(orderLine?.description)).not.toContain(rma1.number)
    expect((await events('return.replacement_ordered', rma1.id))[0]?.payload).toMatchObject({ orderId: made.order.id, orderNumber: made.order.number })
    expect((await refused('sales', 'POST', `/sales/returns/${rma1.id}/replacement-order`, { version: made.return.version }, 409)).message).toBe(`Return ${rma1.number} has its replacement order already.`)

    expect(made.return.closeWarnings).toEqual([])
    expect(made.return.stillRuns).toContain('REPLACEMENT')
    // The new garment arrived: nothing runs any more, and "Close" is the next thing to do.
    const state = (status: string) => h.db.admin.query(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "SalesOrder" SET status = '${status}' WHERE id = '${made.order.id}'; END $$`)
    const before = (await h.db.admin.query('SELECT status::text AS status FROM "SalesOrder" WHERE id = $1', [made.order.id])).rows[0].status as string
    await state('DELIVERED')
    expect((await ok('sales', 'GET', `/sales/returns/${made.return.id}`)).return.stillRuns).not.toContain('REPLACEMENT')
    await state(before)
    const closed = await ok('sales', 'POST', `/sales/returns/${rma1.id}/close`, { version: made.return.version, reason: 'Replaced; the torn jacket waits in quarantine for the NCR.' })
    expect(closed).toMatchObject({ return: { status: 'CLOSED', statusReason: 'Replaced; the torn jacket waits in quarantine for the NCR.' }, warnings: [] })
    expect(closed.return.tracking.at(-1)).toMatchObject({ step: 'OUTCOME', state: 'DONE' })
  })

  it('credits a line with no style only to scrap or repair, and emits the credit due', async () => {
    const received = await ok('sales', 'POST', `/sales/returns/${rma2.id}/receipts`, { version: rma2.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: rma2.lines[0].id, quantity: 1 }] }, 201)
    const graded = await ok('sales', 'POST', `/sales/returns/${rma2.id}/grades`, { version: received.return.version, lines: [{ lineId: rma2.lines[0].id, grade: 'NEW', cause: 'NO_FAULT' }] })
    const stock = await refused('sales', 'POST', `/sales/returns/${rma2.id}/decisions`, { version: graded.return.version, lines: [{ lineId: rma2.lines[0].id, disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK' }] }, 400)
    expect(stock.issues).toMatchObject([{ path: 'body/lines/0/goodsOutcome', message: 'Line 10 names no style, colour and size, so it cannot go into stock: repair, scrap or send it back.' }])
    // B-CP-011: a credit value sent is the Owner's (was Sales').
    expect((await refused('owner', 'POST', `/sales/returns/${rma2.id}/decisions`, { version: graded.return.version, lines: [{ lineId: rma2.lines[0].id, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP', creditAmount: 25_001 }] }, 400)).issues).toMatchObject([{ path: 'body/lines/0/creditAmount', message: 'Never more than what came back is worth.' }])
    // A caller without the price grain cannot send a credit value (B-CP-011: Sales neither).
    for (const who of ['noPrice', 'sales']) await refused(who, 'POST', `/sales/returns/${rma2.id}/decisions`, { version: graded.return.version, lines: [{ lineId: rma2.lines[0].id, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP', creditAmount: 100 }] }, 403)
    // B-CP-026 (Owner answer A): the credit is an amount Sales cannot see — Sales is held in words, nothing decided; the Owner
    // decides it (was Sales, B-CP-011), and Sales reads the decision without the amount.
    const blindDecision = await refused('sales', 'POST', `/sales/returns/${rma2.id}/decisions`, { version: graded.return.version, lines: [{ lineId: rma2.lines[0].id, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }] }, 403)
    expect(blindDecision.issues).toMatchObject([{ path: 'refusal/BLIND_PRICE', message: 'It changes a price you cannot see: someone who sees prices does it.' }, { path: 'body/lines/0/disposition', message: 'It changes a price you cannot see: someone who sees prices does it.' }])
    const decided = await ok('owner', 'POST', `/sales/returns/${rma2.id}/decisions`, { version: graded.return.version, lines: [{ lineId: rma2.lines[0].id, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }] })
    expect(decided.return).toMatchObject({ status: 'INSPECTED', lines: [{ followUp: 'CREDIT_NOTE', stock: [] }] })
    expect(await recordOf(rma2.id, 'sales')).not.toHaveProperty('creditTotal')
    expect(await recordOf(rma2.id, 'owner')).toMatchObject({ status: 'INSPECTED', creditTotal: 25_000, lines: [{ creditAmount: 25_000, receivedValue: 25_000, followUp: 'CREDIT_NOTE', stock: [], effectWithAmount: 'Credit 250.00 EUR; goods are scrapped; a credit note to make (Finance)' }] })
    expect((await events('return.credit_due', rma2.id))[0]?.payload).toEqual({ returnId: rma2.id, number: rma2.number, partyId: P1, lineIds: [rma2.lines[0].id] })
    // Without the price grain the record shows the effect without its amount.
    const blind = await recordOf(rma2.id, 'noPrice')
    expect(blind).not.toHaveProperty('creditTotal')
    expect(blind.lines[0]).not.toHaveProperty('creditAmount')
    expect(blind.lines[0].effect).toBe('A credit; goods are scrapped; a credit note to make (Finance)')
  })
})

describe('status, cancel, close and the list (SAL-362)', () => {
  it('cancels an RMA before the goods arrive (its pieces free again) and refuses to cancel one whose goods came', async () => {
    const waiting = await recordOf(seeded.waitingReturnId)
    const cancelled = await ok('sales', 'POST', `/sales/returns/${waiting.id}/cancel`, { version: waiting.version, reason: 'The customer kept the jacket.' })
    expect(cancelled.return).toMatchObject({ status: 'CANCELLED', statusReason: 'The customer kept the jacket.' })
    const sample = (await ok('sales', 'GET', `/sales/returns/returnable?companyId=${companyA}&partyId=${P1}`)).lines.find((line: Json) => line.invoiceLineId === SAMPLE_LINE)
    expect(sample).toMatchObject({ sold: 2, taken: 1, left: 1 })
    const inspected = await recordOf(rma2.id)
    expect((await refused('sales', 'POST', `/sales/returns/${rma2.id}/cancel`, { version: inspected.version, reason: 'x' }, 409)).message).toMatch(/inspected: it is cancelled \(the goods arrived: close it instead\)/)
  })

  it('closes only once every received line is decided, with its finish reason', async () => {
    // A third return of the sample piece freed by the cancel: received, not decided.
    const made = await ok('sales', 'POST', `/sales/returns`, { companyId: companyA, partyId: P1, siteId: siteA, lines: [{ invoiceLineId: SAMPLE_LINE, quantity: 1, reasonCode: 'WRONG_SIZE' }] }, 201)
    const received = await ok('sales', 'POST', `/sales/returns/${made.return.id}/receipts`, { version: made.return.version, parcels: 1, parcelCondition: 'OPENED', lines: [{ lineId: made.return.lines[0].id, quantity: 1 }] }, 201)
    expect((await refused('sales', 'POST', `/sales/returns/${made.return.id}/close`, { version: received.return.version, reason: 'Done.' }, 409)).message).toBe('Decide every received line first (line 10).')
    expect((await refused('sales', 'POST', `/sales/returns/${made.return.id}/close`, { version: received.return.version, reason: ' ' }, 400)).issues[0].path).toBe('body/reason')
    const record = await recordOf(made.return.id)
    expect(record.actions.find((entry: Json) => entry.action === 'close')).toEqual({ action: 'close', allowed: false, held: 'Decide the 1 received line(s) first.' })
    expect(record.statusWords).toBe('Received: 0 of 1 lines decided')
  })

  it('lists returns with their status words and counts the tiles', async () => {
    const open = await ok('viewer', 'GET', '/sales/returns')
    expect(open.returns.map((row: Json) => row.number)).toEqual(expect.arrayContaining([rma2.number, 'SEED-RMA-0002']))
    expect(open.returns.map((row: Json) => row.number)).not.toContain(rma1.number)
    expect(open.returns[0]).not.toHaveProperty('creditTotal')
    const closed = await ok('sales', 'GET', '/sales/returns?view=closed')
    expect(closed.returns.find((row: Json) => row.number === rma1.number)).toMatchObject({ status: 'CLOSED', dispositions: ['REPLACE'], replacementOrder: { number: `SO-${YEAR}-0001` }, units: 1, receivedUnits: 1 })
    const counts = await ok('viewer', 'GET', '/sales/returns/counts')
    expect(counts.counts).toMatchObject({ waiting: 0, toInspect: 1, toDecide: 1, replacement: 0 })
    expect(counts.counts.open).toBeGreaterThanOrEqual(3)
    // B-TH-201: one customer's tiles (Sales › Returns with `?party=`): another customer's are none of these.
    expect((await ok('viewer', 'GET', `/sales/returns/counts?partyId=${randomUUID()}`)).counts).toEqual({ waiting: 0, late: 0, toInspect: 0, toDecide: 0, replacement: 0, open: 0, asked: 0 })
    const own = await admin<{ partyId: string }>(`SELECT DISTINCT "partyId" FROM "ReturnAuthorisation" WHERE number = $1`, [rma2.number])
    expect((await ok('viewer', 'GET', `/sales/returns/counts?partyId=${own[0]!.partyId}`)).counts.open).toBeGreaterThanOrEqual(1)
    expect((await ok('viewer', 'GET', `/sales/returns?q=${encodeURIComponent('P1-RET-9')}&view=all`)).returns.map((row: Json) => row.number)).toEqual([rma1.number])
  })
})

describe('a returned garment put back into stock carries its value, so its month can be closed for good (B-W2a-F7)', () => {
  let standard: Json

  it('finance freezes the garment’s standard: the jacket quarantined before it is valued at it by the freeze', async () => {
    const [move] = await admin<{ id: string; itemId: string }>(`SELECT id, "itemId" FROM "StockMove" WHERE reference = $1 AND reason = 'CUSTOMER_RETURN'`, [rma1.number])
    // Decided before any standard existed (inventory/finished/post.ts values at the frozen standard only): no value yet.
    expect(await valuationOf(move!.id)).toBeNull()
    const made = await ok('costing', 'POST', '/costing/standards', { companyId: companyA, itemId: move!.itemId, validFrom: `${TODAY.slice(0, 7)}-01`, materialCost: '180.000000', labourCost: '95.500000', note: 'Season standard of the returned jacket (made up).' }, 201)
    const frozen = await ok('costing', 'POST', `/costing/standards/${made.standard.id}/freeze`, { version: made.standard.version })
    expect(frozen.standard).toMatchObject({ status: 'FROZEN', unitCost: expect.stringMatching(/^275\.5/) })
    expect(frozen.valued).toEqual({ moves: 1, workOrders: [], skipped: [] })
    expect(await valuationOf(move!.id)).toMatchObject({ method: 'STANDARD_COST', valueAmount: 27_550 })
    expect(Number((await valuationOf(move!.id))!.unitCost)).toBe(275.5)
    standard = frozen.standard
  })

  it('a garment put back into stock after the freeze carries the standard at once (RESTOCK); none of the returns waits for a value', async () => {
    // A second RED 52 left with SEED-SH-0001 (made up: the seed ships one), so one more can come back.
    await force(`UPDATE "ShipmentLine" SET quantity = 2 WHERE "salesOrderLineId" = $1 AND size = '52'`, [RED_LINE])
    const made = await ok('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE' }] }, 201)
    const rma = made.return
    const received = await ok('sales', 'POST', `/sales/returns/${rma.id}/receipts`, { version: rma.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: rma.lines[0].id, quantity: 1 }] }, 201)
    const graded = await ok('sales', 'POST', `/sales/returns/${rma.id}/grades`, { version: received.return.version, lines: [{ lineId: rma.lines[0].id, grade: 'NEW', cause: 'NO_FAULT' }] })
    expect(graded.return.lines[0]).toMatchObject({ suggestedOutcome: 'RESTOCK', restockHeld: null })
    // B-CP-026: a credit-only decision is a price holder's (Sales is held in words).
    const decided = await ok('owner', 'POST', `/sales/returns/${rma.id}/decisions`, { version: graded.return.version, lines: [{ lineId: rma.lines[0].id, disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK' }] })
    expect(decided.return.lines[0]).toMatchObject({ goodsOutcome: 'RESTOCK', stock: [{ locationCode: 'A1-FG', quantity: '1' }] })
    // Valued as a production receipt is: the item's frozen standard of the company in force today.
    expect(await valuationOf(decided.moves[0].moveId)).toMatchObject({ method: 'STANDARD_COST', valueAmount: 27_550 })
    expect(Number((await valuationOf(decided.moves[0].moveId))!.unitCost)).toBe(Number(standard.unitCost))
    // The hard close's own count (accounting/facts.ts unvaluedMovesIn): no move of the returns waits for a value.
    const waiting = await admin(
      `SELECT m.id FROM "StockMove" m WHERE m.reference = ANY($1::text[]) AND NOT EXISTS (SELECT 1 FROM "StockValuation" v WHERE v."moveId" = m.id)
         AND ((m."fromLocationId" IS NULL AND m."toLocationId" IS NOT NULL) OR (m."toLocationId" IS NULL AND m."fromLocationId" IS NOT NULL))`,
      [[rma1.number, rma.number]],
    )
    expect(waiting).toEqual([])
  })
})

describe('B-W2b-F1: one PPE register entry per return, naming every shipment its safety lines came from (Z4:02)', () => {
  it('a line from another shipment added later joins the entry with its shipment; the same line again adds nothing', async () => {
    // Two more black jackets of SEED-SO-0002 left, size 52 and 54, each on a shipment of its own (made up: copies of
    // SEED-SH-0001 with one line each).
    const sh1 = seeded.money.shipping.shipmentId
    const [blk50] = await admin<{ id: string }>(`SELECT id FROM "ShipmentLine" WHERE "shipmentId" = $1 AND "salesOrderLineId" = $2`, [sh1, BLK_LINE])
    const cells = seeded.money.shipping.quality.production.cellIds
    const shipments: Record<'52' | '54', string> = { '52': newId(), '54': newId() }
    for (const size of ['52', '54'] as const) {
      await force(`INSERT INTO "Shipment" SELECT * FROM jsonb_populate_record(NULL::"Shipment", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'number', $2::text) FROM "Shipment" s WHERE id = $3))`, [shipments[size], `SH-F1-${size}`, sh1])
      await force(
        `INSERT INTO "ShipmentLine" SELECT * FROM jsonb_populate_record(NULL::"ShipmentLine", (SELECT to_jsonb(l) || jsonb_build_object('id', $1::uuid, 'shipmentId', $2::uuid, 'size', $3::text, 'workOrderSizeId', $4::uuid, 'parcelId', NULL) FROM "ShipmentLine" l WHERE id = $5))`,
        [newId(), shipments[size], size, cells[`BLK-${size}`], blk50!.id],
      )
    }
    const made = await ok('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: BLK_LINE, size: '52', quantity: 1, reasonCode: 'DEFECT', reasonNote: 'The armour pocket tore at the seam.' }] }, 201)
    expect(made.registerEntries).toMatchObject([{ seq: 10, opened: true }])
    const entryId = made.registerEntries[0].entryId as string
    const read = async () => (await admin(`SELECT "sourceType", "sourceId", "shipmentIds"::text[] AS "shipmentIds", description, version FROM "PpeRegisterEntry" WHERE id = $1`, [entryId]))[0]!
    expect(await read()).toMatchObject({ sourceType: 'ReturnAuthorisation', sourceId: made.return.id, shipmentIds: [shipments['52']], version: 1, description: expect.stringMatching(/^Return RMA-\d{4}-\d{4} line 10: .*returned for defect\. The customer: The armour pocket tore at the seam\.$/) })

    // Line 20, from the other shipment, added before the goods arrive: the same entry now names both shipments.
    const added = await ok('sales', 'POST', `/sales/returns/${made.return.id}/lines`, { version: made.return.version, lines: [{ salesOrderLineId: BLK_LINE, size: '54', quantity: 1, reasonCode: 'DEFECT' }] }, 201)
    const joined = await read()
    expect(joined).toMatchObject({ shipmentIds: [shipments['52'], shipments['54']], version: 2 })
    expect(joined.description).toMatch(/\. Line 20: .*returned for defect\.$/)
    expect(await admin(`SELECT count(*)::int AS n FROM "PpeRegisterEntry" WHERE "sourceType" = 'ReturnAuthorisation' AND "sourceId" = $1`, [made.return.id])).toEqual([{ n: 1 }])
    expect((await events('compliance.register_entry_changed', entryId)).map((row) => row.payload)).toEqual([expect.objectContaining({ entryId, change: 'EDITED' })])
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'compliance.register.addFrom' AND "recordId" = $1`, [entryId])).toEqual([{ n: 1 }])

    // Line 10's reason given again: the entry names it already, so nothing is written.
    const line10 = added.return.lines.find((line: Json) => line.seq === 10)
    await ok('sales', 'PATCH', `/sales/returns/${made.return.id}/lines/${line10.id}`, { version: added.return.version, reasonCode: 'DEFECT', reasonNote: 'The armour pocket tore at the shoulder seam.' })
    expect(await read()).toMatchObject({ shipmentIds: [shipments['52'], shipments['54']], version: 2 })
  })

  it('what the inspector wrote stays on the return: the register entry has the finding by its name, the NCR has the note beside the link, not in the words it prints', async () => {
    await force(`UPDATE "ShipmentLine" SET quantity = 5 WHERE "salesOrderLineId" = $1 AND size = '52'`, [RED_LINE])
    const made = await ok('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE', reasonNote: 'Too small.' }] }, 201)
    expect(made.registerEntries).toEqual([])
    const lineId = made.return.lines[0].id as string
    const received = await ok('sales', 'POST', `/sales/returns/${made.return.id}/receipts`, { version: made.return.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId, quantity: 1 }] }, 201)
    const graded = await ok('sales', 'POST', `/sales/returns/${made.return.id}/grades`, { version: received.return.version, lines: [{ lineId, grade: 'DAMAGED', cause: 'OUR_DEFECT', conditionNote: 'MADE-UP remark: the seam of line 4 again.' }] })
    const { prefill } = await ok('owner', 'GET', `/quality/ncr/prefill?recordType=ReturnLine&recordId=${lineId}`)
    expect(prefill).toMatchObject({ description: 'Too small.' })
    const ncr = (await ok('owner', 'POST', '/quality/ncr', { from: { recordType: 'ReturnLine', recordId: lineId }, severity: 'MAJOR' }, 201)).record
    expect(ncr.ncr.description).toBe('Too small.')
    expect(ncr.links).toContainEqual(expect.objectContaining({ recordType: 'ReturnAuthorisation', note: 'Line 10: MADE-UP remark: the seam of line 4 again.' }))
    const decided = await ok('sales', 'POST', `/sales/returns/${made.return.id}/decisions`, { version: graded.return.version, lines: [{ lineId, disposition: 'REPAIR', goodsOutcome: 'REPAIR' }] })
    const [entry] = await admin(`SELECT description FROM "PpeRegisterEntry" WHERE id = $1`, [decided.registerEntries[0].entryId])
    expect(entry!.description).toMatch(/line 10: .*found our defect at the inspection\. The customer: Too small\.$/)
    expect(entry!.description).not.toContain('MADE-UP')

    // The notice to an authority says the finding, never what the customer said.
    await force(`INSERT INTO "MarketProfile" (id, "tenantId", code, name, "docLanguages") VALUES ($1, $2, 'NL', 'Netherlands', '{en,it}')`, [newId(), T])
    const { notice } = await ok('owner', 'POST', `/compliance/register/${decided.registerEntries[0].entryId}/authority-notices`, { marketCode: 'NL', authorityName: 'Made-up authority', channel: 'EMAIL' }, 201)
    expect(JSON.stringify(notice.words)).toContain('found our defect at the inspection.')
    expect(JSON.stringify(notice.words)).not.toMatch(/The customer:|Too small/)
    expect(notice.customerSpoke).toBe(true)
  })

  it('an NCR of a return gives the register its finding, and the customer’s words behind their mark; what the office wrote itself stays', async () => {
    const made = await ok('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE', reasonNote: 'It pulls at the back.' }] }, 201)
    let { record } = await ok('owner', 'POST', '/quality/ncr', { from: { recordType: 'ReturnLine', recordId: made.return.lines[0].id }, severity: 'MINOR', register: false }, 201)
    expect(record.ncr.description).toBe('It pulls at the back.')
    ;({ record } = await ok('owner', 'PATCH', `/quality/ncr/${record.ncr.id}`, { version: record.ncr.version, description: 'It pulls at the back.\nThe back panel is 2 cm short.' }))
    ;({ record } = await ok('owner', 'POST', `/quality/ncr/${record.ncr.id}/register`, { version: record.ncr.version }))
    const [entry] = await admin(`SELECT description FROM "PpeRegisterEntry" WHERE id = $1`, [record.register.id])
    expect(entry!.description).toBe(`Nonconformance ${record.ncr.number}: ${record.ncr.title}. The back panel is 2 cm short. The customer: It pulls at the back.`)

    // A few words of theirs between two of ours stay in the finding: then the draft for an authority says that a customer spoke here.
    ;({ record } = await ok('owner', 'POST', '/quality/ncr', { from: { recordType: 'ReturnLine', recordId: made.return.lines[0].id }, severity: 'MINOR', register: false }, 201))
    ;({ record } = await ok('owner', 'PATCH', `/quality/ncr/${record.ncr.id}`, { version: record.ncr.version, description: 'Seam open. It pulls. Lot 4.' }))
    ;({ record } = await ok('owner', 'POST', `/quality/ncr/${record.ncr.id}/register`, { version: record.ncr.version }))
    const { notice } = await ok('owner', 'POST', `/compliance/register/${record.register.id}/authority-notices`, { marketCode: 'NL', authorityName: 'Made-up authority', channel: 'EMAIL' }, 201)
    expect(JSON.stringify(notice.words)).not.toContain('The customer:')
    expect(notice.customerSpoke).toBe(true)
  })

  it('a free row that is linked is named by the garment that was sold; what the customer typed stands behind their mark', async () => {
    const TYPED = 'my old red one with the open zip'
    const made = await ok('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ kind: 'FREE', description: TYPED, quantity: 1, reasonCode: 'DEFECT', reasonNote: 'The zip opened.' }] }, 201)
    const linked = await ok('sales', 'POST', `/sales/returns/${made.return.id}/lines/${made.return.lines[0].id}/link`, { version: made.return.version, salesOrderLineId: RED_LINE, size: '52' })
    // The row keeps the customer's words, on the return.
    expect(linked.return.lines[0].description).toBe(TYPED)
    const [entry] = await admin(`SELECT description FROM "PpeRegisterEntry" WHERE "sourceType" = 'ReturnAuthorisation' AND "sourceId" = $1`, [made.return.id])
    expect(entry!.description).toMatch(new RegExp(`^Return ${made.return.number} line 10: .*size 52, returned for defect\\. The customer: ${TYPED} The customer: The zip opened\\.$`))
    expect(withoutCustomerWords(entry!.description, [TYPED, 'The zip opened.'])).toMatch(/returned for defect\.$/)
    // An NCR of it is named so too: the words the customer typed go behind the mark.
    let { record } = await ok('owner', 'POST', '/quality/ncr', { from: { recordType: 'ReturnLine', recordId: made.return.lines[0].id }, severity: 'MINOR', register: false }, 201)
    ;({ record } = await ok('owner', 'POST', `/quality/ncr/${record.ncr.id}/register`, { version: record.ncr.version }))
    const [other] = await admin(`SELECT description FROM "PpeRegisterEntry" WHERE id = $1`, [record.register.id])
    expect(withoutCustomerWords(other!.description, [])).toMatch(new RegExp(`^Nonconformance ${record.ncr.number}: Returned: .*, size 52\\.$`))
  })
})

// ── B-SA-004b (Sales page plan P17') ──
/**
 * Every return.* event (and a return label's) names its RMA's own customer (`partyId`, from the RMA row the command read; never a
 * caller's value), so an office person limited to some customers is sent the live changes of their own customers' returns and
 * never another's.
 * The commands above: the RMA made, a line changed, the dock's receipt and grades, the decision, cancel and close. Then
 * what each office person's live screen is sent (events/live.ts liveViewFor, the SSE endpoint's function).
 */
describe('live: every return event names its RMA’s customer (B-SA-004b)', () => {
  type Row = { id: string; type: string; version: number; context: string; tenantId: string; companyId: string | null; siteId: string | null; subject: string; correlationId: string; causationId: string | null; source: string; occurredAt: Date; payload: Json }
  const envelopeOf = (row: Row): EventEnvelope => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload })
  /** A made-up second customer, for a person limited to it. */
  const BETA = newId()
  const viewer = (parties: Grant['parties']): Actor => ({ audience: 'office', tenantId: T, grants: [{ permissions: ['sales.returns.view'], companies: 'all', sites: 'all', parties }] })
  const sent = (row: Row, parties: Grant['parties']) => liveViewFor(liveMessageFor(envelopeOf(row), EVENT_CATALOGUE.get(row.type, row.version))!, viewer(parties), EVENT_CATALOGUE)

  it('each return.* row the commands above wrote carries partyId = the RMA row’s own', async () => {
    const rows = await admin<{ type: string; party: string | null; own: string }>(
      `SELECT e.type, e.payload->>'partyId' AS party, r."partyId"::text AS own
         FROM "OutboxEvent" e JOIN "ReturnAuthorisation" r ON r.id = (e.payload->>'returnId')::uuid
        WHERE (e.type LIKE 'return.%' OR e.type = 'return_label.changed')
        ORDER BY e.type, e.id`,
    )
    expect([...new Set(rows.map((row) => row.type))]).toEqual(expect.arrayContaining(['return.authorised', 'return.lines_changed', 'return.received', 'return.graded', 'return.decided', 'return.status_changed']))
    expect(rows.filter((row) => row.party !== row.own)).toEqual([])
  })

  it("a person limited to another customer is sent none of P1's return events; one limited to P1 all of them; no party reaches the browser", async () => {
    const rows = await admin<Row>(
      `SELECT e.* FROM "OutboxEvent" e JOIN "ReturnAuthorisation" r ON r.id = (e.payload->>'returnId')::uuid
        WHERE e."tenantId" = $1 AND e.type LIKE 'return.%' AND r."partyId" = $2 ORDER BY e."occurredAt", e.id`,
      [T, P1],
    )
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((row) => sent(row, [BETA]) !== null).map((row) => row.type)).toEqual([])
    expect(rows.filter((row) => sent(row, [P1]) === null).map((row) => row.type)).toEqual([])
    expect(rows.filter((row) => sent(row, 'all') === null).map((row) => row.type)).toEqual([])
    for (const row of rows) {
      const view = sent(row, [P1])!
      expect(view).not.toHaveProperty('partyIds')
      expect(view.fields).not.toHaveProperty('partyId')
    }
  })
})
// ── end B-SA-004b ──

// ---- B-OS-005 (order shipments tab; L8): what may come back from ONE shipment of SEED-SO-0002 (the return opened from its row, its
// lines filled in). The world as the tests above leave it: SEED-SH-0001 (BLK 50, RED 52) and B-W2b-F1's SH-F1-52 (BLK 52). The sums
// stay those of every shipment and invoice; an unknown shipment (and so another customer's) is not found.
describe('B-OS-005: the returnable lines of one shipment', () => {
  it('offers only the order lines and sizes the shipment carries, with the sums of all; an unknown shipment is not found', async () => {
    const url = `/sales/returns/returnable?companyId=${companyA}&partyId=${P1}`
    const key = (row: Json) => `${row.kind}|${row.invoiceLineId}|${row.salesOrderLineId}|${row.size}`
    const all = new Map(((await ok('sales', 'GET', url)).lines as Json[]).map((row) => [key(row), row]))
    const sh1 = seeded.money.shipping.shipmentId
    const f1 = (await admin<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SH-F1-52'`, [T]))[0]!.id
    const cellsOf = (rows: readonly Json[]) => [...new Set(rows.map((row) => `${row.salesOrderLineId}|${row.size}`))].sort()

    const first = (await ok('sales', 'GET', `${url}&shipmentId=${sh1}`)).lines as Json[]
    expect(cellsOf(first)).toEqual([`${BLK_LINE}|50`, `${RED_LINE}|52`].sort())
    const second = (await ok('sales', 'GET', `${url}&shipmentId=${f1}`)).lines as Json[]
    expect(cellsOf(second)).toEqual([`${BLK_LINE}|52`])
    // The same sums as the whole list: sold, taken and left are the customer's, whichever shipment the pieces left on.
    for (const row of [...first, ...second]) {
      const whole = all.get(key(row))
      expect(whole, key(row)).toBeDefined()
      expect(row).toMatchObject({ sold: whole!.sold, taken: whole!.taken, left: whole!.left })
    }
    // The sample jackets invoiced with no order line are no shipment's.
    expect([...first, ...second].find((row) => row.invoiceLineId === SAMPLE_LINE)).toBeUndefined()
    // An unknown shipment (another customer's is answered the same: not found).
    expect((await refused('sales', 'GET', `${url}&shipmentId=${newId()}`, undefined, 404)).message).toBe('Shipment not found.')
  })
})
// ---- end B-OS-005
