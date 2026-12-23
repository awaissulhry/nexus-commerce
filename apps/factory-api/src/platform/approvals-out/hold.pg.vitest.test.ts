import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { HOLD_MS, HOLD_REFUSALS } from '@nexus/factory-domain/approvals-out/hold'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { callerFor, command } from '../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { freshGuard } from '../auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, startHarness, type Harness } from '../auth/sessions/testing/harness'
import { storeGeneratedFile } from '../files/files'
import { partnerCallers } from '../outbox/dispatch'
import { systemContext } from '../outbox/system'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'
import { partnerFanOut } from '../portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../portal/notifications/mail'
import { giveHeld, untilDue } from './hold-give'
import { decideForPartyInCommand } from './override-acts'
import { sweepApprovals } from './sweep'

/**
 * An answer the customer can take back for some seconds (./hold.ts, ./hold-give.ts), on a throwaway PostgreSQL 17 database from the
 * migrations (row-level security, the partner role's grants and the guards are real): two customers with a portal, their people signed in by
 * e-mail code, designs asked on customer A's sent order. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/approvals-out/hold`.
 *
 *   press     one press answers several, each on its own; signed with the signed-in name; the request stays open and the office hears nothing
 *   undo      takes them back, also twice; later they are asked again
 *   the end   the worker makes it the answer once, settled as any other; a closed page loses nothing; the sweep gives what the worker missed
 *   late      after the end nothing is taken back; what moved on meanwhile is not answered
 *   not taken an answer that could not be given is said to the person who gave it, with why; a person who may not answer any more: to the
 *             customer's admin too
 *   the time  of an answer is the time of the press, also when the worker is an hour late
 *   one       while an answer waits, no other door answers (a mail's link, the factory deciding for the customer)
 *   walls     customer B neither reads, answers nor takes back; a person without the right gets no; the law's kinds keep their own window
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let reader: Browser
let other: Browser
let owner: Browser
const NS = 'holdans'
const P3 = seedUuid(NS, 'party:P3')
const betaBuyer: Person = { id: newId(), email: `berta.buyer.${NS}@brand-beta.example`, name: 'Berta Buyer' }
const boss: Person = { id: newId(), email: `ada.admin.${NS}@brand-alpha.example`, name: 'Ada Admin' }
const deputy: Person = { id: newId(), email: `dan.deputy.${NS}@brand-alpha.example`, name: 'Dan Deputy' }
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const system = () => callerFor(h.database, systemContext(world.tenantId, newId()))
const give = (holdId: string) => giveHeld({ system: system(), asPartner: partnerCallers(h.database, { tenantId: world.tenantId, correlationId: `give-${newId()}` }) }, holdId, h.clock)
const log = { info() {}, warn() {}, error() {} } as never

async function as(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200, key: string = newId()): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `hold-${key}` } })
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const orderIds: string[] = []
let used = 0
/** A fresh design asked of customer A on one of its open orders (one open design per order). */
async function design(): Promise<{ id: string; version: number; orderId: string; url: string }> {
  const recordId = orderIds[used++ % orderIds.length]!
  // What an earlier case left open on this order is taken back first.
  for (const open of await admin<{ id: string; version: number }>(`SELECT id::text AS id, version FROM "ApprovalRequest" WHERE "recordId" = $1 AND status = 'OPEN' AND kind = 'ARTWORK'`, [recordId])) await as(owner, 'POST', `/approvals-out/${open.id}/withdraw`, { version: open.version, reason: 'Made-up: asked again.' })
  const file = (await storeGeneratedFile(h.files, system(), { companyId: world.companyA, recordType: 'PortalOrderRequest', recordId, kind: 'PHOTO', originalName: 'Made-up suit front.png', contentType: 'image/png', body: PNG })).id
  const made = await as(owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'PortalOrderRequest', recordId, question: 'Made-up: is the design of your race suits right?', fileIds: [file], send: false }, 201)
  return { id: made.request.id, version: 1, orderId: recordId, url: made.url as string }
}
const statusOf = async (id: string) => (await one<{ status: string }>('SELECT status FROM "ApprovalRequest" WHERE id = $1', [id])).status
const holdOf = (id: string) => one('SELECT state, "signedAs", "endedAt" FROM "ApprovalAnswerHold" WHERE id = $1', [id])
const yes = (ask: { id: string; version: number }, over: Json = {}) => ({ requestId: ask.id, version: ask.version, decision: 'APPROVED', ...over })
const listed = async (browser: Browser, id: string): Promise<Json | undefined> => ((await as(browser, 'GET', '/portal/approvals?state=OPEN')).items as Json[]).find((row) => row.id === id)

