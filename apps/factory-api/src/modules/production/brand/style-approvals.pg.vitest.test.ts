import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { callerFor } from '../../../core/command'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { storeGeneratedFile } from '../../../platform/files/files'
import { RELAY_SETTINGS, relayTenant } from '../../../platform/outbox/relay'
import { systemContext } from '../../../platform/outbox/system'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { urgencyWorld, type UrgencyWorld } from '../testing/urgency-world'
import { brandKeeperHandler, ordersOfEvent } from './keeper'

/**
 * PR-24 — a customer's withdrawn ask leaves its order as it was, and what it was asked to approve on the jacket its order makes
 * counts as waiting on it (production plan 07-control §4.1 "an open approval request on the order, its rounds, swatches …"; the
 * Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand. But we, as the production unit,
 * should be able to see it all. And manage it all as well."; the Owner's honesty rule: every displayed value is a real reading).
 *
 * Seen on the seed (the video copy): SEED-SO-0001 (SEED-PO-77, "Your order 1") read "Waiting on you" and My production's bar
 * "Approve 1"; the customer asked a pause and withdrew it, and the order read "Waiting on us", the bar "Approve" with no count
 * and held as "nothing waits" — while Approve N still listed the customer's fit sample of the jacket the order makes. The ask and
 * its withdrawal were never the cause: they only made the keeper read the order again, and the keeper skipped every approval asked
 * on the order's style (its own, its sample rounds, its swatches) that Approve N reads as waiting on the order.
 *
 * On the local stack through the real app (../testing/urgency-world.ts): brand A = the seeds' P1, brand B = the threads' second
 * brand, each with an order of the SAME jacket (the world's own style, no brand's); the office owner asks A to approve a
 * pre-production round of that jacket that no gate of A's order names; A's buyer asks a pause from its portal and withdraws it;
 * the keeper runs as the worker runs it (the real relay hands each event to `production.brandKeeper` only).
 *
 *   A        its order waits on it, since the ask; My production's row "Waiting on you"; Approve N lists the round (1)
 *   B        its order of the same jacket keeps waiting on us; its Approve N lists nothing of A; the style's events never name it
 *   ask      a pause asked, then withdrawn: who the order waits on, since when, the row and Approve's count exactly as before
 *   answered A approves the round from Approve N: the keeper follows the answer, the order waits on us again
 *
 * Every name, address and number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/brand/style-approvals`.
 */

let world: UrgencyWorld
const NS = 'pr24-style-approvals'
type Json = Record<string, any>
type Office = Awaited<ReturnType<UrgencyWorld['officePerson']>>
type Portal = Awaited<ReturnType<UrgencyWorld['portalPerson']>>
let owner: Office
let buyerA: Portal
let buyerB: Portal
const O = {} as Record<'a' | 'b', string>
const R = {} as { round: string }
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')

const admin = <R = Json>(sql: string, values: unknown[] = []) => world.admin<R>(sql, values)
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const system = () => callerFor(world.h.database, systemContext(world.ids.tenantId, newId()))
const freshKey = () => `pr24-${newId()}`

