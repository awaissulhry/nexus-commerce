/**
 * FBA automation (visual pass B5c) — the settings save and the rules.
 *
 *   settings  every field optional; a wrong one is refused (never defaulted); the kill switch is the Owner's; the row is
 *             made when the business has none; an audit row per save.
 *   rules     a new rule starts OFF whatever is sent; shape refusals (brand rule without a brand, 3 From, a market the
 *             business has not, an unknown override); a name taken → CONFLICT; delete is soft, frees the name and expires
 *             the open cards; level OFF | OBSERVE | PROPOSE only.
 *
 * Real SQL (PGlite with the production schema and row-level security).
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
const ids = { main: '', spare: '', third: '', a: '' }
const owner = { actor: 'owner@example.test', userId: 'u-owner', isOwner: true }
const staff = { actor: 'staff@example.test', userId: 'u-staff', isOwner: false }
let settings: typeof import('./settings.service.js')
let rules: typeof import('./rules.service.js')

const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string } } }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'S-MAIN', name: 'Main' } })).id
    ids.spare = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'S-SPARE', name: 'Spare' } })).id
    ids.third = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'S-THIRD', name: 'Third' } })).id
    await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
    ids.a = (await d.product.create({ data: { sku: 'SET-A', name: 'a', basePrice: '10.00' } })).id
  })
  settings = await import('./settings.service.js')
  rules = await import('./rules.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(() => { audit.write.mockClear() })

describe('settings', () => {
  it('no row: defaults are read; the first save makes the row with only the fields sent, and audits them', async () => {
    expect(await inside(() => settings.readFbaSettings())).toMatchObject({ source: 'DEFAULTS', fbaDaysToAmazon: 9, fbaAutoRunAt: '06:30', fbaAutoStaleHours: 26 })
    const saved = await inside(() => settings.saveFbaSettings({ fbaTargetCoverDays: 60, fbaAutoRunAt: '07:15', fbaAutoMaxUnitsPerRun: 600, fbaAutoFeedLocationIds: [ids.main] }, staff))
    expect(saved).toMatchObject({ source: 'BUSINESS', fbaTargetCoverDays: 60, fbaDaysToAmazon: 9, fbaAutoRunAt: '07:15', fbaAutoMaxUnitsPerRun: 600, fbaAutoFeedLocationIds: [ids.main] })
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'set_fba_settings', userId: 'u-staff', after: { fbaTargetCoverDays: 60, fbaAutoRunAt: '07:15', fbaAutoMaxUnitsPerRun: 600, fbaAutoFeedLocationIds: [ids.main] } }))
    const cleared = await inside(() => settings.saveFbaSettings({ fbaAutoMaxUnitsPerRun: null }, staff))
    expect(cleared.fbaAutoMaxUnitsPerRun).toBeNull()
    expect(await inside(() => db().brandSettings.count())).toBe(1)
  })

  it.each([
    [{ fbaDaysToAmazon: 0 }], [{ fbaSafetyDays: 1.5 }], [{ fbaTargetCoverDays: 999 }], [{ fbaRounding: 'SIDEWAYS' }], [{ fbaPackMode: 'BOX' }],
    [{ fbaAutoRunAt: '25:00' }], [{ fbaAutoStaleHours: 0 }], [{ fbaAutoMinUnits: -1 }], [{ fbaAutoFeedLocationIds: ['nope'] }], [{ somethingElse: 1 }],
  ])('refuses %o and changes nothing', async (body) => {
    const before = await inside(() => settings.readFbaSettings())
    expect((await caught(() => inside(() => settings.saveFbaSettings(body as never, owner))))?.code).toBe('REFUSED')
    expect(await inside(() => settings.readFbaSettings())).toEqual(before)
  })

  it('the kill switch is the Owner\'s', async () => {
    expect((await caught(() => inside(() => settings.saveFbaSettings({ fbaAutoKill: true }, staff))))?.code).toBe('FORBIDDEN')
    expect((await inside(() => settings.saveFbaSettings({ fbaAutoKill: true }, owner))).fbaAutoKill).toBe(true)
    expect((await inside(() => settings.saveFbaSettings({ fbaAutoKill: false }, owner))).fbaAutoKill).toBe(false)
  })
})

describe('rules', () => {
  const base = { scope: 'BUSINESS', market: 'it', fromLocationIds: [] as string[] }

  it('a new rule starts OFF whatever is sent, with the default trigger; the level moves only to OFF / OBSERVE / PROPOSE', async () => {
    const rule = await inside(() => rules.createRule({ ...base, fromLocationIds: [ids.main, ids.spare], name: 'All IT', level: 'PROPOSE', overrides: { targetCoverDays: 60 } }, owner))
    expect(rule).toMatchObject({ level: 'OFF', market: 'IT', trigger: { reorderPoint: true }, overrides: { targetCoverDays: 60 }, createdBy: owner.actor })
    expect(rule.from.map((f) => f.code)).toEqual(['S-MAIN', 'S-SPARE'])
    expect((await inside(() => rules.updateRule(rule.id, { level: 'PROPOSE' }, staff))).level).toBe('PROPOSE')
    expect((await caught(() => inside(() => rules.updateRule(rule.id, { level: 'AUTO' }, staff))))?.code).toBe('REFUSED')
    expect((await caught(() => inside(() => rules.createRule({ ...base, fromLocationIds: [ids.main], name: 'All IT' }, owner))))?.code).toBe('CONFLICT')
  })

  it.each([
    ['a brand rule with no brand', { scope: 'BRAND' }],
    ['a SKU rule with no product', { scope: 'SKU' }],
    ['three From warehouses', { fromLocationIds: ['x', 'y', 'z'] }],
    ['no From warehouse', { fromLocationIds: [] }],
    ['a market the business has not', { market: 'JP' }],
    ['an unknown override', { overrides: { speed: 3 } }],
    ['a trigger with nothing set', { trigger: { reorderPoint: false } }],
    ['a cap of 0', { maxUnitsPerSku: 0 }],
  ])('refuses %s', async (_name, extra) => {
    const body = { ...base, fromLocationIds: [ids.main], name: `bad-${Math.random()}`, ...extra }
    expect((await caught(() => inside(() => rules.createRule(body, owner))))?.code).toBe('REFUSED')
  })

  it('delete is soft: the rule goes OFF and out of the list, its name is free, its open cards expire', async () => {
    const rule = await inside(() => rules.createRule({ ...base, scope: 'SKU', productIds: [ids.a], fromLocationIds: [ids.third], name: 'One SKU' }, owner))
    const card = await inside(() => db().fbaAutomationProposal.create({ data: { ruleId: rule.id, market: 'IT', fromLocationId: ids.third, runDay: new Date('2026-12-14T00:00:00Z'), expiresAt: new Date(Date.now() + 86_400_000) }, select: { id: true } }))
    await inside(() => rules.deleteRule(rule.id, owner))
    expect((await inside(() => rules.listRules())).some((r) => r.id === rule.id)).toBe(false)
    expect(await inside(() => db().fbaAutomationRule.findUnique({ where: { id: rule.id }, select: { level: true, deletedAt: true } }))).toMatchObject({ level: 'OFF', deletedAt: expect.any(Date) })
    expect((await inside(() => db().fbaAutomationProposal.findUniqueOrThrow({ where: { id: card.id } }))).status).toBe('EXPIRED')
    expect((await inside(() => rules.createRule({ ...base, scope: 'SKU', productIds: [ids.a], fromLocationIds: [ids.third], name: 'One SKU' }, owner))).name).toBe('One SKU')
    expect((await caught(() => inside(() => rules.deleteRule(rule.id, owner))))?.code).toBe('NOT_FOUND')
  })
})
