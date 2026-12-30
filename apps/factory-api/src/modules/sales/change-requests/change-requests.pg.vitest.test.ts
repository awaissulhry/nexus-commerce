import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { AUTOMATIC_REASONS } from '@nexus/factory-domain/sales/amendments/reasons' // B-OL-004 (with B-OL-020)
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor, COMMAND_SETTINGS, runCommand } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { today } from '../../insights/today'
import { acceptRequest, officeList, officeRecord, refuseRequest } from './office'
import { closeRequestsInCancel } from './close-on-cancel' // gh-s1-cancel-requests
import { getCutoffs, saveCutoffs } from './settings'
// B-PR-25: the customer's own freeze rule (B-PR-14).
import { createFreezeRule } from '../order-changes/freeze'
// B-SA-047: a design change accepted (the review window's plan; our counter-offer of every kind).
import { counterBrandRequest } from '../../production/brand-requests/answer'
import { applyPlan } from './apply-plan'
// B-SA-048: the ask as the customer's own message; the request's thread points at the order's conversation.
import { readThread } from '../../../platform/threads/threads'
import { askMessageText } from './portal'
// B-SA-046b: the office's impact read of a request (what the customer saw at Send, and the same read now).
import { brandRequestImpact } from '../../production/brand-requests/read'
// B-SA-046c: the planner's "Left as is" closes the work-order change an accepted request left.
import { declineChange } from '../../production/work-order-changes/apply'
// The planner's decision on the harness clock too (core/time.ts): Accept proposed the change on it.
import { useServerClock } from '../../../core/time'
// B-OP-015: the office's own amendment moves the delivery address by the same rule as an accepted request's.
import { applyAmendment, previewAmendment } from '../orders/amend'
import { REACCEPTANCE_ADAPTER } from '../orders/reacceptance'
import { formatMoney } from '@nexus/factory-domain/documents/format'

/**
 * Change and cancel requests from the portal on the local stack (B-W2b-183; SAL-077, SAL-078), the customer through the real
 * app and portal sign-in by code, the office through its functions (the routes' manifest is the live check's): the factory-db
 * seeds up to shipping and the reason lists (SEED-SO-0001 two free lines; SEED-SO-0002 whose BLK line had leather cut on
 * 30 Oct (WO-0001); SEED-SO-0003 in work order WO-0003 with its shipment SH-0002 still a DRAFT), the customer's portal and
 * another customer's switched on; the customer's buyer and viewer, the other customer's buyer; an office person. Every name,
 * number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/change-requests`.
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'change-requests-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const orderOf = (number: string) => one<{ id: string; version: number; status: string }>('SELECT id, version, status::text AS status FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [T, number])
/** The customer's next own number (as the database gives one): a planted copy of an order never takes the copied order's. */
const nextCustomerSeq = async (orderId: string) => (await one<{ seq: number }>('SELECT coalesce(max(o."customerSeq"), 0) + 1 AS seq FROM "SalesOrder" o JOIN "SalesOrder" f ON f.id = $1 WHERE o."tenantId" = f."tenantId" AND o."companyId" = f."companyId" AND o."partyId" = f."partyId"', [orderId])).seq
const linesOf = (orderId: string) => admin<{ id: string; seq: number }>('SELECT id, seq FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [orderId])

const people = { buyer: 'bea.buyer@seed-racing.example', viewer: 'vic.viewer@seed-racing.example', other: 'oli.buyer@brand-alpha.example' }
const browsers = {} as Record<keyof typeof people, Browser>
const partnerIds = {} as Record<keyof typeof people, string>
let officeId: string

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

const office = (permissions: Permission[] = ['orders.view', 'orders.manage', 'home.view', 'sales.settings.manage']) =>
  callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] })
const viewOnly = () => office(['orders.view', 'home.view'])
const thrown = async (work: Promise<unknown>): Promise<Json> => {
  try {
    await work
  } catch (error) {
    return error as Json
  }
  throw new Error('expected a refusal')
}
const outbox = (type: string) => admin<{ id: string; type: string; payload: Json; companyId: string | null }>('SELECT id, type, payload, "companyId" FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id', [T, type])
const TODAY = () => businessDate(h.clock.now())

