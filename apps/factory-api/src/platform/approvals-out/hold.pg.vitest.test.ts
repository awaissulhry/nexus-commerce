import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { HOLD_MS, HOLD_REFUSALS } from '@nexus/factory-domain/approvals-out/hold'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { freshGuard } from '../auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, startHarness, type Harness } from '../auth/sessions/testing/harness'
import { storeGeneratedFile } from '../files/files'
import { partnerCallers } from '../outbox/dispatch'
import { systemContext } from '../outbox/system'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'
import { giveHeld } from './hold-give'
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
async function design(): Promise<{ id: string; version: number; orderId: string }> {
  const recordId = orderIds[used++ % orderIds.length]!
  const file = (await storeGeneratedFile(h.files, system(), { companyId: world.companyA, recordType: 'PortalOrderRequest', recordId, kind: 'PHOTO', originalName: 'Made-up suit front.png', contentType: 'image/png', body: PNG })).id
  const made = await as(owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'PortalOrderRequest', recordId, question: 'Made-up: is the design of your race suits right?', fileIds: [file], send: false }, 201)
  return { id: made.request.id, version: 1, orderId: recordId }
}
const statusOf = async (id: string) => (await one<{ status: string }>('SELECT status FROM "ApprovalRequest" WHERE id = $1', [id])).status
/** Is there a hashed address on it: the proof of who pressed. */
const proofOf = async (id: string) => (await one<{ proof: boolean }>('SELECT "ipHash" IS NOT NULL OR "userAgent" IS NOT NULL AS proof FROM "ApprovalAnswerHold" WHERE id = $1', [id])).proof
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
    expect(Date.parse(answer.undoUntil) - h.clock.now().getTime()).toBeGreaterThan(8_000)
    expect([await statusOf(first.id), await statusOf(second.id)]).toEqual(['OPEN', 'OPEN'])
    expect(await listed(buyer, first.id)).toMatchObject({ held: { decision: 'APPROVED' }, may: { answer: false } })
    expect((await as(buyer, 'GET', '/portal/approvals/holds')).items).toHaveLength(2)
    const holds = (answer.rows as Json[]).map((row) => row.holdId as string)
    // Too early: nothing is given.
    expect(await give(holds[0]!)).toBe('NOTHING')
    expect(await proofOf(holds[0]!)).toBe(true)
    h.clock.advance(HOLD_MS + 100)
    expect([await give(holds[0]!), await give(holds[1]!)]).toEqual(['GIVEN', 'GIVEN'])
    expect(await give(holds[0]!)).toBe('NOTHING')
    // The proof is on the answer now, and only there.
    expect([await proofOf(holds[0]!), await proofOf(holds[1]!)]).toEqual([false, false])
    expect((await one<{ proof: boolean }>('SELECT "answerIpHash" IS NOT NULL AS proof FROM "ApprovalRequest" WHERE id = $1', [first.id])).proof).toBe(true)
    const row = await one('SELECT status, "typedName", "answeredByUserId", answer FROM "ApprovalRequest" WHERE id = $1', [second.id])
    expect(row).toEqual({ status: 'REFUSED', typedName: world.people.buyer.name, answeredByUserId: world.people.buyer.id, answer: 'Made-up: the number is too small.' })
    // Settled as every answer: once, on the order's thread.
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'approvalsOut.settle' AND "recordId" = $1`, [first.id])).n).toBe(1)
    expect(await one('SELECT audience::text AS audience, "actorId" FROM "AuditLog" WHERE action = $1 AND "recordId" = $2', ['approvalsOut.answer', first.id])).toEqual({ audience: 'PARTNER', actorId: world.people.buyer.id })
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
    expect(await proofOf(holdId)).toBe(true)
    expect((await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [holdId] })).rows).toEqual([{ holdId, requestId: ask.id, takenBack: true, refusal: null }])
    // Taken back: nothing is left to prove.
    expect(await proofOf(holdId)).toBe(false)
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
    expect(await holdOf(again.rows[0].holdId)).toMatchObject({ state: 'GIVEN', signedAs: world.people.buyer.name })
    expect(await statusOf(ask.id)).toBe('APPROVED')
    // Too late to take back: said, not done.
    expect((await as(buyer, 'POST', '/portal/approvals/holds/undo', { holdIds: [again.rows[0].holdId] })).rows[0]).toMatchObject({ takenBack: false, refusal: { message: HOLD_REFUSALS.FINAL.it } })
  })

  it('what the factory took back meanwhile is not answered', async () => {
    const ask = await design()
    const { rows } = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })
    await as(owner, 'POST', `/approvals-out/${ask.id}/withdraw`, { version: 1, reason: 'Made-up: a newer drawing comes.' })
    h.clock.advance(HOLD_MS + 100)
    expect(await give(rows[0].holdId)).toBe('REFUSED')
    expect(await proofOf(rows[0].holdId)).toBe(false)
    expect(await statusOf(ask.id)).toBe('WITHDRAWN')
  })

  it('walls: the other customer neither reads nor answers nor takes back; no right, no answer; an old version is refused', async () => {
    const ask = await design()
    expect(await as(other, 'POST', '/portal/approvals/hold', { answers: [yes(ask)] })).toEqual({ rows: [], notFound: 1, undoUntil: null })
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
    for (const wrong of [`"signedAs" = '—'`, `"answer" = 'Made-up'`, `"ipHash" = 'made-up'`, `"userAgent" = 'made-up'`]) await expect(admin(`UPDATE "ApprovalAnswerHold" SET ${wrong} WHERE id = $1`, [rows[0].holdId]), wrong).rejects.toThrow(/never changes again/)
    // Whoever ends one and forgets its proof (an app of before): the database takes it away in the same act.
    const last = await as(buyer, 'POST', '/portal/approvals/hold', { answers: [yes(await design())] })
    const lastId = last.rows[0].holdId as string
    expect(await proofOf(lastId)).toBe(true)
    await admin(`UPDATE "ApprovalAnswerHold" SET state = 'TAKEN_BACK', "endedAt" = "createdAt", version = version + 1 WHERE id = $1`, [lastId])
    expect(await proofOf(lastId)).toBe(false)
  })
})
