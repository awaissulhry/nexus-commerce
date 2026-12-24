import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { callerFor, command } from '../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, notBehindSystemClock, START, startHarness, stepUp, type Harness } from '../auth/sessions/testing/harness'
import { storeGeneratedFile } from '../files/files'
import { systemContext } from '../outbox/system'
import { waitingFrom } from '../threads/first-day'
import { writeQuietLine } from '../threads/quiet-lines'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'

/**
 * owr-s1-r5-1 (no-stops wave 3, S1 row 5; plan-S1 § "Row 5" r5-1; prototype rec.js:505-506 "Send the design for approval" on a Draft /
 * Sent order): the design (ARTWORK) of a Draft or Sent order — its PortalOrderRequest — is asked of its own customer before Confirm, on
 * the local stack with every base seed (a throwaway PostgreSQL 17 from the migrations: row-level security, the partner role's grants and
 * the approval guards are real), office people of the ready-made roles signed in through the app, the customers' people signed in to the
 * portal by e-mail code. The seed's P1 (customer A) sent SEED-RQ-0001 and keeps drafts; SEED-RQ-0002 was confirmed, SEED-RQ-0003 refused;
 * P3 is customer B. Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/approvals-out/order-request`.
 *
 *   R5-1a  Sales asks on the Sent order: one OPEN request of its own customer, the request's file copied onto it (shared with that
 *          customer), the customer's task; only an artwork, only the request's own files
 *   R5-1b  a draft too (named "Draft order" until it is sent); a confirmed or refused order is held in words
 *   R5-1c  walls: Sales of customer B only and a designer not on the order never reach it (404); the designer on it hands the design to the office and reads
 *          the design approvals only
 *   R5-1d  customer A reads its own number (never the office's series), customer B never reads it; A's yes lands on the order's thread
 *   R5-1e  four eyes: the person who asked never records the yes by mail for the customer (OWN_ASK); a second person does
 * owr-s1-r5-2 (row 5 r5-2): carried at Confirm — the order reads the artwork asked on the Draft / Sent order it came from as its own, read
 * through (modules/sales/orders/design-records.ts), nothing rewritten:
 *   R5-2a  asked on the Sent order, then confirmed: the approval stays the request's; the order's list, sheet, customer waits, print,
 *          desk (one card) and the customer's order page read it as the order's waiting design; asking again on the order meets it
 *          (REPLACES_WAITING), so the customer is never asked twice
 *   R5-2b  the customer's yes after Confirm lands on the ORDER's thread; the order reads "approved" everywhere
 * owr-s1-r5-3 (row 5 r5-3): the office doors' facts —
 *   R5-3   the Factory designer's desk: a Draft order it is on is a help card with its send (held without a picture: `send` null; then the
 *          request's own picture and its customer's language), and its waiting design a "Waits for approval" card of the request
 *          (record REQUEST); the Draft order's band carries the same send
 * owr-s1-r5-4 (row 5 r5-4): the portal's Draft / Sent page —
 *   R5-4   the customer's read of its Draft order names the design that waits for it (its open artwork, for the design window); customer B
 *          never reads the order; once answered in the window, the read names none and the yes is kept on the order's thread
 */

let h: Harness
let world: PartnerWorld
let buyerA: Browser
let buyerB: Browser
let owner: Desk
let salesB: Desk
let designer: Desk
let manager: Desk
const NS = 'r5art'
const P3 = seedUuid(NS, 'party:P3')
const betaBuyer: Person = { id: newId(), email: `berta.buyer.${NS}@brand-beta.example`, name: 'Berta Buyer' }
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
const HELD = (number: string) => `${number} was confirmed, refused or withdrawn: ask for the design approval on the confirmed order.`
const DRAFT_WORDS = { it: 'Bozza d’ordine', en: 'Draft order' }

