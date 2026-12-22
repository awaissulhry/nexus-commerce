/**
 * FBA v3 FB-17 — the Auto chain (parcels only), Void now and the emergency stop, against the FAKE Amazon with a fake
 * clock (`fake-amazon.ts`; nothing leaves the machine: `fetch` is never called).
 *
 *   off          AUTO is off by default (NEXUS_ENABLE_FBA_AUTO_LEVEL unset): the tick does nothing, no decision, no book.
 *   book         Mon 02:00 Rome, a partnered parcel, €0 Amazon fee, inside every limit: ONE PASS decision at AUTO written
 *                first, then CONFIRMING with confirmedBy 'auto:<decision>'; the runner confirms and the plan is booked.
 *   void         open → Void now → CANCELLING → the runner's cancelInboundPlan → CANCELLED; after Amazon's voidableUntil
 *                → 409 VOID_WINDOW_CLOSED with the words, nothing sent.
 *   working day  Saturday and a holiday (8 Dec) night: NOT_WORKING_DAY on the card, a person decides; asked once per set
 *                of Amazon's options.
 *   stops        an Amazon fee above €0, a pallet (LTL), a € limit breached: no PASS, nothing confirmed.
 *   emergency    the stop takes Auto's unconfirmed pick back to a person; a kill switch set while CONFIRMING makes the
 *                runner hand it back before Amazon's first confirm; only the Owner starts again.
 *
 * Real SQL (PGlite with the production schema and row-level security).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIXED_BOX_DEFAULT, type FbaPackingSnapshot } from '@nexus/shared/fba-send'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    publicationBatchQueue: queue, agentPlanQueue: queue, fbaInboundQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})

// The job is run by the test with the fake clock (never dispatched in the background).
vi.mock('../fba-inbound/dispatch.js', async (importOriginal) => ({ ...(await importOriginal<object>()), dispatchFbaPlan: vi.fn(async () => 'inline') }))

import { runFbaPlanWith } from '../fba-inbound/runner.js'
import { FakeAmazon, type FakeAmazonScript } from '../fba-inbound/fake-amazon.js'
import { setInboundTransportForTests } from '../../clients/amazon-fba-inbound-v2.client.js'
import { Prisma } from '@prisma/client'
import { retryPlan, stopAutoPlan } from '../fba-inbound/send.service.js'
import { readBooking, voidPlan } from '../fba-inbound/booking.service.js'
import { autoStartTick, bookPlan, fbaAutoChainTick, readBookPick, type ChainDeps } from './auto-chain.service.js'
import { emergencyStop, readStop, startAgain } from './emergency-stop.service.js'
import { decideException } from './exceptions.service.js'
import { saveLimits } from './auto-limits.service.js'
import { capacityForPlan } from './capacity.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const fetchSpy = vi.spyOn(globalThis, 'fetch')

const AMAZON_IT = 'APJ6JRA9NG5V4'
const ADDRESS = { name: 'Test Sender', companyName: 'Test Company', addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '00000', countryCode: 'IT', phoneNumber: '+390000000000', email: 'ship@example.test' }
const ids = { a: '', b: '', rule: '', run: '', snapA: '', snapB: '' }
const PERSON = { actor: 'anna@example.test', userId: 'u-anna', isOwner: false }
const OWNER = { actor: 'owner@example.test', userId: 'u-owner', isOwner: true }
/** Monday 14 Dec 2026, 02:00 Rome. */
const MONDAY_2AM = '2026-12-14T01:00:00.000Z'

const clock = { t: 0, now: () => new Date(clock.t), advance: (ms: number) => { clock.t += ms } }
const runnerDeps = { now: clock.now, sleep: async (ms: number) => { clock.advance(ms) }, syncInventory: vi.fn(async () => {}) }
let fake: FakeAmazon
const run = (planRowId: string) => inside(() => runFbaPlanWith(planRowId, runnerDeps))

const CLEAN_CARD = {
  noFnsku: [], hazmat: [], noCasePack: [], weightUnverified: [], prep: { amazon: [], unset: [] },
  market: { termsAccepted: true, palletConfirmed: true, boxContentMode: 'API', capacity: { month: '2026-12', stale: false, staleDays: 1 } },
}
const chainDeps = (over: Partial<ChainDeps> = {}): ChainDeps => ({
  businessLevel: async () => 'AUTO', capacity: async () => ({ fits: true }), cardFacts: async () => CLEAN_CARD, ...over,
})
const tick = (over: Partial<ChainDeps> = {}) => inside(() => fbaAutoChainTick(clock.now(), chainDeps(over)))

