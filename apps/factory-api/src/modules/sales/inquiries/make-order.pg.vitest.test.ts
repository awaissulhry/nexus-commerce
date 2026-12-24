import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedApprovals } from '../../../../../../packages/factory-db/seed/approvals'
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedRoles } from '../../../../../../packages/factory-db/seed/roles'
import { seed as seedSalesIntake } from '../../../../../../packages/factory-db/seed/sales-intake'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET, LOCAL_PIN_PEPPER } from '../../../env'
import { createOfficeAuth } from '../../../platform/auth/sessions/office-auth'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * B-TH-025 — Make order from a request (threads plan TH-2, G3, N8; wall W37) — owr-s2-ov1c (BLOCKS A3; od-: an order starts "with almost
 * nothing"): "Make order" starts the office's DRAFT order with what the request has, and the request becomes ORDERED when that draft is
 * confirmed into an order. Through the app's real routes on a throwaway PostgreSQL 17 database from the migrations (row-level security,
 * the TH-2 guards and the request guard's inquiryId rules are real), on the seeds up to the sales intake and approvals (the brand P1 =
 * SEED-C1 and its own-label jacket SEED-JKT-02 sold on its base list, the customer P3 = SEED-C2, our own vest made here and on no price
 * list, the SALES_ORDER and PORTAL_REQUEST series of company A). Every word and number is made up.
 *
 *   - a request of P1 becomes ONE draft order of P1 and company A (the request's, W37), never a confirmed order: a complete line of the
 *     customer's catalogue as a catalogue line (the list price stamped), a line in words as a described line; the request's words as
 *     its message, its first line as its subject, its PO and wanted day; the draft names the request (inquiryId); the request stays
 *     open; a file whose bytes are not in the store is said, never stops it;
 *   - Make order again answers the same draft (never a second one); its idempotency key replays the answer;
 *   - the draft's Confirm makes the order and the request becomes ORDERED naming it in the same command (`inquiry.closed` ORDERED);
 *     a request no longer open (declined meanwhile) stays as it is and the Confirm goes on; an ordered request: Make order refused;
 *   - a line without sizes, a style the catalogue does not offer (said in words), no lines, no PO: a draft all the same; a prospect, a
 *     role that makes no orders: refused in words;
 *   - W37: an office person limited to another customer finds neither the request nor its draft; the body names its version only.
 * Run with `node scripts/factory/run-pg-tests.mjs inquiries/make-order`.
 */

vi.setConfig({ testTimeout: 120_000 })

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'

const NS = 'th2-make-order'
const idOf = (key: string): string => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const P3 = idOf('party:P3')

const sales = templateOf('sales')!
const owner = templateOf('owner')!
const withGrains = (template: { permissions: readonly string[]; grains: readonly string[] }) => [...template.permissions, ...template.grains.map((grain) => `money.${grain}`)] as Permission[]
const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const PEOPLE = { ada: newId(), olivia: newId() } as const
const SESSIONS: Record<string, SessionContext> = {
  ada: { audience: 'office', tenantId: T, actorId: PEOPLE.ada, grants: [grant(withGrains(sales))] },
  // B-CP-011: the owner types the order's prices at the draft's Confirm (Sales holds no price grain).
  olivia: { audience: 'office', tenantId: T, actorId: PEOPLE.olivia, grants: [grant(withGrains(owner))] },
  // A sales rep limited to another customer: P1's request and its draft are not there for them.
  rep: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(withGrains(sales), [P3])] },
  // Reads and keeps requests but makes no orders (orders.manage taken out).
  noOrders: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(withGrains(sales).filter((name) => name !== 'orders.manage'))] },
}

let h: Harness
let app: FastifyInstance
const run = randomBytes(4).toString('hex')
let serial = 0
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
const one = async (sql: string, values: unknown[] = []): Promise<Json> => (await admin(sql, values))[0]!
const call = (session: string, method: Method, url: string, payload?: unknown, key?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key ?? `mo-${run}-${++serial}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const refusal = (error: Json): string => String(error.issues?.[0]?.path ?? '')
const events = async (type: string, subject: string) => admin(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 AND subject = $3 ORDER BY "occurredAt", id`, [T, type, subject])

let jacket = '' // SEED-JKT-02: P1's own-label jacket, released
let black = ''
let liner = '' // our own collection's vest, made in beforeAll (any customer orders it)
let grey = ''
const wanted = businessDate(new Date(Date.now() + 45 * 86_400_000))