beforeAll(async () => {
  h = await startHarness('order_changes')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  officeId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    await client.user.create({ data: { id: officeId, email: 'otto.office@seed-a.example', displayName: 'Otto Office', status: 'ACTIVE' }, select: { id: true } })
    // The portal's mail sender (as tenant set-up makes it): a FAKE SES account and company A's NOTIFICATION identity.
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  partnerIds.buyer = await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload', 'partner-approve'])
  partnerIds.viewer = await partnerPerson(people.viewer, P1, ['customer-viewer'])
  partnerIds.other = await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
}, 240_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the rules before the click (SAL-078)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('shows per line what may change or be cancelled, and holds the line whose leather was cut', async () => {
    const so2 = await orderOf('SEED-SO-0002')
    const rules = await ok(browsers.buyer, `/portal/sales-orders/${so2.id}/change-requests/rules`)
    // pp-s s.2 (O3-W1): the order by id, never the office's series (PG-O1 part 2 below).
    expect(rules.order).not.toHaveProperty('number')
    expect(rules.order).toMatchObject({ id: so2.id, status: 'CONFIRMED' })
    expect(rules.change.code).toBe('FREE')
    // A cancel after cutting started is refused for the whole order, with the day of the first cut.
    expect(rules.cancel).toMatchObject({ possible: false, code: 'LEATHER_CUT', day: '2026-10-30', words: { en: 'Not possible: the leather was cut on 30 Oct', it: 'Non possibile: la pelle è stata tagliata il 30 ott' } })
    expect(rules.lines.map((line: Json) => [line.seq, line.change.code, line.cancel.code])).toEqual([
      [10, 'LEATHER_CUT', 'LEATHER_CUT'],
      [20, 'FREE', 'FREE'],
    ])
    expect(rules.lines[0].style).toMatchObject({ code: 'SEED-JKT-02' })
    expect(rules.lines[0].sizes.map((size: Json) => [size.size, size.quantity, size.offered])).toEqual([
      ['50', 1, true],
      ['52', 2, true],
      ['54', 1, true],
    ])
    expect(rules.reasons.map((reason: Json) => reason.code)).toContain('LEAD_TIME')
    expect(rules.addresses.map((address: Json) => address.label)).toEqual([expect.stringContaining('Seed Racing workshop')])
    expect(rules).toMatchObject({ noWithdrawal: null, openRequestId: null })
  })

  it('is the buyer’s only: the viewer cannot ask (403), another customer does not see the order (404)', async () => {
    const so1 = await orderOf('SEED-SO-0001')
    expect((await browsers.viewer.get(`/portal/sales-orders/${so1.id}/change-requests/rules`)).status).toBe(403)
    expect((await browsers.other.get(`/portal/sales-orders/${so1.id}/change-requests/rules`)).status).toBe(404)
    expect((await browsers.other.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME' })).status).toBe(404)
  })

  it('applies the cut-off settings the office saves (whole row of the tenant here)', async () => {
    const settings = await getCutoffs(office(), {})
    expect(settings).toMatchObject({ source: 'TENANT', inForce: { cancelCutoffStatus: null, cancelCutoffDays: null, changeCutoffStatus: null } })
    expect((await thrown(saveCutoffs(viewOnly(), { version: settings.row!.version, cancelCutoffStatus: 'IN_PRODUCTION', cancelCutoffDays: 365, changeCutoffStatus: 'CONFIRMED' }, undefined, h.clock))).code).toBe('forbidden')
    const saved = await saveCutoffs(office(), { version: settings.row!.version, cancelCutoffStatus: 'IN_PRODUCTION', cancelCutoffDays: 365, changeCutoffStatus: 'CONFIRMED' }, undefined, h.clock)
    expect(saved.inForce).toEqual({ cancelCutoffStatus: 'IN_PRODUCTION', cancelCutoffDays: 365, changeCutoffStatus: 'CONFIRMED', cancelFeePct: null })
    const so1 = await orderOf('SEED-SO-0001')
    const rules = await ok(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/rules`)
    expect(rules.change).toMatchObject({ code: 'STATUS', words: { en: 'Not possible from the portal: write to us on the order' } })
    expect(rules.cancel).toMatchObject({ code: 'DAYS', words: { en: expect.stringContaining('Not possible within 365 days of the delivery date') } })
    // At the click too, in words (409, the rule's code in the path).
    const refused = await browsers.buyer.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME' })
    expect(refused.status).toBe(409)
    expect(refused.body.error.issues[0].path).toBe('body/DAYS')
    // Back to no rule for the flows below.
    expect((await thrown(saveCutoffs(office(), { version: saved.row!.version - 1, cancelCutoffStatus: null, cancelCutoffDays: null, changeCutoffStatus: null }, undefined, h.clock))).code).toBe('conflict')
    await saveCutoffs(office(), { version: saved.row!.version, cancelCutoffStatus: null, cancelCutoffDays: null, changeCutoffStatus: null }, undefined, h.clock)
  })
})

describe('a change asked, seen in Approvals and accepted as an amendment (SAL-077)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('refuses in words what the rules hold, a size the style does not make, a second open request', async () => {
    const so2 = await orderOf('SEED-SO-0002')
    const [blk] = await linesOf(so2.id)
    const held = await browsers.buyer.post(`/portal/sales-orders/${so2.id}/change-requests`, { kind: 'CHANGE', cells: [{ lineId: blk!.id, size: '52', quantity: 3 }] })
    expect(held.status).toBe(409)
    expect(held.body.error.issues).toMatchObject([{ path: 'body/cells/0/LEATHER_CUT', message: 'Not possible: the leather was cut on 30 Oct.' }])
    const so1 = await orderOf('SEED-SO-0001')
    const [line10] = await linesOf(so1.id)
    const size = await browsers.buyer.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CHANGE', cells: [{ lineId: line10!.id, size: '56', quantity: 1 }] })
    expect(size.status).toBe(400)
    expect(size.body.error.issues[0].path).toBe('body/cells/0/size')
    const mixed = await browsers.buyer.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CHANGE', reasonCode: 'LEAD_TIME', cells: [] })
    expect(mixed.status).toBe(400)
  })

  it('takes the change, shows it to both customer roles and in the office’s Approvals, then the amendment applies it', async () => {
    const so1 = await orderOf('SEED-SO-0001')
    const [blk, red] = await linesOf(so1.id)
    // B-W2b-F13b (wave 23): the customer asks to deliver to an address its admin added, which waits for our check.
    const address = { id: newId() }
    await admin(
      `INSERT INTO "PartyAddress" (id, "tenantId", "partyId", kinds, name, line1, "postalCode", city, province, country, "approvalStatus", "requestedAt", "requestedByUserId", "createdAt", "updatedAt", "createdById")
       VALUES ($1, $2, $3, '{SHIP_TO}', 'Seed waiting dock', 'Via Esempio 7', '40100', 'Bologna', 'BO', 'IT', 'WAITING', now() - interval '1 day', $4, now() - interval '1 day', now() - interval '1 day', $4)`,
      [address.id, T, P1, partnerIds.buyer],
    )
    expect((await ok(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/rules`)).addresses.map((row: Json) => row.id)).toContain(address.id)
    const wanted = addDays(TODAY(), 50)
    const asked = await browsers.buyer.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CHANGE', cells: [{ lineId: blk!.id, size: '52', quantity: 6 }, { lineId: red!.id, size: '54', quantity: 0 }], requestedDate: wanted, shipToAddressId: address.id, note: 'Our season starts earlier.' }, { headers: { 'idempotency-key': 'change-request-so1-1' } })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const request = asked.body.request
    // pp-s s.2 (O3-W1): the customer's request names its order by id, never the office's series.
    expect(request).not.toHaveProperty('orderNumber')
    expect(request).toMatchObject({ kind: 'CHANGE', status: 'OPEN', words: { en: 'Waiting for our answer' }, orderId: so1.id, requestedDate: wanted, mine: true, wholeOrder: false, note: 'Our season starts earlier.' })
    expect(request.cells.map((cell: Json) => [cell.seq, cell.size, cell.before, cell.asked])).toEqual([
      [10, '52', 4, 6],
      [20, '54', 1, 0],
    ])
    // A repeated key answers the same; a second request while one waits is refused.
    const again = await browsers.buyer.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CHANGE', cells: [{ lineId: blk!.id, size: '52', quantity: 6 }, { lineId: red!.id, size: '54', quantity: 0 }], requestedDate: wanted, shipToAddressId: address.id, note: 'Our season starts earlier.' }, { headers: { 'idempotency-key': 'change-request-so1-1' } })
    expect(again.body.request.id).toBe(request.id)
    const second = await browsers.buyer.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME' })
    expect(second.status).toBe(409)
    expect(second.body.error.issues[0].path).toBe('body/OPEN_REQUEST')
    expect((await ok(browsers.viewer, `/portal/sales-orders/${so1.id}/change-requests`)).items.map((row: Json) => [row.id, row.mine])).toEqual([[request.id, false]])
    expect((await outbox('order_change_request.asked')).map((row) => row.payload)).toEqual([{ requestId: request.id, orderId: so1.id, partyId: P1, kind: 'CHANGE', lines: 2, wholeOrder: false }])
    // The order's timeline: an audit row on the order.
    expect((await admin('SELECT action FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2', ['SalesOrder', so1.id])).map((row) => row.action)).toContain('orders.changeRequestAsked')

    // Home › Approvals: the office person who manages the customer's orders; not one who only reads them.
    const approvals = await today(office(), { kind: 'ORDER_CHANGE_REQUEST', limit: 50 })
    expect(approvals.items.map((item: Json) => [item.record.label, item.category, item.decide])).toEqual([['SEED-SO-0001', 'APPROVAL', 'OPEN']])
    expect(JSON.stringify(approvals.items[0])).toContain('asks to change 2 sizes of order SEED-SO-0001.')
    expect((await today(viewOnly(), { kind: 'ORDER_CHANGE_REQUEST', limit: 50 })).items).toEqual([])

    const list = await officeList(office(), { status: 'OPEN', limit: 50, offset: 0 }, h.clock.now())
    expect(list.counts).toMatchObject({ OPEN: 1 })
    expect(list.items[0]).toMatchObject({ id: request.id, askedBy: 'bea.buyer', mayAnswer: true, party: { id: P1 } })
    const record = await officeRecord(office(), request.id, h.clock.now())
    expect(record.preview).toMatchObject({ ok: true, problems: [], cancel: null })
    // owr-s3-asks D3: the preview says what Accept does — the buyer who asked sees prices, so its ask is the yes (was true).
    expect(record.preview!.amendment!.reacceptanceNeeded).toBe(false)
    expect(record.preview!.amendment!.lines.map((line: Json) => [line.seq, line.piecesBefore, line.piecesAfter])).toEqual([
      [10, 8, 10],
      [20, 4, 3],
    ])
    expect((await officeRecord(viewOnly(), request.id, h.clock.now())).preview).toBeNull()

    // Accept: a stale version is refused; then the amendment, the new date and address, the request ACCEPTED naming it.
    expect((await thrown(acceptRequest(office(), request.id, { version: 2 }, undefined, h.clock))).code).toBe('conflict')
    expect((await thrown(acceptRequest(viewOnly(), request.id, { version: 1 }, undefined, h.clock))).code).toBe('forbidden')
    // The new address stands in the window in full; a yes that did not read it as it is approves nothing and changes nothing.
    const [shown] = (await officeRecord(office(), request.id, h.clock.now())).request.newAddresses
    expect(shown).toEqual({ id: address.id, version: 1, words: 'Seed waiting dock, Via Esempio 7, 40100 Bologna BO, IT' })
    const unread = await thrown(acceptRequest(office(), request.id, { version: 1 }, undefined, h.clock))
    expect(unread.issues).toMatchObject([{ path: `address/${address.id}/1`, message: shown!.words }])
    expect(await one('SELECT "approvalStatus"::text AS approval FROM "PartyAddress" WHERE id = $1', [address.id])).toEqual({ approval: 'WAITING' })
    const accepted = await acceptRequest(office(), request.id, { version: 1, addressesRead: [{ id: address.id, version: 1 }], answer: 'Done: the new date holds.' }, undefined, h.clock)
    expect(accepted.request).toMatchObject({ status: 'ACCEPTED', answer: 'Done: the new date holds.', answeredBy: 'Otto Office', amendment: { revision: 1 }, mayAnswer: false })
    const order = await one('SELECT "requestedDate"::text AS requested, "reapprovalNeededAt" IS NOT NULL AS reaccept, "shipTo"->>\'name\' AS ship FROM "SalesOrder" WHERE id = $1', [so1.id])
    // owr-s3-asks (D3; was true): the buyer who asked sees prices, so the ask is the yes to the higher total; nobody is asked again.
    expect(order).toEqual({ requested: wanted, reaccept: false, ship: 'Seed waiting dock' })
    expect(await admin(`SELECT r.id FROM "ApprovalRequest" r JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE a."orderId" = $1 AND r.kind = 'REVISED_ORDER'`, [so1.id])).toEqual([])
    expect((await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.changeRequestAccepted' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [so1.id])).after).toMatchObject({ customerYes: { how: 'ASKED', personId: partnerIds.buyer } })
    // B-W2b-F13b: accepting the request approved the waiting address in the same command (by the office person).
    expect(await one('SELECT "approvalStatus"::text AS approval, "decidedById" IS NOT NULL AS decided FROM "PartyAddress" WHERE id = $1', [address.id])).toEqual({ approval: 'APPROVED', decided: true })
    expect(await admin('SELECT l.seq, s.size, s.quantity FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 ORDER BY l.seq, s.size', [so1.id])).toEqual([
      { seq: 10, size: '50', quantity: 2 },
      { seq: 10, size: '52', quantity: 6 },
      { seq: 10, size: '54', quantity: 2 },
      { seq: 20, size: '50', quantity: 1 },
      { seq: 20, size: '52', quantity: 2 },
    ])
    expect((await today(office(), { kind: 'ORDER_CHANGE_REQUEST', limit: 50 })).items).toEqual([])
    // ── B-PR-12 (schema wave 2/5): a production ask (HOLD; its own words and people come with B-PR-24 and B-PR-27b) never shows
    // as a change request on Home › Approvals. Planted with the triggers off, then taken away again.
    const ask = newId()
    const planted = async (sql: string, values: unknown[]) => {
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
    await planted(
      `INSERT INTO "OrderChangeRequest" SELECT * FROM jsonb_populate_record(NULL::"OrderChangeRequest", (SELECT to_jsonb(r) || $1::jsonb FROM "OrderChangeRequest" r WHERE r.id = $2::uuid))`,
      [JSON.stringify({ id: ask, kind: 'HOLD', status: 'OPEN', answer: null, answeredAt: null, answeredById: null, amendmentId: null, /* B-SA-048: the copied ask's own message is its own */ askMessageId: null, version: 1 }), request.id],
    )
    expect((await today(office(), { kind: 'ORDER_CHANGE_REQUEST', limit: 50 })).items).toEqual([])
    await planted('DELETE FROM "OrderChangeRequest" WHERE id = $1', [ask])
    // ── end B-PR-12
    expect((await thrown(acceptRequest(office(), request.id, { version: 2 }, undefined, h.clock))).issues[0].path).toBe('request/ACCEPTED')

    // The customer reads the answer (never who answered) and is told by e-mail.
    const seen = (await ok(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests`)).items[0]
    expect(seen).toMatchObject({ status: 'ACCEPTED', words: { en: 'Accepted' }, answer: 'Done: the new date holds.' })
    expect('answeredBy' in seen).toBe(false)
    const [event] = await outbox('order_change_request.answered')
    expect(event!.payload).toMatchObject({ answer: 'ACCEPTED', orderCancelled: false, kind: 'CHANGE' })
    const made = await partnerFanOut(callerFor(h.database, systemContext(T, `test-${newId()}`)), { eventId: event!.id, type: event!.type, tenantId: T, companyId: event!.companyId, siteId: null, payload: event!.payload } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    expect(made).toBe(2)
    expect((await admin('SELECT "userId", "messageKey" FROM "Notification" WHERE "partyId" = $1 ORDER BY "userId"', [P1])).map((row) => row.messageKey)).toEqual(['portal.order.change_accepted', 'portal.order.change_accepted'])
    expect(h.ses.mails.filter((mail) => mail.templateKey === 'portal.notification' && mail.to[0] === people.buyer)).toHaveLength(1)
    expect(h.ses.mails.filter((mail) => mail.templateKey === 'portal.notification' && mail.to[0] === people.other)).toHaveLength(0)
  })
})

describe('a cancel asked, withdrawn, refused (SAL-078)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('lets the buyer withdraw it while it waits; the office can no longer answer it', async () => {
    const so3 = await orderOf('SEED-SO-0003')
    const asked = await browsers.buyer.post(`/portal/sales-orders/${so3.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'OTHER' })
    expect(asked.status).toBe(400)
    expect(asked.body.error.issues[0]).toEqual({ path: 'body/note', message: 'Say why in a few words.', words: { en: 'Say why in a few words.', it: 'Scrivete perché, in poche parole.' } })
    const made = await browsers.buyer.post(`/portal/sales-orders/${so3.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'OTHER', note: 'The event was called off.' })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body.request).toMatchObject({ kind: 'CANCEL', wholeOrder: true, reasonCode: 'OTHER', cells: [] })
    const id = made.body.request.id
    expect((await browsers.viewer.post(`/portal/sales-orders/${so3.id}/change-requests/${id}/withdraw`, { version: 1 })).status).toBe(403)
    const withdrawn = await browsers.buyer.post(`/portal/sales-orders/${so3.id}/change-requests/${id}/withdraw`, { version: 1 })
    expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200)
    expect(withdrawn.body.request).toMatchObject({ status: 'WITHDRAWN', words: { en: 'Withdrawn' } })
    expect((await thrown(refuseRequest(office(), id, { version: 2, answer: 'No.' }, undefined, h.clock))).issues[0].path).toBe('request/WITHDRAWN')
  })

  it('stops a whole-order cancel the order’s own cancel refuses (a shipment drafted), and refuses it with words', async () => {
    const so3 = await orderOf('SEED-SO-0003')
    const made = await browsers.buyer.post(`/portal/sales-orders/${so3.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME' })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const id = made.body.request.id
    const record = await officeRecord(office(), id, h.clock.now())
    expect(record.preview!.ok).toBe(false)
    expect(record.preview!.cancel!.cancellable).toBe(false)
    const blocked = await thrown(acceptRequest(office(), id, { version: 1 }, undefined, h.clock))
    expect(blocked.code).toBe('invalid_state')
    // Nothing moved: the order and the request as they were.
    expect((await orderOf('SEED-SO-0003')).status).toBe('CONFIRMED')
    expect((await thrown(refuseRequest(office(), id, { version: 1, answer: '  ' }, undefined, h.clock))).code).toBe('validation_failed')
    const refused = await refuseRequest(office(), id, { version: 1, answer: 'The goods are packed for you already.' }, undefined, h.clock)
    expect(refused.request).toMatchObject({ status: 'REFUSED', answer: 'The goods are packed for you already.' })
    const seen = (await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests`)).items
    expect(seen.map((row: Json) => row.status)).toEqual(['REFUSED', 'WITHDRAWN'])
  })

  // gh-s1-cancel-requests (glitch hunt 12-07, F8): the cancel answers the customer's requests that still wait — REFUSED with its words
  // (the order's language), in its own command; the request whose accept cancels the order is kept for that accept.
  it('the cancel’s close step refuses the requests that still wait, with its words, and keeps the one being accepted', async () => {
    const so3 = await orderOf('SEED-SO-0003')
    const source = await one<{ id: string }>(`SELECT id FROM "OrderChangeRequest" WHERE "orderId" = $1 AND status = 'REFUSED' ORDER BY "createdAt" DESC LIMIT 1`, [so3.id])
    const waiting = newId()
    const accepting = newId()
    for (const id of [waiting, accepting]) {
      await admin(`CREATE TEMP TABLE IF NOT EXISTS gh_s1_copy AS SELECT * FROM "OrderChangeRequest" WITH NO DATA`)
      await admin(`DELETE FROM gh_s1_copy`)
      await admin(`INSERT INTO gh_s1_copy SELECT * FROM "OrderChangeRequest" WHERE id = $1`, [source.id])
      // The copy holds none of the row's one-to-one links (its ask message, amendment, counter-offer, sample round are unique).
      await admin(`UPDATE gh_s1_copy SET id = $1, status = 'OPEN', answer = NULL, "answeredAt" = NULL, "answeredById" = NULL, version = 1, "askMessageId" = NULL, "amendmentId" = NULL, "counterApprovalId" = NULL, "sampleRoundId" = NULL`, [id])
      await admin(`INSERT INTO "OrderChangeRequest" SELECT * FROM gh_s1_copy`)
    }
    try {
    // The world's own clock, as every command of this file (an answer is never older than its request: the database checks it).
    const closed = await runCommand(office(), { name: 'test.closeRequestsInCancel', input: { orderId: so3.id } }, async (tools) => {
      const order = (await tools.tx.salesOrder.findUnique({ where: { id: so3.id }, select: { id: true, companyId: true, partyId: true, language: true } }))!
      return closeRequestsInCancel(tools, order, { keep: accepting })
    }, { ...COMMAND_SETTINGS, clock: h.clock })
    expect(closed.result).toContain(waiting)
    expect(closed.result).not.toContain(accepting)
    const rows = await admin<{ id: string; status: string; answer: string | null; by: string | null }>(`SELECT id, status::text AS status, answer, "answeredById" AS by FROM "OrderChangeRequest" WHERE id = ANY($1::uuid[]) ORDER BY id`, [[waiting, accepting]])
    expect(rows.find((row) => row.id === waiting)).toMatchObject({ status: 'REFUSED', answer: expect.stringMatching(/^(The order was cancelled|L’ordine è stato annullato)\.$/), by: expect.any(String) })
    expect(rows.find((row) => row.id === accepting)).toMatchObject({ status: 'OPEN', answer: null })
    const audit = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'OrderChangeRequest' AND "recordId" = $1 AND action = 'orders.refuseChangeRequest'`, [waiting])
    expect(audit.after).toMatchObject({ status: 'REFUSED', byCancel: true })
    } finally {
      // Leaves the order as the later tests expect it (no request of ours still waits), pass or fail.
      await admin(`UPDATE "OrderChangeRequest" SET status = 'WITHDRAWN', "withdrawnAt" = "createdAt" WHERE id = ANY($1::uuid[]) AND status = 'OPEN'`, [[waiting, accepting]])
    }
  })

  it('accepts a cancel of one free line by closing it short with the reason asked; the line stays, nothing more of it is made', async () => {
    const so1 = await orderOf('SEED-SO-0001')
    const [, red] = await linesOf(so1.id)
    const made = await browsers.buyer.post(`/portal/sales-orders/${so1.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'PRICE', lineIds: [red!.id] })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body.request.cells).toEqual([expect.objectContaining({ seq: 20, size: null, before: 3, asked: 0 })])
    const record = await officeRecord(office(), made.body.request.id, h.clock.now())
    expect(record.preview).toMatchObject({ ok: true, amendment: null, cancel: null, closes: [{ lineId: red!.id, seq: 20, closedShortQuantity: 3 }] })
    const accepted = await acceptRequest(office(), made.body.request.id, { version: 1 }, undefined, h.clock)
    expect(accepted).toMatchObject({ orderCancelled: false, request: { status: 'ACCEPTED', amendment: null } })
    expect(await admin('SELECT seq, "closedShortQuantity" AS closed, "closedShortReasonCode" AS code FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [so1.id])).toEqual([
      { seq: 10, closed: null, code: null },
      { seq: 20, closed: 3, code: 'PRICE' },
    ])
    // A closed line is not asked to be cancelled again.
    const rules = await ok(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/rules`)
    expect(rules.lines[1].cancel.code).toBe('CLOSED_SHORT')
  })
})

describe('the cancel fee (B-W2b-F14, SalesSettings.cancelFeePct): shown, never charged', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const feeOf = (net: number, pct: number) => Math.round((net * pct) / 100)
  const netOf = async (orderId: string) => new Map((await admin<{ id: string; net: number }>('SELECT id, "netAmount" AS net FROM "SalesOrderLine" WHERE "orderId" = $1', [orderId])).map((row) => [row.id, row.net]))

  it('refuses a fee out of range in words; saves 15 %; the cancel pop-up shows the fee per line and for the whole order before the click', async () => {
    const settings = await getCutoffs(office(), {})
    expect(settings).toMatchObject({ inForce: { cancelFeePct: null }, cancelFeeWords: { en: 'Free to cancel' } })
    const base = { version: settings.row!.version, cancelCutoffStatus: null, cancelCutoffDays: null, changeCutoffStatus: null }
    for (const wrong of ['120', '-1', '12.34567', 'fifteen']) {
      const refusal = await thrown(saveCutoffs(office(), { ...base, cancelFeePct: wrong }, undefined, h.clock))
      expect(refusal).toMatchObject({ code: 'validation_failed', message: 'A percentage from 0 to 100, at most 4 decimals, or none (free).', issues: [{ path: 'body/cancelFeePct' }] })
    }
    // Leaving it out changes nothing; naming it saves it.
    const unchanged = await saveCutoffs(office(), base, undefined, h.clock)
    expect(unchanged.inForce.cancelFeePct).toBeNull()
    const saved = await saveCutoffs(office(), { ...base, version: unchanged.row!.version, cancelFeePct: '15' }, undefined, h.clock)
    expect(saved).toMatchObject({ inForce: { cancelFeePct: '15' }, row: { cutoffs: { cancelFeePct: '15' } }, cancelFeeWords: { en: "Fee 15% of the cancelled lines' value", it: 'Penale del 15% sul valore delle righe annullate' } })
    expect((await outbox('sales_settings.changed')).at(-1)!.payload).toMatchObject({ fields: ['cancelFeePct'] })

    const so2 = await orderOf('SEED-SO-0002')
    const net = await netOf(so2.id)
    const rules = await ok(browsers.buyer, `/portal/sales-orders/${so2.id}/change-requests/rules`)
    expect(rules.cancelFee).toMatchObject({ pct: '15', words: { en: "Fee 15% of the cancelled lines' value" }, currency: 'EUR' })
    expect(rules.lines.map((line: Json) => [line.seq, line.cancelFee])).toEqual(rules.lines.map((line: Json) => [line.seq, feeOf(net.get(line.lineId)!, 15)]))
    expect(rules.cancelFee.wholeOrderFee).toBe([...net.values()].reduce((total, value) => total + feeOf(value, 15), 0))
    expect(rules.lines.some((line: Json) => line.cancelFee > 0)).toBe(true)
  })

  it('a waiting cancel shows the fee per line (the amounts only with the price grain); the office’s answer shows it and keeps it on the audit rows', async () => {
    const so2 = await orderOf('SEED-SO-0002')
    const [, free] = await linesOf(so2.id)
    const net = (await netOf(so2.id)).get(free!.id)!
    const made = await browsers.buyer.post(`/portal/sales-orders/${so2.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'PRICE', lineIds: [free!.id] })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const fee = { pct: '15', currency: 'EUR', lines: [{ lineId: free!.id, seq: 20, fee: feeOf(net, 15) }], totalFee: feeOf(net, 15) }
    expect(made.body.request.cancelFee).toMatchObject(fee)
    // B-PR-25 (fix-pr-4): a reader without prices (the viewer) reads the request but no fee at all — neither the amounts nor the percent.
    const seen = (await ok(browsers.viewer, `/portal/sales-orders/${so2.id}/change-requests`)).items[0]
    expect(seen).toMatchObject({ id: made.body.request.id, kind: 'CANCEL' })
    expect(seen.cancelFee).toBeNull()
    const record = await officeRecord(office(), made.body.request.id, h.clock.now())
    expect(record.request.cancelFee).toMatchObject(fee)
    const accepted = await acceptRequest(office(), made.body.request.id, { version: 1 }, undefined, h.clock)
    expect(accepted).toMatchObject({ orderCancelled: false, request: { status: 'ACCEPTED', cancelFee: null }, cancelFee: fee })
    const audit = await one(`SELECT after FROM "AuditLog" WHERE action = 'orders.acceptChangeRequest' AND "recordId" = $1`, [made.body.request.id])
    expect(audit.after.cancelFee).toEqual({ pct: { $money: 'price', value: '15' }, currency: 'EUR', lines: [{ lineId: free!.id, seq: 20, fee: { $money: 'price', value: feeOf(net, 15) } }], totalFee: { $money: 'price', value: feeOf(net, 15) } })
    // No money moved: no invoice, no credit note for the order.
    expect(await admin('SELECT count(*)::int AS n FROM "Invoice" WHERE "salesOrderId" = $1', [so2.id])).toEqual([{ n: 0 }])
    // A change carries no fee.
    expect((await ok(browsers.buyer, `/portal/sales-orders/${so2.id}/change-requests`)).items.every((row: Json) => row.cancelFee === null)).toBe(true)
  })
})

// ── B-PR-23 (production plan, schema wave 4/5): a production ask is read in words everywhere and answered only in Approvals ────
describe('B-PR-23: a production ask ("Urgent – asked") on the order is read in words, never answered by Sales', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the customer and the office read it; Sales neither accepts nor refuses it; the order page does not withdraw it; it holds no change or cancel', async () => {
    const so3 = await orderOf('SEED-SO-0003')
    const rush = newId()
    const at = h.clock.now()
    const needBy = addDays(TODAY(), 14)
    // Asked in the customer's own scope, as the portal's ask writes it (the portal route takes RUSH from B-PR-25 on).
    await h.database.withScope({ audience: 'partner', tenantId: T, actorId: partnerIds.buyer, partyId: P1 }, (client) =>
      client.orderChangeRequest.create({ data: { id: rush, companyId: companyA, partyId: P1, orderId: so3.id, kind: 'RUSH', reason: 'Our season opens early.', requestedDate: new Date(`${needBy}T00:00:00.000Z`), createdAt: at, updatedAt: at, createdById: partnerIds.buyer }, select: { id: true } }),
    )
    // The customer reads it in words (both roles), with its need-by date; no size, no fee.
    for (const browser of [browsers.buyer, browsers.viewer]) {
      const seen = (await ok(browser, `/portal/sales-orders/${so3.id}/change-requests`)).items.find((row: Json) => row.id === rush)
      expect(seen).toMatchObject({ kind: 'RUSH', kindWords: { en: 'Urgent – asked', it: 'Urgente – richiesto' }, status: 'OPEN', words: { en: 'Waiting for our answer' }, cells: [], wholeOrder: false, requestedDate: needBy, cancelFee: null })
    }
    // The office reads it in its list and record, but answers it in Home › Approvals, not here.
    const list = await officeList(office(), { status: 'OPEN', orderId: so3.id, limit: 50, offset: 0 }, h.clock.now())
    expect(list.items.find((row) => row.id === rush)).toMatchObject({ kind: 'RUSH', kindWords: { en: 'Urgent – asked' }, mayAnswer: false, party: { id: P1 } })
    expect(list.counts).toMatchObject({ OPEN: 1, COUNTERED: 0 })
    expect((await officeRecord(office(), rush, h.clock.now())).preview).toBeNull()
    expect((await thrown(acceptRequest(office(), rush, { version: 1 }, undefined, h.clock))).issues[0].path).toBe('request/PRODUCTION_ASK')
    expect((await thrown(refuseRequest(office(), rush, { version: 1, answer: 'No.' }, undefined, h.clock))).issues[0].path).toBe('request/PRODUCTION_ASK')
    expect((await admin('SELECT status::text AS status FROM "OrderChangeRequest" WHERE id = $1', [rush]))[0]).toEqual({ status: 'OPEN' })
    // It holds no change or cancel of the order: the rules show none waiting, and a cancel is asked beside it…
    expect((await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/rules`)).openRequestId).toBeNull()
    const cancel = await browsers.buyer.post(`/portal/sales-orders/${so3.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME' })
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(201)
    // … and one change or cancel still waits at a time, as before.
    expect((await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/rules`)).openRequestId).toBe(cancel.body.request.id)
    const second = await browsers.buyer.post(`/portal/sales-orders/${so3.id}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME' })
    expect(second.status).toBe(409)
    expect(second.body.error.issues[0].path).toBe('body/OPEN_REQUEST')
    // A production ask is not Sales' row on Home › Approvals (B-PR-26: it goes to the people who answer it, production.brand.manage).
    expect((await today(office(), { kind: 'ORDER_CHANGE_REQUEST', limit: 50 })).items.map((item: Json) => item.record.id ?? item.id)).not.toContain(rush)
    // B-PR-25: a production ask is withdrawn from the order page too while it waits (B-PR-23 sent it to the thread until then).
    const withdraw = await browsers.buyer.post(`/portal/sales-orders/${so3.id}/change-requests/${rush}/withdraw`, { version: 1 })
    expect(withdraw.status, JSON.stringify(withdraw.body)).toBe(200)
    expect(withdraw.body.request).toMatchObject({ id: rush, kind: 'RUSH', status: 'WITHDRAWN' })
    expect((await outbox('order_change_request.withdrawn')).map((row) => row.payload).find((payload) => payload.requestId === rush)).toEqual({ requestId: rush, orderId: so3.id, partyId: P1, kind: 'RUSH' })
  })
})

// ── B-PR-25 (production plan §3 "Brand asks, we decide", "Money"; lead picks L4, L18; review fixes R-09, R-14, R-50; wall test
// PW-P06; the Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand. But we, as the
// production unit, should be able to see it all. And manage it all as well."): the customer asks the kinds its limits open,
// reads the impact before Send (kept on the request at Send), and the Production role reads no fee. ─────────────────────────
describe('B-PR-25: the asks its limits open, the impact before Send, kept at Send; no fee for the Production role', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const PRODUCTION = 'pia.production@seed-racing.example'
  let production: Browser
  /** Every number anywhere in a value (the impact holds none: never an amount, never a load). */
  const numbersIn = (value: unknown): unknown[] => (typeof value === 'number' ? [value] : Array.isArray(value) ? value.flatMap(numbersIn) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbersIn) : [])
  const post = (browser: Browser, url: string, body: unknown) => browser.post(url, body, { headers: { 'idempotency-key': `pr3e-${newId()}` } })
  const replica = async (sql: string, values: unknown[]) => {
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

  beforeAll(async () => {
    await partnerPerson(PRODUCTION, P1, ['customer-production', 'partner-approve'])
    production = await signedIn(PRODUCTION)
  }, 120_000)

  it('RUSH is refused while the urgency switch is off, in neutral words; the list of asks never opens it (R-50); the switch does', async () => {
    const so3 = await orderOf('SEED-SO-0003')
    const closed = await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/rules`)
    expect(closed.asks.map((ask: Json) => [ask.kind, ask.open, ask.verdict.code])).toEqual([
      ['RUSH', false, 'NOT_OPEN'],
      ['HOLD', false, 'NOT_OPEN'],
      ['RESUME', false, 'NOT_OPEN'],
      ['SPLIT_SHIPMENT', false, 'NOT_OPEN'],
      ['SAMPLE_ROUND', false, 'NOT_OPEN'],
    ])
    const words = { en: "This ask is not open for your orders. Write to us in the order's thread.", it: "Questa richiesta non è disponibile per i vostri ordini. Scriveteci nella conversazione dell'ordine." }
    expect(closed.asks[0].verdict.words).toEqual(words)
    const refused = await post(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests`, { kind: 'RUSH', note: 'Our season opens early.' })
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(refused.body.error.issues).toMatchObject([{ path: 'body/NOT_OPEN', message: words.en /* its own two sentences: one period, never "thread.." */ }])
    // The asks the limits list are open; RUSH still is not (it follows the urgency switch only).
    await admin(`UPDATE "PortalSettings" SET "productionAskKinds" = '{HOLD,RESUME,SPLIT_SHIPMENT,SAMPLE_ROUND}', version = version + 1 WHERE id = $1`, [P1])
    const listed = await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/rules`)
    expect(listed.asks.map((ask: Json) => [ask.kind, ask.open])).toEqual([['RUSH', false], ['HOLD', true], ['RESUME', true], ['SPLIT_SHIPMENT', true], ['SAMPLE_ROUND', true]])
    expect((await post(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/impact`, { kind: 'RUSH' })).status).toBe(409)
    await admin(`UPDATE "PortalSettings" SET "productionUrgencyOn" = true, version = version + 1 WHERE id = $1`, [P1])
    const open = await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/rules`)
    expect(open.asks.map((ask: Json) => [ask.kind, ask.open])).toEqual([['RUSH', true], ['HOLD', true], ['RESUME', true], ['SPLIT_SHIPMENT', true], ['SAMPLE_ROUND', true]])
    // What each kind's own state says: a resume needs a pause; ship what is ready needs an order that ships complete.
    expect(Object.fromEntries(open.asks.map((ask: Json) => [ask.kind, ask.verdict.code]))).toMatchObject({ RUSH: 'FREE', HOLD: 'FREE', RESUME: 'NOT_PAUSED', SAMPLE_ROUND: 'FREE' })
    // Every line says whether it ships first and takes each kind of sample round; every size what its freeze says.
    for (const line of open.lines as Json[]) {
      expect(line.samples.map((entry: Json) => entry.sampleKind)).toEqual(['PRE_PRODUCTION', 'SIZE_SET', 'TOP_OF_PRODUCTION', 'BRAND'])
      for (const entry of line.frozen as Json[]) {
        expect(line.sizes.map((size: Json) => size.size)).toContain(entry.size)
        expect(['OPEN', 'CHANGE_REQUEST', 'BLOCKED']).toContain(entry.freeze.state)
      }
    }
    expect(open.frozen).toMatchObject({ deliveryDate: { state: expect.any(String) }, shipTo: { state: expect.any(String) } })
  })

  it('the impact before Send (PW-P06): the customer’s own freeze rule, priced yes or no, a date only; kept at Send as shown; one per kind', async () => {
    const so3 = await orderOf('SEED-SO-0003')
    // The seeds' WO-0003 makes SEED-SO-0003 and is released: the order's date is past RELEASED.
    expect((await one<{ released: boolean }>(`SELECT bool_or(w."releasedAt" IS NOT NULL) AS released FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND w.status <> 'CANCELLED' AND w.kind <> 'REPAIR'`, [so3.id])).released).toBe(true)
    // The customer's own rule (B-PR-14): its delivery date frozen from release as a priced change request.
    await createFreezeRule(office(), { companyId: companyA, partyId: P1, field: 'DELIVERY_DATE', frozenFrom: 'RELEASED', action: 'CHANGE_REQUEST', note: 'Made-up: our own rule for this customer.' })
    // A promise well ahead, so a need-by date can be earlier (planted: the promise route is planning's).
    const promise = addDays(TODAY(), 90)
    await replica('UPDATE "SalesOrder" SET "promiseDate" = $2::date WHERE id = $1', [so3.id, promise])
    const needBy = addDays(TODAY(), 30)
    const asked = { kind: 'RUSH', requestedDate: needBy, note: 'Our season opens early.' }
    const read = await post(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/impact`, asked)
    expect(read.status, JSON.stringify(read.body)).toBe(200)
    const impact = read.body.impact
    expect(impact).toMatchObject({ kind: 'RUSH', blocked: false, priced: false, pricedWords: null, notes: [{ en: 'We look at the date again and confirm it to you' }] })
    expect(impact.frozen).toEqual([{ field: 'DELIVERY_DATE', lineId: null, line: null, size: null, state: 'CHANGE_REQUEST', words: expect.objectContaining({ en: expect.any(String), it: expect.any(String) }) }])
    // The wall: a date only (its three facts and their words), nothing of planning's load; no number anywhere; no cancel fee.
    expect(Object.keys(impact.earliest).sort()).toEqual(['date', 'meetsWanted', 'partial', 'words'])
    expect(numbersIn(impact)).toEqual([])
    expect('cancelFee' in read.body).toBe(false)
    expect(JSON.stringify(read.body)).not.toMatch(/\bminutes\b|\blanes?\b|\bload\b|capacity|workOrder|\bWO-|oli\.buyer|Brand Alpha/i)

    // Sent: the impact kept as shown (never an amount: the database checks it), the order's event names the kind.
    const sent = await post(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests`, asked)
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    expect(sent.body.request).toMatchObject({ kind: 'RUSH', kindWords: { en: 'Urgent – asked' }, status: 'OPEN', requestedDate: needBy, note: 'Our season opens early.', cells: [], sampleKind: null })
    expect(sent.body.request.impact).toMatchObject({ kind: 'RUSH', frozen: impact.frozen, priced: false, notes: impact.notes, words: impact.words })
    const kept = await one<{ impact: Json; numbers: boolean }>(`SELECT impact, jsonb_path_exists(impact, 'strict $.** ? (@.type() == "number")') AS numbers FROM "OrderChangeRequest" WHERE id = $1`, [sent.body.request.id])
    expect(kept.numbers).toBe(false)
    expect(kept.impact.frozen).toEqual(impact.frozen)
    expect((await outbox('order_change_request.asked')).map((row) => row.payload).find((payload) => payload.requestId === sent.body.request.id)).toEqual({ requestId: sent.body.request.id, orderId: so3.id, partyId: P1, kind: 'RUSH', lines: 0, wholeOrder: false })
    // One that waits per order and kind (R-14): a second rush waits; a pause beside it is asked; the open cancel stays.
    const again = await post(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests`, { kind: 'RUSH' })
    expect(again.status).toBe(409)
    expect(again.body.error.issues[0].path).toBe('body/WAITING')
    const rules = await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/rules`)
    expect(rules.asks.find((ask: Json) => ask.kind === 'RUSH')).toMatchObject({ waitingRequestId: sent.body.request.id, verdict: { code: 'WAITING' } })
    // The Production role asks too (every kind its limits open): a pause says why; it withdraws its pause while it waits.
    const noWhy = await post(production, `/portal/sales-orders/${so3.id}/change-requests`, { kind: 'HOLD' })
    expect(noWhy.status, JSON.stringify(noWhy.body)).toBe(400)
    expect(noWhy.body.error.issues).toEqual([{ path: 'body/note', message: 'Say why you want to pause, in a few words.', words: { en: 'Say why you want to pause, in a few words.', it: 'Scrivete perché volete una pausa, in poche parole.' } }])
    const pause = await post(production, `/portal/sales-orders/${so3.id}/change-requests`, { kind: 'HOLD', note: 'Our store opening moved.' })
    expect(pause.status, JSON.stringify(pause.body)).toBe(201)
    expect(pause.body.request).toMatchObject({ kind: 'HOLD', status: 'OPEN', note: 'Our store opening moved.', requestedDate: null, mine: true })
    const withdrawn = await post(production, `/portal/sales-orders/${so3.id}/change-requests/${pause.body.request.id}/withdraw`, { version: 1 })
    expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200)
    expect(withdrawn.body.request.status).toBe('WITHDRAWN')
    // A pause asks no date, a rush no sizes; a sample round names a line of THIS order (a foreign one is not named).
    expect((await post(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/impact`, { kind: 'HOLD', note: 'x', requestedDate: needBy })).body.error.issues[0].path).toBe('body/requestedDate')
    const foreign = await post(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests/impact`, { kind: 'SAMPLE_ROUND', lineId: newId(), sampleKind: 'BRAND' })
    expect(foreign.status).toBe(400)
    expect(foreign.body.error.issues).toEqual([{ path: 'body/lineId', message: 'Pick the line of this order the sample is of.', words: { en: 'Pick the line of this order the sample is of.', it: 'Scegliete la riga dell’ordine per cui serve il campione.' } }])
  })

  it('wall (PW-P06): another customer reads neither the rules, the impact nor the asks of the order (404), and asks nothing on it', async () => {
    const so3 = await orderOf('SEED-SO-0003')
    expect((await browsers.other.get(`/portal/sales-orders/${so3.id}/change-requests/rules`)).status).toBe(404)
    expect((await post(browsers.other, `/portal/sales-orders/${so3.id}/change-requests/impact`, { kind: 'RUSH' })).status).toBe(404)
    expect((await post(browsers.other, `/portal/sales-orders/${so3.id}/change-requests`, { kind: 'RUSH' })).status).toBe(404)
    expect((await browsers.other.get(`/portal/sales-orders/${so3.id}/change-requests`)).status).toBe(404)
    // The viewer reads the asks but asks nothing (no portal.salesOrders.ask): the impact is an ask's read.
    expect((await post(browsers.viewer, `/portal/sales-orders/${so3.id}/change-requests/impact`, { kind: 'RUSH' })).status).toBe(403)
  })

  it('a change that adds pieces asks planning for a date only; the Production role reads no cancel fee in the rules, the impact or a request', async () => {
    const so1 = await orderOf('SEED-SO-0001')
    const [blk] = await linesOf(so1.id)
    const change = await post(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/impact`, { kind: 'CHANGE', cells: [{ lineId: blk!.id, size: '50', quantity: 3 }], requestedDate: addDays(TODAY(), 40) })
    expect(change.status, JSON.stringify(change.body)).toBe(200)
    // Nothing of the order is in production: nothing frozen, not priced; the earliest date a date only.
    expect(change.body.impact).toMatchObject({ kind: 'CHANGE', frozen: [], blocked: false, priced: false, pricedWords: null })
    expect(Object.keys(change.body.impact.earliest).sort()).toEqual(['date', 'meetsWanted', 'partial', 'words'])
    expect(numbersIn(change.body.impact)).toEqual([])

    // The cancel fee (15 %, the settings of the fee tests): the buyer reads it (prices); the Production role reads that a price
    // may apply, never the fee — neither the amounts nor the percent — in the rules, the impact or a request.
    const cancel = { kind: 'CANCEL', reasonCode: 'PRICE', lineIds: [blk!.id] }
    const buyerRead = await post(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/impact`, cancel)
    expect(buyerRead.status, JSON.stringify(buyerRead.body)).toBe(200)
    expect(buyerRead.body.impact).toMatchObject({ kind: 'CANCEL', priced: true, pricedWords: { en: 'A price may apply: we will tell you' } })
    expect(buyerRead.body.cancelFee).toMatchObject({ pct: '15', currency: 'EUR', lines: [{ lineId: blk!.id, seq: 10, fee: expect.any(Number) }] })
    const productionRead = await post(production, `/portal/sales-orders/${so1.id}/change-requests/impact`, cancel)
    expect(productionRead.status, JSON.stringify(productionRead.body)).toBe(200)
    expect(productionRead.body.impact).toMatchObject({ kind: 'CANCEL', priced: true, pricedWords: { en: 'A price may apply: we will tell you', it: 'Può essere previsto un costo: ve lo diciamo noi' } })
    expect('cancelFee' in productionRead.body).toBe(false)
    const productionRules = await ok(production, `/portal/sales-orders/${so1.id}/change-requests/rules`)
    expect('cancelFee' in productionRules).toBe(false)
    expect((productionRules.lines as Json[]).every((line) => !('cancelFee' in line))).toBe(true)
    expect('cancelFee' in (await ok(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/rules`))).toBe(true)
    // A waiting cancel (SEED-SO-0003's, asked in the B-PR-23 block): the buyer reads its fee, the Production role none.
    const so3 = await orderOf('SEED-SO-0003')
    const waiting = (rows: Json) => (rows.items as Json[]).find((row) => row.kind === 'CANCEL' && row.status === 'OPEN')!
    expect(waiting(await ok(browsers.buyer, `/portal/sales-orders/${so3.id}/change-requests`)).cancelFee).toMatchObject({ pct: '15' })
    expect(waiting(await ok(production, `/portal/sales-orders/${so3.id}/change-requests`)).cancelFee).toBeNull()
    expect(JSON.stringify(await ok(production, `/portal/sales-orders/${so3.id}/change-requests`))).not.toMatch(/"pct"|totalFee|"fee"/)
  })

  // ── pp-s s.2 PG-O1 part 2 (O3-W1; plan §0.5 "counts do not leak"): the order's requests, its rules and an ask's impact name the order
  // by id and the customer's PO — never the office's series (a count across every customer); another customer reads none (404) ──
  it('PG-O1 (part 2): the requests, the rules and the impact the customer reads hold no office series; another customer gets 404 and no series', async () => {
    const so1 = await orderOf('SEED-SO-0001')
    const so3 = await orderOf('SEED-SO-0003')
    const [blk] = await linesOf(so1.id)
    const series = (await admin<{ number: string }>('SELECT number FROM "SalesOrder" WHERE "tenantId" = $1 ORDER BY number', [T])).map((row) => row.number)
    expect(series).toEqual(expect.arrayContaining(['SEED-SO-0001', 'SEED-SO-0002', 'SEED-SO-0003']))
    const noSeries = (answer: unknown, what: string) => {
      const text = JSON.stringify(answer)
      for (const number of series) expect(text, `${what}: ${number}`).not.toContain(number)
      // A series of the office's shape (SO-2026-0142) nowhere either.
      expect(text, what).not.toMatch(/\b[A-Z]+-\d{4}-\d+/)
    }
    const rules = await ok(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/rules`)
    expect(rules.order).not.toHaveProperty('number')
    expect(rules.order.id).toBe(so1.id)
    noSeries(rules, 'rules')
    // SEED-SO-0003's requests (its waiting cancel of the B-PR-23 block among them), as the buyer and the viewer read them.
    for (const browser of [browsers.buyer, browsers.viewer]) {
      const requests = await ok(browser, `/portal/sales-orders/${so3.id}/change-requests`)
      expect((requests.items as Json[]).length).toBeGreaterThan(0)
      for (const row of requests.items as Json[]) {
        expect(row).not.toHaveProperty('orderNumber')
        expect(row.orderId).toBe(so3.id)
      }
      noSeries(requests, 'requests')
    }
    const impact = await post(browsers.buyer, `/portal/sales-orders/${so1.id}/change-requests/impact`, { kind: 'CHANGE', cells: [{ lineId: blk!.id, size: '50', quantity: 3 }], requestedDate: addDays(TODAY(), 40) })
    expect(impact.status, JSON.stringify(impact.body)).toBe(200)
    expect(Object.keys(impact.body.order).sort()).toEqual(['customerRef', 'id'])
    noSeries(impact.body, 'impact')
    // Another customer: the order's rules, requests and impact are as unknown as a wrong id, and no answer names a series.
    const refused = [
      await browsers.other.get(`/portal/sales-orders/${so1.id}/change-requests/rules`),
      await browsers.other.get(`/portal/sales-orders/${so3.id}/change-requests`),
      await post(browsers.other, `/portal/sales-orders/${so1.id}/change-requests/impact`, { kind: 'CHANGE', cells: [{ lineId: blk!.id, size: '50', quantity: 3 }], requestedDate: addDays(TODAY(), 40) }),
    ]
    expect(refused.map((answer) => answer.status)).toEqual([404, 404, 404])
    for (const answer of refused) noSeries(answer.body, 'refused')
  })
  // ── end pp-s PG-O1 part 2 ──
})
// ── end B-PR-25

// ── B-SA-042 (sales page plan P6', R1; a business-rule change named for the Owner: "Accepting may leave extra pieces when cutting
// has started") ──
describe('B-SA-042: Accept runs the change at once; the gap goes to the work orders, extra pieces get a named outcome', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** Rows written whole, the database's rules off for them (as an import would). */
  async function planted(rows: readonly { sql: string; values: unknown[] }[]): Promise<void> {
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
      for (const row of rows) await h.db.admin.query(row.sql, row.values)
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
  }
  const copy = (table: string, from: string, over: Json) => ({ sql: `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $1::jsonb FROM "${table}" r WHERE r.id = $2::uuid))`, values: [JSON.stringify(over), from] })
  let made = 0
  /** An order in production of one line, 4 of size 52, made by an IN_PROGRESS work order of which `cut` are bundled; its request to go to `asked`. */
  async function inWork(cut: number, asked: number) {
    const so2 = await orderOf('SEED-SO-0002')
    const [line] = await admin<{ id: string; colourwayId: string; unitPrice: string }>('SELECT id::text AS id, "colourwayId"::text AS "colourwayId", "unitPrice"::text AS "unitPrice" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [so2.id])
    const [cell] = await admin<{ id: string; workOrderId: string }>('SELECT id::text AS id, "workOrderId"::text AS "workOrderId" FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1 LIMIT 1', [line!.id])
    const ids = { order: newId(), line: newId(), workOrder: newId(), cell: newId(), request: newId() }
    const tag = `T-SA042-${++made}-${ids.order.slice(-4)}`
    await planted([
      copy('SalesOrder', so2.id, { id: ids.order, number: tag, status: 'IN_PRODUCTION', version: 1, reapprovalNeededAt: null, customerSeq: await nextCustomerSeq(so2.id) }),
      copy('SalesOrderLine', line!.id, { id: ids.line, orderId: ids.order, seq: 10, quantity: 4, closedShortQuantity: null, closedShortAt: null, closedShortById: null, closeShortReason: null, closedShortReasonCode: null, version: 1 }),
      { sql: `INSERT INTO "SalesOrderLineSize" (id, "tenantId", "lineId", "partyId", size, quantity) VALUES ($1, $2, $3, $4, '52', 4)`, values: [newId(), T, ids.line, P1] },
      copy('WorkOrder', cell!.workOrderId, { id: ids.workOrder, number: `${tag}-WO`, batchNumber: `${tag}-BT`, status: 'IN_PROGRESS', version: 1 }),
      copy('WorkOrderSize', cell!.id, { id: ids.cell, workOrderId: ids.workOrder, salesOrderLineId: ids.line, colourwayId: line!.colourwayId, size: '52', quantity: 4, version: 1 }),
      ...(cut > 0 ? [{ sql: `INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity) SELECT $1, "tenantId", "siteId", $2, $3, $4, $5 FROM "WorkOrderSize" WHERE id = $3::uuid`, values: [newId(), ids.workOrder, ids.cell, `${tag}-BN`, cut] }] : []),
      { sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, version) VALUES ($1, $2, $3, $4, $5, 'CHANGE', 'OPEN', 1)`, values: [ids.request, T, companyA, P1, ids.order] },
      { sql: `INSERT INTO "OrderChangeRequestLine" (id, "tenantId", "partyId", "requestId", "orderLineId", size, "quantityBefore", quantity) VALUES ($1, $2, $3, $4, $5, '52', 4, $6)`, values: [newId(), T, P1, ids.request, ids.line, asked] },
    ])
    return { ...ids, unitPrice: line!.unitPrice }
  }
  const changesOf = (orderId: string) =>
    admin('SELECT status::text AS status, kind::text AS kind, "workOrderId"::text AS "workOrderId", "requestId"::text AS "requestId", "amendmentId"::text AS "amendmentId", cells, extra, "extraOutcome"::text AS "extraOutcome" FROM "WorkOrderChange" WHERE "salesOrderId" = $1', [orderId])
  const size52 = async (lineId: string) => (await one<{ quantity: number }>('SELECT quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1 AND size = $2', [lineId, '52'])).quantity

  it('shows the extra pieces before Accept and holds Accept until their outcome is chosen; nothing is written meanwhile', async () => {
    const world = await inWork(3, 2)
    const record = await officeRecord(office(), world.request, h.clock.now())
    expect(record.preview).toMatchObject({ problems: [], workOrders: { extra: [{ workOrderSizeId: world.cell, salesOrderLineId: world.line, size: '52', count: 1, words: { en: 'Extra pieces: 1 52 already in the works', it: 'Pezzi in più: 1 52 già in lavorazione' } }], needsOutcome: true, words: { en: 'Choose what happens to the 1 extra piece', it: 'Scegli cosa fare del 1 pezzo in più' } } })
    const held = await thrown(acceptRequest(office(), world.request, { version: 1 }, undefined, h.clock))
    expect(held.issues).toEqual([{ path: 'refusal/EXTRA_OUTCOME', message: 'Choose what happens to the 1 extra piece', words: { en: 'Choose what happens to the 1 extra piece', it: 'Scegli cosa fare del 1 pezzo in più' } }])
    expect(await size52(world.line)).toBe(4)
    expect((await one('SELECT status::text AS status FROM "OrderChangeRequest" WHERE id = $1', [world.request])).status).toBe('OPEN')
    expect(await changesOf(world.order)).toEqual([])
  })

  it('accepts a decrease below what is cut in ONE command: the amendment, and the work order lowered by a PROPOSED change with its extra piece kept as leftover', async () => {
    const world = await inWork(3, 2)
    const accepted = await acceptRequest(office(), world.request, { version: 1, extraOutcome: 'LEFTOVER' }, undefined, h.clock)
    expect(accepted.request).toMatchObject({ status: 'ACCEPTED', amendment: { revision: expect.any(Number) } })
    expect(accepted.workOrders).toMatchObject({ proposed: [{ kind: 'LOWER_TO_ORDER', workOrderId: world.workOrder }], extra: [{ size: '52', count: 1 }], extraOutcome: 'LEFTOVER' })
    expect(await size52(world.line)).toBe(2)
    const amendment = (await one<{ amendmentId: string }>('SELECT "amendmentId"::text AS "amendmentId" FROM "OrderChangeRequest" WHERE id = $1', [world.request])).amendmentId
    expect(await changesOf(world.order)).toEqual([
      { status: 'PROPOSED', kind: 'LOWER_TO_ORDER', workOrderId: world.workOrder, requestId: world.request, amendmentId: amendment, cells: [{ salesOrderLineId: world.line, size: '52', from: 4, to: 2, workOrderSizeId: world.cell }], extra: [{ workOrderSizeId: world.cell, salesOrderLineId: world.line, size: '52', count: 1 }], extraOutcome: 'LEFTOVER' },
    ])
    // The work order itself is not touched by Accept (the planner applies the change: Lower to the order keeps the 3 cut).
    expect((await one<{ quantity: number }>('SELECT quantity FROM "WorkOrderSize" WHERE id = $1', [world.cell])).quantity).toBe(4)
    expect((await outbox('work_order_change.proposed')).filter((row) => row.payload.salesOrderId === world.order).map((row) => row.payload)).toEqual([
      expect.objectContaining({ salesOrderId: world.order, workOrderId: world.workOrder, partyId: P1, kind: 'LOWER_TO_ORDER', requestId: world.request, hasExtra: true }),
    ])
  })

  it('CHARGE makes the amendment a priced change: its fee is the extra pieces at their price, and the customer accepts again', async () => {
    const world = await inWork(3, 2)
    await acceptRequest(office(), world.request, { version: 1, extraOutcome: 'CHARGE' }, undefined, h.clock)
    const row = await one<{ feeAmount: number | null; reacceptanceNeeded: boolean }>('SELECT a."feeAmount", a."reacceptanceNeeded" FROM "SalesOrderAmendment" a JOIN "OrderChangeRequest" r ON r."amendmentId" = a.id WHERE r.id = $1', [world.request])
    expect(row).toEqual({ feeAmount: Math.round(Number(world.unitPrice) * 100), reacceptanceNeeded: true })
    expect((await outbox('sales_order.change_priced')).some((event) => event.payload.orderId === world.order)).toBe(true)
    expect((await changesOf(world.order))[0]).toMatchObject({ extraOutcome: 'CHARGE' })
  })

  it('CHARGE on a private customer\'s order: the fee is kept without VAT, for its invoice puts it on; the customer reads what they pay', async () => {
    const world = await inWork(3, 2)
    await one(`UPDATE "SalesOrder" SET "taxMode" = 'IT_B2C' WHERE id = $1 RETURNING id`, [world.order])
    await acceptRequest(office(), world.request, { version: 1, extraOutcome: 'CHARGE' }, undefined, h.clock)
    const row = await one<{ id: string; feeAmount: number }>('SELECT a.id, a."feeAmount" FROM "SalesOrderAmendment" a JOIN "OrderChangeRequest" r ON r."amendmentId" = a.id WHERE r.id = $1', [world.request])
    const price = Number(world.unitPrice)
    expect(row.feeAmount).toBe(Math.round((price / 1.22) * 100))
    const read = await office().withClient((client) => REACCEPTANCE_ADAPTER.content(client, { id: newId(), recordId: row.id } as never, 'it'))
    expect(read.priceFacts).toContainEqual({ label: 'Costo della modifica', value: formatMoney(Math.round(price * 100), 'EUR', 'it') })
  })

  it('lowers what is not cut without asking an outcome, and keeps the wall: another customer\'s person does not reach the request', async () => {
    const world = await inWork(0, 3)
    const beta = callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage'], companies: 'all', sites: 'all', parties: [newId()] /* Brand Beta's person */ }] })
    expect((await thrown(acceptRequest(beta, world.request, { version: 1 }, undefined, h.clock))).code).toBe('not_found')
    const accepted = await acceptRequest(office(), world.request, { version: 1 }, undefined, h.clock)
    expect(accepted.workOrders).toMatchObject({ proposed: [{ kind: 'LOWER_TO_ORDER' }], extra: [], extraOutcome: null })
    expect((await changesOf(world.order))[0]).toMatchObject({ cells: [{ from: 4, to: 3 }], extra: null, extraOutcome: null })
  })
})
// ── end B-SA-042 ──

// ── B-SA-046 (sales page plan P7, R3; 13-backend B5; review C-10): a design change asked from the portal ──
/** Rows written whole, the database's rules off for them (as an import would). */
async function plantedRows(rows: readonly { sql: string; values: unknown[] }[]): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await h.db.admin.query(row.sql, row.values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const copyOf = (table: string, from: string, over: Json) => ({ sql: `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $1::jsonb FROM "${table}" r WHERE r.id = $2::uuid))`, values: [JSON.stringify(over), from] })
/** The customer's ask-kinds switch (PortalSettings.productionAskKinds) set as the limits card would (its guard off for DESIGN: see the step's notes). */
const designSwitch = (kinds: string[]) => plantedRows([{ sql: 'UPDATE "PortalSettings" SET "productionAskKinds" = $1::"OrderChangeRequestKind"[] WHERE id = $2', values: [`{${kinds.join(',')}}`, P1] }])
let designMade = 0
/**
 * An order of Brand Alpha (P1) in production, as an import writes it: line 10 of style SEED-JKT-02 (P1's private label), 4 of size 52,
 * made by a released work order of which `cut` are bundled; line 20 of SEED-JKT-01 (also P1's) or, `ownCollection`, of a copy of it
 * that is our own collection (no brand); a file on the order shared with P1, and one shared with another customer.
 */
async function designWorld(options: { readonly cut?: number; readonly ownCollection?: boolean } = {}) {
  const so2 = await orderOf('SEED-SO-0002')
  const so1 = await orderOf('SEED-SO-0001')
  const [jkt2] = await admin<{ id: string; colourwayId: string; styleId: string }>('SELECT id::text AS id, "colourwayId"::text AS "colourwayId", "styleId"::text AS "styleId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [so2.id])
  const [jkt1] = await admin<{ id: string; styleId: string }>('SELECT id::text AS id, "styleId"::text AS "styleId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [so1.id])
  const [cell] = await admin<{ id: string; workOrderId: string }>('SELECT id::text AS id, "workOrderId"::text AS "workOrderId" FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1 LIMIT 1', [jkt2!.id])
  const [store] = await admin<{ id: string }>('SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 LIMIT 1', [T])
  const ids = { order: newId(), line10: newId(), line20: newId(), workOrder: newId(), cell: newId(), style: options.ownCollection ? newId() : jkt1!.styleId, file: newId(), betaFile: newId() }
  const tag = `T-SA046-${++designMade}-${ids.order.slice(-4)}`
  const file = (id: string, partyId: string) => ({
    sql: `INSERT INTO "StoredFile" (id, "tenantId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId") VALUES ($1, $2, 'SalesOrder', $3, 'ATTACHMENT', 'sleeve-sketch.pdf', 'application/pdf', 1200, repeat('0', 64), $4, $5, 'AVAILABLE', '{OFFICE,PARTNER}', $6)`,
    values: [id, T, ids.order, store!.id, `test/${id}`, partyId],
  })
  await plantedRows([
    copyOf('SalesOrder', so2.id, { id: ids.order, number: tag, status: 'IN_PRODUCTION', version: 1, reapprovalNeededAt: null, customerSeq: await nextCustomerSeq(so2.id) }),
    copyOf('SalesOrderLine', jkt2!.id, { id: ids.line10, orderId: ids.order, seq: 10, quantity: 4, closedShortQuantity: null, closedShortAt: null, closedShortById: null, closeShortReason: null, closedShortReasonCode: null, version: 1 }),
    { sql: `INSERT INTO "SalesOrderLineSize" (id, "tenantId", "lineId", "partyId", size, quantity) VALUES ($1, $2, $3, $4, '52', 4)`, values: [newId(), T, ids.line10, P1] },
    ...(options.ownCollection ? [copyOf('Style', jkt1!.styleId, { id: ids.style, code: `${tag}-OWN`, brandPartyId: null })] : []),
    copyOf('SalesOrderLine', jkt1!.id, { id: ids.line20, orderId: ids.order, seq: 20, styleId: ids.style, quantity: 2, closedShortQuantity: null, closedShortAt: null, closedShortById: null, closeShortReason: null, closedShortReasonCode: null, version: 1 }),
    { sql: `INSERT INTO "SalesOrderLineSize" (id, "tenantId", "lineId", "partyId", size, quantity) VALUES ($1, $2, $3, $4, '52', 2)`, values: [newId(), T, ids.line20, P1] },
    copyOf('WorkOrder', cell!.workOrderId, { id: ids.workOrder, number: `${tag}-WO`, batchNumber: `${tag}-BT`, status: 'IN_PROGRESS', version: 1 }),
    copyOf('WorkOrderSize', cell!.id, { id: ids.cell, workOrderId: ids.workOrder, salesOrderLineId: ids.line10, colourwayId: jkt2!.colourwayId, size: '52', quantity: 4, version: 1 }),
    ...((options.cut ?? 0) > 0 ? [{ sql: `INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity) SELECT $1, "tenantId", "siteId", $2, $3, $4, $5 FROM "WorkOrderSize" WHERE id = $3::uuid`, values: [newId(), ids.workOrder, ids.cell, `${tag}-BN`, options.cut] }] : []),
    file(ids.file, P1),
    file(ids.betaFile, world.partyId),
  ])
  return { ...ids, number: tag }
}
const designAsk = (order: string, body: Json, key = `design-${newId()}`) => browsers.buyer.post(`/portal/sales-orders/${order}/change-requests`, { kind: 'DESIGN', ...body }, { headers: { 'idempotency-key': key } })

describe('B-SA-046: a design change of some lines, asked from the portal while the customer\'s switch lists it', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('is refused in the neutral words of a closed ask while the switch does not list it; the rules say so before the click', async () => {
    await designSwitch([])
    const design = await designWorld()
    const rules = await ok(browsers.buyer, `/portal/sales-orders/${design.order}/change-requests/rules`)
    expect(rules.design).toMatchObject({ open: false, verdict: { possible: false, code: 'NOT_OPEN' }, words: { en: 'Design change', it: 'Modifica del design' } })
    const refused = await designAsk(design.order, { note: 'Move the logo to the left sleeve.', lineIds: [design.line10] })
    expect(refused.status).toBe(409)
    expect(refused.body.error.issues).toMatchObject([{ path: 'body/NOT_OPEN', message: "This ask is not open for your orders. Write to us in the order's thread." }])
  })

  it('the impact names how far each line is made — cutting started on line 10, line 20 not in production — and a price may apply', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld({ cut: 2 })
    const answer = await browsers.buyer.post(`/portal/sales-orders/${design.order}/change-requests/impact`, { kind: 'DESIGN', note: 'Move the logo to the left sleeve.', lineIds: [design.line10, design.line20] })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body.impact).toMatchObject({ kind: 'DESIGN', priced: true, blocked: false, frozen: [] })
    expect(answer.body.impact.notes.map((note: Json) => note.en)).toEqual(['Cutting has started on line 10: the change may cost extra or apply to the next order', 'Line 20 is not in production yet'])
  })

  it('takes their words, the lines (one row each, no size) and a file of the order; one waits per order; Approvals and the office read it', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    // Words are required; a line of another order and a file of another customer read as unknown ones.
    expect((await designAsk(design.order, { note: ' ', lineIds: [design.line10] })).body.error.issues[0].path).toBe('body/note')
    const otherLine = await designAsk(design.order, { note: 'Move the logo.', lineIds: [newId()] })
    expect(otherLine.body.error.issues).toEqual([{ path: 'body/lineIds/0', message: 'Not a line of this order.', words: { en: 'Not a line of this order.', it: 'Questa riga non è di questo ordine.' } }])
    const beta = await designAsk(design.order, { note: 'Move the logo.', lineIds: [design.line10], fileIds: [design.betaFile] })
    const unknown = await designAsk(design.order, { note: 'Move the logo.', lineIds: [design.line10], fileIds: [newId()] })
    expect(beta.status).toBe(404)
    expect(beta.body.error.issues).toEqual([{ path: 'body/fileIds/0', message: 'File not found.', words: { en: 'File not found.', it: 'Il file non si trova.' } }])
    expect(beta.body.error.issues).toEqual(unknown.body.error.issues)
    // Only a design change sends files.
    expect((await browsers.buyer.post(`/portal/sales-orders/${design.order}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME', fileIds: [design.file] })).body.error.issues[0].path).toBe('body/fileIds')

    const asked = await designAsk(design.order, { note: 'Move the logo to the left sleeve.', lineIds: [design.line10, design.line20], fileIds: [design.file] })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    expect(asked.body.request).toMatchObject({ kind: 'DESIGN', status: 'OPEN', note: 'Move the logo to the left sleeve.', fileIds: [design.file], kindWords: { en: 'Design change request' } })
    expect(asked.body.request.cells.map((cell: Json) => [cell.seq, cell.size, cell.before === cell.asked])).toEqual([
      [10, null, true],
      [20, null, true],
    ])
    const stored = await one('SELECT kind::text AS kind, "fileIds"::text[] AS files, reason FROM "OrderChangeRequest" WHERE id = $1', [asked.body.request.id])
    expect(stored).toEqual({ kind: 'DESIGN', files: [design.file], reason: 'Move the logo to the left sleeve.' })
    // One design change waits per order; a change or a cancel of the order is not held by it.
    const second = await designAsk(design.order, { note: 'And the collar.', lineIds: [design.line10] })
    expect(second.status).toBe(409)
    expect(second.body.error.issues[0].path).toBe('body/WAITING')
    expect((await outbox('order_change_request.asked')).filter((row) => row.payload.orderId === design.order).map((row) => row.payload)).toEqual([{ requestId: asked.body.request.id, orderId: design.order, partyId: P1, kind: 'DESIGN', lines: 2, wholeOrder: false }])

    // Home › Approvals lists it for who answers it (orders.manage), in words; the office's list and record read it.
    const approvals = await today(office(), { kind: 'ORDER_CHANGE_REQUEST', limit: 100 })
    expect(approvals.items.some((item: Json) => item.record.label === design.number && JSON.stringify(item).includes('asks to change the design of order'))).toBe(true)
    const record = await officeRecord(office(), asked.body.request.id, h.clock.now())
    expect(record.request).toMatchObject({ kind: 'DESIGN', mayAnswer: true, fileIds: [design.file] })
  })

  it('the customer is told it was received, by its own order number; another customer\'s people are not', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const asked = await designAsk(design.order, { note: 'A reflective stripe on the back.', lineIds: [design.line10] })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const event = (await outbox('order_change_request.asked')).find((row) => row.payload.requestId === asked.body.request.id)!
    await partnerFanOut(callerFor(h.database, systemContext(T, `test-${newId()}`)), { eventId: event.id, type: event.type, tenantId: T, companyId: event.companyId, siteId: null, payload: event.payload } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const told = await admin('SELECT "partyId"::text AS party, "messageKey", anchor FROM "Notification" WHERE "eventId" = $1', [event.id])
    expect(told.length).toBeGreaterThan(0)
    expect(told.every((row) => row.party === P1 && row.messageKey === 'portal.order.design_received' && row.anchor === `change-request:${asked.body.request.id}`)).toBe(true)
  })
})

// ── B-SA-046b (14-change-flow §2.4): which pieces a design change is for — kept in the impact shown at Send, no column of its own ──
describe('B-SA-046b: a design change applies to the pieces not started yet, or also to the pieces already made, kept with what they saw', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the impact before Send says which pieces; left out it reads the pieces not started yet; the kept impact holds the code', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld({ cut: 2 })
    const preview = (body: Json) => browsers.buyer.post(`/portal/sales-orders/${design.order}/change-requests/impact`, { kind: 'DESIGN', note: 'Rework the logo on the made pieces too.', lineIds: [design.line10], ...body })
    expect((await preview({})).body.impact).toMatchObject({ kind: 'DESIGN', appliesTo: 'NOT_STARTED' })
    expect((await preview({ appliesTo: 'ALSO_MADE' })).body.impact).toMatchObject({ kind: 'DESIGN', appliesTo: 'ALSO_MADE', priced: true })

    const asked = await designAsk(design.order, { note: 'Rework the logo on the made pieces too.', lineIds: [design.line10], appliesTo: 'ALSO_MADE' })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    expect(asked.body.request.impact).toMatchObject({ kind: 'DESIGN', appliesTo: 'ALSO_MADE' })
    // No new column: the code rides in the impact JSON the database already checks (words, codes, dates and yes or no; no number).
    const stored = await one(`SELECT impact->>'appliesTo' AS "appliesTo", "reasonCode" FROM "OrderChangeRequest" WHERE id = $1`, [asked.body.request.id])
    expect(stored).toEqual({ appliesTo: 'ALSO_MADE', reasonCode: null })
    // The customer's list reads it back.
    const mine = await ok(browsers.buyer, `/portal/sales-orders/${design.order}/change-requests`)
    expect(mine.items.find((item: Json) => item.id === asked.body.request.id).impact).toMatchObject({ appliesTo: 'ALSO_MADE' })
  })

  it("the office reads the customer's choice, kept and now (the read now never falls back to the default)", async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld({ cut: 1 })
    const asked = await designAsk(design.order, { note: 'Also the pieces already sewn.', lineIds: [design.line10], appliesTo: 'ALSO_MADE' })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const read = (await brandRequestImpact(office(), asked.body.request.id, h.clock.now())) as Json
    expect(read.kept).toMatchObject({ kind: 'DESIGN', appliesTo: 'ALSO_MADE' })
    expect(read.now).toMatchObject({ kind: 'DESIGN', appliesTo: 'ALSO_MADE' })
  })

  it('only a design change says which pieces; an unknown choice is refused in words; other kinds read null', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const cancel = await browsers.buyer.post(`/portal/sales-orders/${design.order}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME', appliesTo: 'ALSO_MADE' }, { headers: { 'idempotency-key': `design-${newId()}` } })
    expect(cancel.status).toBe(400)
    expect(cancel.body.error.issues.map((issue: Json) => issue.path)).toContain('body/appliesTo')
    const unknown = await designAsk(design.order, { note: 'Move the logo.', lineIds: [design.line10], appliesTo: 'EVERYTHING' })
    expect(unknown.status).toBe(400)
    expect(unknown.body.error.issues.map((issue: Json) => issue.path)).toEqual(['body/appliesTo'])
    const change = await browsers.buyer.post(`/portal/sales-orders/${design.order}/change-requests/impact`, { kind: 'CHANGE', cells: [{ lineId: design.line10, size: '52', quantity: 3 }] })
    expect(change.status, JSON.stringify(change.body)).toBe(200)
    expect(change.body.impact.appliesTo).toBeNull()
  })
})
// ── end B-SA-046b ──
// ── end B-SA-046 ──

// ── B-SA-046c (14-change-flow §2.0 S6, S8): the customer reads "Accepted · we are carrying it out", then "Accepted · done" ──
describe('B-SA-046c: an accepted request says on the portal whether we are still carrying it out — a code from Still to do, never the steps', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let made = 0
  /** An order of Brand Alpha in production, 4 of size 52 made by a work order with nothing cut, and its request for 3 (planted). */
  async function lowered() {
    const so2 = await orderOf('SEED-SO-0002')
    const [line] = await admin<{ id: string; colourwayId: string }>('SELECT id::text AS id, "colourwayId"::text AS "colourwayId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [so2.id])
    const [cell] = await admin<{ id: string; workOrderId: string }>('SELECT id::text AS id, "workOrderId"::text AS "workOrderId" FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1 LIMIT 1', [line!.id])
    const ids = { order: newId(), line: newId(), workOrder: newId(), cell: newId(), request: newId() }
    const tag = `T-SA046C-${++made}-${ids.order.slice(-4)}`
    await plantedRows([
      copyOf('SalesOrder', so2.id, { id: ids.order, number: tag, status: 'IN_PRODUCTION', version: 1, reapprovalNeededAt: null, customerSeq: await nextCustomerSeq(so2.id) }),
      copyOf('SalesOrderLine', line!.id, { id: ids.line, orderId: ids.order, seq: 10, quantity: 4, closedShortQuantity: null, closedShortAt: null, closedShortById: null, closeShortReason: null, closedShortReasonCode: null, version: 1 }),
      { sql: `INSERT INTO "SalesOrderLineSize" (id, "tenantId", "lineId", "partyId", size, quantity) VALUES ($1, $2, $3, $4, '52', 4)`, values: [newId(), T, ids.line, P1] },
      copyOf('WorkOrder', cell!.workOrderId, { id: ids.workOrder, number: `${tag}-WO`, batchNumber: `${tag}-BT`, status: 'IN_PROGRESS', version: 1 }),
      copyOf('WorkOrderSize', cell!.id, { id: ids.cell, workOrderId: ids.workOrder, salesOrderLineId: ids.line, colourwayId: line!.colourwayId, size: '52', quantity: 4, version: 1 }),
      { sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, version) VALUES ($1, $2, $3, $4, $5, 'CHANGE', 'OPEN', 1)`, values: [ids.request, T, companyA, P1, ids.order] },
      { sql: `INSERT INTO "OrderChangeRequestLine" (id, "tenantId", "partyId", "requestId", "orderLineId", size, "quantityBefore", quantity) VALUES ($1, $2, $3, $4, $5, '52', 4, 3)`, values: [newId(), T, P1, ids.request, ids.line] },
    ])
    return { ...ids, number: tag }
  }
  const theirs = async (orderId: string, requestId: string): Promise<Json> => (await ok(browsers.buyer, `/portal/sales-orders/${orderId}/change-requests`)).items.find((item: Json) => item.id === requestId)

  it('none before the answer; "carrying it out" while the work-order change waits; "done" once the planner decided it', async () => {
    const world = await lowered()
    expect((await theirs(world.order, world.request)).followUp).toBeNull()
    await acceptRequest(office(), world.request, { version: 1 }, undefined, h.clock)
    const carrying = await theirs(world.order, world.request)
    expect(carrying).toMatchObject({ status: 'ACCEPTED', followUp: 'CARRYING_OUT' })
    // A code only: no step, no work order, no team, no count of anything on the customer's face.
    expect(JSON.stringify(carrying)).not.toContain(`${world.number}-WO`)
    for (const key of ['stillToDo', 'steps', 'workOrders', 'waitingOn']) expect(carrying, key).not.toHaveProperty(key)

    const change = await one<{ id: string; version: number }>('SELECT id::text AS id, version FROM "WorkOrderChange" WHERE "requestId" = $1', [world.request])
    // Accept proposed the change on the harness clock (ahead of the system's: every sign-in moves it): the planner decides on it too.
    useServerClock(h.clock)
    try {
      await declineChange(office(['orders.view', 'orders.manage', 'workorders.view', 'workorders.manage']), change.id, { version: change.version, words: 'Left as is: the four are made as planned (made-up).' })
    } finally {
      useServerClock(undefined)
    }
    expect((await theirs(world.order, world.request)).followUp).toBe('DONE')
  })

  it('a refused or withdrawn request has none; the reads write nothing', async () => {
    const world = await lowered()
    await refuseRequest(office(), world.request, { version: 1, answer: 'We cannot change it now (made-up).' }, undefined, h.clock)
    const before = Number((await one<{ n: string }>('SELECT count(*) AS n FROM "AuditLog" WHERE "tenantId" = $1', [T])).n)
    expect((await theirs(world.order, world.request)).followUp).toBeNull()
    expect(Number((await one<{ n: string }>('SELECT count(*) AS n FROM "AuditLog" WHERE "tenantId" = $1', [T])).n)).toBe(before)
  })
})
// ── end B-SA-046c ──