const planOf = (id: string) => inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id } }))
const cardOfPlan = (planId: string) => inside(() => db().fbaAutomationProposal.findFirstOrThrow({ where: { planId } }))
const decisionsOf = (planId: string) => inside(() => db().fbaSendDecision.findMany({ where: { planRowId: planId }, orderBy: { decidedAt: 'asc' } }))
const exceptionCodes = (card: { exceptions: unknown }) => (card.exceptions as Array<{ code: string }>).map((e) => e.code)

/** A plan Auto started (source automation, an APPROVED card by 'auto'), run to Amazon's options. */
async function autoPlan(script: FakeAmazonScript = { partnered: true, placements: 1 }): Promise<string> {
  fake = new FakeAmazon({ now: clock.now, script })
  setInboundTransportForTests(fake.transport)
  const planId = await inside(async () => {
    const plan = await db().fbaInboundPlanV2.create({
      data: {
        source: 'automation', status: 'QUEUED', currentStep: 'CREATE', channelConnectionId: 'conn-amazon-1', marketplaceId: AMAZON_IT,
        sourceLocationId: 'loc-it-main', sourceAddress: ADDRESS, readyToShipOn: new Date('2026-12-14T00:00:00.000Z'), mixedBox: { ...MIXED_BOX_DEFAULT },
        createdBy: 'auto',
      } as never,
    })
    await db().fbaInboundPlanLine.create({ data: { planRowId: plan.id, productId: ids.a, msku: 'TEST-FBA-A-IT', quantity: 12, caseCounts: [{ unitsPerCase: 6, cases: 2 }], looseUnits: 0, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
    await db().fbaInboundPlanLine.create({ data: { planRowId: plan.id, productId: ids.b, msku: 'TEST-FBA-B-IT', quantity: 5, caseCounts: [], looseUnits: 5, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
    await db().fbaAutomationProposal.create({
      data: {
        runId: ids.run, ruleId: ids.rule, market: 'IT', fromLocationId: 'loc-it-main', runDay: new Date('2026-12-14T00:00:00.000Z'),
        status: 'APPROVED', decidedBy: 'auto', decidedAt: clock.now(), planId: plan.id, units: 17, skus: 2,
        expiresAt: new Date(clock.t + 3 * 86_400_000),
        lines: [
          { productId: ids.a, sku: 'TEST-FBA-A', cases: [{ unitsPerCase: 6, cases: 2 }], looseUnits: 0, units: 12, snapshotId: ids.snapA, skipped: false, proposedUnits: 12 },
          { productId: ids.b, sku: 'TEST-FBA-B', cases: [], looseUnits: 5, units: 5, snapshotId: ids.snapB, skipped: false, proposedUnits: 5 },
        ],
      } as never,
    })
    return plan.id
  })
  expect((await run(planId)).status).toBe('WAITING_FOR_CHOICE')
  return planId
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.a = (await db().product.create({ data: { sku: 'TEST-FBA-A', name: 'Test jacket A', basePrice: '100.00', totalStock: 40, weightValue: '0.5', weightUnit: 'kg', dimLength: '20', dimWidth: '15', dimHeight: '10', dimUnit: 'cm' } as never })).id
    ids.b = (await db().product.create({ data: { sku: 'TEST-FBA-B', name: 'Test gloves B', basePrice: '30.00', totalStock: 20, weightValue: '800', weightUnit: 'g', dimLength: '30', dimWidth: '20', dimHeight: '10', dimUnit: 'cm' } as never })).id
    await db().productCaseSize.create({ data: { productId: ids.a, unitsPerCase: 6, caseLengthCm: '40', caseWidthCm: '30', caseHeightCm: '25', caseWeightKg: '4.2' } as never })
    ids.rule = (await db().fbaAutomationRule.create({ data: { name: 'IT parcels', level: 'AUTO', market: 'IT', trigger: {}, createdBy: 'owner@example.test' } as never })).id
    ids.run = (await db().fbaAutomationRun.create({
      data: { ruleId: ids.rule, kind: 'SCHEDULED', level: 'AUTO', runDay: new Date('2026-12-14T00:00:00.000Z'), dedupeKey: 'sched:test', status: 'DONE', settings: {}, fbaSyncAt: new Date('2026-12-01T00:00:00.000Z') } as never,
    })).id
    // No own sales: the own floor holds.
    const snap = (productId: string, sku: string) => db().fbaAutomationSkuSnapshot.create({
      data: { runId: ids.run, ruleId: ids.rule, productId, sku, market: 'IT', fromLocationId: 'loc-it-main', runDay: new Date('2026-12-14T00:00:00.000Z'), inputs: { fromAvailable: 100, inOpenDraftsFromHere: 0, ownChannelsPerDay: 0 }, result: {}, need: 0, decision: 'PROPOSE' } as never,
    })
    ids.snapA = (await snap(ids.a, 'TEST-FBA-A')).id
    ids.snapB = (await snap(ids.b, 'TEST-FBA-B')).id
    await db().automationSwitch.create({ data: { key: 'fba-send', mode: 'AUTO', setBy: 'user:u-owner' } as never })
  })
})
afterAll(async () => {
  setInboundTransportForTests(null)
  vi.unstubAllEnvs()
  expect(fetchSpy).not.toHaveBeenCalled()
  await database?.close()
})
beforeEach(async () => {
  clock.t = Date.parse(MONDAY_2AM)
  vi.stubEnv('NEXUS_ENABLE_FBA_INBOUND_SEND', '1')
  vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '1')
  vi.stubEnv('NEXUS_ENABLE_FBA_AUTOMATION_CRON', '1')
  await inside(async () => {
    await db().brandSettings.deleteMany({})
    await db().fbaAutomationRule.update({ where: { id: ids.rule }, data: { level: 'AUTO', limits: {} } })
    // The run's FBA read: an hour before the tick.
    await db().fbaAutomationRun.update({ where: { id: ids.run }, data: { fbaSyncAt: new Date(clock.t - 3_600_000) } })
    // Older tests' plans are done with: only one plan waits at a time.
    await db().fbaInboundPlanV2.updateMany({ where: { status: { in: ['WAITING_FOR_CHOICE', 'CONFIRMING'] } }, data: { status: 'CANCELLED' } })
  })
})

describe('AUTO is off by default', () => {
  it('without NEXUS_ENABLE_FBA_AUTO_LEVEL the tick says nothing and books nothing', async () => {
    const planId = await autoPlan()
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '')
    expect(await tick()).toBe('')
    expect(await decisionsOf(planId)).toEqual([])
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    // The business at Propose: the gate says why, nothing is written.
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '1')
    expect(await tick({ businessLevel: async () => 'PROPOSE' })).toContain('The business level is PROPOSE')
    expect(await decisionsOf(planId)).toEqual([])
  })
})

