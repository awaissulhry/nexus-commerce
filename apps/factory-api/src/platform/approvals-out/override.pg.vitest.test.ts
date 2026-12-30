import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { ANSWER_NOT_ON_RECORD_WORDS, REVERSE_EFFECT_WORDS, SECOND_PERSON_WORDS } from '@nexus/factory-domain/production-brand/override'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCalendar } from '../../../../../packages/factory-db/seed/calendar'
import { callerFor } from '../../core/command'
import { passGatesOfRound } from '../../modules/planning/milestones/follow'
import { keeperPlanningContext, readOrderProductionFacts } from '../../modules/production/brand/facts'
import { KEEPER_EVENTS } from '../../modules/production/brand/keeper'
import { urgencyWorld, type UrgencyWorld } from '../../modules/production/testing/urgency-world'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { freshGuard } from '../auth/portal/testing/portal'
import { STEP_UP_VALID_MS } from '../auth/sessions/session-store'
import { storeGeneratedFile } from '../files/files'
import { systemContext } from '../outbox/system'
import { tellReversal } from './tell-reversal'
import { companyOfOne, howItOpens, OPENS_ONLY_ALONE, tried } from '../approvals/testing/alone'

/**
 * B-PR-30a decide for a customer, B-PR-30b put its answer back (production plan §3 "Decide for a brand, undo —
 * production.brand.override, step-up; a second person when the brand's switch is on", "No silent decisions … Undo is refused
 * in words when the effect cannot be undone … Not for concessions, revised orders, signatures, proofs."; 08-backend §4.6; the
 * Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand. But we, as the production
 * unit, should be able to see it all. And manage it all as well.") on the local stack through the real app (the production
 * two-brand world: brand A = the seeds' P1, brand B = the threads' second brand, both portals on):
 *
 *   decide for  a production manager decides brand A's PP round for it (step-up; never the person who asked): the request is
 *               answered by us with the reason, the round decided OFFICE by that person, its gate passes by the round's event,
 *               the customer's task is cancelled, OUR message on the round's thread; A's portal reads "Decided by us for you:
 *               …" and never who of us. Wall: office.p2 / a manager limited to B cannot decide A's approval (404)
 *   four eyes   with A's switch on, nothing is written: ONE BRAND_OVERRIDE task waits; the person who asked for it cannot
 *               grant it; a second person's yes decides it for A as the person who asked; office.p2 reaches no such task
 *   gates       (lead decision on B-PR-38's open items) a gate waiting for A's open round is neither re-pointed nor removed
 *               (CUSTOMER_DECIDES, the hand pass's words); a gate naming no round stays ours
 *   reverse     A's answer to an artwork put back once with a reason A reads; again: refused; an open request: nothing to put
 *               back; B-PR-40 (schema wave 5/5): A's decided PP round back under review and the gate it passed waiting again,
 *               A's fabric swatch undecided, each asked again with a new request; a round that no longer holds the answer:
 *               HELD; with the switch on through a second person. Wall: office.p2 / a manager limited to B cannot reverse
 *               A's answer (404)
 *   new date    A's refusal of a new date put back: the date stands, A is asked again (a new request, its link once), the
 *               order no longer waits on us for the refusal; a refusal whose date moved since: refused in words (HELD)
 *
 * Every name, address and number is made up (example.com). Run with
 * `node scripts/factory/run-pg-tests.mjs platform/approvals-out`.
 */

let world: UrgencyWorld
const NS = 'pr3h-decide-for'
type Json = Record<string, any>
type Office = Awaited<ReturnType<UrgencyWorld['officePerson']>>
let owner: Office
let boss: Office // reads prices and may decide for a customer; asked nothing
let manager: Office
let managerB: Office
let manager2: Office
let adminPerson: Office
let alpha: Awaited<ReturnType<UrgencyWorld['portalPerson']>>
let blk = ''
let today = ''
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
const REASON = 'Made-up: their buyer approved it on the phone this morning.'
const PUT_BACK = 'Made-up: the photos sent were of another sample.'

const admin = <R = Json>(sql: string, values: unknown[] = []) => world.admin<R>(sql, values)
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const system = () => callerFor(world.h.database, systemContext(world.ids.tenantId, newId()))
const pathOf = (body: Json): string => String(body.error?.issues?.at(-1)?.path ?? '')
const outbox = (type: string) => admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id', [world.ids.tenantId, type])
const factsOf = (orderId: string) => system().withClient((client) => readOrderProductionFacts(client, keeperPlanningContext(world.ids.tenantId, 'test'), orderId, new Date(), { health: false }))

async function as(browser: Office['browser'], method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `pr3h-${newId()}` } })
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
/** An office person's write after a fresh step-up (production.brand.override asks one). */
async function stepped(person: Office, url: string, body: unknown, status = 200): Promise<Json> {
  // fix-pr-9 (one clock): a new code only when the person's last one is older than four of its five minutes. Every step-up moves
  // the world's one clock 30 s on, and the database refuses a time more than 5 minutes ahead of its own: a code before each of the
  // file's 24 writes ran the clock 12 minutes ahead.
  const at = world.h.clock.now().getTime()
  const last = steppedUpAt.get(person.id)
  if (last === undefined || at - last > STEP_UP_VALID_MS - 60_000) {
    await person.stepUp()
    steppedUpAt.set(person.id, at)
  }
  return as(person.browser, 'POST', url, body, status)
}
/** fix-pr-9: when each office person last stepped up, on the world's clock. */
const steppedUpAt = new Map<string, number>()
async function session(name: 'office.all' | 'office.p1' | 'office.p2', method: 'GET' | 'POST', url: string, status = 200, body?: unknown): Promise<Json> {
  const response = await world.officeApp.inject({ method, url, headers: { 'x-test-session': name, ...(method === 'POST' ? { 'idempotency-key': `pr3h-${newId()}` } : {}) }, ...(method === 'POST' ? { payload: (body ?? {}) as object } : {}) })
  expect(response.statusCode, `${name} ${method} ${url}: ${response.body.slice(0, 600)}`).toBe(status)
  return response.json() as Json
}
async function photoOf(recordType: string, recordId: string): Promise<string> {
  return (await storeGeneratedFile(world.h.files, system(), { companyId: world.w.companyId, recordType, recordId, kind: 'PHOTO', originalName: `Made-up ${recordType}.png`, contentType: 'image/png', body: PNG })).id
}
async function roundOf(kind: string, partyId: string | null): Promise<Json> {
  const { round } = await as(owner.browser, 'POST', '/sales/samples/rounds', { styleId: world.w.styleId, companyId: world.w.companyId, kind, ...(partyId ? { partyId } : {}), cells: [{ colourwayId: blk, size: '50', quantity: 1 }], instructions: `Made-up ${kind} round.` }, 201)
  return (await as(owner.browser, 'POST', `/sales/samples/rounds/${round.id}/move`, { version: round.version, to: 'UNDER_REVIEW' })).round
}
/** The owner asks brand A (or B) to approve a record: the request (the owner is its asker). */
async function ask(kind: string, recordType: string, recordId: string): Promise<Json> {
  return (await as(owner.browser, 'POST', '/approvals-out', { kind, recordType, recordId, question: `Made-up: please approve this ${kind.toLowerCase()}.`, fileIds: [await photoOf(recordType, recordId)], send: false }, 201)).request
}
const requestRow = (id: string) =>
  one(`SELECT status::text AS status, "decidedForPartyById"::text AS "decidedBy", "decidedForPartyReason" AS reason, "answeredByUserId"::text AS "portalPerson", "answeredViaLinkId"::text AS link, "typedName", "reversedAt", "reversedById"::text AS "reversedBy", "reverseReason", version FROM "ApprovalRequest" WHERE id = $1`, [id])
const fourEyes = (on: boolean) => admin('UPDATE "PortalSettings" SET "overrideFourEyes" = $2, version = version + 1 WHERE id = $1', [world.ids.a, on])
/** The person who may grant a BRAND_OVERRIDE task: a holder of its role (the admin's or the production manager's) who asked nothing. */
async function granterOf(taskId: string): Promise<Office> {
  const { key } = await one<{ key: string }>('SELECT r.key FROM "ApprovalTask" t JOIN "Role" r ON r.id = t."approverRoleId" WHERE t.id = $1', [taskId])
  return key === 'admin' ? adminPerson : manager2
}