// ── B-SA-046d (14-change-flow §2.4 "which lines (with picture)"): the portal's rules read carries each line's small picture, walled ──
describe("B-SA-046d: the portal's ask names each line with its picture — the portal's own read, through the content wall", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const store = { id: '' }
  /** A picture of a style's colourway as the office keeps it (a Style file, office only); `source`: the file it was copied from. */
  async function stylePicture(lineId: string, source: string | null = null) {
    if (!store.id) store.id = (await one<{ id: string }>('SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 LIMIT 1', [T])).id
    const line = await one<{ styleId: string; colourwayId: string }>('SELECT "styleId"::text AS "styleId", "colourwayId"::text AS "colourwayId" FROM "SalesOrderLine" WHERE id = $1', [lineId])
    const fileId = newId()
    await plantedRows([
      {
        sql: `INSERT INTO "StoredFile" (id, "tenantId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "sourceFileId") VALUES ($1, $2, 'Style', $3, 'PHOTO', 'front.jpg', 'image/jpeg', 2400, repeat('0', 64), $4, $5, 'AVAILABLE', '{OFFICE}', $6)`,
        values: [fileId, T, line.styleId, store.id, `test/${fileId}`, source],
      },
      { sql: `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, seq, "isMain") VALUES ($1, $2, $3, $4, $5, 'PHOTO', 0, false)`, values: [newId(), T, line.styleId, line.colourwayId, fileId] },
    ])
    return fileId
  }
  const linesOf = async (orderId: string): Promise<Json[]> => (await ok(browsers.buyer, `/portal/sales-orders/${orderId}/change-requests/rules`)).lines

  it("a line of the customer's own style shows its picture — only the small preview's address, never a file id or the original", async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const fileId = await stylePicture(design.line10)
    const line10 = (await linesOf(design.order)).find((line) => line.lineId === design.line10)!
    // No small preview made yet: the picture is there, its address not (the part draws the placeholder until it exists).
    expect(line10.picture).toEqual({ small: null })
    expect(JSON.stringify(line10)).not.toContain(fileId)
    expect(JSON.stringify(line10)).not.toMatch(/front\.jpg|storageKey|test\//)
  })

  it('a picture whose content was copied from another customer is left out (the content wall), uncounted, in the same shape', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const betaFile = newId()
    await plantedRows([
      {
        sql: `INSERT INTO "StoredFile" (id, "tenantId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility) VALUES ($1, $2, 'Party', $3, 'PHOTO', 'beta-sample.jpg', 'image/jpeg', 2400, repeat('0', 64), (SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $2 LIMIT 1), $4, 'AVAILABLE', '{OFFICE}')`,
        values: [betaFile, T, world.partyId, `test/${betaFile}`],
      },
    ])
    await stylePicture(design.line20, betaFile)
    const lines = await linesOf(design.order)
    const line20 = lines.find((line) => line.lineId === design.line20)!
    expect(line20.picture).toBeNull()
    expect(JSON.stringify(lines)).not.toMatch(/beta-sample|Brand Beta/)
  })

  it('the rules read stays the portal\'s own: the office picture routes refuse a portal session', async () => {
    const design = await designWorld()
    for (const [url, body] of [['/sales/orders/pictures', { orderIds: [design.order] }], ['/production/work-orders/pictures', { workOrderIds: [design.workOrder] }]] as const) {
      const answer = await browsers.buyer.post(url, body)
      expect(answer.status, url).not.toBe(200)
      expect(answer.status, url).toBeGreaterThanOrEqual(400)
    }
  })
})
// ── end B-SA-046d ──

