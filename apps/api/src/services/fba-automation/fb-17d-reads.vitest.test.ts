/**
 * FBA v3 FB-17d — the server fields the FW-21 screens asked for.
 *
 *   stale     limits, a rule and a market's settings take an optional `expectUpdatedAt`: another updatedAt → 409 CHANGED
 *             "Changed by someone else …", nothing saved; not sent → saved as before; not an ISO date → 400.
 *   limits    the read names updatedAt / updatedBy (the saved record, else the latest limits audit row, else null + words)
 *             and the sends booked this Rome month (voided ones not counted).
 *   today     turnOnAuto (days on Propose from the business switch, cards a person decided in 14 days), bookedWindows
 *             (OPEN, FINAL, VOIDED, CANCELLED, UNKNOWN), voidWindows still the open ones, viewer.businessName.
 *
 * Real SQL (PGlite with the production schema and row-level security); supply, readiness and the business level are fakes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
const audit = vi.hoisted(() => ({ write: vi.fn(async () => undefined) }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: audit }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const NOW = new Date('2026-12-14T08:31:00Z') // 09:31 Rome
const HOUR = 3_600_000
const DAY = 24 * HOUR
const owner = { actor: 'owner@example.test', userId: 'u-owner', isOwner: true }
const staff = { actor: 'staff@example.test', userId: 'u-staff', isOwner: false }
const ids = { main: '' }

let limits: typeof import('./auto-limits.service.js')
let rules: typeof import('./rules.service.js')
let markets: typeof import('./market-settings.service.js')
let today: typeof import('./today.service.js')

const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string; httpStatus: number } } }
const ago = (ms: number) => new Date(NOW.getTime() - ms)

/** A plan Amazon booked (confirmTransportationOptions SUCCESS), partnered or own carrier, with its stored quote. */
async function bookedPlan(o: { confirmedAt: Date; by: string; voidableUntil: string | null; status?: string; partnered?: boolean; amount?: number }) {
  const transport = {
    transportationOptionId: 'to-1', shippingSolution: o.partnered === false ? 'USE_YOUR_OWN_CARRIER' : 'AMAZON_PARTNERED_CARRIER',
    shippingMode: 'GROUND_SMALL_PARCEL', carrierName: 'UPS', quote: { cost: { amount: o.amount ?? 24.5, currency: 'EUR' }, voidableUntil: o.voidableUntil },
  }
  return inside(() => db().fbaInboundPlanV2.create({
    data: {
      source: 'automation', status: o.status ?? 'LABELS', currentStep: 'LABELS', marketplaceId: 'APJ6JRA9NG5V4', confirmedAt: o.confirmedAt, confirmedBy: o.by,
      choice: { placementOptionId: 'po-1', shipments: [{ shipmentId: 'sh-1', transportationOptionId: 'to-1' }] },
      options: { placements: [{ placementOptionId: 'po-1', shipments: [{ shipmentId: 'sh-1', transport: [transport] }] }] },
      steps: [{ call: 'confirmTransportationOptions', result: 'SUCCESS', finishedAt: o.confirmedAt.toISOString() }],
    } as never,
  }))
}
const voidedAudit = (planId: string, at: Date) => inside(() => db().auditLog.create({
  data: { entityType: 'FbaInboundPlanV2', entityId: planId, action: 'fba_booking_voided', userId: 'u-owner', createdAt: at } as never,
}))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main' } })).id
    await db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon IT', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'APJ6JRA9NG5V4' } as never })
  })
  limits = await import('./auto-limits.service.js')
  rules = await import('./rules.service.js')
  markets = await import('./market-settings.service.js')
  today = await import('./today.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(async () => {
  audit.write.mockClear()
  vi.unstubAllEnvs()
  await inside(async () => {
    const d = db()
    await d.fbaSendDecision.deleteMany({})
    await d.fbaAutomationProposal.deleteMany({})
    await d.fbaAutomationRun.deleteMany({})
    await d.fbaAutomationRule.deleteMany({})
    await d.fbaInboundPlanV2.deleteMany({})
    await database.db.exec('TRUNCATE "AuditLog"') // a row of it cannot be deleted (audit_log_no_delete)
    await d.automationSwitch.deleteMany({})
    await d.fbaMarketSetting.deleteMany({})
    await d.brandSettings.deleteMany({})
  })
})