type Json = Record<string, any>
interface Desk {
  readonly browser: Browser
  readonly id: string
  readonly secret: string
}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const requestId = async (where: string, values: unknown[]): Promise<string> => (await one<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND ${where} ORDER BY id LIMIT 1`, [world.tenantId, ...values])).id
const system = () => callerFor(h.database, systemContext(world.tenantId, newId()))
const pathsOf = (body: Json): string[] => (body.error?.issues ?? []).map((issue: Json) => issue.path)

async function as(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `r5-1-${newId()}` } })
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

/** An office person of a ready-made role signed in through the app (its can()); `parties` limits the role to those customers. */
async function officeDesk(email: string, roleKey: string, parties: string[] = []): Promise<Desk> {
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email })
  await inTenant(h, world, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: roleKey } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId: role.id, allCompanies: true, partyIds: parties, validFrom: new Date(START) }, select: { id: true } })
  })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(NS, user.email, user.password)
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
  const secret = await enrolTotp(h, browser)
  return { browser, id: user.id, secret }
}

async function photoOf(recordType: string, recordId: string, name: string): Promise<string> {
  return (await storeGeneratedFile(h.files, system(), { companyId: world.companyA, recordType, recordId, kind: 'PHOTO', originalName: name, contentType: 'image/png', body: PNG })).id
}

const ask = (recordId: string, fileIds: string[], over: Json = {}) => ({ kind: 'ARTWORK', recordType: 'PortalOrderRequest', recordId, question: 'Made-up: is the design of your race suits right?', fileIds, send: false, ...over })

let sent = ''
let draft = ''
let raceKit = ''
let sentAsk: Json = {}
let draftAsk: Json = {}

beforeAll(async () => {
  h = await startHarness('r5_request_artwork')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  // The FAKE file store's gateway account: room for this file's photos (as approvals-out.pg sets it).
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [world.tenantId])
  await inTenant(h, world, async (client) => {
    // Customer B: the seed's second customer, its portal on, one buyer who may answer.
    await client.portalSettings.upsert({ where: { id: P3 }, create: { id: P3, partyId: P3, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: betaBuyer.id, email: betaBuyer.email, displayName: betaBuyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const give = async (userId: string, partyId: string, keys: readonly string[]) => {
      for (const key of keys) {
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      }
    }
    await give(betaBuyer.id, P3, ['customer-buyer', 'partner-approve'])
    // Customer A's buyer may answer approvals too.
    await give(world.people.buyer.id, world.p1, ['partner-approve'])
  })
  owner = await officeDesk(`olga.owner.${NS}@seed-a.example.com`, 'owner')
  salesB = await officeDesk(`bruno.sales.${NS}@seed-a.example.com`, 'sales', [P3])
  designer = await officeDesk(`dina.designer.${NS}@seed-a.example.com`, 'designer')
  manager = await officeDesk(`marco.manager.${NS}@seed-a.example.com`, 'production_manager')
  buyerA = await signIn(h, world, world.people.buyer)
  buyerB = await signIn(h, world, betaBuyer)
  sent = await requestId('number = $2', ['SEED-RQ-0001'])
  draft = await requestId(`"partyId" = $2 AND status = 'DRAFT' AND "customerRef" = 'PO-SEED-7004'`, [world.p1])
  raceKit = await requestId(`"partyId" = $2 AND status = 'DRAFT' AND subject = 'Race team kit for 2027'`, [world.p1])
}, 900_000)

beforeEach(() => {
  freshGuard(h)
  // The office asks on the system's clock, the customer answers on the harness's: a slow set-up must not put the yes before the ask.
  notBehindSystemClock(h.clock)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-r5-1 the design of a Draft / Sent order, asked before Confirm', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('R5-1a Sales asks on the Sent order: one request of its own customer, its file copied and shared, the customer’s task', async () => {
    const photo = await photoOf('PortalOrderRequest', sent, 'Made-up race suit design.png')
    // Only an artwork is asked on a Draft / Sent order; only the request's own files go with it.
    expect(pathsOf(await as(owner.browser, 'POST', '/approvals-out', ask(sent, [photo], { kind: 'SAMPLE' }), 400))).toEqual(['body/recordType'])
    const so1 = await one<{ id: string }>('SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [world.tenantId, 'SEED-SO-0001'])
    const ofTheOrder = await photoOf('SalesOrder', so1.id, 'Made-up order photo.png')
    expect(pathsOf(await as(owner.browser, 'POST', '/approvals-out', ask(sent, [ofTheOrder]), 400))).toEqual(['body/fileIds/0'])

    const made = await as(owner.browser, 'POST', '/approvals-out', ask(sent, [photo]), 201)
    sentAsk = made.request
    expect(made.url).toContain('#token=')
    expect(made.request).toMatchObject({ kind: 'ARTWORK', status: 'OPEN', record: { type: 'PortalOrderRequest', id: sent, words: { it: 'SEED-RQ-0001', en: 'SEED-RQ-0001' } }, party: { id: world.p1 } })
    expect(await one('SELECT "recordType", "recordId"::text AS "recordId", "partyId"::text AS "partyId", kind::text AS kind, status::text AS status FROM "ApprovalRequest" WHERE id = $1', [made.request.id])).toEqual({ recordType: 'PortalOrderRequest', recordId: sent, partyId: world.p1, kind: 'ARTWORK', status: 'OPEN' })
    expect(made.request.files).toHaveLength(1)
    const copy = await one('SELECT "recordType", "recordId"::text AS "recordId", visibility::text[] AS visibility, "partyId"::text AS "partyId", "sourceFileId"::text AS "sourceFileId" FROM "StoredFile" WHERE id = $1', [made.request.files[0].id])
    expect(copy).toEqual({ recordType: 'ApprovalRequest', recordId: made.request.id, visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: world.p1, sourceFileId: photo })
    expect(await one('SELECT kind::text AS kind, status::text AS status, "partyId"::text AS "partyId" FROM "PartnerTask" WHERE "sourceKey" = $1', [`ApprovalRequest:${made.request.id}`])).toEqual({ kind: 'APPROVE', status: 'OPEN', partyId: world.p1 })
    const list = await as(owner.browser, 'GET', `/approvals-out?recordType=PortalOrderRequest&recordId=${sent}`)
    expect(list).toMatchObject({ record: { type: 'PortalOrderRequest', id: sent }, kinds: ['ARTWORK'], held: null })
    expect(list.requests.map((request: Json) => request.id)).toEqual([made.request.id])
  })

  it('R5-1b a draft too, named "Draft order"; a confirmed or refused order is held in words', async () => {
    const line = await one<{ id: string }>('SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq LIMIT 1', [draft])
    const photo = await photoOf('PortalOrderRequestLine', line.id, 'Made-up line design.png')
    const made = await as(owner.browser, 'POST', '/approvals-out', ask(draft, [photo]), 201)
    draftAsk = made.request
    expect(made.request.record).toEqual({ type: 'PortalOrderRequest', id: draft, words: DRAFT_WORDS })
    for (const number of ['SEED-RQ-0002', 'SEED-RQ-0003']) {
      const decided = await requestId('number = $2', [number])
      const held = await as(owner.browser, 'POST', '/approvals-out', ask(decided, [photo]), 409)
      expect(held.error.message).toBe(HELD(number))
      expect((await as(owner.browser, 'GET', `/approvals-out?recordType=PortalOrderRequest&recordId=${decided}`)).held).toBe(HELD(number))
    }
  })

  it('R5-1c walls: Sales of customer B and a designer not on the order never reach it; the designer on it hands it to the office (nothing to the customer), and reads design approvals only', async () => {
    const photo = await photoOf('PortalOrderRequest', raceKit, 'Made-up race kit design.png')
    // Another customer's Sales: the words of an unknown record, nothing of A's.
    const walled = await as(salesB.browser, 'POST', '/approvals-out', ask(raceKit, [photo]), 404)
    expect(walled.error.message).toBe('Record not found.')
    await as(salesB.browser, 'GET', `/approvals-out?recordType=PortalOrderRequest&recordId=${sent}`, undefined, 404)
    // A question to customer A, by its own id: a question nobody has.
    const asked = async (id: string) => [(await as(salesB.browser, 'GET', `/approvals-out/${id}`, undefined, 404)).error.message, (await as(salesB.browser, 'POST', `/approvals-out/${id}/withdraw`, { version: 1 }, 404)).error.message]
    expect(await asked(sentAsk.id)).toEqual(await asked(newId()))
    // The designer is on no order of A's yet.
    await as(designer.browser, 'POST', '/approvals-out', ask(raceKit, [photo]), 404)
    await as(designer.browser, 'GET', `/approvals-out?recordType=PortalOrderRequest&recordId=${sent}`, undefined, 404)
    // Put on the race kit and on the Sent order by Sales (a follow row of each: the ONE "on the order" rule).
    for (const id of [raceKit, sent]) await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'ADDED', $5)`, [newId(), world.tenantId, id, designer.id, owner.id])
    // The designer's wall: the design goes to the office, in one office-only note that names who may send it; the customer has nothing.
    const ready = await as(designer.browser, 'POST', '/approvals-out', ask(raceKit, [photo]), 201)
    expect(ready).toEqual({ request: null, url: null, delivery: null, withOffice: { messageId: expect.any(String), told: expect.any(Number), passId: expect.any(String), version: 1 } })
    expect(await one('SELECT count(*)::int AS n FROM "ApprovalRequest" WHERE "recordId" = $1', [raceKit])).toEqual({ n: 0 })
    const note = await one<{ audience: string; authorId: string; attachmentFileIds: string[]; mentionedUserIds: string[] }>('SELECT audience::text AS audience, "authorId", "attachmentFileIds", "mentionedUserIds" FROM "Message" WHERE id = $1', [ready.withOffice.messageId])
    expect(note).toMatchObject({ audience: 'OFFICE', authorId: designer.id, attachmentFileIds: [photo] })
    expect(note.mentionedUserIds).toContain(owner.id)
    expect(note.mentionedUserIds).not.toContain(salesB.id)
    expect((await as(buyerA, 'GET', `/portal/order-requests/${raceKit}`)).request.designApproval).toBeNull()
    // One press of the office sends it.
    const made = await as(owner.browser, 'POST', '/approvals-out', ask(raceKit, [photo]), 201)
    expect(made.request).toMatchObject({ kind: 'ARTWORK', record: { type: 'PortalOrderRequest', id: raceKit }, party: { id: world.p1 } })
    const list = await as(designer.browser, 'GET', `/approvals-out?recordType=PortalOrderRequest&recordId=${sent}`)
    expect(list.kinds).toEqual(['ARTWORK'])
    expect(list.toOffice).toBe(true)
    expect(list.requests.map((request: Json) => request.id)).toEqual([sentAsk.id])
    // Never a single request's read on the designer's path (it holds no partners.approvals.view: 403 at the route).
    await as(designer.browser, 'GET', `/approvals-out/${made.request.id}`, undefined, 403)
  })

  it('R5-1d customer A reads its own number, never the office’s series; customer B never reads it; A’s yes lands on the order’s thread', async () => {
    const own = (await one<{ seq: number }>('SELECT "customerSeq" AS seq FROM "PortalOrderRequest" WHERE id = $1', [sent])).seq
    expect(own).toBeGreaterThan(0)
    const list = await as(buyerA, 'GET', '/portal/approvals')
    expect(list.items.find((item: Json) => item.id === sentAsk.id)).toMatchObject({ kind: 'ARTWORK', status: 'OPEN', words: { it: `#${own}`, en: `#${own}` } })
    expect(list.items.find((item: Json) => item.id === draftAsk.id)).toMatchObject({ kind: 'ARTWORK', status: 'OPEN', words: DRAFT_WORDS })
    const page = await as(buyerA, 'GET', `/portal/approvals/${sentAsk.id}`)
    // The seed's buyer reads Italian (its own language): the fact's label in it, the value its own number.
    expect(page.content.facts).toEqual([{ label: expect.stringMatching(/^(Ordine|Order)$/), value: expect.stringMatching(new RegExp(`^(Il vostro ordine|Your order) ${own}$`)) }])
    expect(page.may).toEqual({ answer: true, withChanges: true, held: null })
    expect(page.files).toHaveLength(1)
    for (const read of [list, page]) expect(JSON.stringify(read)).not.toMatch(/SEED-RQ-/)
    // Customer B: as if it did not exist.
    await as(buyerB, 'GET', `/portal/approvals/${sentAsk.id}`, undefined, 404)
    expect((await as(buyerB, 'GET', '/portal/approvals')).items.map((item: Json) => item.id)).not.toContain(sentAsk.id)
    await as(buyerB, 'POST', `/portal/approvals/${sentAsk.id}/answer`, { decision: 'APPROVED', typedName: 'Berta Buyer', version: page.request.version }, 404)

    const answered = await as(buyerA, 'POST', `/portal/approvals/${sentAsk.id}/answer`, { decision: 'APPROVED', typedName: 'Seed Portal Buyer', version: page.request.version })
    expect(answered.request).toMatchObject({ status: 'APPROVED', answer: { typedName: 'Seed Portal Buyer' } })
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE action = 'approvalsOut.settle' AND "recordId" = $1`, [sentAsk.id])).toHaveLength(1)
    const message = await one<{ direction: string; bodyText: string }>(`SELECT m.direction::text AS direction, m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'PortalOrderRequest' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [sent])
    expect(message.direction).toBe('INBOUND')
    expect(message.bodyText.split('\n')[0]).toMatch(new RegExp(`^(Grafica|Artwork) · #${own}$`))
    expect(message.bodyText).not.toContain('SEED-RQ-0001')
    expect((await one<{ status: string }>('SELECT status::text AS status FROM "PartnerTask" WHERE "sourceKey" = $1', [`ApprovalRequest:${sentAsk.id}`])).status).toBe('DONE')
  })

  it('R5-1e four eyes: the person who asked never records the yes by mail for the customer; a second person does', async () => {
    const url = `/approvals-out/${draftAsk.id}/decide-for-party`
    const body = { version: draftAsk.version, decision: 'APPROVED', typedName: 'Made-up buyer on the phone', reason: 'Made-up: their buyer said yes to the design by mail.' }
    await stepUp(h, owner.browser, owner.secret)
    const own = await as(owner.browser, 'POST', url, body, 403)
    expect(pathsOf(own).at(-1)).toBe('refusal/OWN_ASK')
    expect((await one<{ status: string }>('SELECT status::text AS status FROM "ApprovalRequest" WHERE id = $1', [draftAsk.id])).status).toBe('OPEN')
    await stepUp(h, manager.browser, manager.secret)
    const done = await as(manager.browser, 'POST', url, body)
    expect(done.request).toMatchObject({ status: 'APPROVED', decidedForParty: { reason: body.reason }, answer: { via: 'OFFICE' } })
    // The decision on the draft's own thread as OUR message (never who of us).
    const message = await one<{ direction: string; bodyText: string }>(`SELECT m.direction::text AS direction, m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'PortalOrderRequest' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [draft])
    expect(message.direction).toBe('OUTBOUND')
    expect(message.bodyText).toMatch(/Decided by us for you|Deciso da noi per voi/)
  })
})

describe('owr-s1-r5-2 carried at Confirm: the order reads its request’s artwork as its own', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let orderId = ''
  let orderNumber = ''
  let carried: Json = {}
  let own = 0
  const sheetRow = async () => ((await as(owner.browser, 'GET', `/sales/orders/sheet?partyId=${world.p1}&limit=100&q=${encodeURIComponent(orderNumber)}`)).rows as Json[]).find((row) => row.id === orderId)
  const waitsOfOrder = async () => ((await as(owner.browser, 'GET', `/sales/customers/${world.p1}/customer-waits`)).orders as Json[]).find((entry) => entry.orderId === orderId)?.things.map((thing: Json) => thing.kind) ?? []
  const orderList = async () => (await as(owner.browser, 'GET', `/approvals-out?recordType=SalesOrder&recordId=${orderId}`)).requests as Json[]

  it('R5-2a asked on the Sent order, then confirmed: the order reads it as its waiting design everywhere; asking again meets it', async () => {
    const photo = await photoOf('PortalOrderRequest', sent, 'Made-up second design.png')
    carried = (await as(owner.browser, 'POST', '/approvals-out', ask(sent, [photo], { question: 'Made-up: is the second design right?' }), 201)).request
    const version = (await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [sent])).version
    const accepted = await as(owner.browser, 'POST', `/sales/order-requests/${sent}/accept`, { version, as: 'ORDER' })
    orderId = accepted.made.salesOrderId
    orderNumber = accepted.made.number
    expect(orderId).toBeTruthy()
    own = (await one<{ seq: number }>('SELECT "customerSeq" AS seq FROM "SalesOrder" WHERE id = $1', [orderId])).seq
    // Nothing rewritten: both approvals stay the request's own (append-only).
    expect(await admin('SELECT "recordType", status::text AS status FROM "ApprovalRequest" WHERE id = ANY($1::uuid[]) ORDER BY "createdAt"', [[sentAsk.id, carried.id]])).toEqual([
      { recordType: 'PortalOrderRequest', status: 'APPROVED' },
      { recordType: 'PortalOrderRequest', status: 'OPEN' },
    ])
    // The order page's list (its band and agreement): both, the newest first — the order's design waits.
    const list = await orderList()
    expect(list.map((request) => [request.id, request.status, request.record.type])).toEqual([
      [carried.id, 'OPEN', 'PortalOrderRequest'],
      [sentAsk.id, 'APPROVED', 'PortalOrderRequest'],
    ])
    expect((await sheetRow())?.news.design).toBe('WAITS')
    expect(await waitsOfOrder()).toContain('DESIGN')
    expect((await as(owner.browser, 'GET', `/production/orders/${orderId}/print-start`)).designWaits).toBe(true)
    // The design desk: ONE card for the order, the request's approval.
    const desk = (await as(owner.browser, 'GET', '/design-desk')).approvals as Json[]
    expect(desk.filter((card) => card.orderId === orderId).map((card) => [card.approvalId, card.kind, card.state])).toEqual([[carried.id, 'ARTWORK', 'OPEN']])
    // The customer's order page: the design waits for it, the window opens the request's approval.
    const portal = await as(buyerA, 'GET', `/portal/sales-orders/${orderId}`)
    expect(portal.order).toMatchObject({ design: 'WAITING_YOU', designApproval: { requestId: carried.id } })
    // Asking the design again on the order meets the one that waits (never a second ask by surprise); nothing new is asked.
    const again = await as(owner.browser, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: orderId, question: 'Made-up: again?', fileIds: [await photoOf('SalesOrder', orderId, 'Made-up order design.png')], send: false }, 409)
    expect(JSON.stringify(again)).toContain('REPLACES_WAITING')
    expect((await orderList()).length).toBe(2)
  })

  it('R5-2b the customer’s yes after Confirm lands on the order’s thread; the order reads "approved" everywhere', async () => {
    const page = await as(buyerA, 'GET', `/portal/approvals/${carried.id}`)
    expect(page.may.answer).toBe(true)
    await as(buyerA, 'POST', `/portal/approvals/${carried.id}/answer`, { decision: 'APPROVED', typedName: 'Seed Portal Buyer', version: page.request.version })
    const message = await one<{ direction: string; bodyText: string }>(`SELECT m.direction::text AS direction, m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [orderId])
    expect(message.direction).toBe('INBOUND')
    expect(message.bodyText.split('\n')[0]).toMatch(new RegExp(`^(Grafica|Artwork) · #${own}$`))
    expect((await orderList())[0]).toMatchObject({ id: carried.id, status: 'APPROVED', answer: { typedName: 'Seed Portal Buyer' } })
    expect((await sheetRow())?.news.design).toBe('APPROVED')
    expect(await waitsOfOrder()).not.toContain('DESIGN')
    expect((await as(owner.browser, 'GET', `/production/orders/${orderId}/print-start`)).designWaits).toBe(false)
    expect(((await as(owner.browser, 'GET', '/design-desk')).approvals as Json[]).filter((card) => card.orderId === orderId)).toEqual([])
    expect((await as(buyerA, 'GET', `/portal/sales-orders/${orderId}`)).order.designApproval).toBeNull()
  })

  it('their yes with nothing beside it waits for nobody, on the portal order and on the order; with words it does, and so does what they asked before it', async () => {
    const past = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT`)
    const both = [sent, orderId]
    const waiting = async () => ((await as(owner.browser, 'GET', `/threads/waiting?side=CUSTOMER&partyId=${world.p1}&limit=100`)).rows as Json[]).filter((row) => both.includes(row.recordId))
    const counted = async () => (await as(owner.browser, 'GET', '/sales/incoming?tile=ALL')).counts.CUSTOMER_REPLIES as number
    const onTop = async () => [(await as(owner.browser, 'GET', `/threads/PortalOrderRequest/${sent}`)).head.waiting, (await as(owner.browser, 'GET', `/threads/SalesOrder/${orderId}`)).head.waiting].map((wait) => wait?.on ?? null)
    const threads = await admin<{ id: string; recordId: string }>('SELECT id, "recordId" FROM "Thread" WHERE "recordId" = ANY($1::uuid[])', [both])
    // A colleague who began this moment: is there a word of before for them in the chat lists?
    const forANewColleague = async () => {
      const found = await system().withClient((client) => waitingFrom(client, newId(), new Date(h.clock.now().getTime() + 60_000), threads.map((thread) => thread.id)))
      return threads.filter((thread) => found.has(thread.id)).map((thread) => thread.recordId).sort()
    }
    const said = async () => ({ list: (await waiting()).map((row) => row.recordId).sort(), top: await onTop(), chats: await forANewColleague() })
    const nobody = { list: [], top: [null, null], chats: [] }
    const count = await counted()
    expect(await said()).toEqual(nobody)
    // "Yes, but …", and a yes with changes.
    const yeses = `id IN ('${sentAsk.id}', '${carried.id}')`
    for (const words of [`answer = 'Made-up: yes, but a darker thread.'`, `answer = 'Made-up: a darker thread.', status = 'APPROVED_WITH_CHANGES'`]) {
      await past(`UPDATE "ApprovalRequest" SET ${words} WHERE ${yeses}`)
      expect(await said(), words).toEqual({ list: [...both].sort(), top: ['US', 'US'], chats: [...both].sort() })
      expect(await counted(), words).toBe(count + 2)
    }
    await past(`UPDATE "ApprovalRequest" SET answer = NULL, status = 'APPROVED' WHERE ${yeses}`)
    expect(await said()).toEqual(nobody)
    // What they asked before the yes is not answered by it.
    const question = newId()
    await past(`INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt")
      SELECT '${question}', m."tenantId", m."threadId", m."partyId", 'INBOUND', 'PARTNER', 'PORTAL', 'PARTY', 'Made-up buyer', 'Made-up: and when does it leave?', '{}', '{}', m.at - interval '1 millisecond', now()
        FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = '${orderId}' AND m.direction = 'INBOUND' ORDER BY m.at DESC LIMIT 1`)
    expect((await waiting()).map((row) => [row.recordId, row.lastMessage.excerpt])).toEqual([[orderId, 'Made-up: and when does it leave?']])
    expect([await onTop(), await forANewColleague()]).toEqual([[null, 'US'], [orderId]])
    // A line of the app (the date moved) answers nobody: the list and the top of the chat say the same.
    await command(system(), { name: 'test.quietLine', input: {} }, async (tools) => ({ id: await writeQuietLine(tools, { record: { type: 'SalesOrder', id: orderId }, eventKey: 'quiet.promiseSet', eventArgs: {}, by: 'FACTORY' }) }))
    expect([(await waiting()).map((row) => row.recordId), await onTop()]).toEqual([[orderId], [null, 'US']])
    await past(`DELETE FROM "Message" WHERE id = '${question}'`)
    expect(await said()).toEqual(nobody)
  })

  it('the office takes that yes back: the list, the order’s requests, the print and the desk say so, and none counts it as a yes', async () => {
    const read = async () => ({
      list: (await sheetRow())?.news.design,
      request: (await orderList())[0],
      print: ((await as(owner.browser, 'GET', `/production/orders/${orderId}/print-start`)).problems as Json[]).map((problem) => problem.code),
      done: ((await as(owner.browser, 'GET', '/design-desk')).done as Json[]).some((card) => card.orderId === orderId),
    })
    expect(await read()).toMatchObject({ list: 'APPROVED', request: { id: carried.id, reversed: null } })
    const put = (set: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "ApprovalRequest" SET ${set} WHERE id = '${carried.id}'; COMMIT`)
    await put(`"reversedAt" = now(), "reversedById" = '${newId()}', "reverseReason" = 'Made-up: they never saw it'`)
    try {
      const back = await read()
      expect(back).toMatchObject({ list: 'BACK', request: { id: carried.id, status: 'APPROVED', reversed: { reason: 'Made-up: they never saw it' } }, done: false })
      expect(back.print).toContain('DESIGN_NO')
    } finally {
      await put(`"reversedAt" = NULL, "reversedById" = NULL, "reverseReason" = NULL`)
    }
    expect((await read()).print).not.toContain('DESIGN_NO')
  })

  it('a new drawing of one line after the yes: the list, the band and the print say that the yes was for the picture before; the same drawing under another name says nothing', async () => {
    const line = (await one<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq LIMIT 1`, [orderId])).id
    /** Planted: a line's drawing comes in by an upload of the browser, which no test here can make. */
    const drawing = async (originalName: string, body: Buffer) => {
      const file = await storeGeneratedFile(h.files, system(), { companyId: world.companyA, recordType: 'SalesOrderLine', recordId: line, kind: 'PHOTO', originalName, contentType: 'image/png', body })
      await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET category = 'ARTWORK' WHERE id = '${file.id}'; COMMIT`)
    }
    const said = async () => [(await sheetRow())?.news.design, (await orderList())[0]?.pictureBefore, (await as(owner.browser, 'GET', `/production/orders/${orderId}/print-start`)).designBefore]
    h.clock.advance(60_000)
    // What the customer said yes to, put on the line as a file of its own with another name.
    await drawing('Made-up, another name.png', PNG)
    expect(await said()).toEqual(['APPROVED', false, false])
    await drawing('Made-up, another drawing.png', Buffer.concat([PNG, Buffer.from('Made-up')]))
    expect(await said()).toEqual(['BEFORE', true, true])
    // A newer version of that drawing: the order shows it as the current one, and "Ask again" goes out with it alone (an older one is refused).
    const files = await admin<{ id: string; name: string }>(`SELECT id, "originalName" AS name FROM "StoredFile" WHERE "recordId" = $1 AND category = 'ARTWORK' ORDER BY "createdAt" DESC, id`, [line])
    const old = files.find((file) => file.name === 'Made-up, another drawing.png')!.id
    h.clock.advance(60_000)
    await drawing('Made-up, another drawing 2.png', Buffer.concat([PNG, Buffer.from('Made-up, version 2')]))
    const next = (await one<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "recordId" = $1 AND "originalName" = 'Made-up, another drawing 2.png'`, [line])).id
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET "seriesId" = '${old}', "versionNo" = 2 WHERE id = '${next}'; UPDATE "StoredFile" SET "supersededAt" = now() WHERE id = '${old}'; COMMIT`)
    const shown = ((await as(owner.browser, 'GET', `/sales/orders/${orderId}`)).order.lines as { id: string; artwork: { fileId: string; current: boolean }[] }[]).find((one) => one.id === line)!.artwork
    expect([shown.find((file) => file.fileId === old)!.current, shown.find((file) => file.fileId === next)!.current]).toEqual([false, true])
    const ask = (fileIds: string[], status: number) => as(owner.browser, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: orderId, question: 'Made-up: and now?', fileIds, send: false }, status)
    await ask(shown.map((file) => file.fileId), 400)
    const third = (await ask(shown.filter((file) => file.current).map((file) => file.fileId), 201)).request.id as string
    expect((await sheetRow())?.news.design).toBe('WAITS')
    // It waits for the customer: on the order's page, and in what the order waits for. Changed again, it waits for the office alone.
    const onThem = async () => [(await waitsOfOrder()).includes('DESIGN'), ((await as(owner.browser, 'GET', `/sales/orders/${orderId}/production?parts=headline`)).headline.waiting.blockers as { ref: { id: string } | null }[]).some((blocker) => blocker.ref?.id === third)]
    expect(await onThem()).toEqual([true, true])
    h.clock.advance(60_000)
    await drawing('Made-up, a third drawing.png', Buffer.concat([PNG, Buffer.from('Made-up, a third one')]))
    expect((await sheetRow())?.news.design).toBe('BEFORE')
    expect(await onThem()).toEqual([false, false])
  })
})

