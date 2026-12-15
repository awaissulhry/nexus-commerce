/**
 * FBA v3 FB-18 — pallets (partnered LTL) behind the pallet gate, against the FAKE Amazon with a fake clock
 * (`fake-amazon.ts`; nothing leaves the machine: `fetch` is never called).
 *
 *   held     either gate off (NEXUS_ENABLE_FBA_PALLET_QUOTES unset, or the market's pallet path not confirmed): the read
 *            says held with the words, "Get the pallet quote" and "Book the pallet" answer 409 COMES_LATER with the held
 *            words, nothing is kept and Amazon is never asked with pallets; "Book now" on a pallet pick says the same.
 *   options  both on: a person's pallets go to Amazon's generateTransportationOptions (pallets + freightInformation + the
 *            ready day); the plan window reads Amazon's partnered pallet option (€, carrier, its 1 h void deadline).
 *   book     a person books it: another € → 409 CONFLICT, nobody signed in → 403, the € named → ONE PASS decision by the
 *            person first, then the person's confirm; the runner confirms the LTL carrier; Void now inside Amazon's
 *            window, 409 after it.
 *   auto     Auto never books a pallet: a freight pick and a plan a person asked pallet quotes for are NEEDS_PERSON, and
 *            Auto's own door refuses a freight carrier even with a PASS decision.
 *   labels   with the gate on, the pallet shipment's labels (4 a pallet) and bill of lading come from Amazon in the run.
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
vi.mock('./dispatch.js', async (importOriginal) => ({ ...(await importOriginal<object>()), dispatchFbaPlan: vi.fn(async () => 'inline') }))

import { runFbaPlanWith } from './runner.js'
import { FakeAmazon, type FakeAmazonScript } from './fake-amazon.js'
import { setInboundTransportForTests } from '../../clients/amazon-fba-inbound-v2.client.js'
import { readBooking, voidPlan } from './booking.service.js'
import { askPalletQuotes, bookPallet, readPallets } from './pallets.service.js'
import { autoConfirmChoice } from './send.service.js'
import { buildLabels, readLabels } from './labels.service.js'
import { bookPlan, fbaAutoChainTick, type ChainDeps } from '../fba-automation/auto-chain.service.js'
import { decideException } from '../fba-automation/exceptions.service.js'
import type { ProofStorage } from '../fba-automation/proof-files.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const fetchSpy = vi.spyOn(globalThis, 'fetch')

const AMAZON_IT = 'APJ6JRA9NG5V4'
const ADDRESS = { name: 'Test Sender', companyName: 'Test Company', addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '00000', countryCode: 'IT', phoneNumber: '+390000000000', email: 'ship@example.test' }
const ids = { a: '', b: '', rule: '', run: '', snapA: '', snapB: '' }
const PERSON = { actor: 'anna@example.test', userId: 'u-anna', isOwner: false }
/** Monday 14 Dec 2026, 10:00 Rome. */
const MONDAY = '2026-12-14T09:00:00.000Z'
const PALLETS = {
  pallets: [{ lengthCm: 120, widthCm: 80, heightCm: 150, weightKg: 110.5, quantity: 2, stackable: false }],
  freightClass: 'FC_100', declaredValueCents: 250_000, readyToShipOn: '2026-12-15',
}

const clock = { t: 0, now: () => new Date(clock.t), advance: (ms: number) => { clock.t += ms } }
const runnerDeps = { now: clock.now, sleep: async (ms: number) => { clock.advance(ms) }, syncInventory: vi.fn(async () => {}) }
let fake: FakeAmazon
const run = (planRowId: string) => inside(() => runFbaPlanWith(planRowId, runnerDeps))
const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string; httpStatus: number } } }
/** send.service's own clock (the options' expiry) reads the wall clock: hold it at the test's clock for a press. */
async function atClock<T>(work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(clock.now())
  try { return await work() } finally { vi.useRealTimers() }
}