describe('the parcel chain', () => {
  it('Mon 02:00: one PASS decision at AUTO first, then Auto\'s pick; the runner books it; the void window is Amazon\'s', async () => {
    const planId = await autoPlan()
    expect(await tick()).toContain('booked=1')
    const [decision] = await decisionsOf(planId)
    expect(decision).toMatchObject({ level: 'AUTO', verdict: 'PASS', decidedBy: 'auto', ruleId: ids.rule })
    const quote = ((await planOf(planId)).options as any).placements[0].shipments[0].transport.find((t: any) => t.shippingSolution === 'AMAZON_PARTNERED_CARRIER').quote
    expect(decision.money).toMatchObject({ carrierCents: 2_450, feeCents: 0, mode: 'PARCEL', voidableUntil: quote.voidableUntil })
    const plan = await planOf(planId)
    expect(plan).toMatchObject({ status: 'CONFIRMING', confirmedBy: `auto:${decision.id}` })
    // A second tick asks nothing again.
    expect(await tick()).toContain('booked=0')

    expect((await run(planId)).status).toBe('READY_TO_SHIP')
    expect(fake.calls('confirmPlacementOption')).toHaveLength(1)
    expect(fake.calls('confirmTransportationOptions')).toHaveLength(1)
    const booking = await inside(() => readBooking(planId, clock.now()))
    expect(booking).toMatchObject({ booked: true, bookedBy: 'AUTO', partnered: true, mode: 'PARCEL', amountCents: 2_450, voidable: true, void: { state: 'OPEN', urgent: false } })

    // Void now, inside the window: Amazon's cancel goes through the runner.
    const answer = await inside(() => voidPlan(planId, PERSON, clock.now()))
    expect(answer).toMatchObject({ held: false, plan: { status: 'CANCELLING' } })
    expect(answer.words).toContain('€24.50')
    expect((await run(planId)).status).toBe('CANCELLED')
    expect(fake.calls('cancelInboundPlan')).toHaveLength(1)
    const audit = await inside(() => db().auditLog.findMany({ where: { entityId: planId, action: 'fba_booking_voided' } }))
    expect(audit).toHaveLength(1)
  })

  it('void after Amazon\'s voidableUntil is 409 VOID_WINDOW_CLOSED with the words; nothing is sent', async () => {
    const planId = await autoPlan()
    await tick()
    expect((await run(planId)).status).toBe('READY_TO_SHIP')
    clock.advance(86_400_000)
    const error = await inside(() => voidPlan(planId, PERSON, clock.now())).catch((e) => e)
    expect(error).toMatchObject({ code: 'VOID_WINDOW_CLOSED', httpStatus: 409 })
    expect(error.message).toContain('the booking is final and Amazon keeps the €24.50')
    expect((await planOf(planId)).status).toBe('READY_TO_SHIP')
    expect(fake.calls('cancelInboundPlan')).toHaveLength(0)
    // Nobody signed in: never voided.
    expect(await inside(() => voidPlan(planId, { actor: 'cron', userId: null }, clock.now())).catch((e) => e.code)).toBe('NEEDS_PERSON')
  })
})