// ── B-SA-047 (sales page plan R3, P7; 13-backend B5; review BW-2, BW-3, BW-9): accepting a design change ──
describe('B-SA-047: a design change is accepted only for the customer\'s own private label, as a product change request per style', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const askedDesign = async (design: Awaited<ReturnType<typeof designWorld>>, note = 'Move the logo to the left sleeve.') => {
    const asked = await designAsk(design.order, { note, lineIds: [design.line10, design.line20], fileIds: [design.file] })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    return asked.body.request as Json
  }

  it('two styles of its own label: ONE command — the request ACCEPTED and two CUSTOMER change requests, each naming it; no file copied; nothing held', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld({ cut: 2 })
    const request = await askedDesign(design)
    const before = await applyPlan(office(), request.id, h.clock.now())
    expect(before.next.filter((step) => step.kind === 'STYLE_CHANGE').map((step) => step.state)).toEqual(['TO_DO', 'TO_DO'])
    const accepted = await acceptRequest(office(), request.id, { version: request.version, answer: 'We take it to product.' }, undefined, h.clock)
    expect(accepted.request).toMatchObject({ status: 'ACCEPTED', kind: 'DESIGN' })
    expect(accepted.styleChanges).toHaveLength(2)
    const raised = await admin('SELECT id::text AS id, number, source::text AS source, "partyId"::text AS party, "orderChangeRequestId"::text AS asked, title, reason, status::text AS status FROM "ChangeRequest" WHERE "orderChangeRequestId" = $1 ORDER BY number', [request.id])
    expect(raised).toHaveLength(2)
    for (const row of raised) {
      expect(row).toMatchObject({ source: 'CUSTOMER', party: P1, asked: request.id, title: 'Customer design change · Move the logo to the left sleeve.', reason: 'Move the logo to the left sleeve.', status: 'OPEN' })
      expect(row.number).toMatch(/^CR-/)
    }
    // BW-3: the customer's files stay on the request and the order — none is copied onto a change request.
    expect(await admin('SELECT id FROM "StoredFile" WHERE "recordType" = $1 AND "recordId" = ANY($2::uuid[])', ['ChangeRequest', raised.map((row) => row.id)])).toEqual([])
    // BW-9: accepting holds no work order (the change order's work in progress is decided later, by a person of every customer).
    expect((await one('SELECT status::text AS status FROM "WorkOrder" WHERE id = $1', [design.workOrder])).status).toBe('IN_PROGRESS')
    expect(await admin('SELECT id FROM "WorkOrderHold" WHERE "workOrderId" = $1', [design.workOrder])).toEqual([])
    const [event] = (await outbox('order_change_request.answered')).filter((row) => row.payload.requestId === request.id)
    expect(event!.payload).toMatchObject({ kind: 'DESIGN', answer: 'ACCEPTED', amendmentId: null, changeRequestIds: expect.arrayContaining(raised.map((row) => row.id)) })
    // After Accept the plan: the style changes DONE, product's change orders waiting (Still to do: Waiting for product).
    const after = await applyPlan(office(), request.id, h.clock.now())
    expect(after.next.map((step) => [step.kind, step.state])).toEqual([
      ['AMEND', 'DONE'],
      ['STYLE_CHANGE', 'DONE'],
      ['ECO', 'PROPOSED'],
      ['STYLE_CHANGE', 'DONE'],
      ['ECO', 'PROPOSED'],
    ])
    expect(after.next.filter((step) => step.kind === 'ECO').every((step) => step.team === 'PRODUCT')).toBe(true)
  })

  it('a style of our own collection holds Accept in words (the record says it first); the database refuses such a change request too', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld({ ownCollection: true })
    const request = await askedDesign(design, 'A darker lining.')
    const record = await officeRecord(office(), request.id, h.clock.now())
    expect(record.preview!.problems.map((problem: Json) => problem.path)).toEqual(['request/OWN_COLLECTION'])
    const held = await thrown(acceptRequest(office(), request.id, { version: request.version }, undefined, h.clock))
    expect(held).toMatchObject({ code: 'invalid_state', issues: [{ path: 'request/OWN_COLLECTION' }] })
    expect(held.message).toMatch(/^This style is in our own collection: a style change would change other customers’ orders\. Suggest something else or refuse\./)
    expect(await admin('SELECT id FROM "ChangeRequest" WHERE "orderChangeRequestId" = $1', [request.id])).toEqual([])
    expect((await one('SELECT status::text AS status FROM "OrderChangeRequest" WHERE id = $1', [request.id])).status).toBe('OPEN')
    const plan = await applyPlan(office(), request.id, h.clock.now())
    expect(plan.next.find((step) => step.kind === 'STYLE_CHANGE' && step.state === 'NOT_POSSIBLE')).toBeTruthy()
    // It is answered as any other kind: refused with words the customer reads.
    const refused = await refuseRequest(office(), request.id, { version: request.version, answer: 'This model is shared: we can offer a variant next season.' }, undefined, h.clock)
    expect(refused.request.status).toBe('REFUSED')
  })

  it('our counter-offer with a fee works as for every kind (the price grain); another customer\'s person does not reach the request', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const request = await askedDesign(design, 'Embroider the rider\'s number.')
    const priced = callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage', 'money.price'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })
    const countered = await counterBrandRequest(priced, request.id, { version: request.version, fee: 15000, note: 'Possible from the next order, with a fee.' }, undefined, h.clock)
    expect(countered.request).toMatchObject({ status: 'COUNTERED', kind: 'DESIGN' })
    const beta = callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage'], companies: 'all', sites: 'all', parties: [newId()] }] })
    expect((await thrown(acceptRequest(beta, request.id, { version: 2 }, undefined, h.clock))).code).toBe('not_found')
  })
})
// ── end B-SA-047 ──

