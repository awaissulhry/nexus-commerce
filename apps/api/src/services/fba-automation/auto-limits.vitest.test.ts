/**
 * FBA v3 FB-11 — Auto within limits: the business limits, the rule's narrower ones and the level gate.
 *
 *   limits   defaults until saved; anyone with the route lowers, only the Owner raises a € limit (403); other limits are
 *            the permission's; the Amazon fee stop is not a setting; a wrong value is refused; one audit row per save.
 *   rules    a rule's limit above the business is refused (400, with the words); lower is kept; the per-SKU cap may not
 *            pass the business units per SKU.
 *   level    AUTO is refused without NEXUS_ENABLE_FBA_AUTO_LEVEL=1 (REFUSED) and without the Owner (FORBIDDEN); WATCH and
 *            OBSERVE are both accepted, stored OBSERVE, answered WATCH.
 *
 * Real SQL (PGlite with the production schema and row-level security).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
const ids = { main: '' }
const owner = { actor: 'owner@example.test', userId: 'u-owner', isOwner: true }
const staff = { actor: 'staff@example.test', userId: 'u-staff', isOwner: false }
let limits: typeof import('./auto-limits.service.js')
let rules: typeof import('./rules.service.js')

const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string } } }
const base = () => ({ name: `rule-${Math.random().toString(36).slice(2, 8)}`, market: 'IT', fromLocationIds: [ids.main] })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'L-MAIN', name: 'Main' } })).id
    await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
  })
  limits = await import('./auto-limits.service.js')
  rules = await import('./rules.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(async () => {
  audit.write.mockClear()
  vi.unstubAllEnvs()
  await inside(async () => {
    await db().fbaAutomationRule.deleteMany({})
    await db().brandSettings.deleteMany({})
  })
})
afterEach(() => { vi.unstubAllEnvs() })

describe('business limits', () => {
  it('the defaults until saved: €250 a send, €1,500 a month, 400 u, 120 a SKU, 20 boxes, 2 pallets, 14 d, 6 h; the fee stop fixed', async () => {
    const view = await inside(() => limits.readLimits())
    expect(view).toMatchObject({
      source: 'DEFAULTS', set: [],
      limits: { sendEurCents: 25_000, monthEurCents: 150_000, sendUnits: 400, skuUnits: 120, sendBoxes: 20, sendPallets: 2, ownFloorDays: 14, dataMaxHours: 6 },
      fixed: { amazonFeeStopCents: 0, palletsToAPerson: true }, who: { raiseMoney: 'OWNER', other: 'inbound.manage' },
      month: { usedCents: 0, leftCents: 150_000 }, autoSwitch: false,
    })
  })

  it('anyone with the route lowers a € limit and changes the others; raising a € limit is the Owner\'s (403)', async () => {
    const lowered = await inside(() => limits.saveLimits({ sendEurCents: 20_000, sendUnits: 500, dataMaxHours: 4 }, staff))
    expect(lowered).toMatchObject({ source: 'BUSINESS', limits: { sendEurCents: 20_000, sendUnits: 500, dataMaxHours: 4, monthEurCents: 150_000 } })
    expect(lowered.set.sort()).toEqual(['dataMaxHours', 'sendEurCents', 'sendUnits'])
    const raise = await caught(() => inside(() => limits.saveLimits({ sendEurCents: 20_001 }, staff)))
    expect(raise).toMatchObject({ code: 'FORBIDDEN' })
    expect(raise!.message).toMatch(/Only the Owner raises a € limit \(€ per send €200 → €200.01\)/)
    expect((await caught(() => inside(() => limits.saveLimits({ monthEurCents: 160_000 }, staff))))?.code).toBe('FORBIDDEN')
    expect((await inside(() => limits.saveLimits({ sendEurCents: 30_000, monthEurCents: 200_000 }, owner))).limits).toMatchObject({ sendEurCents: 30_000, monthEurCents: 200_000 })
    // Audit: one row per save that changed something, before → after.
    expect(audit.write).toHaveBeenCalledTimes(2)
    expect(audit.write).toHaveBeenLastCalledWith(expect.objectContaining({
      action: 'set_fba_auto_limits', before: { sendEurCents: 20_000, monthEurCents: 150_000 }, after: { sendEurCents: 30_000, monthEurCents: 200_000 },
    }))
  })

  it.each([
    ['the Amazon fee stop', { amazonFeeCents: 50 }, /fixed at €0/],
    ['an unknown limit', { perDay: 3 }, /Unknown limit: perDay/],
    ['a fraction', { sendUnits: 1.5 }, /whole number/],
    ['data older than 48 h', { dataMaxHours: 49 }, /dataMaxHours .* 1–48/],
    ['a negative €', { sendEurCents: -1 }, /euro cents/],
  ])('refused: %s', async (_name, body, words) => {
    const error = await caught(() => inside(() => limits.saveLimits(body as Record<string, unknown>, owner)))
    expect(error).toMatchObject({ code: 'REFUSED' })
    expect(error!.message).toMatch(words)
    expect(audit.write).not.toHaveBeenCalled()
  })
})

describe('a rule only narrows', () => {
  it('a rule value above the business limit is refused with the words; lower is kept and shown', async () => {
    const above = await caught(() => inside(() => rules.createRule({ ...base(), limits: { skuUnits: 121 } }, owner)))
    expect(above).toMatchObject({ code: 'REFUSED' })
    expect(above!.message).toBe('Units per SKU: 121 u is above the business limit 120 u. A rule may set lower limits, never higher.')
    const rule = await inside(() => rules.createRule({ ...base(), limits: { skuUnits: 60, sendEurCents: 15_000 } }, owner))
    expect(rule.limits).toEqual({ skuUnits: 60, sendEurCents: 15_000 })
    // The business lowers its own: the rule may not be raised past the new limit.
    await inside(() => limits.saveLimits({ sendEurCents: 10_000 }, staff))
    expect((await caught(() => inside(() => rules.updateRule(rule.id, { limits: { sendEurCents: 15_000 } }, owner))))?.message).toMatch(/€ per send: €150 is above the business limit €100/)
    expect((await caught(() => inside(() => rules.updateRule(rule.id, { limits: { amazonFeeCents: 10 } }, owner))))?.message).toMatch(/fixed at €0/)
  })

  it('the per-SKU cap may not pass the business units per SKU', async () => {
    expect((await caught(() => inside(() => rules.createRule({ ...base(), maxUnitsPerSku: 121 }, owner))))?.message).toMatch(/maxUnitsPerSku: 121 u is above the business limit 120 u/)
    expect((await inside(() => rules.createRule({ ...base(), maxUnitsPerSku: 120 }, owner))).maxUnitsPerSku).toBe(120)
  })
})

describe('the level', () => {
  it('AUTO: refused without the server switch (REFUSED), without the Owner (FORBIDDEN); the Owner with the switch sets it', async () => {
    const rule = await inside(() => rules.createRule(base(), owner))
    expect((await caught(() => inside(() => rules.updateRule(rule.id, { level: 'AUTO' }, owner))))).toMatchObject({ code: 'REFUSED', message: expect.stringMatching(/off on this server/) })
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '1')
    expect((await caught(() => inside(() => rules.updateRule(rule.id, { level: 'AUTO' }, staff))))).toMatchObject({ code: 'FORBIDDEN', message: 'Only the Owner turns on Auto within limits' })
    expect((await inside(() => rules.updateRule(rule.id, { level: 'AUTO' }, owner))).level).toBe('AUTO')
    expect(await inside(() => db().fbaAutomationRule.findUnique({ where: { id: rule.id }, select: { level: true } }))).toEqual({ level: 'AUTO' })
  })

  it('WATCH and OBSERVE are both accepted, stored OBSERVE, answered WATCH; a made-up level is refused', async () => {
    const rule = await inside(() => rules.createRule(base(), owner))
    expect((await inside(() => rules.updateRule(rule.id, { level: 'WATCH' }, staff))).level).toBe('WATCH')
    expect(await inside(() => db().fbaAutomationRule.findUnique({ where: { id: rule.id }, select: { level: true } }))).toEqual({ level: 'OBSERVE' })
    expect((await inside(() => rules.updateRule(rule.id, { level: 'OBSERVE' }, staff))).level).toBe('WATCH')
    expect((await inside(() => rules.listRules()))[0].level).toBe('WATCH')
    expect((await caught(() => inside(() => rules.updateRule(rule.id, { level: 'SEND' }, owner))))?.code).toBe('REFUSED')
  })

  it('the home answers the new words and the server switch', async () => {
    const home = await inside(() => rules.automationHome())
    expect(home).toMatchObject({ level: 'OFF', autoSwitch: false })
  })
})