const askAgain = async (planId: string) => {
  const card = await cardOfPlan(planId)
  return inside(() => decideException(card.id, { code: 'QUOTE_EXPIRED', fixId: 'REQUOTE', version: card.updatedAt.toISOString() }, OWNER))
}
const withFix = async (planId: string) => {
  const exceptions = [{ code: 'QUOTE_EXPIRED', pass: false, title: 'Quote expired', words: 'ended', fixes: [{ id: 'REQUOTE', kind: 'QUOTE', words: 'Ask Amazon again', effect: '', who: 'ROLE' }] }]
  await inside(async () => db().fbaAutomationProposal.update({ where: { id: (await cardOfPlan(planId)).id }, data: { exceptions, exceptionCode: 'QUOTE_EXPIRED' } as never }))
}

describe('"Ask Amazon again" on a card', () => {
  it('asks for new options while the send waits; when its booking failed it books nothing and sends the person to the plan', async () => {
    const planId = await autoPlan()
    await withFix(planId)
    // The card keeps its fixes while a person books the same send on its page, and that booking fails.
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { status: 'FAILED', currentStep: 'CONFIRM', confirmedBy: 'u-anna' } }))
    expect(await askAgain(planId).catch((e) => e)).toMatchObject({ code: 'WRONG_STATE', message: expect.stringMatching(/its booking failed.*Open the send/i) })
    expect(await planOf(planId)).toMatchObject({ status: 'FAILED', currentStep: 'CONFIRM' })
    expect((await cardOfPlan(planId)).exceptionDecision).toBeNull()
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { status: 'WAITING_FOR_CHOICE', confirmedBy: null } }))
    await askAgain(planId)
    expect((await planOf(planId)).status).toBe('PLACING')
  })
})

describe('a way to pack with an Amazon fee', () => {
  it('Auto leaves it, and "Ask Amazon again" on the card asks from new: neither accepts the fee', async () => {
    const planId = await autoPlan()
    const script: FakeAmazonScript = { partnered: true, packingOptions: [{ groups: 1, fee: 12.5 }] }
    fake = new FakeAmazon({ now: clock.now, script })
    setInboundTransportForTests(fake.transport)
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { status: 'QUEUED', currentStep: 'CREATE', planId: null, steps: [], packing: Prisma.DbNull, options: Prisma.DbNull } }))
    const stop = { status: 'FAILED', currentStep: 'PACK', lastError: expect.stringContaining('Only the Owner accepts it') }
    expect((await run(planId)).status).toBe('FAILED')
    await tick()
    expect(await planOf(planId)).toMatchObject(stop)
    await withFix(planId)
    await askAgain(planId)
    expect((await planOf(planId)).status).toBe('PACKING')
    await run(planId)
    await tick()
    expect(await planOf(planId)).toMatchObject(stop)
    expect(fake.calls('confirmPackingOption')).toEqual([])
    expect(fake.calls('confirmPlacementOption')).toEqual([])
  })
})

describe('Auto and a confirm without an answer', () => {
  it.each(['confirmPlacementOption', 'confirmTransportationOptions'])('%s: Auto sends it once, then the send waits for a person', async (operation) => {
    const planId = await autoPlan()
    await tick()
    const real = fake.transport
    let sends = 0
    setInboundTransportForTests({ ...real, send: async (request) => (request.operation.endsWith(operation) ? (sends++, { status: 503, text: '{}' } as never) : real.send(request)) })
    for (let n = 0; n < 20; n++) {
      await run(planId)
      await tick()
      clock.t += 3 * 60_000
      await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { nextCheckAt: null } }))
    }
    expect(sends).toBe(1)
    expect(await planOf(planId)).toMatchObject({ status: 'FAILED', currentStep: 'CONFIRM', lastError: expect.stringContaining('no clear answer') })
  })
})