describe('owr-s1-r5-3 the office doors of a Draft order’s design', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('R5-3 the designer’s desk: the Draft order’s help card sends (its own picture, its language) and its waiting design is a card of the request', async () => {
    // raceKit: the designer is on it (R5-1c's follow) and its artwork waits: the design the office sent for them in R5-1c is the order's picture.
    const designed = (await one<{ id: string }>(`SELECT "pictureFileId" AS id FROM "PortalOrderRequest" WHERE id = $1`, [raceKit])).id
    expect(designed).toEqual(expect.any(String))
    const before = await as(designer.browser, 'GET', '/design-desk')
    expect(before.asked.find((row: Json) => row.id === raceKit)).toMatchObject({ kind: 'REQUEST', send: { pictureFileId: designed } })
    expect((await as(owner.browser, 'GET', `/sales/orders/requests/${raceKit}/band`)).send).toMatchObject({ pictureFileId: designed })
    // The office chooses the request's picture (a file of the request): the send now carries it, in the customer's language.
    const photo = await photoOf('PortalOrderRequest', raceKit, 'Made-up race kit mockup.png')
    const version = (await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [raceKit])).version
    await as(owner.browser, 'POST', `/sales/order-requests/${raceKit}/picture`, { fileId: photo, version })
    const language = (await one<{ language: string }>('SELECT language FROM "Party" WHERE id = $1', [world.p1])).language === 'en' ? 'en' : 'it'
    const send = { pictureFileId: photo, language }
    const desk = await as(designer.browser, 'GET', '/design-desk')
    expect(desk.asked.find((row: Json) => row.id === raceKit)).toMatchObject({ kind: 'REQUEST', send })
    const waiting = (await one<{ id: string }>(`SELECT id FROM "ApprovalRequest" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND status = 'OPEN'`, [raceKit])).id
    expect((desk.approvals as Json[]).filter((card) => card.orderId === raceKit)).toEqual([expect.objectContaining({ record: 'REQUEST', approvalId: waiting, kind: 'ARTWORK', state: 'OPEN', life: 'DRAFT', send, party: expect.objectContaining({ code: expect.any(String) }) })])
    // A confirmed order's card says ORDER; no money anywhere on the desk.
    for (const card of desk.approvals as Json[]) expect(['ORDER', 'REQUEST']).toContain(card.record)
    expect(JSON.stringify(desk)).not.toMatch(/"(price|amount|cost|margin|total)/i)
    expect((await as(owner.browser, 'GET', `/sales/orders/requests/${raceKit}/band`)).send).toEqual(send)
  })
})