describe('stale writes — expectUpdatedAt', () => {
  it('limits: null = never saved; the read names when and who; an older updatedAt → 409 CHANGED, nothing saved', async () => {
    const fresh = await inside(() => limits.readLimits(NOW))
    expect(fresh).toMatchObject({ updatedAt: null, updatedBy: null, comingLater: { updatedAt: expect.stringContaining('defaults'), updatedBy: expect.any(String) } })

    const first = await inside(() => limits.saveLimits({ sendUnits: 300, expectUpdatedAt: null }, owner, NOW))
    expect(first).toMatchObject({ updatedAt: NOW.toISOString(), updatedBy: owner.actor, comingLater: {}, limits: { sendUnits: 300 } })

    // Someone else saved in between (another instant).
    const later = new Date(NOW.getTime() + 60_000)
    await inside(() => limits.saveLimits({ sendUnits: 280 }, staff, later))
    const stale = await caught(() => inside(() => limits.saveLimits({ sendUnits: 250, expectUpdatedAt: first.updatedAt }, owner, NOW)))
    expect(stale).toMatchObject({ code: 'CHANGED', httpStatus: 409 })
    expect(stale!.message).toMatch(/^Changed by someone else: the limits was saved at .* by staff@example\.test\. Nothing was saved\. Read it again\.$/)
    expect((await inside(() => limits.readLimits(NOW))).limits.sendUnits).toBe(280)

    // The updatedAt read now → saved.
    const ok = await inside(() => limits.saveLimits({ sendUnits: 250, expectUpdatedAt: later.toISOString() }, owner, NOW))
    expect(ok.limits.sendUnits).toBe(250)
    // Not an ISO date → 400 in words; a limits key list never names it.
    expect(await caught(() => inside(() => limits.saveLimits({ sendUnits: 240, expectUpdatedAt: 'yesterday' }, owner, NOW)))).toMatchObject({ code: 'REFUSED', message: expect.stringContaining('expectUpdatedAt') })
  })

  it('limits: a save made before FB-17d is stamped by its audit row; the emergency stop record survives a save', async () => {
    const at = ago(3 * DAY)
    await inside(async () => {
      await db().brandSettings.create({ data: { fbaAutoLimits: { sendUnits: 300, emergencyStop: { at: at.toISOString(), by: 'x' } } } as never })
      await db().auditLog.create({ data: { entityType: 'BrandSettings', entityId: 'b', action: 'set_fba_auto_limits', userId: 'u-old', metadata: { actor: 'old@example.test' }, createdAt: at } as never })
    })
    const read = await inside(() => limits.readLimits(NOW))
    expect(read).toMatchObject({ updatedAt: at.toISOString(), updatedBy: 'old@example.test', comingLater: {} })
    await inside(() => limits.saveLimits({ sendUnits: 200, expectUpdatedAt: at.toISOString() }, owner, NOW))
    const row = await inside(() => db().brandSettings.findFirst({ select: { fbaAutoLimits: true } }))
    expect(row!.fbaAutoLimits).toMatchObject({ sendUnits: 200, emergencyStop: { by: 'x' }, saved: { at: NOW.toISOString(), by: owner.actor } })
  })

  it('a rule: its updatedAt or 409 CHANGED; without it saved as before', async () => {
    const rule = await inside(() => db().fbaAutomationRule.create({ data: { name: 'IT all', market: 'IT', level: 'OFF', fromLocationIds: [ids.main], trigger: {}, createdBy: 't' } as never }))
    const saved = await inside(() => rules.updateRule(rule.id, { note: 'first', expectUpdatedAt: rule.updatedAt.toISOString() }, staff))
    expect(saved).toMatchObject({ note: 'first', updatedBy: staff.actor })
    expect(saved.updatedAt).not.toBe(rule.updatedAt.toISOString())

    const stale = await caught(() => inside(() => rules.updateRule(rule.id, { note: 'second', expectUpdatedAt: rule.updatedAt.toISOString() }, owner)))
    expect(stale).toMatchObject({ code: 'CHANGED', httpStatus: 409, message: expect.stringMatching(/^Changed by someone else: the rule was saved at .* by staff@example\.test/) })
    expect((await inside(() => rules.listRules()))[0].note).toBe('first')

    expect((await inside(() => rules.updateRule(rule.id, { note: 'third' }, owner))).note).toBe('third')
  })

  it('a market: null = never saved; the read updatedAt, or 409 CHANGED', async () => {
    const first = await inside(() => markets.saveMarketSetting('IT', { boxContentMode: 'BARCODE_2D', expectUpdatedAt: null }, staff, NOW))
    expect(first).toMatchObject({ boxContentMode: 'BARCODE_2D', updatedAt: expect.any(String) })
    const stale = await caught(() => inside(() => markets.saveMarketSetting('IT', { boxContentMode: 'API', expectUpdatedAt: null }, staff, NOW)))
    expect(stale).toMatchObject({ code: 'CHANGED', message: expect.stringMatching(/^Changed by someone else: the IT settings was saved at /) })
    const ok = await inside(() => markets.saveMarketSetting('IT', { boxContentMode: 'API', expectUpdatedAt: first.updatedAt }, staff, NOW))
    expect(ok.boxContentMode).toBe('API')
    expect(await caught(() => inside(() => markets.saveMarketSetting('IT', { boxContentMode: 'BARCODE_2D', expectUpdatedAt: first.updatedAt }, staff, NOW)))).toMatchObject({ code: 'CHANGED' })
    expect((await inside(() => markets.saveMarketSetting('IT', { boxContentMode: 'BARCODE_2D' }, staff, NOW))).boxContentMode).toBe('BARCODE_2D')
  })
})