const CLEAN_CARD = {
  noFnsku: [], hazmat: [], noCasePack: [], weightUnverified: [], prep: { amazon: [], unset: [] },
  market: { termsAccepted: true, palletConfirmed: true, palletQuotes: true, boxContentMode: 'API', capacity: { month: '2026-12', stale: false, staleDays: 1 } },
}
const chainDeps = (over: Partial<ChainDeps> = {}): ChainDeps => ({ businessLevel: async () => 'AUTO', capacity: async () => ({ fits: true }), cardFacts: async () => CLEAN_CARD, ...over })
const tick = () => inside(() => fbaAutoChainTick(clock.now(), chainDeps()))

const planOf = (id: string) => inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id } }))
const decisionsOf = (planId: string) => inside(() => db().fbaSendDecision.findMany({ where: { planRowId: planId }, orderBy: { decidedAt: 'asc' } }))
const palletAsks = () => fake.calls('generateTransportationOptions').filter((c) => (c.body as any).shipmentTransportationConfigurations.some((s: any) => s.pallets))
const setPalletPath = (confirmed: boolean) => inside(() => db().fbaMarketSetting.upsert({
  where: { workspace_marketplace: { workspaceId: LEGACY_WORKSPACE_ID, marketplace: 'IT' } },
  create: { marketplace: 'IT', palletPcpConfirmed: confirmed, palletPcpConfirmedAt: confirmed ? new Date() : null, palletPcpConfirmedBy: confirmed ? 'u-owner' : null } as never,
  update: { palletPcpConfirmed: confirmed },
}))