// ── B-SA-048 (sales page plan P21; 14-change-flow §4.3; review F-6): the customer's ask is also its own message ──
describe('B-SA-048: the customer\'s ask is its own message in the order\'s conversation, and the one place to talk', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const threadsReader = () => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage', 'threads.read', 'threads.post'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })
  const messagesOf = (orderId: string) => admin('SELECT m.id::text AS id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = $1 AND t."recordId" = $2', ['SalesOrder', orderId])

  it('one INBOUND message by the asking person on its order\'s thread, named by the request; a replay writes nothing more', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const key = `ask-message-${newId()}`
    const body = { note: 'Embroider the logo smaller.', lineIds: [design.line10], fileIds: [design.file] }
    const asked = await designAsk(design.order, body, key)
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const { message: messageId } = await one('SELECT "askMessageId"::text AS message FROM "OrderChangeRequest" WHERE id = $1', [asked.body.request.id])
    expect(messageId).toBeTruthy()
    expect(asked.body.request.askMessageId).toBe(messageId)
    const message = await one(
      'SELECT m.direction::text AS direction, m.audience::text AS audience, m.channel::text AS channel, m."authorKind"::text AS author, m."authorName" AS name, m."bodyText" AS body, m."partyId"::text AS party, m."attachmentFileIds"::text[] AS files, m.held, t."recordType" AS type, t."recordId"::text AS record, t."partyId"::text AS "threadParty" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE m.id = $1',
      [messageId],
    )
    expect(message).toEqual({ direction: 'INBOUND', audience: 'PARTNER', channel: 'PORTAL', author: 'PARTY', name: 'bea.buyer', body: "Design change request · line 10 · 'Embroider the logo smaller.'", party: P1, files: [design.file], held: false, type: 'SalesOrder', record: design.order, threadParty: P1 })
    expect((await outbox('thread.message_posted')).filter((row) => row.payload.messageId === messageId).map((row) => row.payload)).toEqual([expect.objectContaining({ recordType: 'SalesOrder', recordId: design.order, direction: 'INBOUND', audience: 'PARTNER', partyId: P1 })])
    // A replay (the same key) answers the same request and writes no second message.
    const replay = await designAsk(design.order, body, key)
    expect(replay.body.request.id).toBe(asked.body.request.id)
    expect(await messagesOf(design.order)).toEqual([{ id: messageId }])
    // Withdrawing never edits it (messages never change).
    const withdrawn = await browsers.buyer.post(`/portal/sales-orders/${design.order}/change-requests/${asked.body.request.id}/withdraw`, { version: asked.body.request.version }, { headers: { 'idempotency-key': `withdraw-${newId()}` } })
    expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200)
    expect((await one('SELECT "bodyText" AS body FROM "Message" WHERE id = $1', [messageId])).body).toBe(message.body)
    expect((await one('SELECT "askMessageId"::text AS message FROM "OrderChangeRequest" WHERE id = $1', [asked.body.request.id])).message).toBe(messageId)
  })

  it('reaches only that order\'s customer: its portal reads it, another customer\'s person does not reach the order', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const asked = await designAsk(design.order, { note: 'A reflective piping.', lineIds: [design.line20] })
    const { message: messageId } = await one('SELECT "askMessageId"::text AS message FROM "OrderChangeRequest" WHERE id = $1', [asked.body.request.id])
    const theirs = await ok(browsers.buyer, `/portal/threads/SalesOrder/${design.order}`)
    expect(JSON.stringify(theirs)).toContain(messageId)
    const beta = await browsers.other.get(`/portal/threads/SalesOrder/${design.order}`)
    expect(beta.status).toBe(404)
    expect(JSON.stringify(beta.body)).not.toContain(messageId)
    // pg-s1 S1.4 (the pt- lane's L-1): the asker's own ask is never new to them (their mark moved to it); another customer counts nothing.
    const unreadOf = async (browser: typeof browsers.buyer) => {
      const answer = await browser.post('/threads/unread', { records: [{ recordType: 'SalesOrder', recordId: design.order }] }, { headers: { 'idempotency-key': `unread-${newId()}` } })
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      return (answer.body as { counts: { newCount: number; lastAt: string | null }[] }).counts[0]
    }
    expect(await unreadOf(browsers.buyer)).toMatchObject({ newCount: 0 })
    expect(await unreadOf(browsers.other)).toMatchObject({ newCount: 0, lastAt: null })
    expect(await admin('SELECT r."lastReadMessageId"::text AS message FROM "ThreadRead" r JOIN "Message" m ON m."threadId" = r."threadId" JOIN "User" u ON u.id = r."userId" WHERE m.id = $1 AND r."partyId" = $2 AND u.email = $3', [messageId, P1, people.buyer])).toEqual([{ message: messageId }])
  })

  it('the request\'s own thread is no second place to talk: the office reads its order\'s conversation there, and a note lands there', async () => {
    await designSwitch(['DESIGN'])
    const design = await designWorld()
    const asked = await designAsk(design.order, { note: 'Shorter sleeves by 1 cm.', lineIds: [design.line10] })
    const { message: messageId } = await one('SELECT "askMessageId"::text AS message FROM "OrderChangeRequest" WHERE id = $1', [asked.body.request.id])
    const page = await readThread(threadsReader(), { type: 'OrderChangeRequest', id: asked.body.request.id }, { limit: 20 })
    expect(page.place).toEqual({ type: 'SalesOrder', id: design.order })
    expect(page.messages.map((row) => row.id)).toContain(messageId)
    expect(await admin('SELECT id FROM "Thread" WHERE "recordType" = $1 AND "recordId" = $2', ['OrderChangeRequest', asked.body.request.id])).toEqual([])
  })

  it('says the ask in the customer\'s own words and language: sizes old → new, the date, the address, their note', () => {
    const seqOf = new Map([['l10', 10], ['l20', 20]])
    const cells = [
      { orderLineId: 'l10', size: 'M', quantityBefore: 40, quantity: 36 },
      { orderLineId: 'l10', size: 'L', quantityBefore: 20, quantity: 24 },
    ]
    expect(askMessageText('CHANGE', cells, { requestedDate: null, shipToAddressId: null, reason: 'Our season starts earlier.' }, seqOf, 'en')).toBe("Change request · line 10 · M 40 → 36 · L 20 → 24 · 'Our season starts earlier.'")
    expect(askMessageText('CHANGE', cells, { requestedDate: '2026-12-04', shipToAddressId: 'a', reason: null }, seqOf, 'it')).toBe('Richiesta di modifica · riga 10 · M 40 → 36 · L 20 → 24 · data 4 dic · nuovo indirizzo di consegna')
    expect(askMessageText('CANCEL', [], { requestedDate: null, shipToAddressId: null, reason: null }, seqOf, 'en')).toBe('Cancel request · the whole order')
    expect(askMessageText('DESIGN', [{ orderLineId: 'l20', size: null, quantityBefore: 2, quantity: 2 }], { requestedDate: null, shipToAddressId: null, reason: 'Logo smaller' }, seqOf, 'it')).toBe("Richiesta di modifica del design · riga 20 · 'Logo smaller'")
  })
})
// ── end B-SA-048 ──