describe('FW-32: stop the run for one plan', () => {
  const entries = async (id: string) => ((await planOf(id)).steps as unknown as Array<{ call: string | null; operationId: string | null; result: string | null }>)
  it('nothing at Amazon yet: back to the pick, the card is a person\'s, Auto never takes it again', async () => {
    const planId = await autoPlan()
    await tick()
    expect(await inside(() => stopAutoPlan(planId, { actor: 'cron', userId: null })).catch((e) => e.code)).toBe('NEEDS_PERSON')
    expect(await inside(() => stopAutoPlan(planId, PERSON))).toMatchObject({ status: 'WAITING_FOR_CHOICE', confirmedBy: null, choice: null })
    expect((await cardOfPlan(planId)).decidedBy).toBe('anna@example.test')
    expect((await run(planId)).claimed).toBe(false)
    expect(await tick()).not.toContain('booked=1')
    expect(fake.calls('confirmPlacementOption')).toEqual([])
    expect(await inside(() => stopAutoPlan(planId, PERSON)).catch((e) => e)).toMatchObject({ code: 'WRONG_STATE', message: 'The run is not booking this plan now.' })
    expect(await inside(() => db().auditLog.count({ where: { entityId: planId, action: 'fba_auto_stopped_for_plan' } }))).toBe(1)
  })

  /** Press Stop while Amazon answers `operation` (the intent is written, the answer is not read). */
  const stopDuring = (planId: string, operation: string) => {
    const real = fake.transport
    const seen: { answer: unknown; steps: unknown } = { answer: null, steps: null }
    setInboundTransportForTests({ ...real, send: async (request) => {
      const answer = await real.send(request)
      if (request.operation.endsWith(operation) && !seen.answer) {
        seen.steps = (await entries(planId)).at(-1)
        seen.answer = await inside(() => stopAutoPlan(planId, PERSON)).catch((e) => e)
      }
      return answer
    } })
    return seen
  }
  it('the placement is at Amazon: no carrier is booked; Book books it as that person\'s', async () => {
    const planId = await autoPlan()
    await tick()
    const seen = stopDuring(planId, 'confirmPlacementOption')
    await run(planId)
    // The intent was in the log before Amazon heard of it.
    expect(seen.steps).toMatchObject({ call: 'confirmPlacementOption', operationId: null, result: null })
    expect(seen.answer).toMatchObject({ status: 'FAILED', step: 'CONFIRM', message: expect.stringContaining('The run was stopped for this plan') })
    expect(await planOf(planId)).toMatchObject({ status: 'FAILED', currentStep: 'CONFIRM' })
    expect(fake.calls('confirmTransportationOptions')).toEqual([])
    expect(await inside(() => retryPlan(planId, { actor: 'cron', userId: null })).catch((e) => e.code)).toBe('NEEDS_PERSON')
    expect(await inside(() => retryPlan(planId, PERSON)).catch((e) => e)).toMatchObject({ code: 'WRONG_STATE', message: expect.stringContaining('book the carrier there') })
    expect(await inside(() => retryPlan(planId, PERSON, { book: true }))).toMatchObject({ status: 'CONFIRMING', confirmedBy: 'u-anna' })
    expect((await run(planId)).status).toBe('READY_TO_SHIP')
    expect(fake.calls('confirmPlacementOption')).toHaveLength(1)
    expect(fake.calls('confirmTransportationOptions')).toHaveLength(1)
    expect(await inside(() => readBooking(planId, clock.now()))).toMatchObject({ booked: true, bookedBy: 'PERSON' })
  })
  it('the carrier is on its way: too late, the booking goes on and Void now is the way', async () => {
    const planId = await autoPlan()
    await tick()
    const seen = stopDuring(planId, 'confirmTransportationOptions')
    expect((await run(planId)).status).toBe('READY_TO_SHIP')
    expect(seen.answer).toMatchObject({ code: 'WRONG_STATE', message: expect.stringContaining('Too late to stop') })
    expect(fake.calls('confirmTransportationOptions')).toHaveLength(1)
    expect((await entries(planId)).filter((e) => e.result === null || (e.call && !e.operationId))).toEqual([])
  })
})