beforeAll(async () => {
  // fix-pr-9: the world's one clock starts 10 minutes behind the database's: the sign-ins, the step-ups and the artwork test's
  // wait past the step-up window move it about 12 minutes on in a run of seconds (the database allows 5 minutes ahead, a portal
  // sign-in code lives 15).
  world = await urgencyWorld('pr3h_decide_for', NS, { clockBehindMs: 10 * 60_000 })
  await seedCalendar({ db: world.h.database, namespace: NS })
  today = businessDate(new Date(), 'Europe/Rome')
  owner = await world.officePerson('olga.owner@pr3h-office.example.com', 'owner')
  boss = await world.officePerson('olivia.owner@pr3h-office.example.com', 'owner')
  manager = await world.officePerson('marco.manager@pr3h-office.example.com', 'production_manager')
  managerB = await world.officePerson('bruno.manager@pr3h-office.example.com', 'production_manager', [world.ids.b])
  manager2 = await world.officePerson('mara.manager@pr3h-office.example.com', 'production_manager')
  adminPerson = await world.officePerson('ada.admin@pr3h-office.example.com', 'admin')
  alpha = await world.portalPerson('paola.production@brand-alpha.example.com', world.ids.a, ['customer-production', 'partner-approve'])
  blk = (await one<{ colourwayId: string }>('SELECT "colourwayId" FROM "SalesOrderLine" WHERE id = $1', [world.w.a.salesOrderLineId])).colourwayId
  // B-PR-40: a lining of the seeds for brand A's fabric swatch (sample-decisions no-silent-decision.pg's).
  const item = await one<{ id: string }>('SELECT id FROM "Item" WHERE "tenantId" = $1 AND code = $2', [world.ids.tenantId, 'SEED-LIN-200'])
  lining = { itemId: item.id, colourId: (await one<{ id: string }>('SELECT id FROM "ItemColour" WHERE "itemId" = $1 ORDER BY code LIMIT 1', [item.id])).id }
}, 600_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  await world?.close()
}, 60_000)

let decidedRound: Json = {}
let decidedRequest = ''
let decidedGate = '' // B-PR-40
let lining = { itemId: '', colourId: '' } // B-PR-40

describe('who asked the customer writes its answer down, alone (door CUSTOMERS_YES)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('with who answered, when and how, and a fresh code; the history says it was one person; the customer reads why and never who said it', async () => {
    const request = await ask('SAMPLE', 'SampleRound', (await roundOf('PRE_PRODUCTION', world.ids.a)).id)
    const url = `/approvals-out/${request.id}/decide-for-party`
    const body = { version: request.version, decision: 'APPROVED', typedName: 'Olga Owner', reason: REASON }
    const heard = { from: 'Made-up Buyer', on: today, how: 'PHONE' }
    const solo = await companyOfOne(admin, { tenantId: world.ids.tenantId, companyId: world.w.companyId, personId: owner.id })
    try {
      expect((await as(owner.browser, 'GET', `/approvals-out/${request.id}`)).request).toMatchObject({ alone: 'SWITCH', may: { decideForParty: false } })
      expect(pathOf(await stepped(owner, url, { ...body, heard }, 403))).toBe('refusal/OWN_ASK')
      await solo.switched(true)
      expect((await as(owner.browser, 'GET', `/approvals-out/${request.id}`)).request).toMatchObject({ alone: 'MAY', may: { decideForParty: true } })
      expect(pathOf(await stepped(owner, url, body, 400))).toBe('body/heard')
      expect(pathOf(await stepped(owner, url, { ...body, heard: { ...heard, on: '2099-01-01' } }, 400))).toBe('body/heard/on')
      expect(pathOf(await stepped(owner, url, { ...body, heard: { ...heard, from: ' ' } }, 400))).toBe('body/heard/from')
      const done = await stepped(owner, url, { ...body, heard })
      expect(done.request).toMatchObject({ status: 'APPROVED', decidedForParty: { reason: REASON, heard } })
      expect(await solo.lastSaidBy()).toBe(owner.id)
      expect((await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'approvalsOut.decideForParty' AND "recordId" = $1`, [request.id])).map((row) => row.after)).toEqual([expect.objectContaining({ decidedForPartyById: owner.id, alone: true, heardFrom: 'Made-up Buyer', heardHow: 'PHONE' })])
      expect(await outbox('approval_request.decided_for_party')).not.toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ heardFrom: expect.anything() }) }))
    } finally {
      await solo.back()
    }
    // The customer reads that it was decided and why, never who of theirs said it.
    const theirs = JSON.stringify(await as(alpha.browser, 'GET', '/portal/approvals?state=DONE'))
    expect(theirs).not.toContain('Made-up Buyer')
  })
})

describe('B-PR-30a decide for the customer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it("a production manager decides brand A's PP round for it: the round decided as ours, its gate passes, A reads why and never who", async () => {
    const order = await world.addOrder(world.ids.a, 'DF1', '2026-11-02')
    const pp = await roundOf('PRE_PRODUCTION', world.ids.a)
    const { gate } = await as(owner.browser, 'POST', '/planning/milestones/gates', { salesOrderId: order.orderId, kind: 'PP_SAMPLE', sampleRoundId: pp.id }, 201)
    const request = await ask('SAMPLE', 'SampleRound', pp.id)
    const url = `/approvals-out/${request.id}/decide-for-party`
    const body = { version: request.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON }
    const before = await requestRow(request.id)

    // A fresh code first: without one nothing is read or written.
    const unstepped = await as(manager.browser, 'POST', url, body, 403)
    expect(unstepped.error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    // Never the person who asked it (Owner answer 11-10 Q3).
    expect(pathOf(await stepped(owner, url, body, 403))).toBe('refusal/OWN_ASK')
    // One person alone (platform/approvals/alone): the page and the database, both ways; and never for a customer who wants two people.
    const alone = () => companyOfOne(admin, { tenantId: world.ids.tenantId, companyId: world.w.companyId, personId: owner.id })
    const mine = async () => (await as(owner.browser, 'GET', `/approvals-out/${request.id}`)).request.may.decideForParty
    const written = (heard: string) => () =>
      tried(admin, /decided for its party only by someone who did not ask it/, `UPDATE "ApprovalRequest" SET status = 'APPROVED', "typedName" = 'Olga Owner', "answeredAt" = now(), "answerRequestId" = 'x', "decidedForPartyById" = $2, "decidedForPartyReason" = 'x', "heardFrom" = ${heard}, "heardOn" = CASE WHEN ${heard} IS NULL THEN NULL ELSE current_date END, "heardHow" = CASE WHEN ${heard} IS NULL THEN NULL ELSE 'PHONE' END, version = version + 1 WHERE id = $1`, [request.id, owner.id])
    expect(await howItOpens(await alone(), mine)).toEqual(OPENS_ONLY_ALONE)
    expect(await howItOpens(await alone(), written("'Made-up Buyer'"))).toEqual(OPENS_ONLY_ALONE)
    expect(await howItOpens(await alone(), written('NULL::text'))).toEqual({ ...OPENS_ONLY_ALONE, alone: false })
    await fourEyes(true)
    expect(await howItOpens(await alone(), mine)).toEqual({ ...OPENS_ONLY_ALONE, alone: false })
    expect(await howItOpens(await alone(), written("'Made-up Buyer'"))).toEqual({ ...OPENS_ONLY_ALONE, alone: false })
    await fourEyes(false)
    // Wall: an office person limited to brand B never reaches A's approval (404, the words of an unknown id).
    const hidden = await stepped(managerB, url, body, 404)
    expect(hidden.error.message).toBe('Approval request not found.')
    expect(JSON.stringify(hidden)).not.toContain(pp.number)
    await session('office.p2', 'POST', url, 404, body)
    // The words of the decision are checked: a reason the customer reads.
    expect(pathOf(await stepped(manager, url, { ...body, reason: '  ' }, 400))).toBe('body/reason')
    expect(await requestRow(request.id)).toEqual(before)

    const done = await stepped(manager, url, body)
    expect(done.override).toEqual({ outcome: 'DONE', taskId: null, words: null })
    expect(done.request).toMatchObject({ status: 'APPROVED', decidedForParty: { byName: expect.any(String), reason: REASON }, answer: { via: 'OFFICE', typedName: 'Marco Manager' }, reversed: null, override: null })
    expect(done.request.may).toMatchObject({ decideForParty: false, reverse: true })
    expect(await requestRow(request.id)).toMatchObject({ status: 'APPROVED', decidedBy: manager.id, reason: REASON, portalPerson: null, link: null, typedName: 'Marco Manager', reversedAt: null })
    // The round: decided as the office's (by the manager), from this request; its gate passes by the round's event.
    expect(await one('SELECT stage::text, decision::text, "decidedVia"::text AS via, "decidedById"::text AS by, "approvalRequestId"::text AS request FROM "SampleRound" WHERE id = $1', [pp.id])).toEqual({ stage: 'DECIDED', decision: 'APPROVED', via: 'OFFICE', by: manager.id, request: request.id })
    expect((await outbox('sample_round.decided')).map((row) => row.payload).find((payload) => payload.sampleRoundId === pp.id)).toMatchObject({ decision: 'APPROVED', via: 'OFFICE', partyId: world.ids.a })
    expect(await passGatesOfRound(system(), pp.id, 'APPROVED', { key: `pr3h-${newId()}` })).toEqual([gate.id])
    // Told: one event of A's (ids and the decision only); the customer's task cancelled; its link revoked; OUR message on the round's thread.
    expect((await outbox('approval_request.decided_for_party')).map((row) => row.payload).filter((payload) => payload.requestId === request.id)).toEqual([
      { requestId: request.id, kind: 'SAMPLE', recordType: 'SampleRound', recordId: pp.id, partyId: world.ids.a, decision: 'APPROVED' },
    ])
    expect(await one<{ status: string }>(`SELECT status::text AS status FROM "PartnerTask" WHERE "sourceKey" = $1`, [`ApprovalRequest:${request.id}`])).toEqual({ status: 'CANCELLED' })
    expect(await one<{ n: number }>(`SELECT count(*)::int AS n FROM "OneOffLink" WHERE "recordId" = $1 AND "revokedAt" IS NULL`, [request.id])).toEqual({ n: 0 })
    const message = await one(`SELECT m.direction::text AS direction, m."authorKind"::text AS author, m."bodyText" AS text FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SampleRound' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [pp.id])
    expect(message).toMatchObject({ direction: 'OUTBOUND', author: 'SYSTEM' })
    expect(message.text).toMatch(/(Decided by us for you|Deciso da noi per voi)\. .+ [“«]Made-up: their buyer approved it on the phone this morning\.[”»]$/)
    expect(message.text).not.toContain('Marco')
    expect((await admin<{ action: string }>('SELECT action FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2', ['ApprovalRequest', request.id])).map((row) => row.action)).toEqual(expect.arrayContaining(['approvalsOut.decideForParty', 'approvalsOut.settle']))
    expect(KEEPER_EVENTS).toEqual(expect.arrayContaining(['approval_request.decided_for_party', 'approval_request.reversed']))

    // Brand A's portal: the reason, never who of us (the company signs it).
    const page = await as(alpha.browser, 'GET', `/portal/approvals/${request.id}`)
    expect(page.request).toMatchObject({ status: 'APPROVED', decidedForYou: `Decided by us for you: “${REASON}”`, reversed: null })
    expect(page.request.decided).toBe(`Approved — Decided by us for you. We go ahead with what you approved. “${REASON}”`)
    expect(page.request.answer.typedName).toBe(page.request.from.companyName)
    expect(JSON.stringify(page)).not.toMatch(/Marco|marco\.manager/)
    // Decided once: a second time is refused in words.
    expect(pathOf(await stepped(manager, url, { ...body, version: done.request.version }, 409))).toBe('refusal/ANSWERED')
    decidedRound = pp
    decidedRequest = request.id
    decidedGate = gate.id
  })

  it("with A's switch on a second person grants it: nothing is written before the yes; never by the one who asked; office.p2 reaches no such task", async () => {
    await fourEyes(true)
    try {
      const swatchRound = await roundOf('SIZE_SET', world.ids.a)
      const request = await ask('SAMPLE', 'SampleRound', swatchRound.id)
      const url = `/approvals-out/${request.id}/decide-for-party`
      const body = { version: request.version, decision: 'APPROVED_WITH_CHANGES', answer: 'Made-up: shorten the sleeve by 1 cm.', typedName: 'Marco Manager', reason: REASON }
      const asked = await stepped(manager, url, body)
      expect(asked.override).toEqual({ outcome: 'SECOND_PERSON', taskId: expect.any(String), words: SECOND_PERSON_WORDS })
      expect(asked.request).toMatchObject({ status: 'OPEN', decidedForParty: null, override: { taskId: asked.override.taskId, act: 'DECIDE_FOR' } })
      expect(asked.request.may).toMatchObject({ decideForParty: false })
      expect(await requestRow(request.id)).toMatchObject({ status: 'OPEN', decidedBy: null })
      // One waits at a time.
      expect(pathOf(await stepped(manager, url, body, 409))).toBe('refusal/PENDING')
      const taskId = asked.override.taskId as string
      const task = await one(`SELECT kind::text AS kind, "recordType", "recordId"::text AS "recordId", status::text AS status, "requestedById"::text AS "requestedBy", "requireStepUp" AS "stepUp" FROM "ApprovalTask" WHERE id = $1`, [taskId])
      expect(task).toEqual({ kind: 'BRAND_OVERRIDE', recordType: 'ApprovalRequest', recordId: request.id, status: 'PENDING', requestedBy: manager.id, stepUp: true })
      // The wall: a person limited to B reaches no task about A's request.
      await session('office.p2', 'GET', `/approvals/tasks/${taskId}`, 404)
      // The person who asked for it never grants it.
      const version = (await one<{ version: number }>('SELECT version FROM "ApprovalTask" WHERE id = $1', [taskId])).version
      expect(pathOf(await stepped(manager, `/approvals/tasks/${taskId}/approve`, { version, comment: null }, 403))).toBe('refusal/OWN_REQUEST')

      // A second person's yes: decided for A as the person who asked for it, the round decided as ours.
      const granter = await granterOf(taskId)
      await stepped(granter, `/approvals/tasks/${taskId}/approve`, { version, comment: 'Made-up: fine.' })
      expect(await requestRow(request.id)).toMatchObject({ status: 'APPROVED_WITH_CHANGES', decidedBy: manager.id, reason: REASON, typedName: 'Marco Manager' })
      expect(await one('SELECT decision::text, "decidedVia"::text AS via, "decidedById"::text AS by FROM "SampleRound" WHERE id = $1', [swatchRound.id])).toEqual({ decision: 'APPROVED_WITH_COMMENTS', via: 'OFFICE', by: manager.id })
      const audit = await one(`SELECT after FROM "AuditLog" WHERE action = 'approvalsOut.decideForParty' AND "recordId" = $1`, [request.id])
      expect(audit.after).toMatchObject({ decidedForPartyById: manager.id, grantedById: granter.id })
    } finally {
      await fourEyes(false)
    }
  })

  it("a gate waiting for A's open round is neither re-pointed nor removed (the hand pass's words); a gate naming no round stays ours", async () => {
    const order = await world.addOrder(world.ids.a, 'DF2', '2026-11-03')
    const pp = await roundOf('PRE_PRODUCTION', world.ids.a)
    const internal = await roundOf('PRE_PRODUCTION', null)
    const { gate } = await as(owner.browser, 'POST', '/planning/milestones/gates', { salesOrderId: order.orderId, kind: 'PP_SAMPLE', sampleRoundId: pp.id }, 201)
    const words = `The gate waits for the customer's answer on sample round ${pp.number}: it passes by itself when they approve it. To decide for them, use Decide for the customer on the round (a reason they read).`
    expect(gate.actions.remove).toMatchObject({ allowed: false, refusal: { code: 'CUSTOMER_DECIDES', message: words } })
    for (const sampleRoundId of [internal.id, null]) {
      const refused = await as(owner.browser, 'PATCH', `/planning/milestones/gates/${gate.id}`, { version: gate.version, sampleRoundId }, 409)
      expect(pathOf(refused)).toBe('refusal/CUSTOMER_DECIDES')
      expect(refused.error.message).toBe(words)
    }
    const removed = await as(owner.browser, 'POST', `/planning/milestones/gates/${gate.id}/remove`, { version: gate.version }, 409)
    expect(pathOf(removed)).toBe('refusal/CUSTOMER_DECIDES')
    expect(await one('SELECT "sampleRoundId"::text AS round FROM "OrderGate" WHERE id = $1', [gate.id])).toEqual({ round: pp.id })
    // Its words and date still change; the round stays.
    const dated = await as(owner.browser, 'PATCH', `/planning/milestones/gates/${gate.id}`, { version: gate.version, targetDate: plusDays(today, 20) })
    expect(dated.gate.sampleRound.id).toBe(pp.id)
    // (a) A gate that names no round is the factory's own: removed as before.
    const { gate: own } = await as(owner.browser, 'POST', '/planning/milestones/gates', { salesOrderId: order.orderId, kind: 'SIZE_SET' }, 201)
    await as(owner.browser, 'POST', `/planning/milestones/gates/${own.id}/remove`, { version: own.version })
  })
})