describe('limits read — sends this month', () => {
  it('counts the plans booked this Rome month (Auto and a person); a voided one is not counted; last month is not', async () => {
    await bookedPlan({ confirmedAt: ago(2 * DAY), by: 'auto:d1', voidableUntil: ago(DAY).toISOString() })
    await bookedPlan({ confirmedAt: ago(HOUR), by: 'u-owner', voidableUntil: new Date(NOW.getTime() + 20 * HOUR).toISOString() })
    const voided = await bookedPlan({ confirmedAt: ago(3 * DAY), by: 'auto:d2', voidableUntil: ago(2 * DAY).toISOString(), status: 'CANCELLED' })
    await voidedAudit(voided.id, ago(3 * DAY - HOUR))
    await bookedPlan({ confirmedAt: new Date('2026-11-28T10:00:00Z'), by: 'auto:d3', voidableUntil: '2026-11-29T10:00:00.000Z' })
    const read = await inside(() => limits.readLimits(NOW))
    expect(read).toMatchObject({ sendsThisMonth: 2, sendsThisMonthBy: { auto: 1, person: 1, voided: 1 } })
  })
})

describe('Today — FB-17d', () => {
  const deps = (level: 'OFF' | 'OBSERVE' | 'PROPOSE' | 'AUTO'): import('./today.service.js').TodayDeps => ({
    readSupply: vi.fn(async () => ({ statuses: [], pooled: new Set(), parentOf: new Map(), fbaRead: null, warnings: [], generatedAt: NOW.toISOString() }) as never),
    readiness: vi.fn(async (market: string) => ({ marketplace: market, termsAccepted: false, palletConfirmed: false, boxContentMode: 'API' as const, capacity: null })),
    businessLevel: vi.fn(async () => level),
  })
  const switchAt = (mode: string, setAt: Date) => inside(() => db().automationSwitch.create({ data: { key: 'fba-send', mode, setBy: 'user:u-owner', setAt } as never }))
  async function decidedCard(status: string, decidedBy: string, decidedAt: Date) {
    const rule = (await inside(() => db().fbaAutomationRule.findFirst({ select: { id: true } })))
      ?? await inside(() => db().fbaAutomationRule.create({ data: { name: 'IT all', market: 'IT', level: 'PROPOSE', fromLocationIds: [ids.main], trigger: {}, createdBy: 't' } as never }))
    return inside(() => db().fbaAutomationProposal.create({
      data: { ruleId: rule.id, market: 'IT', fromLocationId: ids.main, runDay: new Date('2026-12-01T00:00:00Z'), status, units: 10, skus: 1, expiresAt: NOW, decidedBy, decidedAt } as never,
    }))
  }

  it('turnOnAuto: whole days on Propose from the switch; cards a person decided in the last 14 days', async () => {
    await switchAt('PROPOSE', ago(15 * DAY + HOUR))
    await decidedCard('APPROVED', 'owner@example.test', ago(2 * DAY))
    await decidedCard('SKIPPED', 'staff@example.test', ago(13 * DAY))
    await decidedCard('APPROVED', 'auto', ago(DAY)) // Auto's own: not counted
    await decidedCard('APPROVED', 'owner@example.test', ago(20 * DAY)) // too old
    await decidedCard('PENDING', 'owner@example.test', ago(DAY))
    const t = await inside(() => today.fbaToday(staff, NOW, deps('PROPOSE')))
    expect(t.turnOnAuto).toEqual({
      daysOnPropose: 15, proposeSince: ago(15 * DAY + HOUR).toISOString(), decidedCards: 2, decidedDays: 14, decided: { approved: 1, skipped: 1 },
      words: '15 days on Propose · 2 cards decided by a person in the last 14 days', comingLater: {},
    })
  })

  it('turnOnAuto: 0 when not at Propose; null + words when Auto is on or the server caps the level', async () => {
    expect((await inside(() => today.fbaToday(staff, NOW, deps('OFF')))).turnOnAuto).toMatchObject({ daysOnPropose: 0, words: expect.stringContaining('not Propose') })
    await switchAt('AUTO', ago(DAY))
    const auto = (await inside(() => today.fbaToday(staff, NOW, deps('AUTO')))).turnOnAuto
    expect(auto).toMatchObject({ daysOnPropose: null, comingLater: { daysOnPropose: expect.stringContaining('Auto is on already') } })
    const capped = (await inside(() => today.fbaToday(staff, NOW, deps('PROPOSE')))).turnOnAuto
    expect(capped).toMatchObject({ daysOnPropose: null, comingLater: { daysOnPropose: expect.stringContaining('caps') } })
  })

  it('bookedWindows: OPEN, FINAL, VOIDED, CANCELLED, UNKNOWN, newest first; voidWindows stays the open one', async () => {
    const open = await bookedPlan({ confirmedAt: ago(HOUR), by: 'auto:d1', voidableUntil: new Date(NOW.getTime() + 20 * HOUR).toISOString() })
    const final = await bookedPlan({ confirmedAt: ago(2 * DAY), by: 'u-owner', voidableUntil: ago(DAY).toISOString() })
    const voided = await bookedPlan({ confirmedAt: ago(3 * DAY), by: 'auto:d2', voidableUntil: ago(2 * DAY).toISOString(), status: 'CANCELLED' })
    await voidedAudit(voided.id, ago(3 * DAY - HOUR))
    const cancelled = await bookedPlan({ confirmedAt: ago(4 * DAY), by: 'u-owner', voidableUntil: ago(3 * DAY).toISOString(), status: 'CANCELLED' })
    const own = await bookedPlan({ confirmedAt: ago(5 * DAY), by: 'u-owner', voidableUntil: null, partnered: false })
    await bookedPlan({ confirmedAt: ago(9 * DAY), by: 'u-owner', voidableUntil: ago(8 * DAY).toISOString() }) // older than 7 days

    const t = await inside(() => today.fbaToday(staff, NOW, deps('PROPOSE')))
    expect(t.bookedWindows.days).toBe(7)
    expect(t.bookedWindows.windows.map((w) => [w.planId, w.state])).toEqual([
      [open.id, 'OPEN'], [final.id, 'FINAL'], [voided.id, 'VOIDED'], [cancelled.id, 'CANCELLED'], [own.id, 'UNKNOWN'],
    ])
    const [o, f, v] = t.bookedWindows.windows
    expect(o).toMatchObject({ amountCents: 2_450, bookedBy: 'AUTO', msLeft: 20 * HOUR, urgent: false, voidedAt: null })
    expect(f).toMatchObject({ bookedBy: 'PERSON', msLeft: null, words: expect.stringContaining('the booking is final') })
    expect(v).toMatchObject({ voidedAt: ago(3 * DAY - HOUR).toISOString(), words: expect.stringContaining('Voided at') })
    expect(t.voidWindows).toEqual([expect.objectContaining({ planId: open.id, state: 'OPEN' })])
  })

  it('viewer.businessName: the business by its own name', async () => {
    const name = (await inside(() => db().workspace.findUnique({ where: { id: LEGACY_WORKSPACE_ID }, select: { name: true } })))?.name ?? null
    const t = await inside(() => today.fbaToday(owner, NOW, deps('OFF')))
    expect(t.viewer).toEqual({ mayEditLimits: true, mayDecide: true, mayStop: true, mayStart: true, businessName: name })
    expect(typeof t.viewer.businessName).toBe('string')
  })
})