describe('the Italian working-day rule', () => {
  it.each([
    ['Saturday 12 Dec 02:00', '2026-12-12T01:00:00.000Z', 'Mon 14 Dec 08:00'],
    ['Tuesday 8 Dec (Immacolata) 02:00', '2026-12-08T01:00:00.000Z', 'Wed 9 Dec 08:00'],
  ])('%s: no working day starts inside the void window — a person decides, asked once', async (_name, at, waits) => {
    clock.t = Date.parse(at)
    await inside(() => db().fbaAutomationRun.update({ where: { id: ids.run }, data: { fbaSyncAt: new Date(clock.t - 3_600_000) } }))
    const planId = await autoPlan()
    expect(await tick()).toContain('person=1')
    const [decision] = await decisionsOf(planId)
    expect(decision.verdict).toBe('NEEDS_PERSON')
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    const card = await cardOfPlan(planId)
    expect(card.exceptionCode).toBe('NOT_WORKING_DAY')
    const notWorking = (card.exceptions as Array<{ code: string; words: string; fixes: Array<{ id: string; kind: string }> }>).find((e) => e.code === 'NOT_WORKING_DAY')!
    expect(notWorking.words).toContain(`waits for ${waits}`)
    expect(notWorking.fixes[0]).toMatchObject({ id: 'BOOK_NOW', kind: 'BOOK' })
    await tick()
    expect(await decisionsOf(planId)).toHaveLength(1)
  })
})

describe('a person books what Auto did not', () => {
  it('Book now names the €, refuses another €, writes the person\'s PASS first and confirms as that person', async () => {
    clock.t = Date.parse('2026-12-12T01:00:00.000Z')
    await inside(() => db().fbaAutomationRun.update({ where: { id: ids.run }, data: { fbaSyncAt: new Date(clock.t - 3_600_000) } }))
    const planId = await autoPlan()
    await tick()
    const read = await inside(() => readBookPick(planId, clock.now(), chainDeps()))
    expect(read).toMatchObject({ estimateCents: 2_450, verdict: 'NEEDS_PERSON', pick: { found: true, mode: 'PARCEL', carrier: 'UPS' } })
    expect(await inside(() => bookPlan(planId, { expectCents: 2_000 }, PERSON, clock.now(), chainDeps())).catch((e) => e.code)).toBe('CONFLICT')
    expect(await inside(() => bookPlan(planId, { expectCents: 2_450 }, { ...PERSON, userId: null }, clock.now(), chainDeps())).catch((e) => e.code)).toBe('FORBIDDEN')
    // send.service's own clock (the options' expiry) reads the wall clock: hold it at the test's clock for this press.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(clock.now())
    const booked = await inside(() => bookPlan(planId, { expectCents: 2_450 }, PERSON, clock.now(), chainDeps())).finally(() => vi.useRealTimers())
    expect(booked.words).toContain('Booked: UPS parcel · €24.50')
    // The booking carries the price the dialog named: the job books at that price or not at all.
    expect(await planOf(planId)).toMatchObject({ status: 'CONFIRMING', confirmedBy: 'u-anna', choice: { agreed: { carrierCents: 2_450, feeCents: 0, currency: 'EUR' } } })
    const decisions = await decisionsOf(planId)
    expect(decisions.map((d) => [d.level, d.verdict, d.decidedBy])).toEqual([['AUTO', 'NEEDS_PERSON', 'auto'], ['PROPOSE', 'PASS', 'anna@example.test']])
    expect(decisions[1].money).toMatchObject({ byPerson: true, estimateCents: 2_450, autoVerdict: 'NEEDS_PERSON' })
    expect((await run(planId)).status).toBe('READY_TO_SHIP')
    expect(await inside(() => readBooking(planId, clock.now()))).toMatchObject({ booked: true, bookedBy: 'PERSON' })
  })
})