beforeAll(async () => {
  h = await startHarness('hold_answers')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [world.tenantId])
  await inTenant(h, world, async (client) => {
    await client.portalSettings.upsert({ where: { id: P3 }, create: { id: P3, partyId: P3, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: betaBuyer.id, email: betaBuyer.email, displayName: betaBuyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const hold = async (userId: string, partyId: string, keys: readonly string[]) => {
      for (const key of keys) {
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      }
    }
    await hold(betaBuyer.id, P3, ['customer-buyer', 'partner-approve'])
    await hold(world.people.buyer.id, world.p1, ['partner-approve'])
    for (const person of [boss, deputy]) await client.user.create({ data: { id: person.id, email: person.email, displayName: person.name, status: 'ACTIVE', audience: 'PARTNER', partyId: world.p1, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    await hold(boss.id, world.p1, ['customer-admin'])
    await hold(deputy.id, world.p1, ['customer-buyer', 'partner-approve'])
  })
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `olga.owner.${NS}@seed-a.example.com`, role: 'owner' })
  owner = new Browser(h.app)
  expect((await owner.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, owner)
  buyer = await signIn(h, world, world.people.buyer)
  reader = await signIn(h, world, world.people.viewer)
  other = await signIn(h, world, betaBuyer)
  orderIds.push(...(await admin<{ id: string }>(`SELECT id::text AS id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "partyId" = $2 AND status IN ('SENT', 'DRAFT') ORDER BY id`, [world.tenantId, world.p1])).map((row) => row.id))
  expect(orderIds.length).toBeGreaterThanOrEqual(2)
  // The seeds took their time on the database's own clock: an answer is never before its question.
  if (h.clock.now().getTime() < Date.now()) h.clock.set(new Date())
}, 300_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  await h?.close()
})

describe('an answer that can be taken back', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('one press answers two; the office hears nothing; the worker makes them the answers, signed with the person\'s own name', async () => {
    const [first, second] = [await design(), await design()]
    const seen = await listed(buyer, first.id)
    expect(seen).toMatchObject({ version: 1, may: { answer: true }, held: null, files: [expect.objectContaining({ contentType: 'image/png' })] })
    const answer = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(first), yes(second, { decision: 'REFUSED', answer: 'Made-up: the number is too small.' })] })
    expect(answer).toMatchObject({ notFound: 0, rows: [{ requestId: first.id, held: true, refusal: null }, { requestId: second.id, held: true, refusal: null }] })
    // The seconds are the server's own: a wrong clock at the customer changes nothing.
    expect(answer.undoSeconds).toBeGreaterThan(8)
    expect(answer.undoSeconds).toBeLessThanOrEqual(10)
    expect([await statusOf(first.id), await statusOf(second.id)]).toEqual(['OPEN', 'OPEN'])
    expect(await listed(buyer, first.id)).toMatchObject({ held: { decision: 'APPROVED' }, may: { answer: false } })
    expect((await as(buyer, 'GET', '/portal/approvals/holds')).items).toHaveLength(2)
    const holds = (answer.rows as Json[]).map((row) => row.holdId as string)
    // Too early: nothing is given.
    expect(await give(holds[0]!)).toBe('NOTHING')
    h.clock.advance(HOLD_MS + 100)
    expect([await give(holds[0]!), await give(holds[1]!)]).toEqual(['GIVEN', 'GIVEN'])
    expect(await give(holds[0]!)).toBe('NOTHING')
    const row = await one('SELECT status, "typedName", "answeredByUserId", answer FROM "ApprovalRequest" WHERE id = $1', [second.id])
    expect(row).toEqual({ status: 'REFUSED', typedName: world.people.buyer.name, answeredByUserId: world.people.buyer.id, answer: 'Made-up: the number is too small.' })
    // Settled as every answer: once, on the order's thread.
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'approvalsOut.settle' AND "recordId" = $1`, [first.id])).n).toBe(1)
    expect(await one('SELECT audience::text AS audience, "actorId" FROM "AuditLog" WHERE action = $1 AND "recordId" = $2', ['approvalsOut.answer', first.id])).toEqual({ audience: 'PARTNER', actorId: world.people.buyer.id })
  })

  it('while it can be taken back the order waits for nobody; taken back, it waits again', async () => {
    const ask = await design()
    const waitsOn = async () => {
      const { request } = await as(buyer, 'GET', `/portal/order-requests/${ask.orderId}`)
      return { rows: (request.waits.forYou as Json[]).filter((row) => row.door.id === ask.id).length, design: request.designApproval?.requestId ?? null }
    }
    expect(await waitsOn()).toEqual({ rows: 1, design: ask.id })
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    expect(await waitsOn()).toEqual({ rows: 0, design: null })
    await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [rows[0].holdId] })
    expect(await waitsOn()).toEqual({ rows: 1, design: ask.id })
  })

  it('Undo takes it back, pressed twice too; the design is asked again and answered later', async () => {
    const ask = await design()
    const key = newId()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] }, 200, key)
    // The same press again (a lost answer) is the same one.
    expect((await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] }, 200, key)).rows).toEqual(rows)
    const holdId = rows[0].holdId as string
    // A second answer beside it, by any door, is refused in words.
    expect((await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })).rows[0]).toMatchObject({ held: false, refusal: { message: HOLD_REFUSALS.WAITS_ALREADY.it } })
    await as(buyer, 'POST', `/portal/approvals/${ask.id}/answer`, { decision: 'APPROVED', typedName: 'Made Up', version: 1 }, 409)
    expect((await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [holdId] })).rows).toEqual([{ holdId, requestId: ask.id, takenBack: true, refusal: null }])
    expect((await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [holdId] })).rows[0].takenBack).toBe(true)
    h.clock.advance(HOLD_MS + 100)
    expect(await give(holdId)).toBe('NOTHING')
    expect(await statusOf(ask.id)).toBe('OPEN')
    expect(await listed(buyer, ask.id)).toMatchObject({ held: null, may: { answer: true } })
    const again = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    h.clock.advance(HOLD_MS + 100)
    // The worker missed it: the sweep gives it, a minute later.
    h.clock.advance(61_000)
    expect((await sweepApprovals({ database: h.database, log, clock: h.clock })).failed).toBe(0)
    expect(await holdOf(again.rows[0].holdId)).toEqual({ state: 'GIVEN', signedAs: '—', endedAt: expect.any(Date) })
    expect((await one('SELECT "typedName" FROM "ApprovalRequest" WHERE id = $1', [ask.id])).typedName).toBe(world.people.buyer.name)
    expect(await statusOf(ask.id)).toBe('APPROVED')
    // Too late to take back: said, not done.
    expect((await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [again.rows[0].holdId] })).rows[0]).toMatchObject({ takenBack: false, refusal: { message: HOLD_REFUSALS.FINAL.it } })
  })

  /** The customer's news of one kept answer: the event's notices, made as the worker makes them. */
  const newsOf = async (holdId: string) => {
    const rows = await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'approval_request.answer_not_taken' AND payload->>'holdId' = $2`, [world.tenantId, holdId])
    for (const row of rows)
      await partnerFanOut(system(), { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, occurredAt: row.occurredAt.toISOString(), actorId: row.actorId, payload: row.payload } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const told = await admin<{ personId: string; messageKey: string }>(`SELECT n."userId"::text AS "personId", n."messageKey" FROM "Notification" n WHERE n."tenantId" = $1 AND n."eventId" = ANY($2::uuid[]) ORDER BY n."messageKey"`, [world.tenantId, rows.map((row) => row.id)])
    return { reasons: rows.map((row) => row.payload.reason), told }
  }

  it('an answer that was not taken is said to the person who gave it, with why; nobody of the other customer hears it', async () => {
    const ask = await design()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    await as(owner, 'POST', `/approvals-out/${ask.id}/withdraw`, { version: 1, reason: 'Made-up: a newer drawing comes.' })
    h.clock.advance(HOLD_MS + 100)
    expect(await give(rows[0].holdId)).toBe('REFUSED')
    expect(await newsOf(rows[0].holdId)).toEqual({ reasons: ['WITHDRAWN'], told: [{ personId: world.people.buyer.id, messageKey: 'portal.answer.withdrawn' }] })
    // One that was given or taken back tells nobody.
    const other = await design()
    const again = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(other)] })
    await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [again.rows[0].holdId] })
    expect(await newsOf(again.rows[0].holdId)).toEqual({ reasons: [], told: [] })
  })

  it('the right is asked again at the end: gone meanwhile, nothing is answered and the person and the admin of the customer read it', async () => {
    const ask = await design()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    const grants = await admin<{ id: string }>(`SELECT a.id FROM "RoleAssignment" a JOIN "Role" r ON r."tenantId" = a."tenantId" AND r.id = a."roleId" WHERE a."userId" = $1 AND r.key = 'partner-approve' AND a."validTo" IS NULL`, [world.people.buyer.id])
    await admin(`UPDATE "RoleAssignment" SET "validTo" = $2 WHERE id = $1`, [grants[0]!.id, h.clock.now()])
    try {
      h.clock.advance(HOLD_MS + 100)
      expect(await give(rows[0].holdId)).toBe('REFUSED')
      expect(await statusOf(ask.id)).toBe('OPEN')
      const news = await newsOf(rows[0].holdId)
      expect(news.reasons).toEqual(['NO_RIGHT'])
      expect(news.told.map((row) => row.messageKey).every((key) => key === 'portal.answer.no_right')).toBe(true)
      expect(news.told.map((row) => row.personId).sort()).toEqual([world.people.buyer.id, boss.id].sort())
    } finally {
      await admin(`UPDATE "RoleAssignment" SET "validTo" = NULL WHERE id = $1`, [grants[0]!.id])
    }
  })

  it('while an answer waits no other door answers: not the mail\'s link, not the factory for the customer', async () => {
    const ask = await design()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    // The factory's own decision for the customer (its command: the route asks a fresh code first).
    const order = { act: 'DECIDE_FOR', decision: 'REFUSED', answer: 'Made-up: they said no on the phone.', typedName: 'Made Up', reason: 'Made-up: a call this morning.' } as const
    await expect(command(system(), { name: 'test.decide', input: { id: ask.id } }, (tools) => decideForPartyInCommand(tools, { requestId: ask.id, version: 1, deciderId: newId(), order, evidence: null, grantedById: null }))).rejects.toThrow(HOLD_REFUSALS.ANSWERING.en)
    // A colleague's answer by the link of the mail, at the same moment.
    const token = decodeURIComponent(/#token=(\S+)/.exec(ask.url)![1]!)
    const answer = await h.app.inject({ method: 'POST', url: '/link/approval/refuse?language=en', headers: { 'x-factory-link': token, 'idempotency-key': `link-${newId()}` }, payload: { answer: 'Made-up: no.', typedName: 'Made Up' } })
    expect([answer.statusCode, answer.json().error?.message ?? answer.json().message]).toEqual([409, HOLD_REFUSALS.WAITS_ALREADY.en])
    h.clock.advance(HOLD_MS + 100)
    expect(await give(rows[0].holdId)).toBe('GIVEN')
    expect(await statusOf(ask.id)).toBe('APPROVED')
  })

  it('the factory reads neither what was answered and taken back, nor an act of its own in it; who took it back stands on the row', async () => {
    const ask = await design()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask, { decision: 'REFUSED', answer: 'Made-up: not like this.' })] })
    await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [rows[0].holdId] })
    const written = await admin<{ audience: string; actorId: string; before: Json; after: Json }>(`SELECT audience::text AS audience, "actorId"::text AS "actorId", before, after FROM "AuditLog" WHERE action IN ('approvalsOut.hold', 'approvalsOut.holdUndo') AND "recordId" = $1`, [ask.id])
    expect(written.map(({ audience, actorId }) => ({ audience, actorId }))).toEqual([{ audience: 'PARTNER', actorId: world.people.buyer.id }, { audience: 'PARTNER', actorId: world.people.buyer.id }])
    expect(JSON.stringify(written)).not.toMatch(/REFUSED|not like this/)
    expect(await one('SELECT "endedById"::text AS by FROM "ApprovalAnswerHold" WHERE id = $1', [rows[0].holdId])).toEqual({ by: world.people.buyer.id })
  })

  it('one takes back only the own answer; the customer\'s admin every one', async () => {
    const [first, second] = [await design(), await design()]
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(first), yes(second)] })
    const colleague = await signIn(h, world, deputy)
    expect((await as(colleague, 'POST', '/portal/approvals/holds/undo', { holdIds: [rows[0].holdId] })).rows[0]).toMatchObject({ takenBack: false, refusal: { message: HOLD_REFUSALS.NOT_YOURS.en.replaceAll('{name}', world.people.buyer.name) } })
    const admin = await signIn(h, world, boss)
    expect((await as(admin, 'POST', '/portal/approvals/holds/undo', { holdIds: [rows[0].holdId] })).rows[0]).toMatchObject({ takenBack: true })
    await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [rows[1].holdId] })
  })

  it('what the factory took back meanwhile is not answered', async () => {
    const ask = await design()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    await as(owner, 'POST', `/approvals-out/${ask.id}/withdraw`, { version: 1, reason: 'Made-up: a newer drawing comes.' })
    h.clock.advance(HOLD_MS + 100)
    expect(await give(rows[0].holdId)).toBe('REFUSED')
    expect(await statusOf(ask.id)).toBe('WITHDRAWN')
  })

  it('walls: the other customer neither reads nor answers nor takes back; no right, no answer; an old version is refused', async () => {
    const ask = await design()
    expect(await as(other, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })).toEqual({ rows: [], notFound: 1, undoSeconds: null })
    expect(await listed(other, ask.id)).toBeUndefined()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    expect((await as(other, 'GET', '/portal/approvals/holds')).items).toEqual([])
    expect(await as(other, 'POST', '/portal/approvals/holds/undo', { holdIds: [rows[0].holdId] })).toEqual({ rows: [], notFound: 1 })
    expect((await holdOf(rows[0].holdId)).state).toBe('WAITING')
    await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [rows[0].holdId] })
    await as(reader, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] }, 403)
    expect((await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask, { version: 7 })] })).rows[0].held).toBe(false)
    // The database itself: a kept answer never changes after its end, is never deleted, and there is one for a request.
    await expect(admin(`UPDATE "ApprovalAnswerHold" SET state = 'WAITING', "endedAt" = NULL, version = version + 1 WHERE id = $1`, [rows[0].holdId])).rejects.toThrow(/never changes again/)
    await expect(admin(`DELETE FROM "ApprovalAnswerHold" WHERE id = $1`, [rows[0].holdId])).rejects.toThrow(/never deleted/)
  })

  // Last: the hour signs everybody out.
  it('the time of the answer is the time of the press, also an hour late; "late" is measured from it', async () => {
    const ask = await design()
    const pressed = h.clock.now().getTime()
    await admin(`UPDATE "ApprovalRequest" SET "dueAt" = $2 WHERE id = $1`, [ask.id, new Date(pressed + 30 * 60_000)])
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    h.clock.advance(60 * 60_000)
    expect(await give(rows[0].holdId)).toBe('GIVEN')
    const row = await one<{ answeredAt: Date }>('SELECT "answeredAt" FROM "ApprovalRequest" WHERE id = $1', [ask.id])
    expect(Math.abs(row.answeredAt.getTime() - pressed)).toBeLessThan(5_000)
    const { after } = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'approvalsOut.answer' AND "recordId" = $1`, [ask.id])
    expect(after.late).toBeUndefined()
  })
})

describe('a timer that fires a moment early', () => {
  it('looks again until the time is there; a clock that never gets there is an error, so the queue tries again', async () => {
    let now = Date.parse('2026-12-22T10:00:00.000Z')
    const clock = { now: () => new Date(now) }
    const waits: number[] = []
    await untilDue('2026-12-22T10:00:02.000Z', clock, async (ms) => { waits.push(ms); now += Math.floor(ms * 0.9) })
    expect(waits.length).toBeGreaterThan(1)
    await expect(untilDue('2026-12-22T11:00:00.000Z', clock, async () => undefined)).rejects.toThrow(/tried again/)
  })
})