describe('B-PR-30b put the customer\'s answer back', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it("A's answer to an artwork put back once, with a reason A reads; an open request has nothing to put back; office.p2 cannot reverse it (404)", async () => {
    const order = await world.addOrder(world.ids.a, 'RV1', '2026-11-04')
    const request = await ask('ARTWORK', 'SalesOrder', order.orderId)
    const reverseUrl = `/approvals-out/${request.id}/reverse`
    expect(pathOf(await stepped(manager, reverseUrl, { version: request.version, reason: PUT_BACK }, 409))).toBe('refusal/NOT_ANSWERED')
    await as(alpha.browser, 'POST', `/portal/approvals/${request.id}/answer`, { decision: 'APPROVED', typedName: 'Paola Production', version: request.version })
    const answered = await requestRow(request.id)

    // A fresh code first; the wall (a person limited to B: 404, nothing changed). fix-pr-9: the manager's last code (the
    // NOT_ANSWERED write above ran on it) is valid for STEP_UP_VALID_MS: the clock moves past that window first.
    world.h.clock.advance(STEP_UP_VALID_MS)
    const unstepped = await as(manager.browser, 'POST', reverseUrl, { version: answered.version, reason: PUT_BACK }, 403)
    expect(unstepped.error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    const hidden = await stepped(managerB, reverseUrl, { version: answered.version, reason: PUT_BACK }, 404)
    expect(hidden.error.message).toBe('Approval request not found.')
    await session('office.p2', 'POST', reverseUrl, 404, { version: answered.version, reason: PUT_BACK })
    expect(pathOf(await stepped(manager, reverseUrl, { version: answered.version, reason: '' }, 400))).toBe('body/reason')
    expect(await requestRow(request.id)).toEqual(answered)

    const done = await stepped(manager, reverseUrl, { version: answered.version, reason: PUT_BACK })
    expect(done).toMatchObject({ override: { outcome: 'DONE', taskId: null }, effects: ['DESIGN_ASK_AGAIN'], asked: null })
    expect(done.request).toMatchObject({ status: 'APPROVED', reversed: { at: expect.any(String), byName: expect.any(String), reason: PUT_BACK }, answer: { via: 'PORTAL', typedName: 'Paola Production' } })
    // The answer itself is kept; the reversal beside it, once.
    expect(await requestRow(request.id)).toMatchObject({ status: 'APPROVED', portalPerson: alpha.id, typedName: 'Paola Production', reversedBy: manager.id, reverseReason: PUT_BACK, version: answered.version + 1 })
    expect(pathOf(await stepped(manager, reverseUrl, { version: answered.version + 1, reason: PUT_BACK }, 409))).toBe('refusal/REVERSED')
    expect((await outbox('approval_request.reversed')).map((row) => row.payload).filter((payload) => payload.requestId === request.id)).toEqual([
      { requestId: request.id, kind: 'ARTWORK', recordType: 'SalesOrder', recordId: order.orderId, partyId: world.ids.a, tellAt: expect.any(String) },
    ])
    // A reads why, never who of us.
    const page = await as(alpha.browser, 'GET', `/portal/approvals/${request.id}`)
    expect(page.request.reversed).toEqual({ at: expect.any(String), words: `Put back by us: “${PUT_BACK}”` })
    expect(page.request.decided).toMatch(/^Approved — signed by Paola Production at /)
    expect(page.request.decided.endsWith(`Put back by us. The answer counts no more: the design is asked again. “${PUT_BACK}”`), page.request.decided).toBe(true)
    expect(page.request.decided).not.toContain('We go ahead')
    expect(JSON.stringify(page)).not.toMatch(/Marco|marco\.manager/)
  })

  it("a slip of the hand: A's yes to the design of an order counts again, as it was; undone in the first seconds A hears of nothing, later A reads it; never after A was asked anew", async () => {
    const order = await world.addOrder(world.ids.a, 'RV2', '2026-11-04')
    const request = await ask('ARTWORK', 'SalesOrder', order.orderId)
    const url = `/approvals-out/${request.id}/reverse`
    await as(alpha.browser, 'POST', `/portal/approvals/${request.id}/answer`, { decision: 'APPROVED', typedName: 'Paola Production', version: request.version })
    const answered = await requestRow(request.id)
    const versionNow = async (): Promise<number> => (await requestRow(request.id)).version
    const messages = async () => (await admin<{ text: string }>(`SELECT m."bodyText" AS text FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 AND m."authorKind" = 'SYSTEM' AND m.audience = 'PARTNER' ORDER BY m.id`, [order.orderId])).map(({ text }) => text)
    const asIt = async () => (({ version: _, ...row }) => row)(await requestRow(request.id))
    /** The worker, when the time of the last taking back has come; twice, as a job that is tried again. */
    const worker = async (): Promise<boolean[]> => {
      const event = (await admin<{ id: string; payload: { requestId: string; tellAt: string } }>(`SELECT id::text AS id, payload FROM "OutboxEvent" WHERE type = 'approval_request.reversed' AND payload->>'requestId' = $1 ORDER BY "occurredAt" DESC LIMIT 1`, [request.id]))[0]!
      return [await tellReversal(system(), { eventId: event.id, payload: event.payload }, world.h.clock), await tellReversal(system(), { eventId: event.id, payload: event.payload }, world.h.clock)]
    }

    // Before the press: it may go, what it does, and what was made already (nothing here). Not for another customer's manager.
    expect(await as(manager.browser, 'GET', url)).toEqual({ possible: true, words: REVERSE_EFFECT_WORDS.DESIGN_ASK_AGAIN, twoPeople: false, made: { printedAt: null, papers: [], cut: [] } })
    await as(managerB.browser, 'GET', url, undefined, 404)
    expect(pathOf(await stepped(manager, `${url}/undo`, { version: answered.version }, 409))).toBe('refusal/NOT_REVERSED')

    // In the first seconds: A's conversation says nothing, and never will when it was undone by then.
    const back = await stepped(manager, url, { version: answered.version, reason: PUT_BACK })
    expect(back).toMatchObject({ made: { printedAt: null, papers: [], cut: [] }, request: { may: { reverse: false, undoReverse: true } } })
    await stepped(managerB, `${url}/undo`, { version: back.request.version }, 404)
    await session('office.p2', 'POST', `${url}/undo`, 404, { version: back.request.version })
    expect((await as(manager.browser, 'POST', `${url}/undo`, { version: back.request.version - 1 }, 409)).error.message).toMatch(/changed since/)
    const again = await stepped(manager, `${url}/undo`, { version: back.request.version })
    expect(again).toMatchObject({ told: false, request: { status: 'APPROVED', reversed: null, answer: { typedName: 'Paola Production' }, may: { reverse: true, undoReverse: false } } })
    expect(await asIt()).toEqual((({ version: _, ...row }) => row)(answered))
    expect(await worker()).toEqual([false, false])
    expect(await messages()).toEqual([])
    const page = await as(alpha.browser, 'GET', `/portal/approvals/${request.id}`)
    expect(page.request.reversed).toBeNull()
    expect(page.request.decided).toContain('We go ahead')
    expect((await outbox('approval_request.reversal_undone')).map((row) => row.payload).filter((payload) => payload.requestId === request.id)).toHaveLength(1)

    // Its time came: A reads it once, in one language, with their own number and never one of ours, and what we typed last and in quotation marks. A sentence that
    // stood ready in Italian reads in A's language. Undone after that, A reads that their answer counts again.
    world.h.clock.advance(1_000)
    await stepped(manager, url, { version: await versionNow(), reason: 'Ci avete chiesto una modifica.' })
    world.h.clock.advance(60_000)
    expect(await worker()).toEqual([true, false])
    expect(await stepped(manager, `${url}/undo`, { version: await versionNow() })).toMatchObject({ told: true })
    const { number, seq } = await one<{ number: string; seq: number }>('SELECT number, "customerSeq" AS seq FROM "SalesOrder" WHERE id = $1', [order.orderId])
    const read = await messages()
    expect(read).toEqual([
      `Artwork · #${seq}\nPut back by us. The answer counts no more: the design is asked again.\n“You asked us for a change.”`,
      `Artwork · #${seq}\nYour answer counts again.`,
    ])
    expect(read.join()).not.toContain(number)
    expect(read.join()).not.toContain('Marco')

  })

  it('A was asked anew, or two people decide for A: then nothing brings the old answer back', async () => {
    const order = await world.addOrder(world.ids.a, 'RV3', '2026-11-04')
    const request = await ask('ARTWORK', 'SalesOrder', order.orderId)
    const url = `/approvals-out/${request.id}/reverse`
    await as(alpha.browser, 'POST', `/portal/approvals/${request.id}/answer`, { decision: 'APPROVED', typedName: 'Paola Production', version: request.version })
    const answered = await requestRow(request.id)
    const versionNow = async (): Promise<number> => (await requestRow(request.id)).version
    const asIt = async () => (({ version: _, ...row }) => row)(await requestRow(request.id))

    // Two people decide for A: then one alone brings nothing back. A was asked anew: their new answer counts.
    await stepped(manager, url, { version: await versionNow(), reason: PUT_BACK })
    await fourEyes(true)
    try {
      expect(pathOf(await stepped(manager, `${url}/undo`, { version: await versionNow() }, 409))).toBe('refusal/TWO_PEOPLE')
      expect(await as(manager.browser, 'GET', url)).toMatchObject({ possible: false, twoPeople: true })
    } finally {
      await fourEyes(false)
    }
    world.h.clock.advance(1_000)
    const anew = await ask('ARTWORK', 'SalesOrder', order.orderId)
    expect(pathOf(await stepped(manager, `${url}/undo`, { version: await versionNow() }, 409))).toBe('refusal/ASKED_SINCE')
    const listed = await as(manager.browser, 'GET', `/approvals-out?recordType=SalesOrder&recordId=${order.orderId}`)
    expect(listed.requests.find((entry: { id: string }) => entry.id === request.id).may.undoReverse).toBe(false)
    // That question withdrawn: nobody asks them anything, and their yes may count again.
    await as(owner.browser, 'POST', `/approvals-out/${anew.id}/withdraw`, { version: anew.version })
    expect(await stepped(manager, `${url}/undo`, { version: await versionNow() })).toMatchObject({ request: { reversed: null } })
    expect(await asIt()).toEqual((({ version: _, ...row }) => row)(answered))

    // The database: the reversal goes away whole and alone, and only of a design.
    await stepped(manager, url, { version: await versionNow(), reason: PUT_BACK })
    const change = (set: string) => admin(`UPDATE "ApprovalRequest" SET ${set}, version = version + 1 WHERE id = $1`, [request.id])
    await expect(change('"reversedAt" = NULL')).rejects.toThrow(/reversed with when, by whom and why/)
    await expect(change(`"reversedAt" = NULL, "reversedById" = NULL, "reverseReason" = NULL, status = 'REFUSED', answer = 'No.'`)).rejects.toThrow(/never changes again/)
    await expect(change(`"reverseReason" = 'Another reason.'`)).rejects.toThrow(/never changes again/)
  })

  // B-PR-40 (schema wave 5/5): the database lets the reversal of a sample decision through, so it is put back.
  it("A's decided PP round goes back under review and the gate it passed waits again, and is asked again; a rejection too; a round not holding the answer: HELD", async () => {
    const row = await requestRow(decidedRequest)
    const reverseUrl = `/approvals-out/${decidedRequest}/reverse`
    // The wall first: a person limited to B reaches nothing of A's round (404, nothing changed).
    await stepped(managerB, reverseUrl, { version: row.version, reason: PUT_BACK }, 404)
    await session('office.p2', 'POST', reverseUrl, 404, { version: row.version, reason: PUT_BACK })
    expect(await one('SELECT stage::text, decision::text FROM "SampleRound" WHERE id = $1', [decidedRound.id])).toEqual({ stage: 'DECIDED', decision: 'APPROVED' })

    const done = await stepped(manager, reverseUrl, { version: row.version, reason: PUT_BACK })
    expect(done).toMatchObject({ override: { outcome: 'DONE', taskId: null }, effects: ['ROUND_UNDER_REVIEW', 'GATE_WAITING'], asked: null })
    // The request: its answer kept, the reversal beside it; the round back under review, still naming it; the gate waits again.
    expect(await requestRow(decidedRequest)).toMatchObject({ status: 'APPROVED', decidedBy: manager.id, reversedBy: manager.id, reverseReason: PUT_BACK, version: row.version + 1 })
    expect(await one('SELECT stage::text, decision::text, "decisionComments" AS comments, "decidedAt", "decidedVia"::text AS via, "decidedById"::text AS by, "approvalRequestId"::text AS request FROM "SampleRound" WHERE id = $1', [decidedRound.id]))
      .toEqual({ stage: 'UNDER_REVIEW', decision: null, comments: null, decidedAt: null, via: null, by: null, request: decidedRequest })
    expect(await one('SELECT "passedAt", "passedById" FROM "OrderGate" WHERE id = $1', [decidedGate])).toEqual({ passedAt: null, passedById: null })
    // Told: the board's card moved back, the gate changed, the reversal; OUR message on the round's thread says what it did.
    expect((await outbox('sample_round.changed')).map((entry) => entry.payload).filter((payload) => payload.sampleRoundId === decidedRound.id).at(-1)).toMatchObject({ stage: 'UNDER_REVIEW', previousStage: 'DECIDED', change: 'MOVED' })
    expect((await outbox('order_gate.changed')).map((entry) => entry.payload).filter((payload) => payload.gateId === decidedGate).at(-1)).toMatchObject({ change: 'EDITED', passed: false, partyId: world.ids.a })
    expect((await outbox('approval_request.reversed')).map((entry) => entry.payload).filter((payload) => payload.requestId === decidedRequest)).toHaveLength(1)
    const message = await one(`SELECT m.direction::text AS direction, m."bodyText" AS text FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SampleRound' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [decidedRound.id])
    expect(message.direction).toBe('OUTBOUND')
    expect(message.text).toMatch(/(Put back by us|Revocato da noi)/)
    expect([REVERSE_EFFECT_WORDS.ROUND_UNDER_REVIEW.en, REVERSE_EFFECT_WORDS.ROUND_UNDER_REVIEW.it].some((words) => message.text.includes(words))).toBe(true)
    expect(message.text).not.toContain('Marco')
    expect((await admin<{ action: string }>('SELECT action FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2', ['SampleRound', decidedRound.id])).map((entry) => entry.action)).toContain('sales.samples.reverse')
    // What it changed on the round and the gate does not come back: only the design of an order has an Undo, for us and in the database.
    expect(pathOf(await stepped(manager, `${reverseUrl}/undo`, { version: row.version + 1 }, 409))).toBe('refusal/NO_UNDO')
    await expect(admin(`UPDATE "ApprovalRequest" SET "reversedAt" = NULL, "reversedById" = NULL, "reverseReason" = NULL, version = version + 1 WHERE id = $1`, [decidedRequest])).rejects.toThrow(/never changes again/)
    // Put back once; the brand is asked again with a new request (the round is under review, nothing waits).
    expect(pathOf(await stepped(manager, reverseUrl, { version: row.version + 1, reason: PUT_BACK }, 409))).toBe('refusal/REVERSED')
    const again = await ask('SAMPLE', 'SampleRound', decidedRound.id)
    expect(again.status).toBe('OPEN')
    expect(await one('SELECT "approvalRequestId"::text AS request FROM "SampleRound" WHERE id = $1', [decidedRound.id])).toEqual({ request: again.id })

    // A rejection put back the same way: the FIT round back under review.
    const fit = await roundOf('FIT', world.ids.a)
    const first = await ask('SAMPLE', 'SampleRound', fit.id)
    await as(alpha.browser, 'POST', `/portal/approvals/${first.id}/answer`, { decision: 'REFUSED', answer: 'Made-up: the collar is too wide.', typedName: 'Paola Production', version: first.version })
    expect(await one('SELECT stage::text, decision::text FROM "SampleRound" WHERE id = $1', [fit.id])).toEqual({ stage: 'DECIDED', decision: 'REJECTED' })
    expect((await stepped(manager, `/approvals-out/${first.id}/reverse`, { version: (await requestRow(first.id)).version, reason: PUT_BACK })).effects).toEqual(['ROUND_UNDER_REVIEW'])
    expect(await one('SELECT stage::text, decision::text FROM "SampleRound" WHERE id = $1', [fit.id])).toEqual({ stage: 'UNDER_REVIEW', decision: null })

    // A round whose decision is not the answer (planted: decided at another time than the answer, the rules off): HELD in words,
    // nothing put back — the database would refuse it too (factory_sample_decision_reversed).
    const second = await ask('SAMPLE', 'SampleRound', fit.id)
    await as(alpha.browser, 'POST', `/portal/approvals/${second.id}/answer`, { decision: 'APPROVED', typedName: 'Paola Production', version: second.version })
    await world.replica([{ sql: `UPDATE "SampleRound" SET "decidedAt" = "decidedAt" - interval '1 minute' WHERE id = $1`, values: [fit.id] }])
    const held = await stepped(manager, `/approvals-out/${second.id}/reverse`, { version: (await requestRow(second.id)).version, reason: PUT_BACK }, 409)
    expect(pathOf(held)).toBe('refusal/HELD')
    expect(held.error.message).toBe(ANSWER_NOT_ON_RECORD_WORDS.SampleRound.en)
    expect((await requestRow(second.id)).reversedAt).toBeNull()
    expect(await one('SELECT stage::text, decision::text FROM "SampleRound" WHERE id = $1', [fit.id])).toEqual({ stage: 'DECIDED', decision: 'APPROVED' })
  })

  it("A's fabric swatch decided in its portal goes back to undecided, and is asked again; office.p2 cannot reverse it (404)", async () => {
    const sentAt = new Date(Date.now() - 3_600_000).toISOString()
    // fix-pr-5: a swatch of A's round (the world's jacket is shared by every company: a swatch of no round is never asked outside).
    const round = await roundOf('SIZE_SET', world.ids.a)
    const { swatch } = await as(owner.browser, 'POST', '/sales/samples/swatches', { styleId: world.w.styleId, roundId: round.id, partyId: world.ids.a, kind: 'FABRIC', itemId: lining.itemId, itemColourId: lining.colourId, sentAt }, 201)
    const request = await ask('FABRIC', 'SampleSwatch', swatch.id)
    await as(alpha.browser, 'POST', `/portal/approvals/${request.id}/answer`, { decision: 'APPROVED', typedName: 'Paola Production', version: request.version })
    expect(await one('SELECT decision::text, "decidedVia"::text AS via FROM "SampleSwatch" WHERE id = $1', [swatch.id])).toEqual({ decision: 'APPROVED', via: 'PORTAL' })
    const reverseUrl = `/approvals-out/${request.id}/reverse`
    const row = await requestRow(request.id)
    await session('office.p2', 'POST', reverseUrl, 404, { version: row.version, reason: PUT_BACK })

    const done = await stepped(manager, reverseUrl, { version: row.version, reason: PUT_BACK })
    expect(done).toMatchObject({ override: { outcome: 'DONE' }, effects: ['SWATCH_UNDECIDED'], asked: null })
    expect(await one('SELECT decision::text, "decisionComments" AS comments, "decidedAt", "decidedVia"::text AS via, "decidedById"::text AS by, "approvalRequestId"::text AS request FROM "SampleSwatch" WHERE id = $1', [swatch.id]))
      .toEqual({ decision: null, comments: null, decidedAt: null, via: null, by: null, request: request.id })
    expect((await outbox('sample_swatch.changed')).map((entry) => entry.payload).filter((payload) => payload.sampleSwatchId === swatch.id).at(-1)).toMatchObject({ change: 'UPDATED', decision: null, via: null })
    expect(await requestRow(request.id)).toMatchObject({ status: 'APPROVED', portalPerson: alpha.id, reversedBy: manager.id })
    // Asked again: a new request; its yes decides the swatch again.
    const again = await ask('FABRIC', 'SampleSwatch', swatch.id)
    await as(alpha.browser, 'POST', `/portal/approvals/${again.id}/answer`, { decision: 'APPROVED', typedName: 'Paola Production', version: again.version })
    expect(await one('SELECT decision::text, "approvalRequestId"::text AS request FROM "SampleSwatch" WHERE id = $1', [swatch.id])).toEqual({ decision: 'APPROVED', request: again.id })
  })

  it("with A's switch on, a reversal waits for a second person and is done as the person who asked for it; one alone never undoes it, also when the switch is off since", async () => {
    let granted = ''
    await fourEyes(true)
    try {
      const order = await world.addOrder(world.ids.a, 'RV2', '2026-11-05')
      const request = await ask('ARTWORK', 'SalesOrder', order.orderId)
      granted = request.id
      await as(alpha.browser, 'POST', `/portal/approvals/${request.id}/answer`, { decision: 'REFUSED', answer: 'Made-up: the logo is too small.', typedName: 'Paola Production', version: request.version })
      const answered = await requestRow(request.id)
      const asked = await stepped(manager, `/approvals-out/${request.id}/reverse`, { version: answered.version, reason: PUT_BACK })
      expect(asked).toMatchObject({ override: { outcome: 'SECOND_PERSON', words: SECOND_PERSON_WORDS }, effects: [], asked: null })
      expect(asked.request.override).toEqual({ taskId: asked.override.taskId, act: 'REVERSE' })
      expect((await requestRow(request.id)).reversedAt).toBeNull()
      const taskId = asked.override.taskId as string
      const version = (await one<{ version: number }>('SELECT version FROM "ApprovalTask" WHERE id = $1', [taskId])).version
      await stepped(await granterOf(taskId), `/approvals/tasks/${taskId}/approve`, { version, comment: null })
      expect(await requestRow(request.id)).toMatchObject({ status: 'REFUSED', reversedBy: manager.id, reverseReason: PUT_BACK })
    } finally {
      await fourEyes(false)
    }
    expect(pathOf(await stepped(manager, `/approvals-out/${granted}/reverse/undo`, { version: (await requestRow(granted)).version }, 409))).toBe('refusal/TWO_PEOPLE')
  })

  it("A's refusal of a new date put back: the date stands, A is asked again (its link once), the order no longer waits on us; a date moved since: HELD", async () => {
    // PR-24 (#3346): what A was asked on the jacket its orders make (its sample rounds and swatches, the style) makes every A order of
    // the jacket wait on A. The asks of the tests above that are still open (B-PR-40's ask again of the PP round) are withdrawn by the
    // owner who asked them first: here the order waits on us for the refused date alone, and on A for the new ask alone.
    const left = await admin<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalRequest" WHERE "partyId" = $1 AND status = 'OPEN' AND "recordType" IN ('Style', 'SampleRound', 'SampleSwatch')`, [world.ids.a])
    for (const open of left) await as(owner.browser, 'POST', `/approvals-out/${open.id}/withdraw`, { version: open.version, reason: 'Made-up: asked again later.' })
    const order = await world.addOrder(world.ids.a, 'RV3', '2026-11-06')
    await world.replica([{ sql: 'UPDATE "SalesOrderLine" SET "siteId" = $1 WHERE id = $2', values: [world.w.siteId, order.lineId] }])
    // op-fx12: a new date is counted from the order's promise as made (addOrder; today once it has passed), never from today alone:
    // on 20 Nov in Rome "today + 30" WAS the then fixed 20 Dec, refused 400 "Size 50 is promised for 2026-12-20 already."
    const promised = (await one<{ day: string }>('SELECT "promiseDate"::text AS day FROM "SalesOrder" WHERE id = $1', [order.orderId])).day
    const newDate = async (size: string, days: number) => {
      const { proposal } = await session('office.all', 'POST', `/planning/promises/order-lines/${order.lineId}/re-promise`, 200, { sizes: [{ size, date: plusDays(promised > today ? promised : today, days) }], reasonCode: 'CAPACITY' })
      const accepted = await session('office.p1', 'POST', `/planning/promises/re-promises/${proposal.id}/accept`, 200, { tell: false, askBrand: true })
      return accepted.brandAsk.requestId as string
    }
    const refused = await newDate('50', 30)
    await as(alpha.browser, 'POST', `/portal/approvals/${refused}/answer`, { decision: 'REFUSED', answer: 'Made-up: too late for our shop opening.', typedName: 'Paola Production', version: 1 })
    expect((await factsOf(order.orderId))!.waiting.on).toBe('US')
    const promises = await one<{ n: number }>('SELECT count(*)::int AS n FROM "PromiseRecord" WHERE "salesOrderLineId" = $1', [order.lineId])

    const row = await requestRow(refused)
    const done = await stepped(manager, `/approvals-out/${refused}/reverse`, { version: row.version, reason: PUT_BACK })
    expect(done.effects).toEqual(['ASK_AGAIN'])
    expect(done.asked).toEqual({ requestId: expect.any(String), url: expect.stringContaining('/l') })
    // The date stands; the new question waits on A (its task, its link); the old one is put back, its answer kept.
    expect(await one<{ n: number }>('SELECT count(*)::int AS n FROM "PromiseRecord" WHERE "salesOrderLineId" = $1', [order.lineId])).toEqual(promises)
    expect(await one(`SELECT kind::text AS kind, "recordId"::text AS "recordId", status::text AS status, "createdById"::text AS by FROM "ApprovalRequest" WHERE id = $1`, [done.asked.requestId])).toEqual({ kind: 'REPROMISE', recordId: order.orderId, status: 'OPEN', by: manager.id })
    expect(await one<{ n: number }>(`SELECT count(*)::int AS n FROM "PartnerTask" WHERE "sourceKey" = $1 AND status = 'OPEN'`, [`ApprovalRequest:${done.asked.requestId}`])).toEqual({ n: 1 })
    expect(await requestRow(refused)).toMatchObject({ status: 'REFUSED', reversedBy: manager.id })
    expect((await factsOf(order.orderId))!.waiting.on).toBe('BRAND')

    // A refusal whose date moved since: the newest date is asked from the re-promise instead (HELD, in words).
    const older = await newDate('52', 30)
    await as(alpha.browser, 'POST', `/portal/approvals/${older}/answer`, { decision: 'REFUSED', answer: 'Made-up: no.', typedName: 'Paola Production', version: 1 })
    await newDate('52', 40)
    const held = await stepped(manager, `/approvals-out/${older}/reverse`, { version: (await requestRow(older)).version, reason: PUT_BACK }, 409)
    expect(pathOf(held)).toBe('refusal/HELD')
    expect(held.error.message).toBe('The date changed again since: ask the customer about the newest one from the re-promise.')
  })
})