// ── B-OP-015 (order page plan N1; 13-backend §1.4): the office changes the delivery address in its own amendment ──
describe('B-OP-015: the office amends the delivery address — an ACTIVE one of the order\'s customer, never while a shipment is prepared', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const workshop = seedUuid(NS, 'party-address:P1:workshop')
  let planted = 0
  /** SEED-SO-0001 copied whole (CONFIRMED, nothing shipped, its lines open), with a copy of SEED-SH-0002 as its DRAFT shipment when asked. */
  async function plantedOrder(withDraftShipment = false) {
    const so1 = await orderOf('SEED-SO-0001')
    const tag = `T-OP015-${++planted}-${newId().slice(-4)}`
    const lines = await admin<{ id: string }>('SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [so1.id])
    const sizes = await admin<{ id: string; lineId: string }>('SELECT id::text AS id, "lineId"::text AS "lineId" FROM "SalesOrderLineSize" WHERE "lineId" = ANY($1::uuid[])', [lines.map((line) => line.id)])
    const lineOf = new Map(lines.map((line) => [line.id, newId()]))
    const id = newId()
    const draft = await one<{ id: string }>('SELECT id::text AS id FROM "Shipment" WHERE "tenantId" = $1 AND number = $2', [T, 'SEED-SH-0002'])
    const shipment = { id: newId(), number: `${tag}-SH` }
    await plantedRows([
      copyOf('SalesOrder', so1.id, { id, number: tag, status: 'CONFIRMED', version: 1, reapprovalNeededAt: null, customerSeq: await nextCustomerSeq(so1.id), shipTo: { line1: 'Via Esempio 99', postalCode: '00000', city: 'Seedville', country: 'IT' } }),
      ...lines.map((line) => copyOf('SalesOrderLine', line.id, { id: lineOf.get(line.id), orderId: id, closedShortQuantity: null, closedShortAt: null, closedShortById: null, closeShortReason: null, closedShortReasonCode: null, version: 1 })),
      ...sizes.map((size) => copyOf('SalesOrderLineSize', size.id, { id: newId(), lineId: lineOf.get(size.lineId) })),
      ...(withDraftShipment ? [copyOf('Shipment', draft.id, { id: shipment.id, number: shipment.number, salesOrderId: id, status: 'DRAFT', version: 1 })] : []),
    ])
    h.clock.set(new Date())
    return { id, number: tag, lines: [...lineOf.values()], shipment }
  }
  const shipToOf = async (orderId: string) => (await one<{ shipTo: Json; version: number }>('SELECT "shipTo", version FROM "SalesOrder" WHERE id = $1', [orderId])).shipTo
  const keepLines = (lines: readonly string[]) => lines.map((lineId) => ({ id: lineId }))

  it('only the address: it moves in one command — the customer\'s workshop as a snapshot, audited, and no amendment written', async () => {
    const order = await plantedOrder()
    const body = { reason: 'Deliver to the workshop this time.', lines: keepLines(order.lines), shipToAddressId: workshop }
    expect(await previewAmendment(office(), order.id, body)).toMatchObject({ ok: true, problems: [], diff: null, workOrders: null, shipTo: { addressId: workshop, amendment: false } })
    const applied = await applyAmendment(office(), order.id, { ...body, version: 1 })
    expect(applied.amendment).toBeNull()
    expect(applied.workOrders).toEqual({ applied: [], waiting: [] })
    expect(await shipToOf(order.id)).toMatchObject({ name: 'Seed Racing workshop', line1: 'Via Esempio 12', city: 'Seedville', contactName: 'Seed Receiver' })
    expect(await admin('SELECT count(*)::int AS n FROM "SalesOrderAmendment" WHERE "orderId" = $1', [order.id])).toEqual([{ n: 0 }])
    expect((await one<{ after: Json; reason: string }>(`SELECT after, reason FROM "AuditLog" WHERE action = 'orders.changeShipTo' AND "recordId" = $1`, [order.id]))).toMatchObject({ after: { addressId: workshop }, reason: body.reason })
  })

  it('with a change of its lines: ONE amendment, and the address moved in the same command', async () => {
    const order = await plantedOrder()
    // The whole grid of the first line, one more of its first size (its other sizes as they are).
    const grid = await admin<{ size: string; quantity: number }>('SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size', [order.lines[0]!])
    const lines = [{ id: order.lines[0]!, sizes: grid.map((row, index) => ({ size: row.size, quantity: row.quantity + (index === 0 ? 1 : 0) })) }, ...keepLines(order.lines.slice(1))]
    const body = { reason: 'One more, delivered to the workshop.', lines, shipToAddressId: workshop }
    expect(await previewAmendment(office(), order.id, body)).toMatchObject({ ok: true, shipTo: { addressId: workshop, amendment: true } })
    const applied = await applyAmendment(office(), order.id, { ...body, version: 1 })
    expect(applied.amendment).toMatchObject({ revision: 1, reason: body.reason })
    expect(await shipToOf(order.id)).toMatchObject({ line1: 'Via Esempio 12' })
  })

  it('SHIPMENT_PREPARED: a DRAFT shipment of the order (by its order) holds the address, in words; nothing moves', async () => {
    const order = await plantedOrder(true)
    const body = { reason: 'Deliver to the workshop.', lines: keepLines(order.lines), shipToAddressId: workshop }
    const words = `Shipment ${order.shipment.number} is being prepared for the order's address: change it on the shipment first.`
    expect(await previewAmendment(office(), order.id, body)).toMatchObject({ ok: false, problems: [{ path: 'body/shipToAddressId/SHIPMENT_PREPARED', message: words }], shipTo: { amendment: false } })
    const refusal = await thrown(applyAmendment(office(), order.id, { ...body, version: 1 }))
    expect(refusal).toMatchObject({ code: 'invalid_state', message: words, issues: [{ path: 'body/shipToAddressId/SHIPMENT_PREPARED', message: words }] })
    expect(await shipToOf(order.id)).toMatchObject({ line1: 'Via Esempio 99' })
  })

  it('the wall: another customer\'s address is refused in the words of an unknown id; an address of the customer for invoices only too', async () => {
    const order = await plantedOrder()
    const ask = (shipToAddressId: string) => ({ reason: 'Deliver elsewhere.', lines: keepLines(order.lines), shipToAddressId, version: 1 })
    const unknown = await thrown(applyAmendment(office(), order.id, ask(newId())))
    const otherCustomer = await thrown(applyAmendment(office(), order.id, ask(seedUuid(NS, 'party-address:P2:office'))))
    const invoicesOnly = await thrown(applyAmendment(office(), order.id, ask(seedUuid(NS, 'party-address:P1:office'))))
    expect(unknown).toMatchObject({ code: 'validation_failed', message: 'Not an active delivery address of this customer.', issues: [{ path: 'body/shipToAddressId', message: 'Not an active delivery address of this customer.' }] })
    for (const refusal of [otherCustomer, invoicesOnly]) expect([refusal.code, refusal.message, refusal.issues]).toEqual([unknown.code, unknown.message, unknown.issues])
    expect((await previewAmendment(office(), order.id, ask(seedUuid(NS, 'party-address:P2:office')))).problems).toEqual((await previewAmendment(office(), order.id, ask(newId()))).problems)
    expect(await shipToOf(order.id)).toMatchObject({ line1: 'Via Esempio 99' })
  })

  // ── B-OL-020 (order lines plan D7): the Overview's windows send the order's field alone — no lines, no reason ──
  it('B-OL-020: no lines sent — the address alone writes no amendment; the customer PO alone writes one, every line kept as it is', async () => {
    const order = await plantedOrder()
    const sizesOf = () => admin('SELECT "lineId"::text AS "lineId", size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = ANY($1::uuid[]) ORDER BY "lineId", size', [order.lines])
    const sizesBefore = await sizesOf()
    expect(await previewAmendment(office(), order.id, { shipToAddressId: workshop })).toMatchObject({ ok: true, problems: [], diff: null, shipTo: { addressId: workshop, amendment: false }, amountChanges: false })
    const moved = await applyAmendment(office(), order.id, { version: 1, shipToAddressId: workshop })
    expect(moved.amendment).toBeNull()
    expect(await shipToOf(order.id)).toMatchObject({ line1: 'Via Esempio 12' })
    expect(await admin('SELECT count(*)::int AS n FROM "SalesOrderAmendment" WHERE "orderId" = $1', [order.id])).toEqual([{ n: 0 }])
    const version = (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [order.id])).version
    const po = await applyAmendment(office(), order.id, { version, customerRef: 'PO-OL020-1' })
    expect(po.amendment).toMatchObject({ revision: 1, reacceptance: 'NOT_NEEDED', reason: AUTOMATIC_REASONS.amend })
    expect(po.amendment!.diff).toMatchObject({ lines: [], header: [{ field: 'customerRef', after: 'PO-OL020-1' }] })
    expect(po.order).toMatchObject({ customerRef: 'PO-OL020-1' })
    expect(await sizesOf()).toEqual(sizesBefore)
    // Lines sent are at least one (the route's contract says it too): an empty list is no "keep every line".
    expect(await thrown(applyAmendment(office(), order.id, { version: po.order.version, customerRef: 'PO-OL020-2', lines: [] }))).toMatchObject({ code: 'validation_failed' })
  })
  // ── end B-OL-020 ──
})
// ── end B-OP-015 ──