describe('what stops Auto', () => {
  it('an Amazon fee above €0 stops (NEVER); nothing confirmed', async () => {
    const planId = await autoPlan()
    const packing = (await planOf(planId)).packing as unknown as FbaPackingSnapshot
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { packing: { ...packing, fees: [{ type: 'FEE', target: 'Placement Services', description: null, value: { amount: 13.68, currency: 'EUR' } }] } as never } }))
    await tick()
    const [decision] = await decisionsOf(planId)
    expect(decision.verdict).toBe('STOP')
    expect((decision.checks as Array<{ code: string; pass: boolean | null }>).find((c) => c.code === 'AMAZON_FEE')).toMatchObject({ pass: false })
    expect(exceptionCodes(await cardOfPlan(planId))).toContain('AMAZON_FEE_NONZERO')
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })

  it('a pallet (LTL) always goes to a person', async () => {
    const planId = await autoPlan({ partnered: true, placements: 1, freight: true })
    await tick()
    const [decision] = await decisionsOf(planId)
    expect(decision.verdict).not.toBe('PASS')
    expect(decision.money).toMatchObject({ mode: 'PALLET' })
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })

  it('a € limit breached stops; own carrier only is never booked', async () => {
    await inside(() => db().fbaAutomationRule.update({ where: { id: ids.rule }, data: { limits: { sendEurCents: 2_000 } } }))
    const planId = await autoPlan()
    await tick()
    const [decision] = await decisionsOf(planId)
    expect(decision.verdict).toBe('STOP')
    expect(exceptionCodes(await cardOfPlan(planId))).toContain('EUR_PER_SEND')
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')

    await inside(() => db().fbaAutomationRule.update({ where: { id: ids.rule }, data: { limits: {} } }))
    const own = await autoPlan({ partnered: false, placements: 1 })
    await tick()
    expect((await decisionsOf(own))[0]).toMatchObject({ verdict: 'NEEDS_PERSON' })
    expect(exceptionCodes(await cardOfPlan(own))).toContain('PCP_UNAVAILABLE')
  })
})