/** A plan Auto started (source automation, an APPROVED card by 'auto'), run to Amazon's options. */
async function autoPlan(script: FakeAmazonScript = { partnered: true, placements: 1 }): Promise<string> {
  fake = new FakeAmazon({ now: clock.now, script })
  setInboundTransportForTests(fake.transport)
  const planId = await inside(async () => {
    const plan = await db().fbaInboundPlanV2.create({
      data: {
        name: 'IT pallets 12-20', source: 'automation', status: 'QUEUED', currentStep: 'CREATE', channelConnectionId: 'conn-amazon-1', marketplaceId: AMAZON_IT,
        sourceLocationId: 'loc-it-main', sourceAddress: ADDRESS, readyToShipOn: new Date('2026-12-14T00:00:00.000Z'), mixedBox: { ...MIXED_BOX_DEFAULT },
        createdBy: 'auto',
      } as never,
    })
    await db().fbaInboundPlanLine.create({ data: { planRowId: plan.id, productId: ids.a, msku: 'TEST-PAL-A-IT', quantity: 12, caseCounts: [{ unitsPerCase: 6, cases: 2 }], looseUnits: 0, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
    await db().fbaInboundPlanLine.create({ data: { planRowId: plan.id, productId: ids.b, msku: 'TEST-PAL-B-IT', quantity: 5, caseCounts: [], looseUnits: 5, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
    await db().fbaAutomationProposal.create({
      data: {
        runId: ids.run, ruleId: ids.rule, market: 'IT', fromLocationId: 'loc-it-main', runDay: new Date('2026-12-14T00:00:00.000Z'),
        status: 'APPROVED', decidedBy: 'auto', decidedAt: clock.now(), planId: plan.id, units: 17, skus: 2,
        expiresAt: new Date(clock.t + 3 * 86_400_000),
        lines: [
          { productId: ids.a, sku: 'TEST-PAL-A', cases: [{ unitsPerCase: 6, cases: 2 }], looseUnits: 0, units: 12, snapshotId: ids.snapA, skipped: false, proposedUnits: 12 },
          { productId: ids.b, sku: 'TEST-PAL-B', cases: [], looseUnits: 5, units: 5, snapshotId: ids.snapB, skipped: false, proposedUnits: 5 },
        ],
      } as never,
    })
    return plan.id
  })
  expect((await run(planId)).status).toBe('WAITING_FOR_CHOICE')
  return planId
}

/** Both gates on, a person asks with PALLETS, the runner asks Amazon: back at WAITING_FOR_CHOICE with a pallet option. */
async function quotedPalletPlan(): Promise<string> {
  const planId = await autoPlan()
  const asked = await inside(() => askPalletQuotes(planId, PALLETS, PERSON, clock.now()))
  expect(asked.plan.status).toBe('QUOTING')
  expect((await run(planId)).status).toBe('WAITING_FOR_CHOICE')
  return planId
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.a = (await db().product.create({ data: { sku: 'TEST-PAL-A', name: 'Test jacket A', basePrice: '100.00', totalStock: 40, weightValue: '0.5', weightUnit: 'kg', dimLength: '20', dimWidth: '15', dimHeight: '10', dimUnit: 'cm' } as never })).id
    ids.b = (await db().product.create({ data: { sku: 'TEST-PAL-B', name: 'Test gloves B', basePrice: '30.00', totalStock: 20, weightValue: '800', weightUnit: 'g', dimLength: '30', dimWidth: '20', dimHeight: '10', dimUnit: 'cm' } as never })).id
    await db().productCaseSize.create({ data: { productId: ids.a, unitsPerCase: 6, caseLengthCm: '40', caseWidthCm: '30', caseHeightCm: '25', caseWeightKg: '4.2' } as never })
    ids.rule = (await db().fbaAutomationRule.create({ data: { name: 'IT parcels', level: 'AUTO', market: 'IT', trigger: {}, createdBy: 'owner@example.test' } as never })).id
    ids.run = (await db().fbaAutomationRun.create({
      data: { ruleId: ids.rule, kind: 'SCHEDULED', level: 'AUTO', runDay: new Date('2026-12-14T00:00:00.000Z'), dedupeKey: 'sched:pallets', status: 'DONE', settings: {}, fbaSyncAt: new Date('2026-12-01T00:00:00.000Z') } as never,
    })).id
    const snap = (productId: string, sku: string) => db().fbaAutomationSkuSnapshot.create({
      data: { runId: ids.run, ruleId: ids.rule, productId, sku, market: 'IT', fromLocationId: 'loc-it-main', runDay: new Date('2026-12-14T00:00:00.000Z'), inputs: { fromAvailable: 100, inOpenDraftsFromHere: 0, ownChannelsPerDay: 0 }, result: {}, need: 0, decision: 'PROPOSE' } as never,
    })
    ids.snapA = (await snap(ids.a, 'TEST-PAL-A')).id
    ids.snapB = (await snap(ids.b, 'TEST-PAL-B')).id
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
  clock.t = Date.parse(MONDAY)
  vi.stubEnv('NEXUS_ENABLE_FBA_INBOUND_SEND', '1')
  vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '1')
  vi.stubEnv('NEXUS_ENABLE_FBA_AUTOMATION_CRON', '1')
  vi.stubEnv('NEXUS_ENABLE_FBA_PALLET_QUOTES', '1')
  await setPalletPath(true)
  await inside(async () => {
    await db().fbaAutomationRun.update({ where: { id: ids.run }, data: { fbaSyncAt: new Date(clock.t - 3_600_000) } })
    await db().fbaInboundPlanV2.updateMany({ where: { status: { in: ['WAITING_FOR_CHOICE', 'CONFIRMING', 'QUOTING'] } }, data: { status: 'CANCELLED' } })
  })
})

describe('held: either gate off', () => {
  it.each([
    ['the server switch off', async () => { vi.stubEnv('NEXUS_ENABLE_FBA_PALLET_QUOTES', '') }, 'Pallets are off for this market: pallet quotes are switched off on this server'],
    ['the market\'s pallet path not confirmed', async () => { await setPalletPath(false) }, 'Pallets are off for this market: partnered pallet carrier not confirmed'],
    ['both off', async () => { vi.stubEnv('NEXUS_ENABLE_FBA_PALLET_QUOTES', ''); await setPalletPath(false) }, 'Pallets are off for this market: partnered pallet carrier not confirmed; pallet quotes are switched off on this server'],
  ])('%s: the read is held, the presses are 409 COMES_LATER with the held words; nothing kept, Amazon never asked with pallets', async (_name, off, why) => {
    const planId = await autoPlan()
    await off()
    const read = await inside(() => readPallets(planId, clock.now()))
    expect(read).toMatchObject({ held: true, pick: null, estimateCents: null })
    expect(read.words).toBe(why)
    expect(read.words).not.toContain('FB-18')

    const ask = await caught(() => inside(() => askPalletQuotes(planId, PALLETS, PERSON, clock.now())))
    expect(ask).toMatchObject({ code: 'COMES_LATER', httpStatus: 409 })
    expect(ask!.message).toBe(why)
    expect(await caught(() => inside(() => bookPallet(planId, { expectCents: 16_400 }, PERSON, clock.now())))).toMatchObject({ code: 'COMES_LATER', httpStatus: 409 })
    const plan = await planOf(planId)
    expect(plan.status).toBe('WAITING_FOR_CHOICE')
    expect((plan.packing as unknown as FbaPackingSnapshot).pallet).toBeUndefined()
    expect(palletAsks()).toHaveLength(0)
    expect(await decisionsOf(planId)).toEqual([])

    // The card's LATER "Book the pallet": 409 COMES_LATER with the same sentence, nothing changed.
    const cardId = (await inside(() => db().fbaAutomationProposal.findFirstOrThrow({ where: { planId } }))).id
    const card = await inside(() => db().fbaAutomationProposal.update({
      where: { id: cardId },
      data: { exceptions: [{ code: 'PALLET', pass: null, words: '1 pallet', fixes: [{ id: 'BOOK_PALLET', kind: 'LATER', words: 'Book the pallet', effect: 'x', who: 'ROLE', picked: true, insideLimits: null, comesWith: why }] }] as never },
    }))
    const decided = await caught(() => inside(() => decideException(card.id, { code: 'PALLET', fixId: 'BOOK_PALLET', version: card.updatedAt.toISOString() }, PERSON)))
    expect(decided).toMatchObject({ code: 'COMES_LATER', httpStatus: 409, message: `${why}. Nothing was changed.` })
  })

  it('"Book now" on a freight pick keeps the held words while a gate is off', async () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_PALLET_QUOTES', '')
    const planId = await autoPlan({ partnered: true, placements: 1, freight: true })
    const error = await caught(() => inside(() => bookPlan(planId, { expectCents: 2_450 }, PERSON, clock.now(), chainDeps())))
    expect(error).toMatchObject({ code: 'COMES_LATER', message: 'Pallets are off for this market: pallet quotes are switched off on this server' })
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })
})

describe('options: both gates on', () => {
  it('a person\'s pallets go to Amazon; the window reads the partnered pallet option, its € and its own void deadline', async () => {
    const planId = await quotedPalletPlan()
    const [ask] = palletAsks()
    const config = (ask.body as any).shipmentTransportationConfigurations[0]
    expect(config).toMatchObject({
      readyToShipWindow: { start: '2026-12-15T00:00Z' },
      pallets: [{ quantity: 2, dimensions: { length: 120, width: 80, height: 150, unitOfMeasurement: 'CM' }, weight: { value: 110.5, unit: 'KG' }, stackability: 'NON_STACKABLE' }],
      freightInformation: { freightClass: 'FC_100', declaredValue: { amount: 2_500, code: 'EUR' } },
    })
    const read = await inside(() => readPallets(planId, clock.now()))
    expect(read).toMatchObject({ held: false, quoted: true, pallets: 2, estimateCents: 16_400, voidHours: 1, pick: { found: true, mode: 'PALLET', carrier: 'Kuehne-Nagel', pallets: 1 } })
    expect(Date.parse(read.pick!.voidableUntil!) - clock.t).toBeLessThanOrEqual(3_600_000)
    expect(read.words).toContain('The run never books a pallet by itself')
    // A bad input is refused with its words; nothing changes.
    const bad = await caught(() => inside(() => askPalletQuotes(planId, { ...PALLETS, pallets: [{ ...PALLETS.pallets[0], heightCm: 200 }] }, PERSON, clock.now())))
    expect(bad).toMatchObject({ code: 'REFUSED' })
    expect(bad!.message).toContain('over 180 cm')
    expect(await caught(() => inside(() => askPalletQuotes(planId, PALLETS, { ...PERSON, userId: null }, clock.now())))).toMatchObject({ code: 'FORBIDDEN' })
  })

  it('Amazon gives no pallet option: the window says so and there is nothing to book', async () => {
    const planId = await autoPlan({ partnered: true, placements: 1, palletCost: null })
    await inside(() => askPalletQuotes(planId, PALLETS, PERSON, clock.now()))
    await run(planId)
    const read = await inside(() => readPallets(planId, clock.now()))
    expect(read).toMatchObject({ quoted: true, pick: { found: false }, words: 'Amazon gave no pallet option for this plan.' })
    expect(await caught(() => inside(() => bookPallet(planId, { expectCents: 0 }, PERSON, clock.now())))).toMatchObject({ code: 'WRONG_STATE' })
  })
})

describe('book: a person, the € named, Amazon\'s void window', () => {
  it('another € is 409, nobody signed in is 403; the € named writes the person\'s PASS first, confirms the LTL carrier, voids inside 1 h', async () => {
    const planId = await quotedPalletPlan()
    expect(await caught(() => inside(() => bookPallet(planId, { expectCents: 15_000 }, PERSON, clock.now())))).toMatchObject({ code: 'CONFLICT', httpStatus: 409 })
    expect(await caught(() => inside(() => bookPallet(planId, { expectCents: 16_400 }, { ...PERSON, userId: null }, clock.now())))).toMatchObject({ code: 'FORBIDDEN' })
    expect(await decisionsOf(planId)).toEqual([])

    const booked = await atClock(() => inside(() => bookPallet(planId, { expectCents: 16_400 }, PERSON, clock.now())))
    expect(booked.words).toContain('Pallet booked: Kuehne-Nagel · pallet · 2 pallets · €164')
    expect(await planOf(planId)).toMatchObject({ status: 'CONFIRMING', confirmedBy: 'u-anna' })
    const [decision] = await decisionsOf(planId)
    expect(decision).toMatchObject({ level: 'PROPOSE', verdict: 'PASS', decidedBy: 'anna@example.test' })
    expect(decision.money).toMatchObject({ mode: 'PALLET', estimateCents: 16_400, byPerson: true })

    expect((await run(planId)).status).toBe('READY_TO_SHIP')
    const [confirm] = fake.calls('confirmTransportationOptions')
    const chosen = (confirm.body as any).transportationSelections[0].transportationOptionId
    const options = (await planOf(planId)).options as any
    expect(options.placements[0].shipments[0].transport.find((t: any) => t.transportationOptionId === chosen)).toMatchObject({ shippingMode: 'FREIGHT_LTL' })
    expect(await inside(() => readBooking(planId, clock.now()))).toMatchObject({ booked: true, bookedBy: 'PERSON', mode: 'PALLET', amountCents: 16_400, void: { state: 'OPEN' } })

    // Labels: the pallet labels (4 a pallet × 2) and the bill of lading come from Amazon in the run.
    const view = await inside(() => readLabels(planId))
    expect(view.rows.filter((r) => r.kind === 'PALLET' || r.kind === 'BOL').map((r) => [r.kind, r.state, r.count])).toEqual([['PALLET', 'READY', 8], ['BOL', 'READY', 1]])
    const storage: ProofStorage = {
      configured: () => true,
      put: vi.fn(async () => ({ key: 'fba-proof/pallets', url: 'https://files.example.test/fba-proof/pallets.pdf' })),
      remove: vi.fn(async () => undefined),
    }
    const built = await inside(() => buildLabels(planId, {}, PERSON, { now: clock.now(), storage }))
    expect(built.built.pages).toMatchObject({ PALLET: 8, BOL: 1 })
    expect(fake.calls('getLabels').find((c) => c.query.LabelType === 'PALLET')?.query).toMatchObject({ NumberOfPallets: '2' })
    expect(fake.calls('getBillOfLading')).toHaveLength(1)

    // Void now inside Amazon's window (about 1 h for a pallet); after it, 409 with the words.
    const voided = await inside(() => voidPlan(planId, PERSON, clock.now()))
    expect(voided).toMatchObject({ plan: { status: 'CANCELLING' } })
  })

  it('after Amazon\'s pallet voidableUntil, Void now is 409 VOID_WINDOW_CLOSED; nothing is sent', async () => {
    const planId = await quotedPalletPlan()
    await atClock(() => inside(() => bookPallet(planId, { expectCents: 16_400 }, PERSON, clock.now())))
    expect((await run(planId)).status).toBe('READY_TO_SHIP')
    clock.advance(2 * 3_600_000)
    expect(await caught(() => inside(() => voidPlan(planId, PERSON, clock.now())))).toMatchObject({ code: 'VOID_WINDOW_CLOSED', httpStatus: 409 })
    expect(fake.calls('cancelInboundPlan')).toHaveLength(0)
  })

  it('"Book now" on a pallet pick goes to the pallet door when the gate is on (a person, never Auto)', async () => {
    const planId = await autoPlan({ partnered: true, placements: 1, freight: true })
    const booked = await atClock(() => inside(() => bookPlan(planId, { expectCents: 2_450 }, PERSON, clock.now(), chainDeps())))
    expect(booked.words).toContain('Pallet booked')
    expect(await planOf(planId)).toMatchObject({ status: 'CONFIRMING', confirmedBy: 'u-anna' })
  })
})

describe('auto: never a pallet', () => {
  it('a freight pick is never PASS for Auto, with both gates on', async () => {
    const planId = await autoPlan({ partnered: true, placements: 1, freight: true })
    expect(await tick()).toContain('booked=0')
    const [decision] = await decisionsOf(planId)
    expect(decision).toMatchObject({ level: 'AUTO', verdict: 'NEEDS_PERSON' })
    expect(decision.money).toMatchObject({ mode: 'PALLET' })
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })

  it('a plan a person asked pallet quotes for is a person\'s, even with a cheaper partnered parcel', async () => {
    const planId = await quotedPalletPlan()
    expect(await tick()).toContain('booked=0')
    const [decision] = await decisionsOf(planId)
    expect(decision).toMatchObject({ level: 'AUTO', verdict: 'NEEDS_PERSON' })
    expect(decision.money).toMatchObject({ mode: 'PARCEL' })
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })

  it('Auto\'s own door refuses a freight carrier even with a PASS decision at Auto', async () => {
    const planId = await quotedPalletPlan()
    const options = (await planOf(planId)).options as any
    const placement = options.placements[0]
    const ltl = placement.shipments[0].transport.find((t: any) => t.shippingMode === 'FREIGHT_LTL')
    const forged = await inside(() => db().fbaSendDecision.create({
      data: { planRowId: planId, ruleId: ids.rule, level: 'AUTO', verdict: 'PASS', checks: [], decidedAt: clock.now(), decidedBy: 'auto', money: {} } as never,
    }))
    const choice = { placementOptionId: placement.placementOptionId, shipments: [{ shipmentId: placement.shipments[0].shipmentId, transportationOptionId: ltl.transportationOptionId, deliveryWindowOptionId: null }] }
    expect(await caught(() => atClock(() => inside(() => autoConfirmChoice(planId, choice, forged.id, clock.now()))))).toMatchObject({ code: 'NEEDS_PERSON' })
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })
})