async function send(person: Office | Portal, method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const answer = method === 'GET' ? await person.browser.send('GET', url) : await person.browser.send('POST', url, body ?? {}, { headers: { 'idempotency-key': freshKey() } })
  return { status: answer.status, body: answer.body as Json }
}
async function ok(person: Office | Portal, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await send(person, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body).slice(0, 600)}`).toBe(status)
  return answer.body
}

/** The worker's keeper, in-process: the real relay queues the tenant's pending events, and once its transaction has ended `production.brandKeeper` (nothing else) gets them. */
async function keep(): Promise<void> {
  const handler = brandKeeperHandler()
  const failures: string[] = []
  const queue: EventEnvelope[] = []
  const publish = async (event: EventEnvelope) => {
    if (handler.events.includes(event.type)) queue.push(event)
  }
  const run = async (event: EventEnvelope) => {
    try {
      await handler.handle(event, { caller: callerFor(world.h.database, systemContext(event.tenantId, event.correlationId)), attempt: 1 })
    } catch (error) {
      failures.push(`${event.type}: ${(error as Error).stack ?? error}`)
    }
  }
  // Every row is due: the relay's clock runs a year ahead (as golden-flow/testing/world.ts drain).
  const settings = { ...RELAY_SETTINGS, publishTimeoutMs: 300_000, clock: { now: () => new Date(Date.now() + 365 * 24 * 3_600_000) } }
  for (let pass = 0; pass < 25; pass++) {
    const counts = await relayTenant(world.h.database, world.ids.tenantId, publish, settings)
    await Promise.all(queue.splice(0).map(run))
    if (failures.length > 0) throw new Error(`the keeper failed:\n${failures.join('\n')}`)
    if (counts.published === 0 && counts.failed === 0 && !counts.more) return
  }
  throw new Error('the outbox did not drain in 25 passes')
}

/** The keeper's row of an order: who it waits on and since when. */
const rowOf = (orderId: string) =>
  one<{ waitingOn: string; waitingSince: Date }>(`SELECT "waitingOn"::text AS "waitingOn", "waitingSince" FROM "BrandOrderProduction" WHERE key = 'brand-production:' || $1::text`, [orderId])
/** My production's row of an order, as the customer reads it (the bar's Approve counts the picked rows waiting on the customer). */
async function myRow(person: Portal, orderId: string): Promise<Json> {
  const list = await ok(person, 'GET', '/portal/production')
  const row = (list.items as Json[]).find((item) => item.id === orderId)
  expect(row, `My production holds ${orderId}`).toBeTruthy()
  return row!
}
/** Approve N's review list of the picked orders: the approvals waiting on them. */
const reviewOf = (person: Portal, orderIds: readonly string[]) => ok(person, 'GET', `/portal/production/approvals?orderIds=${orderIds.join(',')}`)
/** What the customer reads of one order: the keeper's row, its My production row's waiting, Approve's count and list. */
async function readAs(person: Portal, orderId: string) {
  const row = await rowOf(orderId)
  const mine = await myRow(person, orderId)
  const review = await reviewOf(person, [orderId])
  return {
    waitingOn: row.waitingOn,
    since: row.waitingSince.toISOString(),
    waiting: { code: mine.waiting.code, since: mine.waiting.since },
    approve: (review.items as Json[]).map((item) => item.requestId),
    perOrder: (review.orders as Json[]).map((order) => order.waiting),
  }
}

beforeAll(async () => {
  world = await urgencyWorld('pr24_style_approvals', NS)
  await admin(`UPDATE "PortalSettings" SET "productionAskKinds" = '{HOLD,RESUME}', version = version + 1 WHERE "partyId" = ANY($1::uuid[])`, [[world.ids.a, world.ids.b]])
  owner = await world.officePerson('olga.owner@pr24-office.example.com', 'owner')
  buyerA = await world.portalPerson('amy.buyer@pr24-brand-alpha.example.com', world.ids.a, ['customer-buyer', 'partner-approve'])
  buyerB = await world.portalPerson('bea.buyer@pr24-brand-beta.example.com', world.ids.b, ['customer-buyer', 'partner-approve'])
  // One order each of the SAME jacket (the world's own style, no brand's).
  O.a = (await world.addOrder(world.ids.a, 'P24A', '2026-10-05')).orderId
  O.b = (await world.addOrder(world.ids.b, 'P24B', '2026-10-05')).orderId
  const blk = (await one<{ colourwayId: string }>('SELECT "colourwayId" FROM "SalesOrderLine" WHERE "orderId" = $1', [O.a])).colourwayId
  await keep()
  expect((await rowOf(O.a)).waitingOn).toBe('US')

  // The office asks A to approve a pre-production round of that jacket, A's own; no gate of A's order names it.
  const { round } = await ok(owner, 'POST', '/sales/samples/rounds', { styleId: world.w.styleId, companyId: world.w.companyId, kind: 'PRE_PRODUCTION', partyId: world.ids.a, cells: [{ colourwayId: blk, size: '50', quantity: 1 }], instructions: 'Made-up PP round.' }, 201)
  const pp = (await ok(owner, 'POST', `/sales/samples/rounds/${round.id}/move`, { version: round.version, to: 'UNDER_REVIEW' })).round
  const photo = (await storeGeneratedFile(world.h.files, system(), { companyId: world.w.companyId, recordType: 'SampleRound', recordId: pp.id, kind: 'PHOTO', originalName: 'Made-up PP round.png', contentType: 'image/png', body: PNG })).id
  R.round = (await ok(owner, 'POST', '/approvals-out', { kind: 'SAMPLE', recordType: 'SampleRound', recordId: pp.id, question: 'Made-up: please approve the PP sample.', fileIds: [photo], send: false }, 201)).request.id
  await keep()
}, 600_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  await world?.close()
}, 60_000)

describe('PR-24: what a customer was asked on the jacket its order makes, and a withdrawn ask', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('A: its order waits on it since the ask — "Waiting on you", and Approve N lists the round (1)', async () => {
    const asked = await one<{ createdAt: Date }>('SELECT "createdAt" FROM "ApprovalRequest" WHERE id = $1', [R.round])
    const a = await readAs(buyerA, O.a)
    expect(a).toMatchObject({ waitingOn: 'BRAND', since: asked.createdAt.toISOString(), waiting: { code: 'YOU' }, approve: [R.round], perOrder: [1] })
  })

  it('B: its order of the same jacket keeps waiting on us; its Approve N and the style’s events never name A’s', async () => {
    const b = await readAs(buyerB, O.b)
    expect(b).toMatchObject({ waitingOn: 'US', waiting: { code: 'US' }, approve: [], perOrder: [0] })
    expect(JSON.stringify(await reviewOf(buyerB, [O.b]))).not.toContain(R.round)
    // A style's, a round's or a swatch's approval of A names A's kept orders of that style only.
    const partyOf = async (orderIds: readonly string[]) => (await admin<{ partyId: string }>('SELECT DISTINCT "partyId"::text AS "partyId" FROM "SalesOrder" WHERE id = ANY($1::uuid[])', [[...orderIds]])).map((row) => row.partyId)
    for (const [recordType, recordId] of [['Style', world.w.styleId], ['SampleRound', (await one<{ recordId: string }>('SELECT "recordId"::text AS "recordId" FROM "ApprovalRequest" WHERE id = $1', [R.round])).recordId]] as const) {
      const named = await system().withClient((client) => ordersOfEvent(client, { type: 'approval_request.answered', payload: { requestId: R.round, kind: 'SAMPLE', recordType, recordId, partyId: world.ids.a } }))
      expect(named.orderIds, recordType).toContain(O.a)
      expect(named.orderIds, recordType).not.toContain(O.b)
      expect(await partyOf(named.orderIds), recordType).toEqual([world.ids.a])
    }
  })

  it('a pause asked from the portal, then withdrawn: who the order waits on, since when, and Approve’s count exactly as before', async () => {
    const before = await readAs(buyerA, O.a)
    const asked = (await ok(buyerA, 'POST', `/portal/sales-orders/${O.a}/change-requests`, { kind: 'HOLD', note: 'Made-up: our store opening may move.' }, 201)).request
    expect(asked).toMatchObject({ kind: 'HOLD', status: 'OPEN' })
    await keep()
    // While the pause waits for our answer the order still waits on the customer first (the approval stands).
    expect(await readAs(buyerA, O.a)).toEqual(before)
    const withdrawn = (await ok(buyerA, 'POST', `/portal/sales-orders/${O.a}/change-requests/${asked.id}/withdraw`, { version: asked.version })).request
    expect(withdrawn).toMatchObject({ id: asked.id, status: 'WITHDRAWN' })
    await keep()
    expect(await readAs(buyerA, O.a)).toEqual(before)
    // B's order never moved.
    expect((await rowOf(O.b)).waitingOn).toBe('US')
  })

  it('answered: A approves the round from Approve N — the keeper follows the answer, the order waits on us again', async () => {
    const version = (await one<{ version: number }>('SELECT version FROM "ApprovalRequest" WHERE id = $1', [R.round])).version
    const done = await ok(buyerA, 'POST', '/portal/production/approvals/answer', { items: [{ requestId: R.round, version }], typedName: 'Amy Buyer' })
    expect(done.results).toEqual([expect.objectContaining({ requestId: R.round, done: true, status: 'APPROVED' })])
    await keep()
    const a = await readAs(buyerA, O.a)
    expect(a).toMatchObject({ waitingOn: 'US', waiting: { code: 'US' }, approve: [], perOrder: [0] })
  })
})