/** A request typed by the office for a customer, its lines as given. */
async function request(partyId: string | null, lines: Json[], extra: Json = {}): Promise<Json> {
  const { inquiry } = await ok(
    'ada',
    'POST',
    '/sales/inquiries',
    { companyId: companyA, source: 'PHONE', ...(partyId ? { partyId } : { prospect: { company: 'Made-up Moto Club', email: 'club@example.com' } }), request: 'Made-up: team jackets for the season.', wantedDate: wanted, lines, ...extra },
    201,
  )
  return inquiry
}

beforeAll(async () => {
  h = await startHarness('th2_make_order')
  await seedCore({ db: h.database, namespace: NS })
  await seedAuth({ db: h.database, namespace: NS })
  await seedRoles({ db: h.database, namespace: NS })
  await seedSalesIntake({ db: h.database, namespace: NS })
  await seedApprovals({ db: h.database, namespace: NS })
  const salesRole = (await one(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'sales'`, [T])).id
  const ownerRole = (await one(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'owner'`, [T])).id
  for (const [person, userId] of Object.entries(PEOPLE)) {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [userId, T, `th2-${person}-${run}@example.test`, `Made-up ${person}`])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), T, userId, person === 'olivia' ? ownerRole : salesRole])
  }
  jacket = (await one('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, 'SEED-JKT-02'])).id
  black = (await one('SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = $2', [jacket, 'BLK'])).id
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    // The draft's Confirm runs on the app's clock (appClock): the app carries an office sign-in on the REAL clock (as confirm.pg) — the
    // harness's stands still, and a Send stamped before the draft was made is refused (the request guard: sentAt ≥ createdAt).
    { database: h.database, officeAuth: createOfficeAuth({ database: h.database, environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, pinPepper: LOCAL_PIN_PEPPER, webOrigin: 'http://localhost:3200' }), routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  // Our own collection's vest (no brand: any customer orders it), made by the owner through the style library's route.
  const scale = (await one('SELECT "sizeScaleId" FROM "Style" WHERE id = $1', [jacket])).sizeScaleId
  const colour = (await one('SELECT "colourId" FROM "Colourway" WHERE id = $1', [black])).colourId
  const { style } = await ok('olivia', 'POST', '/product/styles', { companyId: companyA, code: `TH2-OWN-${run}`.toUpperCase(), name: 'Made-up own vest', productType: 'OTHER', sizeScaleId: scale, sizes: ['50', '52'], baseSize: '52', ppeCategory: 'NOT_PPE', colourways: [{ code: 'GRY', name: 'Grey', colourId: colour }], generateSkus: true }, 201)
  liner = style.id
  grey = style.colourways[0].id
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('B-TH-025 / owr-s2-ov1c Make order from a request: the draft order', () => {
  let inquiry: Json
  let started: Json
  const draftOf = async (requestId: string): Promise<Json> => one('SELECT id, status::text AS status, "companyId", "partyId", "inquiryId", "customerRef", subject, note, "requestedDate", "createdById", version FROM "PortalOrderRequest" WHERE id = $1', [requestId])
  const linesOf = (requestId: string) =>
    admin<Json>(
      `SELECT l.seq, l.kind::text AS kind, l."styleId", l."colourwayId", l.description, l."colourText", l.quantity, l."unitPriceShown" IS NOT NULL AS priced,
              coalesce((SELECT jsonb_object_agg(s.size, s.quantity) FROM "PortalOrderRequestSize" s WHERE s."lineId" = l.id), '{}'::jsonb) AS sizes
         FROM "PortalOrderRequestLine" l WHERE l."requestId" = $1 ORDER BY l.seq`,
      [requestId],
    )

  it('a request of P1 becomes ONE draft order of P1 and company A with its lines, words, PO and wanted day; the request stays open', async () => {
    inquiry = await request(P1, [{ styleId: jacket, colourwayId: black, sizes: { '50': 4, '52': 6 } }, { description: 'Made-up: matching gloves', quantity: 4 }], { customerRef: 'MADE-UP-PO-77' })
    // A file of the request whose bytes never reached the store: said in the answer, never a reason to fail the draft.
    const sample = (await one(`SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND status = 'AVAILABLE' ORDER BY "createdAt" LIMIT 1`, [T])).id
    await admin(
      `INSERT INTO "StoredFile" SELECT (jsonb_populate_record(NULL::"StoredFile", to_jsonb(f) || jsonb_build_object('id', $1::uuid, 'recordType', 'Inquiry', 'recordId', $2::uuid, 'floorSiteId', NULL, 'storageKey', $3::text, 'originalName', 'Made-up team sketch.pdf', 'partyId', NULL, 'visibility', '{OFFICE}', 'seriesId', NULL, 'versionNo', 1, 'sourceFileId', NULL, 'category', NULL))).*
       FROM "StoredFile" f WHERE f.id = $4`,
      [newId(), inquiry.id, `t/${T}/made-up/${run}/sketch`, sample],
    )
    const seen = await ok('ada', 'GET', `/sales/inquiries/${inquiry.id}`)
    expect(seen.inquiry.actions.order).toEqual({ allowed: true, refusal: null })
    // Sales makes it (no price is typed here any more: prices are the Confirm's).
    started = await ok('ada', 'POST', `/sales/inquiries/${inquiry.id}/order`, { version: seen.inquiry.version }, 201)
    expect(started.draft).toEqual({ id: expect.any(String), made: true })
    expect(started).not.toHaveProperty('order')
    expect(started.inquiry).toMatchObject({ id: inquiry.id, status: 'NEW', actions: { order: { allowed: true, refusal: null } } })
    expect(await draftOf(started.draft.id)).toMatchObject({ status: 'DRAFT', companyId: companyA, partyId: P1, inquiryId: inquiry.id, customerRef: 'MADE-UP-PO-77', subject: 'Made-up: team jackets for the season.', note: 'Made-up: team jackets for the season.', createdById: PEOPLE.ada, version: 1 })
    expect(businessDate((await draftOf(started.draft.id)).requestedDate)).toBe(wanted)
    // A complete line of P1's catalogue is a catalogue line (the list price stamped); the gloves in words a described line.
    expect(await linesOf(started.draft.id)).toEqual([
      expect.objectContaining({ seq: 1, kind: 'CATALOGUE', styleId: jacket, colourwayId: black, priced: true, sizes: { '50': 4, '52': 6 } }),
      expect.objectContaining({ seq: 2, kind: 'DESCRIBED', styleId: null, description: 'Made-up: matching gloves', quantity: 4, sizes: {} }),
    ])
    // The request stays open: no order, ORDERED only at the draft's Confirm.
    expect(await one('SELECT status, "salesOrderId" FROM "Inquiry" WHERE id = $1', [inquiry.id])).toEqual({ status: 'NEW', salesOrderId: null })
    expect(await events('inquiry.closed', inquiry.id)).toEqual([])
    // The audit: the draft's start names the request (the order log's "Draft order"); the request's row names the draft.
    expect((await one(`SELECT after FROM "AuditLog" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND action = 'portalOrdering.createDraft'`, [started.draft.id])).after).toMatchObject({ status: 'DRAFT', byOffice: true, fromInquiry: { id: inquiry.id, number: inquiry.number } })
    expect((await one(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Inquiry' AND "recordId" = $1 AND action = 'sales.inquiries.order'`, [inquiry.id])).after).toMatchObject({ draftId: started.draft.id, catalogueLines: 1, describedLines: 1 })
    // The file is listed as not carried, with why.
    expect(started.files.carried).toEqual([])
    expect(started.files.notCarried).toEqual([expect.objectContaining({ name: 'Made-up team sketch.pdf', reason: expect.stringContaining('file store') })])
  })

  it('Make order again answers the same draft, never a second one; the same call again (its idempotency key) replays its answer', async () => {
    const again = await ok('ada', 'POST', `/sales/inquiries/${inquiry.id}/order`, { version: inquiry.version }, 201)
    expect(again.draft).toEqual({ id: started.draft.id, made: false })
    expect(again.files).toEqual({ carried: [], notCarried: [] })
    expect(await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Inquiry' AND "recordId" = $1 AND action = 'sales.inquiries.order' AND after->>'answeredAgain' = 'true'`, [inquiry.id])).toEqual([{ after: { draftId: started.draft.id, answeredAgain: true } }])
    expect((await admin('SELECT id FROM "PortalOrderRequest" WHERE "inquiryId" = $1', [inquiry.id])).length).toBe(1)
    const fresh = await request(P1, [{ styleId: jacket, colourwayId: black, sizes: { '54': 2 } }])
    const key = `mo-replay-${run}`
    const first = await ok('ada', 'POST', `/sales/inquiries/${fresh.id}/order`, { version: fresh.version }, 201, key)
    const replay = await ok('ada', 'POST', `/sales/inquiries/${fresh.id}/order`, { version: fresh.version }, 201, key)
    expect(replay.draft).toEqual(first.draft)
    expect((await admin('SELECT id FROM "PortalOrderRequest" WHERE "inquiryId" = $1', [fresh.id])).length).toBe(1)
  })

  it('the draft’s Confirm makes the order and the request becomes ORDERED naming it, in the same command; then Make order is refused', async () => {
    const draft = await draftOf(started.draft.id)
    const lines = await admin<Json>('SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq', [started.draft.id])
    // The gloves in words are made into the jacket at the Confirm (the office's map); prices are typed there (the owner's).
    const confirmed = await ok('olivia', 'POST', `/sales/order-requests/${started.draft.id}/confirm`, {
      version: draft.version,
      as: 'ORDER',
      lines: [{ lineId: lines[0]!.id, unitPrice: '150' }],
      map: [{ lineId: lines[1]!.id, into: [{ styleId: jacket, colourwayId: black, sizes: [{ size: '50', quantity: 4 }], unitPrice: '140' }] }],
    })
    const orderId = confirmed.made.salesOrderId as string
    expect(orderId).toEqual(expect.any(String))
    expect(await one('SELECT "partyId", "companyId", "customerRef" FROM "SalesOrder" WHERE id = $1', [orderId])).toEqual({ partyId: P1, companyId: companyA, customerRef: 'MADE-UP-PO-77' })
    expect(await one('SELECT status, "salesOrderId", "closedById" FROM "Inquiry" WHERE id = $1', [inquiry.id])).toEqual({ status: 'ORDERED', salesOrderId: orderId, closedById: PEOPLE.olivia })
    expect((await events('inquiry.closed', inquiry.id))[0]!.payload).toMatchObject({ status: 'ORDERED', salesOrderId: orderId, quoteId: null, partyId: P1 })
    expect((await one(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Inquiry' AND "recordId" = $1 AND action = 'sales.inquiries.order' AND after->>'status' = 'ORDERED'`, [inquiry.id])).after).toMatchObject({ salesOrderId: orderId, draftId: started.draft.id })
    // The order's own page names the request it came from.
    expect((await ok('ada', 'GET', `/sales/inquiries/source?salesOrderId=${orderId}`)).inquiry).toMatchObject({ id: inquiry.id, number: inquiry.number })
    // An ordered request: Make order refused in words, whatever version was read.
    const closed = await call('ada', 'POST', `/sales/inquiries/${inquiry.id}/order`, { version: 1 })
    expect(closed.statusCode).toBe(409)
    expect(refusal(closed.json().error)).toBe('refusal/CLOSED')
  })

  it('owr-s2-ov1c (the lead 12-04): the draft confirmed as a QUOTE makes the request QUOTED, naming that quote', async () => {
    const asked = await request(P1, [{ styleId: jacket, colourwayId: black, sizes: { '54': 2 } }], { customerRef: 'MADE-UP-PO-79' })
    const made = await ok('ada', 'POST', `/sales/inquiries/${asked.id}/order`, { version: asked.version }, 201)
    const draft = await draftOf(made.draft.id)
    const confirmed = await ok('olivia', 'POST', `/sales/order-requests/${made.draft.id}/confirm`, { version: draft.version, as: 'QUOTE' })
    const quoteId = confirmed.made.quoteId as string
    expect(quoteId).toEqual(expect.any(String))
    expect(await one('SELECT status, "quoteId", "salesOrderId", "closedById" FROM "Inquiry" WHERE id = $1', [asked.id])).toEqual({ status: 'QUOTED', quoteId, salesOrderId: null, closedById: PEOPLE.olivia })
    expect((await events('inquiry.closed', asked.id))[0]!.payload).toMatchObject({ status: 'QUOTED', quoteId, salesOrderId: null })
  })

  it('a request declined after its draft was made stays declined; the draft’s Confirm goes on and makes the order', async () => {
    const asked = await request(P1, [{ styleId: jacket, colourwayId: black, sizes: { '52': 3 } }], { customerRef: 'MADE-UP-PO-78' })
    const made = await ok('ada', 'POST', `/sales/inquiries/${asked.id}/order`, { version: asked.version }, 201)
    const now = await ok('ada', 'GET', `/sales/inquiries/${asked.id}`)
    await ok('ada', 'POST', `/sales/inquiries/${asked.id}/decline`, { version: now.inquiry.version, reason: 'PRICE' })
    const draft = await draftOf(made.draft.id)
    const line = (await one('SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1', [made.draft.id])).id
    const confirmed = await ok('olivia', 'POST', `/sales/order-requests/${made.draft.id}/confirm`, { version: draft.version, as: 'ORDER', lines: [{ lineId: line, unitPrice: '150' }] })
    expect(confirmed.made.salesOrderId).toEqual(expect.any(String))
    expect(await one('SELECT status, "salesOrderId" FROM "Inquiry" WHERE id = $1', [asked.id])).toEqual({ status: 'DECLINED', salesOrderId: null })
  })

  it('a line without sizes, a style the catalogue does not offer, no lines, no PO: a draft all the same; a prospect: refused in words', async () => {
    // A line of the jacket without sizes: a described line keeping the catalogue's style and colour, its total.
    const sizeless = await request(P1, [{ styleId: jacket, colourwayId: black, quantity: 3 }])
    expect((await ok('ada', 'GET', `/sales/inquiries/${sizeless.id}`)).inquiry.actions.order).toEqual({ allowed: true, refusal: null })
    const sizelessDraft = await ok('ada', 'POST', `/sales/inquiries/${sizeless.id}/order`, { version: sizeless.version }, 201)
    expect(await linesOf(sizelessDraft.draft.id)).toEqual([expect.objectContaining({ seq: 1, kind: 'DESCRIBED', styleId: jacket, colourwayId: black, quantity: 3, sizes: {} })])
    // Our own vest is on no price list: not in P1's catalogue, so the line says it in words (its code and name, its colour).
    const vest = await request(P1, [{ styleId: liner, colourwayId: grey, sizes: { '50': 2 } }])
    const vestDraft = await ok('ada', 'POST', `/sales/inquiries/${vest.id}/order`, { version: vest.version }, 201)
    expect(await linesOf(vestDraft.draft.id)).toEqual([expect.objectContaining({ seq: 1, kind: 'DESCRIBED', styleId: null, colourwayId: null, description: expect.stringContaining(`TH2-OWN-${run}`.toUpperCase()), colourText: 'Grey', sizes: { '50': 2 } })])
    // No lines, no PO: an empty draft (the Confirm asks what it lacks).
    const bare = await request(P1, [])
    const bareDraft = await ok('ada', 'POST', `/sales/inquiries/${bare.id}/order`, { version: bare.version }, 201)
    expect(await linesOf(bareDraft.draft.id)).toEqual([])
    expect((await draftOf(bareDraft.draft.id)).customerRef).toBeNull()
    // A prospect: refused in words, no draft.
    const prospect = await request(null, [{ styleId: liner, colourwayId: grey, sizes: { '50': 1 } }])
    const fromProspect = await no('ada', 'POST', `/sales/inquiries/${prospect.id}/order`, { version: prospect.version }, 409)
    expect(refusal(fromProspect)).toBe('refusal/NEEDS_CUSTOMER')
    expect(fromProspect.message).toContain('make the customer first')
    expect((await admin('SELECT id FROM "PortalOrderRequest" WHERE "inquiryId" = $1', [prospect.id])).length).toBe(0)
    expect((await admin(`SELECT id FROM "Inquiry" WHERE id = ANY($1::uuid[]) AND status <> 'NEW'`, [[sizeless.id, vest.id, bare.id, prospect.id]])).length).toBe(0)
  })

  it('a role that keeps requests but makes no orders: 403 in words; the action says it is not allowed', async () => {
    const ready = await request(P1, [{ styleId: jacket, colourwayId: black, sizes: { '50': 1 } }])
    expect((await ok('noOrders', 'GET', `/sales/inquiries/${ready.id}`)).inquiry.actions.order.allowed).toBe(false)
    expect((await no('noOrders', 'POST', `/sales/inquiries/${ready.id}/order`, { version: ready.version }, 403)).message).toContain('make orders')
  })

  it('W37: a rep limited to another customer finds neither P1’s request nor its draft; the body names its version only', async () => {
    await no('rep', 'POST', `/sales/inquiries/${inquiry.id}/order`, { version: 2 }, 404)
    await no('rep', 'GET', `/sales/order-requests/${started.draft.id}/draft`, undefined, 404)
    const ready = await request(P1, [{ styleId: jacket, colourwayId: black, sizes: { '50': 1 } }])
    // Strict input: a customer, a company, an address, and what the Confirm asks now (prices, promise, PO, files) are refused.
    for (const extra of [{ partyId: P3 }, { companyId: companyA }, { shipToAddressId: newId() }, { lines: [{ seq: 10, unitPrice: '1' }] }, { promiseDate: wanted }, { customerRef: 'MADE-UP-PO-79' }, { carryFiles: false }]) {
      expect((await call('ada', 'POST', `/sales/inquiries/${ready.id}/order`, { version: ready.version, ...extra })).statusCode).toBe(400)
    }
    const fine = await ok('ada', 'POST', `/sales/inquiries/${ready.id}/order`, { version: ready.version }, 201)
    expect(await draftOf(fine.draft.id)).toMatchObject({ partyId: P1, companyId: companyA, inquiryId: ready.id })
  })
})