describe('owr-s1-r5-4 the portal’s Draft / Sent page: the design that waits for the customer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('R5-4 the Draft order’s read names its waiting design; customer B never reads it; answered, it names none and the yes is on the thread', async () => {
    const open = async () => (await one<{ id: string }>(`SELECT id FROM "ApprovalRequest" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND status = 'OPEN'`, [raceKit])).id
    const design = async () => (await as(buyerA, 'GET', `/portal/order-requests/${raceKit}`)).request.designApproval
    // The same picture under another name (R5-3) is no new one: the design still waits for them.
    const old = await open()
    expect(await design()).toEqual({ requestId: old })
    const badge = async (id: string) => [JSON.stringify((await as(buyerA, 'GET', '/portal/tasks')).items).includes(id), ((await as(buyerA, 'GET', '/portal/home')).counts as { key: string; value: number }[]).find((count) => count.key === 'approvals.to_answer')!.value] as const
    const [task, toAnswer] = await badge(old)
    expect(task).toBe(true)
    // The office chooses another picture while its question is open: nobody says yes to the one before, and the office asks again.
    h.clock.advance(60_000)
    const other = await storeGeneratedFile(h.files, system(), { companyId: world.companyA, recordType: 'PortalOrderRequest', recordId: raceKit, kind: 'PHOTO', originalName: 'Made-up other picture.png', contentType: 'image/png', body: Buffer.concat([PNG, Buffer.from('Made-up other')]) })
    const { version } = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [raceKit])
    await as(owner.browser, 'POST', `/sales/order-requests/${raceKit}/picture`, { fileId: other.id, version })
    expect(await design()).toBeNull()
    // No badge asks for a yes that nobody can give.
    expect(await badge(old)).toEqual([false, toAnswer - 1])
    expect((await as(buyerA, 'GET', `/portal/approvals/${old}`)).may).toMatchObject({ answer: false, held: expect.stringMatching(/changed since|è cambiata/) })
    expect((await as(owner.browser, 'GET', `/sales/orders/requests/${raceKit}/before-work`)).design).toMatchObject({ step: 'BEFORE', approvalId: old })
    // "The customer said yes" at the office: refused under a code of its own, so the page says in the reader's language to ask again.
    await stepUp(h, manager.browser, manager.secret)
    const stale = await one<{ version: number }>('SELECT version FROM "ApprovalRequest" WHERE id = $1', [old])
    const said = await as(manager.browser, 'POST', `/approvals-out/${old}/decide-for-party`, { version: stale.version, decision: 'APPROVED', typedName: 'Made-up buyer on the phone', reason: 'Made-up: their buyer said yes by phone.' }, 409)
    expect(pathsOf(said).at(-1)).toBe('refusal/DESIGN_CHANGED')
    await as(owner.browser, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'PortalOrderRequest', recordId: raceKit, question: 'Made-up: and this one?', fileIds: [other.id], send: false, override: { reason: 'Made-up: the picture was changed', codes: ['REPLACES_WAITING'] } }, 201)
    const waiting = await open()
    expect(waiting).not.toBe(old)
    expect((await as(owner.browser, 'GET', `/sales/orders/requests/${raceKit}/before-work`)).design).toMatchObject({ step: 'CUSTOMER', approvalId: waiting })
    expect(await design()).toEqual({ requestId: waiting })
    await as(buyerB, 'GET', `/portal/order-requests/${raceKit}`, undefined, 404)
    // The office's read of the same draft carries none (its own list is GET /approvals-out).
    expect((await as(owner.browser, 'GET', `/sales/order-requests/${raceKit}/draft`)).request.designApproval).toBeNull()
    // The design window answers it through the portal's ONE answer route.
    const page = await as(buyerA, 'GET', `/portal/approvals/${waiting}`)
    await as(buyerA, 'POST', `/portal/approvals/${waiting}/answer`, { decision: 'APPROVED', typedName: 'Seed Portal Buyer', version: page.request.version })
    expect((await as(buyerA, 'GET', `/portal/order-requests/${raceKit}`)).request.designApproval).toBeNull()
    const message = await one<{ direction: string }>(`SELECT m.direction::text AS direction FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'PortalOrderRequest' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [raceKit])
    expect(message.direction).toBe('INBOUND')
  })
})