// ── pp-s s.3 PG-O2, the rules half (O3-W2): a line's floor note ("For the floor — no prices", office only) and its close-short reason
// never reach the customer's change pop-ups (GET …/change-requests/rules) nor its requests; another customer reads neither. The order,
// the sheet and its file are pinned the same way in portal-orders.pg.vitest.test.ts. ──
describe('PG-O2: the rules before the click hold no floor note and no close-short reason', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a line with a floor note, closed short with a reason: the rules and the requests hold neither; another customer reads none', async () => {
    const so2 = await orderOf('SEED-SO-0002')
    const line = await one<{ id: string; quantity: number; note: string | null; closeShortReason: string | null; closedShortQuantity: number | null; closedShortAt: Date | null }>(
      'SELECT id, quantity, note, "closeShortReason", "closedShortQuantity", "closedShortAt" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1',
      [so2.id],
    )
    const note = 'PGO2 floor note: stitch the cuffs twice, ask Lia Modello'
    const reason = 'PGO2 close-short reason: the leather lot came short'
    const markers = ['PGO2', 'stitch the cuffs', 'Lia Modello', 'leather lot came short']
    // Written around the guards (a line closes short through the office's command): the reads are what is tested.
    const planted = async (sql: string, values: unknown[]) => {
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
    await planted('UPDATE "SalesOrderLine" SET note = $2, "closeShortReason" = $3, "closedShortQuantity" = $4, "closedShortAt" = now() WHERE id = $1', [line.id, note, reason, line.quantity])
    try {
      // Not vacuous: the line holds both, and the rules read names that line.
      expect(await one('SELECT note, "closeShortReason" FROM "SalesOrderLine" WHERE id = $1', [line.id])).toEqual({ note, closeShortReason: reason })
      const rules = await ok(browsers.buyer, `/portal/sales-orders/${so2.id}/change-requests/rules`)
      const named = (rules.lines as Json[]).find((entry) => entry.lineId === line.id)!
      expect(named).toBeDefined()
      // s2-lines-tabs: the line's `note` is the verdict "may the customer ask another note of its own" (rules.ts lineFieldVerdict), pinned
      // whole so it can hold nothing else; the floor note (SalesOrderLine.note) has no key here.
      expect(named.note).toEqual({ code: 'CLOSED_SHORT', possible: false, day: null, words: { it: 'Non possibile: questa riga è chiusa', en: 'Not possible: this line is closed' } })
      expect(named).not.toHaveProperty('closeShortReason')
      const answers: [string, unknown][] = [
        ['the rules (buyer)', rules],
        ['the requests (buyer)', await ok(browsers.buyer, `/portal/sales-orders/${so2.id}/change-requests`)],
        ['the requests (viewer)', await ok(browsers.viewer, `/portal/sales-orders/${so2.id}/change-requests`)],
      ]
      for (const [what, answer] of answers) {
        const text = JSON.stringify(answer)
        for (const marker of markers) expect(text, `${what}: ${marker}`).not.toContain(marker)
        expect(text, what).not.toContain('closeShortReason')
      }
      // Another customer: the order's rules and requests are as unknown as a wrong id.
      const refused = [await browsers.other.get(`/portal/sales-orders/${so2.id}/change-requests/rules`), await browsers.other.get(`/portal/sales-orders/${so2.id}/change-requests`)]
      expect(refused.map((answer) => answer.status)).toEqual([404, 404])
      for (const answer of refused) for (const marker of markers) expect(JSON.stringify(answer.body), marker).not.toContain(marker)
    } finally {
      // The line as it was (no test leaves a planted fact behind).
      await planted('UPDATE "SalesOrderLine" SET note = $2, "closeShortReason" = $3, "closedShortQuantity" = $4, "closedShortAt" = $5 WHERE id = $1', [line.id, line.note, line.closeShortReason, line.closedShortQuantity, line.closedShortAt])
    }
  })
})
// ── end pp-s PG-O2 ──