// ── owr-ov-a39a48 (design/finish-audit-2026-12-03 BLOCKS A48; the lead's decision 2026-12-04 12:07): the office records the customer's
// answer on a revised order or a design proof past the OWN_WORD warning (the override kit), with a reason; a signature and a
// concession stay refused; nothing of an own-word answer is put back; never by the person who asked (A49, four eyes).
describe("owr-ov-a39a48 (BLOCKS A48): the customer's own word recorded past OWN_WORD", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const OWN = { reason: 'Made-up: their buyer approved it by mail this morning.', codes: ['OWN_WORD'] }
  /**
   * A request of brand A as the owner asked it, planted (a proof is asked on a made-to-measure line this world has no route for; a
   * signature and a concession on records this world does not make): dated by the world's one clock, a minute ago.
   */
  async function planted(kind: string, recordType: string, recordId: string): Promise<{ readonly id: string; readonly version: number }> {
    const id = newId()
    const at = new Date(world.h.clock.now().getTime() - 60_000)
    await admin(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt", "createdById")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Made-up: please approve it.', $8, $9, $9, $10)`,
      [id, world.ids.tenantId, world.w.companyId, recordType, recordId, world.ids.a, kind, new Date(at.getTime() + 3 * 86_400_000), at, owner.id],
    )
    return { id, version: 1 }
  }
  const audits = (requestId: string) => admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'approvalsOut.decideForParty' AND "recordId" = $1`, [requestId])

  it('a revised order: 409 override/OWN_WORD, a wrong code is no pass; with the reason recorded (audit overridden), the wait cleared; never put back', async () => {
    const order = await world.addOrder(world.ids.a, 'OW1', '2026-11-07')
    const before = (await as(owner.browser, 'GET', `/sales/orders/${order.orderId}`)).order
    const line = before.lines[0]
    const sizes = line.sizes.map((size: Json, index: number) => ({ size: size.size, quantity: size.quantity - (index === 0 ? 1 : 0) }))
    const amended = await as(owner.browser, 'POST', `/sales/orders/${order.orderId}/amendments`, { version: before.version, reason: 'Made-up: one jacket less, as the buyer wrote.', askCustomer: true, lines: [{ id: line.id, sizes }] }, 201)
    const asked = (await as(owner.browser, 'POST', '/approvals-out', { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: amended.amendment.id, question: 'Made-up: please confirm the order as revised.', send: false }, 201)).request
    expect(asked.may).toMatchObject({ decideForParty: false }) // the owner asked it (A49)
    expect((await as(boss.browser, 'GET', `/approvals-out/${asked.id}`)).request).toMatchObject({ question: 'Made-up: please confirm the order as revised.', moneyHeld: null, may: { decideForParty: true, reverse: false } })
    // It speaks of money: who reads no prices reads that it was asked, no words of it, and who answers it; and answers nothing, whatever they send.
    const seen = (await as(manager.browser, 'GET', `/approvals-out/${asked.id}`)).request
    expect(seen).toMatchObject({ status: 'OPEN', question: null, moneyHeld: { answers: ['olivia owner'] }, may: { decideForParty: false, reverse: false } })
    const url = `/approvals-out/${asked.id}/decide-for-party`
    const body = { version: asked.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON }

    const blind = await stepped(manager, url, { ...body, override: OWN }, 403)
    expect(pathOf(blind)).toBe('refusal/MONEY')
    expect(blind.error.message).toBe('This question speaks of money. Who reads prices answers it: olivia owner.')

    // The warning (after the fresh code and the request's own refusals): nothing written.
    const warned = await stepped(boss, url, body, 409)
    expect(warned.error.issues).toMatchObject([{ path: 'override/OWN_WORD', message: "A revised order is the customer's own word: record only the answer they gave you themselves (by mail, on a PDF), and say why.", words: { en: "A revised order is the customer's own word: record only the answer they gave you themselves (by mail, on a PDF), and say why.", it: 'Ordine modificato: qui parla il cliente. Registra solo la risposta che ti ha dato di persona (per e-mail, su un PDF), e di’ perché.' } }])
    expect(pathOf(await stepped(boss, url, { ...body, override: { reason: OWN.reason, codes: ['REPLACES_WAITING'] } }, 409))).toBe('override/OWN_WORD')
    expect(await requestRow(asked.id)).toMatchObject({ status: 'OPEN', decidedBy: null })
    // A49 (four eyes) stays hard: the owner asked it, the override passes nothing for them.
    expect(pathOf(await stepped(owner, url, { ...body, override: OWN }, 403))).toBe('refusal/OWN_ASK')

    const done = await stepped(boss, url, { ...body, override: OWN })
    expect(done.override).toEqual({ outcome: 'DONE', taskId: null, words: null })
    expect(await requestRow(asked.id)).toMatchObject({ status: 'APPROVED', decidedBy: boss.id, reason: REASON, portalPerson: null, link: null })
    expect((await audits(asked.id)).map((row) => row.after)).toEqual([expect.objectContaining({ decidedForPartyById: boss.id, overridden: { codes: ['OWN_WORD'], reason: OWN.reason } })])
    // The revised order's wait is cleared, as the customer's own yes clears it (the record's settle).
    expect(await one('SELECT "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1', [order.orderId])).toEqual({ reapprovalNeededAt: null })
    // Never put back (the customer's own word), with or without a reason.
    const row = await requestRow(asked.id)
    const back = await stepped(boss, `/approvals-out/${asked.id}/reverse`, { version: row.version, reason: PUT_BACK }, 409)
    expect(pathOf(back)).toBe('refusal/OWN_WORD')
    expect(back.error.message).toBe("A revised order is the customer's own word: nobody puts their answer back.")
    expect((await requestRow(asked.id)).reversedAt).toBeNull()
    // The order's chat says what became of it, never why; the customer's own person without prices reads the same on their page; ours who read prices read all.
    const said = await admin<{ text: string }>(`SELECT m."bodyText" AS text FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1`, [order.orderId])
    const answer = said.find((message) => /Decided by us for you|Deciso da noi per voi/.test(message.text))!
    expect(answer.text).toMatch(/The words are at the question\.|Le parole sono nella domanda\./)
    expect(said.map((message) => message.text).join()).not.toContain(REASON)
    const theirs = await as(alpha.browser, 'GET', `/portal/approvals/${asked.id}?language=en`)
    expect(JSON.stringify(theirs)).not.toContain(REASON)
    expect(theirs.request.question).toMatch(/^(This question speaks of money|Questa domanda parla di soldi)/)
    expect(theirs.request.decidedForYou).toMatch(/^(Decided by us for you|Deciso da noi per voi)\.$/)
    const changes = async (person: Office) => (await as(person.browser, 'GET', `/sales/orders/${order.orderId}/changes`)).changes[0].customer
    expect(await changes(boss)).toMatchObject({ ourReason: REASON, wordsHeld: false })
    expect(await changes(manager)).toMatchObject({ decision: 'ACCEPTED', answer: null, ourReason: null, wordsHeld: true })
  })

  it('a signature and a concession stay refused (OWN_WORD), with the reason too', async () => {
    for (const [kind, recordType] of [['SIGNATURE', 'RiskAssessmentVersion'], ['CONCESSION', 'NcrConcession']] as const) {
      const request = await planted(kind, recordType, newId())
      const refused = await stepped(manager, `/approvals-out/${request.id}/decide-for-party`, { version: request.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON, override: OWN }, 409)
      expect(pathOf(refused), kind).toBe('refusal/OWN_WORD')
      expect(await requestRow(request.id), kind).toMatchObject({ status: 'OPEN', decidedBy: null })
    }
  })

  it("with A's switch on, the override goes with the second person's task and is passed again in their yes (a design proof)", async () => {
    const order = await world.addOrder(world.ids.a, 'OW2', '2026-11-08')
    const proof = await planted('PROOF', 'SalesOrderLine', order.lineId)
    await fourEyes(true)
    try {
      const url = `/approvals-out/${proof.id}/decide-for-party`
      const body = { version: proof.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON }
      // The warning comes before a second person is asked.
      expect(pathOf(await stepped(manager, url, body, 409))).toBe('override/OWN_WORD')
      expect(await one<{ n: number }>(`SELECT count(*)::int AS n FROM "ApprovalTask" WHERE kind = 'BRAND_OVERRIDE' AND "recordId" = $1`, [proof.id])).toEqual({ n: 0 })
      const asked = await stepped(manager, url, { ...body, override: OWN })
      expect(asked.override).toEqual({ outcome: 'SECOND_PERSON', taskId: expect.any(String), words: SECOND_PERSON_WORDS })
      expect(await requestRow(proof.id)).toMatchObject({ status: 'OPEN', decidedBy: null })
      const taskId = asked.override.taskId as string
      const task = await one<{ preview: Json; version: number }>('SELECT preview, version FROM "ApprovalTask" WHERE id = $1', [taskId])
      expect(task.preview.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'overrideCodes', to: ['OWN_WORD'] }), expect.objectContaining({ field: 'overrideReason', to: OWN.reason })]))
      // Four eyes (the lead's condition, 12-04): the person who records the customer's answer never grants it — the engine's own rule.
      expect(pathOf(await stepped(manager, `/approvals/tasks/${taskId}/approve`, { version: task.version, comment: 'Made-up: my own.' }, 403))).toBe('refusal/OWN_REQUEST')
      expect(await requestRow(proof.id)).toMatchObject({ status: 'OPEN', decidedBy: null })
      // The second person's yes: decided for A as the person who asked for it; the database read the override in that command.
      const granter = await granterOf(taskId)
      await stepped(granter, `/approvals/tasks/${taskId}/approve`, { version: task.version, comment: 'Made-up: the mail is on the order.' })
      expect(await requestRow(proof.id)).toMatchObject({ status: 'APPROVED', decidedBy: manager.id, reason: REASON, typedName: 'Marco Manager' })
      expect((await audits(proof.id)).map((row) => row.after)).toEqual([expect.objectContaining({ decidedForPartyById: manager.id, grantedById: granter.id, overridden: { codes: ['OWN_WORD'], reason: OWN.reason } })])
    } finally {
      await fourEyes(false)
    }
  })
})
// ── end owr-ov-a39a48 ──

// ── owr-buildc-ns9f (no-stops § 3, design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/plan-BUILD-C.md PR 3; the Owner 2026-12-05):
// the customer said yes by mail or on a PDF — the office keeps that mail or PDF with the answer it records for them (optional, never a
// new stop): a stored file of THIS request, for the office only; the customer never reads its id; a second person's yes keeps it too.
describe("owr-buildc-ns9f: the customer's mail or PDF kept with the yes we record for them", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const OWN = { reason: 'Made-up: their buyer approved it by mail this morning.', codes: ['OWN_WORD'] }
  const PDF = Buffer.from('%PDF-1.4\n% made-up mail of the buyer\n', 'utf8')
  const NAME = 'Made-up mail of the buyer.pdf'
  /** A design proof of brand A as the owner asked it, planted (this world has no route for a made-to-measure proof): a minute ago. */
  async function proofOf(lineId: string): Promise<{ readonly id: string; readonly version: number }> {
    const id = newId()
    const at = new Date(world.h.clock.now().getTime() - 60_000)
    await admin(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt", "createdById")
       VALUES ($1, $2, $3, 'SalesOrderLine', $4, $5, 'PROOF', 'Made-up: please approve the proof.', $6, $7, $7, $8)`,
      [id, world.ids.tenantId, world.w.companyId, lineId, world.ids.a, new Date(at.getTime() + 3 * 86_400_000), at, owner.id],
    )
    return { id, version: 1 }
  }
  /** The customer's mail as a file of a request (office only unless said; priced: it shows prices). */
  async function mailOf(requestId: string, shared: boolean = false, priced: boolean = false): Promise<string> {
    return (await storeGeneratedFile(world.h.files, system(), { companyId: world.w.companyId, recordType: 'ApprovalRequest', recordId: requestId, kind: 'DOCUMENT', originalName: NAME, contentType: 'application/pdf', body: PDF, ...(shared ? { visibility: ['OFFICE', 'PARTNER'], partyId: world.ids.a } : {}), ...(priced ? { priced: true } : {}) })).id
  }
  const evidenceOf = async (id: string) => (await one<{ evidence: string | null }>(`SELECT "evidenceFileId"::text AS evidence FROM "ApprovalRequest" WHERE id = $1`, [id])).evidence
  const audits = (requestId: string) => admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'approvalsOut.decideForParty' AND "recordId" = $1`, [requestId])

  it('kept with the answer when it is a file of this request for the office only; said in words otherwise, before anything is written', async () => {
    const order = await world.addOrder(world.ids.a, 'EV1', '2026-11-09')
    const proof = await proofOf(order.lineId)
    const other = await proofOf(order.lineId)
    const url = `/approvals-out/${proof.id}/decide-for-party`
    const body = { version: proof.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON, override: OWN }
    // Another request's file, a file shared with the customer, an id that names no file, a priced file for a manager who sees no
    // prices (the money wall, B-CP-014): refused in words, nothing written.
    for (const evidenceFileId of [await mailOf(other.id), await mailOf(proof.id, true), newId(), await mailOf(proof.id, false, true)]) {
      const refused = await stepped(manager, url, { ...body, evidenceFileId }, 400)
      expect(refused.error.issues).toMatchObject([{ path: 'body/evidenceFileId', message: "Add the customer's mail or PDF to this request first, for the office only, and pick it here." }])
    }
    expect(await requestRow(proof.id)).toMatchObject({ status: 'OPEN', decidedBy: null })

    const mail = await mailOf(proof.id)
    const done = await stepped(manager, url, { ...body, evidenceFileId: mail })
    expect(done.override).toEqual({ outcome: 'DONE', taskId: null, words: null })
    expect(done.request.decidedForParty).toEqual({ byName: expect.any(String), reason: REASON, heard: null, evidence: { fileId: mail, name: NAME, locked: false } })
    expect(await evidenceOf(proof.id)).toBe(mail)
    expect((await audits(proof.id)).map((row) => row.after)).toEqual([expect.objectContaining({ decidedForPartyById: manager.id, evidenceFileId: mail })])
    // The office reads it again with the request; the customer's page never names it (hidden from the party).
    expect((await as(manager.browser, 'GET', `/approvals-out/${proof.id}`)).request.decidedForParty.evidence).toEqual({ fileId: mail, name: NAME, locked: false })
    const page = await as(alpha.browser, 'GET', `/portal/approvals/${proof.id}`)
    expect(JSON.stringify(page)).not.toContain(mail)
  })

  it('optional: a yes recorded without one keeps none (never a new stop)', async () => {
    const order = await world.addOrder(world.ids.a, 'EV2', '2026-11-10')
    const proof = await proofOf(order.lineId)
    const done = await stepped(manager, `/approvals-out/${proof.id}/decide-for-party`, { version: proof.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON, override: OWN })
    expect(done.request.decidedForParty).toEqual({ byName: expect.any(String), reason: REASON, heard: null, evidence: null })
    expect(await evidenceOf(proof.id)).toBeNull()
  })

  it('marked "shows prices" later, it reads LOCKED without its name for someone who sees no prices; the owner reads it', async () => {
    const order = await world.addOrder(world.ids.a, 'EV5', '2026-11-13')
    const proof = await proofOf(order.lineId)
    const mail = await mailOf(proof.id)
    await stepped(manager, `/approvals-out/${proof.id}/decide-for-party`, { version: proof.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON, override: OWN, evidenceFileId: mail })
    await admin(`UPDATE "StoredFile" SET priced = true, version = version + 1 WHERE id = $1`, [mail])
    expect((await as(manager.browser, 'GET', `/approvals-out/${proof.id}`)).request.decidedForParty.evidence).toEqual({ fileId: mail, name: '', locked: true })
    expect((await as(owner.browser, 'GET', `/approvals-out/${proof.id}`)).request.decidedForParty.evidence).toEqual({ fileId: mail, name: NAME, locked: false })
  })

  it("an office-only file of an open request is never the customer's: not on its page, not to mark", async () => {
    const order = await world.addOrder(world.ids.a, 'EV7', '2026-11-15')
    const proof = await proofOf(order.lineId)
    const mail = await mailOf(proof.id)
    const shared = await mailOf(proof.id, true)
    const page = await as(alpha.browser, 'GET', `/portal/approvals/${proof.id}`)
    expect(page.files.map((file: Json) => file.id)).toEqual([shared])
    const marked = await as(alpha.browser, 'POST', `/portal/approvals/${proof.id}/answer`, { decision: 'APPROVED_WITH_CHANGES', answer: 'Made-up: darker thread.', typedName: 'Paola Production', version: proof.version, markup: { fileId: mail, page: 1, shapes: [{ kind: 'arrow', from: { x: 0.2, y: 0.2 }, to: { x: 0.6, y: 0.5 } }], note: 'Made-up: here.' } }, 400)
    expect(marked.error.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'body/markup/fileId', message: 'Mark one of the photos or files of this request.' })]))
    expect(await requestRow(proof.id)).toMatchObject({ status: 'OPEN' })
  })

  it('the database keeps it only with an answer the office recorded, and never puts it on afterwards', async () => {
    const order = await world.addOrder(world.ids.a, 'EV3', '2026-11-11')
    const open = await proofOf(order.lineId)
    const mail = await mailOf(open.id)
    // An open request takes none (for every login, the owner's too).
    await expect(admin(`UPDATE "ApprovalRequest" SET "evidenceFileId" = $2, version = version + 1 WHERE id = $1`, [open.id, mail])).rejects.toThrow(/keeps the customer's mail or PDF only with an answer the office recorded/)
    // Recorded without one: it never comes later (an answered request never changes).
    await stepped(manager, `/approvals-out/${open.id}/decide-for-party`, { version: open.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON, override: OWN })
    await expect(admin(`UPDATE "ApprovalRequest" SET "evidenceFileId" = $2, version = version + 1 WHERE id = $1`, [open.id, mail])).rejects.toThrow(/never changes again/)
  })

  it("the database refuses another request's file or one shared with the customer, past the app too", async () => {
    const order = await world.addOrder(world.ids.a, 'EV6', '2026-11-14')
    // An artwork (not the customer's own word: no OWN_WORD warning stands before the file's check), planted a minute ago.
    const proof = { id: newId() }
    const at = new Date(world.h.clock.now().getTime() - 60_000)
    await admin(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt", "createdById")
       VALUES ($1, $2, $3, 'SalesOrderLine', $4, $5, 'ARTWORK', 'Made-up: please approve the artwork.', $6, $7, $7, $8)`,
      [proof.id, world.ids.tenantId, world.w.companyId, order.lineId, world.ids.a, new Date(at.getTime() + 3 * 86_400_000), at, owner.id],
    )
    const other = await proofOf(order.lineId)
    const answer = (fileId: string) =>
      admin(
        `UPDATE "ApprovalRequest" SET status = 'APPROVED', "answeredAt" = "createdAt" + interval '1 second', "typedName" = 'Marco Manager', "answerRequestId" = 'ns9f-db',
                "decidedForPartyById" = $2, "decidedForPartyReason" = $3, "evidenceFileId" = $4, version = version + 1, "updatedAt" = now() WHERE id = $1`,
        [proof.id, manager.id, REASON, fileId],
      )
    await expect(answer(await mailOf(other.id))).rejects.toThrow(/is a stored file of the request, for the office only/)
    await expect(answer(await mailOf(proof.id, true))).rejects.toThrow(/is a stored file of the request, for the office only/)
    expect(await requestRow(proof.id)).toMatchObject({ status: 'OPEN', decidedBy: null })
    // Its own office-only file goes (the same write).
    const mail = await mailOf(proof.id)
    await answer(mail)
    expect(await evidenceOf(proof.id)).toBe(mail)
  })

  it("with A's switch on, the mail rides on the second person's task (they read it first) and their yes keeps it", async () => {
    const order = await world.addOrder(world.ids.a, 'EV4', '2026-11-12')
    const proof = await proofOf(order.lineId)
    const mail = await mailOf(proof.id)
    await fourEyes(true)
    try {
      const asked = await stepped(manager, `/approvals-out/${proof.id}/decide-for-party`, { version: proof.version, decision: 'APPROVED', typedName: 'Marco Manager', reason: REASON, override: OWN, evidenceFileId: mail })
      expect(asked.override).toEqual({ outcome: 'SECOND_PERSON', taskId: expect.any(String), words: SECOND_PERSON_WORDS })
      expect(await evidenceOf(proof.id)).toBeNull()
      const taskId = asked.override.taskId as string
      const task = await one<{ preview: Json; version: number }>('SELECT preview, version FROM "ApprovalTask" WHERE id = $1', [taskId])
      expect(task.preview.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'evidenceFileId', to: mail })]))
      const granter = await granterOf(taskId)
      await stepped(granter, `/approvals/tasks/${taskId}/approve`, { version: task.version, comment: 'Made-up: I read their mail.' })
      expect(await requestRow(proof.id)).toMatchObject({ status: 'APPROVED', decidedBy: manager.id })
      expect(await evidenceOf(proof.id)).toBe(mail)
    } finally {
      await fourEyes(false)
    }
  })
})
// ── end owr-buildc-ns9f ──
