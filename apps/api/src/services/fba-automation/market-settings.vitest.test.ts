/**
 * FBA v3 FB-10 — per-market FBA settings (FbaMarketSetting) and the run-time default.
 *
 *   defaults   every active Amazon market is listed; one with no row reads terms not ticked, pallets not confirmed,
 *              box content API, no capacity; another channel's market is not listed.
 *   terms      the tick records who (the actor's user id) and when (the clock), never the body; re-ticking keeps the
 *              first tick; untick clears both; ticking is the Owner's, unticking anyone's.
 *   capacity   m³ per storage type per month, Owner only; wrong month / type / number refused and nothing changes;
 *              m3ByType null removes a month; each month carries enteredAt / enteredBy.
 *   pallets    switching ON is the Owner's (FORBIDDEN otherwise); OFF is anyone's.
 *   readiness  marketReadiness gives this Rome month's capacity with its age; > 35 days is stale; wrong business refused.
 *   run time   a new business reads 02:00 (code default, and the column default for a new row); a row that holds a
 *              time keeps it.
 *   audit      one audit row per save that changed something.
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
const owner = { actor: 'owner@example.test', userId: 'u-owner', isOwner: true }
const staff = { actor: 'staff@example.test', userId: 'u-staff', isOwner: false }
const NOW = new Date('2026-12-14T10:00:00.000Z')
let svc: typeof import('./market-settings.service.js')
let settings: typeof import('./settings.service.js')

const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string } } }
const market = async (code: string) => (await inside(() => svc.listMarketSettings())).markets.find((m) => m.marketplace === code)!

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    for (const [channel, code] of [['AMAZON', 'IT'], ['AMAZON', 'DE'], ['AMAZON', 'ES'], ['EBAY', 'FR']] as const) {
      await db().marketplace.create({ data: { channel, code, name: `${channel} ${code}`, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: `TEST-${channel}-${code}` } as never })
    }
  })
  svc = await import('./market-settings.service.js')
  settings = await import('./settings.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(() => { audit.write.mockClear() })

describe('defaults', () => {
  it('every active Amazon market, defaults where nothing is saved; another channel is not listed', async () => {
    const list = await inside(() => svc.listMarketSettings())
    expect(list.markets.map((m) => m.marketplace)).toEqual(['DE', 'ES', 'IT'])
    expect(list.markets[0]).toEqual({
      marketplace: 'DE', source: 'DEFAULTS', active: true, termsAccepted: false, partneredTermsAcceptedAt: null, partneredTermsAcceptedBy: null,
      palletPcpConfirmed: false, palletPcpConfirmedAt: null, palletPcpConfirmedBy: null, boxContentMode: 'API', capacity: {}, updatedAt: null, updatedBy: null,
    })
    expect(list).toMatchObject({ storageTypes: ['STANDARD', 'OVERSIZE', 'APPAREL', 'FOOTWEAR', 'EXTRA_LARGE'], boxContentModes: ['API', 'BARCODE_2D'], capacityStaleDays: 35 })
    expect(await inside(() => db().fbaMarketSetting.count())).toBe(0)
  })

  it('a market the business has not (or not on Amazon) is refused', async () => {
    expect((await caught(() => inside(() => svc.saveMarketSetting('FR', { boxContentMode: 'BARCODE_2D' }, owner, NOW))))?.code).toBe('REFUSED')
    expect((await caught(() => inside(() => svc.saveMarketSetting('Italy', { boxContentMode: 'BARCODE_2D' }, owner, NOW))))?.code).toBe('REFUSED')
  })
})

describe('terms tick', () => {
  it('the tick records the actor and the clock (not the body); re-tick keeps the first; untick clears; one audit row per change', async () => {
    expect((await caught(() => inside(() => svc.saveMarketSetting('IT', { termsAccepted: true }, staff, NOW))))?.code).toBe('FORBIDDEN')
    expect((await caught(() => inside(() => svc.saveMarketSetting('IT', { termsAccepted: true, partneredTermsAcceptedBy: 'someone-else' }, owner, NOW))))?.code).toBe('REFUSED')
    const ticked = await inside(() => svc.saveMarketSetting('it', { termsAccepted: true }, owner, NOW))
    expect(ticked).toMatchObject({ marketplace: 'IT', source: 'MARKET', termsAccepted: true, partneredTermsAcceptedAt: NOW.toISOString(), partneredTermsAcceptedBy: 'u-owner', updatedBy: 'u-owner' })
    expect(audit.write).toHaveBeenCalledTimes(1)
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({
      action: 'set_fba_market_setting', entityType: 'FbaMarketSetting', userId: 'u-owner', metadata: { marketplace: 'IT' },
      before: { termsAccepted: false, partneredTermsAcceptedAt: null, partneredTermsAcceptedBy: null },
      after: { termsAccepted: true, partneredTermsAcceptedAt: NOW.toISOString(), partneredTermsAcceptedBy: 'u-owner' },
    }))

    const later = new Date(NOW.getTime() + 3_600_000)
    const again = await inside(() => svc.saveMarketSetting('IT', { termsAccepted: true }, { ...owner, userId: 'u-owner-2' }, later))
    expect(again.partneredTermsAcceptedAt).toBe(NOW.toISOString())
    expect(again.partneredTermsAcceptedBy).toBe('u-owner')
    expect(audit.write).toHaveBeenCalledTimes(1)

    const unticked = await inside(() => svc.saveMarketSetting('IT', { termsAccepted: false }, staff, later))
    expect(unticked).toMatchObject({ termsAccepted: false, partneredTermsAcceptedAt: null, partneredTermsAcceptedBy: null, updatedBy: 'u-staff' })
    expect(await inside(() => db().fbaMarketSetting.count())).toBe(1)
    await inside(() => svc.saveMarketSetting('IT', { termsAccepted: true }, owner, NOW))
  })
})

describe('capacity', () => {
  it.each([
    [{ capacity: { month: '2026-12', m3ByType: { STANDARD: 1 } } }],
    [{ capacity: [] }],
    [{ capacity: [{ month: '2026-13', m3ByType: { STANDARD: 1 } }] }],
    [{ capacity: [{ month: '2026-10', m3ByType: { STANDARD: 1 } }] }],
    [{ capacity: [{ month: '2028-01', m3ByType: { STANDARD: 1 } }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: { PALLET: 1 } }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: { STANDARD: -1 } }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: { STANDARD: '18.4' } }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: { STANDARD: 1.234 } }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: { STANDARD: 100_001 } }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: {} }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: { STANDARD: 1 } }, { month: '2026-12', m3ByType: { STANDARD: 2 } }] }],
    [{ capacity: [{ month: '2026-12', m3ByType: { STANDARD: 1 }, enteredAt: '2020-01-01' }] }],
    [{ boxContentMode: 'PAPER' }], [{ palletPcpConfirmed: 'yes' }], [{ somethingElse: 1 }], [{}],
  ])('refuses %o and changes nothing', async (body) => {
    const before = await market('DE')
    expect((await caught(() => inside(() => svc.saveMarketSetting('DE', body, owner, NOW))))?.code).toBe('REFUSED')
    expect(await market('DE')).toEqual(before)
  })

  it('the Owner types m³ per type for this month and the next; enteredAt / enteredBy per month; null removes a month', async () => {
    const body = { capacity: [{ month: '2026-12', m3ByType: { STANDARD: 18.4, OVERSIZE: 3.2, APPAREL: 5.5 } }, { month: '2027-01', m3ByType: { STANDARD: 20 } }] }
    expect((await caught(() => inside(() => svc.saveMarketSetting('DE', body, staff, NOW))))?.code).toBe('FORBIDDEN')
    const saved = await inside(() => svc.saveMarketSetting('DE', body, owner, NOW))
    expect(saved.capacity).toEqual({
      '2026-12': { m3ByType: { STANDARD: 18.4, OVERSIZE: 3.2, APPAREL: 5.5 }, enteredAt: NOW.toISOString(), enteredBy: 'u-owner' },
      '2027-01': { m3ByType: { STANDARD: 20 }, enteredAt: NOW.toISOString(), enteredBy: 'u-owner' },
    })
    expect(saved.termsAccepted).toBe(false)
    const later = new Date('2026-12-20T09:00:00.000Z')
    const next = await inside(() => svc.saveMarketSetting('DE', { capacity: [{ month: '2027-01', m3ByType: null }, { month: '2026-12', m3ByType: { STANDARD: 19 } }] }, owner, later))
    expect(next.capacity).toEqual({ '2026-12': { m3ByType: { STANDARD: 19 }, enteredAt: later.toISOString(), enteredBy: 'u-owner' } })
  })
})

describe('pallets and box content', () => {
  it('pallets ON is the Owner\'s and records who; OFF is anyone\'s; box content API | BARCODE_2D by anyone', async () => {
    expect((await caught(() => inside(() => svc.saveMarketSetting('ES', { palletPcpConfirmed: true }, staff, NOW))))?.code).toBe('FORBIDDEN')
    expect((await market('ES')).palletPcpConfirmed).toBe(false)
    const on = await inside(() => svc.saveMarketSetting('ES', { palletPcpConfirmed: true }, owner, NOW))
    expect(on).toMatchObject({ palletPcpConfirmed: true, palletPcpConfirmedAt: NOW.toISOString(), palletPcpConfirmedBy: 'u-owner' })
    const off = await inside(() => svc.saveMarketSetting('ES', { palletPcpConfirmed: false, boxContentMode: 'BARCODE_2D' }, staff, NOW))
    expect(off).toMatchObject({ palletPcpConfirmed: false, palletPcpConfirmedAt: null, palletPcpConfirmedBy: null, boxContentMode: 'BARCODE_2D' })
  })
})

describe('marketReadiness', () => {
  it('terms, pallets, box content and this Rome month\'s capacity with its age; > 35 days is stale', async () => {
    const r = await inside(() => svc.marketReadiness(LEGACY_WORKSPACE_ID, 'DE', new Date('2026-12-21T09:00:00.000Z')))
    expect(r).toEqual({
      marketplace: 'DE', termsAccepted: false, palletConfirmed: false, boxContentMode: 'API',
      capacity: { month: '2026-12', m3ByType: { STANDARD: 19 }, enteredAt: '2026-12-20T09:00:00.000Z', staleDays: 1, stale: false },
    })
    expect((await inside(() => svc.marketReadiness(LEGACY_WORKSPACE_ID, 'IT', NOW)))).toMatchObject({ termsAccepted: true, capacity: null })
    // Typed for a month ahead and read when that month comes, 36 days on: stale.
    await inside(() => svc.saveMarketSetting('IT', { capacity: [{ month: '2027-01', m3ByType: { STANDARD: 5 } }] }, owner, NOW))
    const january = await inside(() => svc.marketReadiness(LEGACY_WORKSPACE_ID, 'IT', new Date('2027-01-19T10:00:00.000Z')))
    expect(january.capacity).toMatchObject({ month: '2027-01', staleDays: 36, stale: true })
    // Outside a context it opens the business's own; inside another business's it refuses.
    expect((await svc.marketReadiness(LEGACY_WORKSPACE_ID, 'IT', NOW)).termsAccepted).toBe(true)
    expect((await caught(() => inside(() => svc.marketReadiness('another-business', 'IT', NOW))))?.code).toBe('WRONG_STATE')
    // A market with no row reads the defaults.
    expect(await inside(() => svc.marketReadiness(LEGACY_WORKSPACE_ID, 'FR', NOW))).toEqual({ marketplace: 'FR', termsAccepted: false, palletConfirmed: false, boxContentMode: 'API', capacity: null })
  })
})

describe('run time default 02:00 (FB-10)', () => {
  it('a new business reads 02:00; a new row gets 02:00 from the column; a row that holds a time keeps it', async () => {
    expect(await inside(() => db().brandSettings.count())).toBe(0)
    expect((await inside(() => settings.readFbaSettings())).fbaAutoRunAt).toBe('02:00')
    const row = await inside(() => db().brandSettings.create({ data: {} }))
    expect(row.fbaAutoRunAt).toBe('02:00')
    await inside(() => db().brandSettings.update({ where: { id: row.id }, data: { fbaAutoRunAt: '06:30' } }))
    expect((await inside(() => settings.readFbaSettings())).fbaAutoRunAt).toBe('06:30')
  })
})