describe('run log — FB-17d (FW-24)', () => {
  async function ruleRow() {
    return inside(() => db().fbaAutomationRule.create({ data: { name: 'IT run log', market: 'IT', level: 'PROPOSE', fromLocationIds: [ids.main], trigger: {}, createdBy: 't' } as never }))
  }
  const runRow = (ruleId: string, kind: string, dedupeKey: string, settings: object = {}) => inside(() => db().fbaAutomationRun.create({
    data: { ruleId, kind, level: 'PROPOSE', runDay: new Date('2026-12-14T00:00:00Z'), dedupeKey, status: 'DONE', settings, counts: {}, startedAt: ago(HOUR) } as never,
  }))
  const cardRow = (ruleId: string, runId: string, planId: string | null) => inside(() => db().fbaAutomationProposal.create({
    data: { ruleId, runId, market: 'IT', fromLocationId: ids.main, runDay: new Date('2026-12-14T00:00:00Z'), status: planId ? 'APPROVED' : 'PENDING', units: 10, skus: 1, expiresAt: NOW, planId } as never,
  }))
  const sendChecks = [
    { code: 'BOXES_PER_SEND', limit: 20, value: 5, pass: true, words: 'boxes', override: 'ROLE' },
    { code: 'PALLETS_PER_SEND', limit: 2, value: 0, pass: true, words: 'No pallet', override: 'ROLE' },
  ]

  it('decisions: boxes, pallets and the booking — who, mode, €, void window open or closed, voided + refund', async () => {
    const rule = await ruleRow()
    const voided = await bookedPlan({ confirmedAt: ago(3 * DAY), by: 'auto:d2', voidableUntil: ago(2 * DAY).toISOString(), status: 'CANCELLED' })
    await voidedAudit(voided.id, ago(3 * DAY - HOUR))
    const final = await bookedPlan({ confirmedAt: ago(2 * DAY), by: 'u-owner', voidableUntil: ago(DAY).toISOString(), amount: 31 })
    for (const [planRowId, at] of [[voided.id, ago(3 * DAY)], [final.id, ago(2 * DAY)], [null, ago(DAY)]] as const) {
      await inside(() => db().fbaSendDecision.create({
        data: { ruleId: rule.id, runId: null, proposalId: null, planRowId, level: 'AUTO', verdict: 'PASS', checks: sendChecks as never, money: {} as never, decidedAt: at, decidedBy: 'auto' },
      }))
    }
    const { decisions } = await inside(() => limits.listDecisions({}))
    expect(decisions.map((d) => [d.boxes, d.pallets])).toEqual([[5, 0], [5, 0], [5, 0]])
    expect(decisions[0].booking).toBeNull()
    expect(decisions[1].booking).toMatchObject({
      planId: final.id, booked: true, bookedBy: 'PERSON', person: 'u-owner', mode: 'PARCEL', amountCents: 3_100, voidableUntil: ago(DAY).toISOString(),
      state: 'FINAL', voided: false, refundCents: null,
    })
    expect(decisions[2].booking).toMatchObject({
      planId: voided.id, bookedBy: 'AUTO', person: null, amountCents: 2_450, state: 'VOIDED', voided: true, refundCents: 2_450,
      comingLater: { refundCents: expect.any(String) },
    })
  })

  it('runs: triggerSku of an on-low-stock run (settings, else the dedupeKey product); planId and booking per card', async () => {
    const rule = await ruleRow()
    const product = await inside(() => db().product.create({ data: { sku: 'T-LOW-1', name: 'low', basePrice: '10.00' } as never }))
    const fromSettings = await runRow(rule.id, 'LOW_STOCK', `low:${rule.id}:${product.id}:2026-12-14`, { lowStock: { productId: product.id, sku: 'T-LOW-1', day: '2026-12-14' } })
    const fromKey = await runRow(rule.id, 'LOW_STOCK', `low:${rule.id}:${product.id}:2026-12-13`)
    const scheduled = await runRow(rule.id, 'SCHEDULED', `sched:${rule.id}:2026-12-14`)
    const plan = await bookedPlan({ confirmedAt: ago(HOUR), by: 'auto:d1', voidableUntil: new Date(Date.now() + 20 * HOUR).toISOString() }) // listRuns reads the real clock
    await cardRow(rule.id, scheduled.id, plan.id)
    await cardRow(rule.id, scheduled.id, null)

    const { runs } = await inside(() => rules.listRuns({}))
    const byId = new Map(runs.map((r) => [r.id, r]))
    expect(byId.get(fromSettings.id)!.triggerSku).toBe('T-LOW-1')
    expect(byId.get(fromKey.id)!.triggerSku).toBe('T-LOW-1')
    expect(byId.get(scheduled.id)!.triggerSku).toBeNull()
    const cards = byId.get(scheduled.id)!.proposals
    expect(cards.map((c) => c.planId).sort()).toEqual([null, plan.id].sort())
    expect(cards.find((c) => c.planId === plan.id)!.booking).toMatchObject({ bookedBy: 'AUTO', mode: 'PARCEL', amountCents: 2_450, state: 'OPEN', voided: false })
    expect(cards.find((c) => c.planId === null)!.booking).toBeNull()

    const one = await inside(() => rules.readRun(scheduled.id, {}))
    expect(one.run.proposals.find((c) => c.planId === plan.id)!.booking).toMatchObject({ state: 'OPEN' })
    expect((await inside(() => rules.readRun(fromKey.id, {}))).run.triggerSku).toBe('T-LOW-1')
  })

  it('a run\'s SKUs and the lines of each send carry the name and a photo (the parent\'s when the variant has none); a send is whole beyond the page', async () => {
    const made = await inside(async () => {
      const parent = await db().product.create({ data: { sku: 'T-PAR', name: 'Parent', basePrice: '10.00' } as never })
      const photo = (productId: string, url: string) => db().productImage.create({ data: { productId, url, type: 'MAIN' } as never })
      await photo(parent.id, 'https://img.test/parent.jpg')
      const child = (sku: string) => db().product.create({ data: { sku, name: `Name ${sku}`, basePrice: '10.00', parentId: parent.id } as never })
      const [own, bare] = [await child('T-OWN'), await child('T-BARE')]
      await photo(own.id, 'https://img.test/own.jpg')
      return { own, bare }
    })
    const rule = await ruleRow()
    const run = await runRow(rule.id, 'SCHEDULED', `sched:${rule.id}:lines`)
    const snap = (p: { id: string; sku: string }, cover: number) => inside(() => db().fbaAutomationSkuSnapshot.create({
      data: { runId: run.id, ruleId: run.ruleId, productId: p.id, sku: p.sku, market: 'IT', fromLocationId: 'loc', runDay: run.runDay, inputs: { a: 1 }, result: {}, steps: ['s'], cover, need: 9, ours: 9, decision: 'PROPOSE' } as never,
    }))
    const [first, second] = [await snap(made.own, 1), await snap(made.bare, 2)]
    const lineOf = (p: { id: string; sku: string }, snapshotId: string | null, skipped = false) => ({ productId: p.id, sku: p.sku, cases: [], looseUnits: 9, units: 9, snapshotId, skipped, proposedUnits: 9 })
    await inside(() => db().fbaAutomationProposal.create({
      data: { runId: run.id, ruleId: run.ruleId, market: 'IT', fromLocationId: 'loc', runDay: run.runDay, status: 'PENDING', units: 9, skus: 1, expiresAt: new Date(), lines: [lineOf(made.own, first.id), lineOf(made.bare, second.id, true), lineOf({ id: 'gone', sku: 'T-GONE' }, null)] } as never,
    }))
    const read = await inside(() => rules.readRun(run.id, { limit: 1 }))
    expect(read.skus.map((l) => [l.sku, l.name, l.imageUrl])).toEqual([['T-OWN', 'Name T-OWN', 'https://img.test/own.jpg']])
    expect(read.next).toBe(first.id)
    expect(read.run.proposals[0].lines.map((l) => [l.sku, l.name, l.imageUrl, l.units, l.skipped, l.snapshot?.id ?? null])).toEqual([
      ['T-OWN', 'Name T-OWN', 'https://img.test/own.jpg', 9, false, first.id],
      ['T-BARE', 'Name T-BARE', 'https://img.test/parent.jpg', 9, true, second.id],
      ['T-GONE', null, null, 9, false, null],
    ])
    expect(read.run.proposals[0].lines[1].snapshot).toMatchObject({ cover: 2, need: 9, ours: 9, steps: ['s'] })
  })
})