describe('the emergency stop', () => {
  it('takes Auto\'s unconfirmed pick back to a person; the chain stops; only the Owner starts again', async () => {
    const planId = await autoPlan()
    await tick()
    expect((await planOf(planId)).status).toBe('CONFIRMING')
    const stopped = await inside(() => emergencyStop({}, PERSON, clock.now()))
    expect(stopped).toMatchObject({ stopped: true, by: 'anna@example.test', mayStop: true, mayStart: false, heldBack: [planId] })
    expect(await planOf(planId)).toMatchObject({ status: 'WAITING_FOR_CHOICE', confirmedBy: null })
    expect((await run(planId)).claimed).toBe(false)
    expect(fake.calls('confirmPlacementOption')).toHaveLength(0)
    expect(await tick()).toContain('Emergency stop')

    // A limits save keeps who pressed it.
    await inside(() => saveLimits({ sendUnits: 300 }, PERSON, clock.now()))
    expect((await inside(() => readStop(PERSON, clock.now())))).toMatchObject({ stopped: true, by: 'anna@example.test' })
    expect(await inside(() => startAgain(PERSON, clock.now())).catch((e) => e.code)).toBe('FORBIDDEN')
    expect(await inside(() => startAgain(OWNER, clock.now()))).toMatchObject({ stopped: false, at: null })
    const settings = await inside(() => db().brandSettings.findFirstOrThrow())
    expect(settings.fbaAutoKill).toBe(false)
    // FB-17d: the limits keep who saved them and when (the `saved` record), never the stop's record once started again.
    expect(settings.fbaAutoLimits).toEqual({ sendUnits: 300, saved: { at: expect.any(String), by: 'anna@example.test' } })
  })

  it('a stop pressed while the runner holds Auto\'s pick: the runner hands it back before Amazon\'s first confirm', async () => {
    const planId = await autoPlan()
    await tick()
    // The kill switch set under the runner (no stop press to move the plan back).
    await inside(() => db().brandSettings.create({ data: { fbaAutoKill: true } as never }))
    expect((await run(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect((await planOf(planId)).lastError).toContain('Auto did not book: Emergency stop')
    expect(fake.calls('confirmPlacementOption')).toHaveLength(0)
  })
})

describe('starting a send', () => {
  it('a card with a STOP decision is held; a refused start leaves the card exactly as it was', async () => {
    const card = await inside(() => db().fbaAutomationProposal.create({
      data: {
        runId: ids.run, ruleId: ids.rule, market: 'IT', fromLocationId: 'loc-it-main', runDay: new Date('2026-12-14T00:00:00.000Z'), status: 'PENDING',
        units: 12, skus: 1, expiresAt: new Date(clock.t + 86_400_000),
        exceptions: [{ code: 'EUR_PER_SEND', pass: null }, { code: 'NOT_WORKING_DAY', pass: null }],
        lines: [{ productId: ids.a, sku: 'TEST-FBA-A', cases: [{ unitsPerCase: 6, cases: 2 }], looseUnits: 0, units: 12, snapshotId: ids.snapA, skipped: false, proposedUnits: 12 }],
      } as never,
    }))
    const decision = await inside(() => db().fbaSendDecision.create({ data: { proposalId: card.id, ruleId: ids.rule, level: 'AUTO', verdict: 'STOP', decidedBy: 'auto', decidedAt: clock.now() } as never }))
    expect(await inside(() => autoStartTick(clock.now(), chainDeps()))).toBe('start: started=0 held=1')
    // Only quote-stage facts: Auto tries; the send is refused here (no warehouse address), the card is untouched.
    await inside(() => db().fbaSendDecision.update({ where: { id: decision.id }, data: { verdict: 'NEEDS_PERSON' } }))
    expect(await inside(() => autoStartTick(clock.now(), chainDeps()))).toBe('start: started=0 held=1')
    const after = await inside(() => db().fbaAutomationProposal.findFirstOrThrow({ where: { id: card.id } }))
    expect(after).toMatchObject({ status: 'PENDING', planId: null, decidedBy: null, updatedAt: card.updatedAt })
  })
})

describe('capacity (FB-17b): the real read — typed m³ − at Amazon − booked', () => {
  const capacityDeps = (): Partial<ChainDeps> => ({ capacity: (card) => capacityForPlan(card, clock.now()) })
  const typeCapacity = (m3ByType: Record<string, number> | null) => inside(async () => {
    await db().fbaMarketSetting.deleteMany({ where: { marketplace: 'IT' } })
    if (m3ByType) await db().fbaMarketSetting.create({ data: { marketplace: 'IT', capacity: { '2026-12': { m3ByType, enteredAt: '2026-12-10T09:00:00.000Z', enteredBy: 'u-owner' } }, updatedBy: 'u-owner' } as never })
  })
  const capacityCheck = async (planId: string) => {
    const [decision] = await decisionsOf(planId)
    return { decision, check: (decision.checks as Array<{ code: string; pass: boolean | null; words: string }>).find((c) => c.code === 'CAPACITY')! }
  }
  beforeAll(async () => {
    await inside(async () => {
      const pool = await db().stockLocation.findFirst({ where: { type: 'AMAZON_FBA' } })
        ?? await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'Amazon EU FBA', servesMarketplaces: ['IT'] } as never })
      // 100 units of A at Amazon: 100 × 20 × 15 × 10 cm = 0.30 m³.
      await db().stockLevel.create({ data: { locationId: pool.id, productId: ids.a, quantity: 100, reserved: 0, available: 100 } as never })
    })
  })
  afterAll(() => typeCapacity(null))

  it('a send that fits goes on: CAPACITY passes with the m³ in words and Auto books', async () => {
    await typeCapacity({ STANDARD: 50 })
    const planId = await autoPlan()
    expect(await tick(capacityDeps())).toContain('booked=1')
    const { decision, check } = await capacityCheck(planId)
    expect(decision.verdict).toBe('PASS')
    expect(check.pass).toBe(true)
    expect(check.words).toMatch(/^Fits the capacity left in IT 2026-12: STANDARD: the send needs \d+\.\d{2} m³, \d+\.\d{2} m³ left of 50\.00 m³$/)
  })

  it('a send that does not fit stops with CAPACITY: nothing is booked', async () => {
    await typeCapacity({ STANDARD: 0.31 })
    const planId = await autoPlan()
    expect(await tick(capacityDeps())).toContain('person=1')
    const { decision, check } = await capacityCheck(planId)
    expect(decision.verdict).not.toBe('PASS')
    expect(check).toMatchObject({ pass: false, words: expect.stringMatching(/^Does not fit the capacity left in IT 2026-12: STANDARD: the send needs/) })
    expect(exceptionCodes(await cardOfPlan(planId))).toContain('CAPACITY')
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })

  it('unknown → NEEDS_PERSON with words naming what is missing (no month typed; APPAREL typed)', async () => {
    await typeCapacity(null)
    let planId = await autoPlan()
    expect(await tick(capacityDeps())).toContain('person=1')
    let { decision, check } = await capacityCheck(planId)
    expect(decision.verdict).toBe('NEEDS_PERSON')
    expect(check).toMatchObject({ pass: null, words: 'No capacity typed for this month in IT: type it in FBA settings' })

    await typeCapacity({ STANDARD: 50, APPAREL: 10 })
    planId = await autoPlan()
    expect(await tick(capacityDeps())).toContain('person=1')
    ;({ decision, check } = await capacityCheck(planId))
    expect(decision.verdict).toBe('NEEDS_PERSON')
    expect(check.pass).toBeNull()
    expect(check.words).toMatch(/cannot tell STANDARD from APPAREL\/FOOTWEAR/)
  })
})
