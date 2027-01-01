/**
 * The percents of a stop through the REAL write gate: a pin and the Owner's lock hold them for every other writer, but a stop sets them to 0, and what Nexus set to 0
 * for it comes back to the very value that is held (`givesBack`, ads-write-gate.ts); and an hourly plan that may not write there gives nothing back. And random
 * sequences of all of it: four who stop, a busy Amazon, lost answers, a no for good, a person, pins, locks, a plan and its switch. `FUZZ=from:how many` lives others.
 * Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { amazonMock, atAmazon, closeWorld, db, dbMock, inside, later, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'
vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
const told = vi.hoisted(() => [] as string[])
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async (n: { type: string; title: string; body: string }) => { told.push(`${n.type}: ${n.body}`); return 1 }) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => (engine.off ? { ran: false, reason: 'off' } : { ran: true, value: await fn() }), liveRunRefusal: async () => (engine.off ? 'off' : null) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null, effectivelyStopped: false }) }))
/** The Owner locked the placements lever of this campaign at his own value (his product's brain); the gate and the engines read it here. */
const lock = vi.hoisted(() => ({ on: false }))
const engine = vi.hoisted(() => ({ off: false }))
vi.mock('./brain/lever-owners.js', async (original) => ({ ...(await original<object>()), campaignLeverOwners: async (ids: string[]) => new Map(lock.on ? ids.map((id) => [id, { campaignId: id, name: id, market: 'IT', levers: { placements: { kind: 'locked', productId: 'p', market: 'IT', why: 'locked by the Owner' } } }]) : []) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { restoreCampaignBids, suppressCampaignBids } = await import('./ads-bid-suppression.service.js')
type Lanes = Record<string, number>
const T = 'PLACEMENT_TOP', P = 'PLACEMENT_PRODUCT_PAGE', BUDGET = 'automation:budget-manager-cron', DAY = 'automation:dayparting-s'
const list = (l: Lanes) => Object.entries(l).map(([placement, percentage]) => ({ placement, percentage })), map = (l: ReadonlyArray<{ placement: string; percentage: number }> = []): Lanes => Object.fromEntries([...l].filter((x) => x.percentage > 0).map((x) => [x.placement, x.percentage]).sort())
const amazon = () => map(world.lanes.get('X-c'))
const have = async (l: Lanes) => { world.lanes.set('X-c', list(l)); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: list(l) } } })) }
const drain = () => inside(() => drainAdsSyncOnce(200)), watch = async () => { const line = await inside(() => runLowBidWatchOnce()); await drain(); return line }
const stop = async (actor: string) => { await inside(() => suppressCampaignBids('c', { actor: actor as never, reason: 'test' })); await drain() }
const end = async (actor: string) => { await inside(() => restoreCampaignBids('c', { actor: actor as never, reason: 'test' })); await drain() }
vi.setConfig({ testTimeout: 60_000 })
beforeAll(async () => { for (const [k, v] of Object.entries({ NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_BID_BRAIN_MODE: 'live' })) vi.stubEnv(k, v); await openWorld(); await inside(() => db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'IT', region: 'EU', isActive: true, accountLabel: 'Test', mode: 'production', writesEnabledAt: new Date() } as never })) }, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await closeWorld() }, 30_000)
beforeEach(async () => { await resetWorld(); lock.on = false; engine.off = false; told.length = 0; await have({ [T]: 40, [P]: 20 }) })
const LOW = { g: 2, t1: 2, t2: 2 }, NORMAL = { g: 40, t1: 35, t2: 60 }, KIM = 'user:kim'
const pin = () => inside(() => db().campaign.update({ where: { id: 'c' }, data: { pinPlacement: true } })), memory = async () => (await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).suppressedFromPlacements
const { updatePlacementBidding } = await import('./ads-create.service.js')

describe('a pin or a lock of the places, and a stop', () => {
  it('no lock: 0 and back', async () => { await stop(DAY); expect([atAmazon(), amazon()]).toEqual([LOW, {}]); await end(DAY); expect([atAmazon(), amazon()]).toEqual([NORMAL, { [T]: 40, [P]: 20 }]) })
  it('the Owner locked the places at his value; a closed window of a classic schedule stops it and opens again', async () => {
    lock.on = true; await stop(DAY); const inStop = [atAmazon(), amazon()]; await end(DAY); for (let i = 0; i < 4; i++) await watch()
    expect({ inStop, bids: atAmazon(), after: amazon() }).toEqual({ inStop: [LOW, {}], bids: NORMAL, after: { [T]: 40, [P]: 20 } })
  })
  it('the same with the budget stop, and Amazon is busy at the first try of the way back: the watch finishes', async () => {
    lock.on = true; await stop(BUDGET); world.lanesAnswer = { takes: false, error: 'HTTP 429 Too Many Requests' }; await end(BUDGET); world.lanesAnswer = null; for (let i = 0; i < 4; i++) await watch(); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
  })
  it('the Owner locked the places at his value, and an hourly plan (top 300) that leaves the campaign alone; the budget stops it and gives it back', async () => {
    await inside(async () => { await db().rankTarget.create({ data: { key: 'top300', name: 'top300', placement: T, biasPct: 300 } as never }); await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [] as never, defaultTargetKey: 'top300' } as never }) })
    lock.on = true; await inside(() => runRankDefendCron()); expect(amazon()).toEqual({ [T]: 40, [P]: 20 }); await stop(BUDGET); await end(BUDGET); await inside(() => runRankDefendCron()); await watch(); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
  })
  it('a person pins the places (their page) in the middle of the stop', async () => {
    await stop(BUDGET); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { pinPlacement: true } })); await end(BUDGET); for (let i = 0; i < 4; i++) await watch(); expect([atAmazon(), amazon()]).toEqual([NORMAL, { [T]: 40, [P]: 20 }])
  })
  it('🔴 they were pinned before the stop: a stop passes the pin, as it passes a pin of the bids, and the pinned percents come back', async () => {
    await pin(); await stop(BUDGET); expect([atAmazon(), amazon()]).toEqual([LOW, {}]); await watch(); expect([atAmazon(), amazon()]).toEqual([LOW, {}])
    await end(BUDGET); expect([atAmazon(), amazon()]).toEqual([NORMAL, { [T]: 40, [P]: 20 }]); await watch(); expect(amazon()).toEqual({ [T]: 40, [P]: 20 }); expect(await memory()).toBeNull()
  })
  it('🔴 a stop from before this version, with the pinned percents still there: the next look sets them to 0, and its end gives them back', async () => {
    await stop(BUDGET); await have({ [T]: 900 }); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { pinPlacement: true, suppressedFromPlacements: Prisma.DbNull } })); await watch(); expect(amazon()).toEqual({}); await end(BUDGET); expect(amazon()).toEqual({ [T]: 900 })
  })
  it('pinned, and an hourly plan (top 300) that leaves the campaign alone: after the stop the pinned percents, not the plan\'s', async () => {
    await inside(async () => { await db().rankTarget.create({ data: { key: 'top300', name: 'top300', placement: T, biasPct: 300 } as never }); await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [] as never, defaultTargetKey: 'top300' } as never }) })
    await pin(); await stop(BUDGET); expect(amazon()).toEqual({}); await inside(() => runRankDefendCron()); await drain(); expect(amazon()).toEqual({}); await end(BUDGET); await inside(() => runRankDefendCron()); await watch(); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
  })
  it('🔴 a percent set by hand at Amazon in the last minutes of the stop, before Nexus has read it: it stays, pinned or not', async () => {
    for (const pinned of [false, true]) { await resetWorld(); await have({ [T]: 40, [P]: 20 }); if (pinned) await pin(); await stop(BUDGET); world.lanes.set('X-c', list({ [T]: 70, [P]: 0 })); await end(BUDGET); await watch(); expect(amazon()).toEqual({ [T]: 70, [P]: 20 }); expect(await memory()).toBeNull() }
  })
  it('🔴 and then the person sets that place in Nexus: their last word comes back; a place that had no percent before is kept too', async () => {
    const B = 'SITE_AMAZON_BUSINESS', own = (pct: number) => inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list({ [T]: pct }), partial: true, actor: KIM, manual: true, reason: 'test' }))
    for (const pinned of [false, true]) {
      await resetWorld(); await have({ [T]: 300 }); if (pinned) await pin(); await stop(BUDGET); world.lanes.set('X-c', list({ [T]: 900 })); await own(55); await end(BUDGET); await watch(); await have(amazon()); await watch(); expect(amazon()).toEqual({ [T]: 55 })
      await resetWorld(); await have({ [T]: 300 }); if (pinned) await pin(); await stop(BUDGET); await have({ [B]: 70 }); await end(BUDGET); await watch(); expect(amazon()).toEqual({ [T]: 300, [B]: 70 })
    }
  })
  it('pinned, and a person sets a percent in the stop: theirs comes back', async () => {
    await pin(); await stop(BUDGET); await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list({ [T]: 70 }), partial: true, actor: KIM, manual: true, reason: 'test' })); expect(amazon()).toEqual({}); await end(BUDGET); await watch(); expect(amazon()).toEqual({ [T]: 70, [P]: 20 })
  })
  it('🔴 only a stop and its way back pass them: a rule and an engine are still refused, also where they ask for less', async () => {
    const ask = (actor: string, pct = 90) => inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list({ [T]: pct }), partial: true, actor, reason: 'test' }))
    lock.on = true; expect(await ask('automation:rule-1')).toMatchObject({ ok: false, deniedAt: 'owner_locked' }); lock.on = false
    await pin(); for (const pct of [90, 0]) expect(await ask('automation:rule-1', pct)).toMatchObject({ ok: false, deniedAt: 'authority_pin' }); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
    // Nor the stop's own write where no stop is on.
    expect(await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: [], placesOf: 'stop', actor: BUDGET, reason: 'test' }))).toMatchObject({ ok: false, deniedAt: 'stop_on' }); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
  })
})

const { placesAfter } = await import('./stop-places.js'), { reconcileFailedAmazonWrites } = await import('./ads-write-reconcile.service.js')
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }, RETAIL = 'automation:retail-guard', WHO = [BUDGET, RETAIL, KIM, DAY]
const from = Number((process.env.FUZZ ?? '1:20').split(':')[0]), N = Number((process.env.FUZZ ?? '1:20').split(':')[1])
const PLAN = 80
describe('random sequences', () => {
  it('🔴 in a stop every bid is low and, after a look, every percent 0; at the end the person\'s last percents are there, or the plan\'s where it may write, and nothing is remembered', async () => {
    const wrong: string[] = []
    for (let seed = from; seed < from + N; seed++) {
      const r = random(seed * 7919 + 13), pick = <X,>(a: readonly X[]): X => a[Math.floor(r() * a.length)]!; for (let i = 0; i < 5; i++) r()
      await resetWorld(); lock.on = false; engine.off = false; told.length = 0
      const first: Lanes = { [T]: pick([0, 300, 900]), [P]: pick([0, 40]) }, want: Lanes = { ...first }, on = new Set<string>(), did: string[] = [JSON.stringify(first)]; await have(first)
      const withPlan = r() < 0.5; let pinned = false, plan = false, planCould = false, refusedZero = false
      if (withPlan) await inside(() => db().rankTarget.create({ data: { key: 'top80', name: 'top80', placement: T, biasPct: PLAN } as never }))
      const could = () => plan && !engine.off && !pinned && !lock.on
      const tick = async () => { await inside(() => runRankDefendCron()); await drain() }
      const zeroExpected = () => !world.lanesAnswer && !refusedZero
      let broke = false
      for (let i = 0; i < 12 && !broke; i++) {
        const op = pick(['stop', 'stop', 'stop', 'stop', 'end', 'end', 'end', 'end', 'busy', 'lost', 'no', 'no', 'fine', 'fine', 'person', 'person', 'import', 'watch', 'watch', 'sweep', 'pin', 'unpin', 'lock', 'unlock', 'plan', 'plan off', 'engine off', 'engine on', 'tick', 'tick']); const answer = world.lanesAnswer as { error: string } | null, isNo = !!answer?.error.includes('400')
        if (op === 'stop') { const by = pick(WHO); if (on.has(by)) continue; const many = r() < 0.5; did.push(`stop ${by}${many ? ' (run)' : ''}`); if (isNo) refusedZero = true; const go = () => suppressCampaignBids('c', { actor: by as never, reason: 'x', ...(by === KIM ? { manual: true } : {}) }); await inside(() => (many ? placesAfter(go) : go())); await drain(); on.add(by) }
        else if (op === 'end') { if (!on.size) continue; if (isNo) { world.lanesAnswer = null; did.push('fine') } const which = pick([...on]), many = r() < 0.5; did.push(`end ${which}${many ? ' (run)' : ''}`); const go = () => restoreCampaignBids('c', { actor: which as never, reason: 'x' }); await inside(() => (many ? placesAfter(go) : go())); await drain(); on.delete(which); if (!on.size) refusedZero = false }
        else if (op === 'busy' || op === 'lost' || op === 'fine') { did.push(op); world.lanesAnswer = op === 'fine' ? null : { takes: op === 'lost', error: op === 'lost' ? 'fetch failed: timeout' : 'HTTP 429 Too Many Requests' } }
        else if (op === 'no') { if (!on.size) continue; did.push('no'); world.lanesAnswer = { takes: false, error: '[ADS-LIVE] PUT /sp/campaigns → 400: INVALID_ARGUMENT' }; refusedZero = true }
        else if (op === 'person') { if (!on.size && world.lanesAnswer) continue; const place = pick([T, P]), pct = pick([0, 55, 250]); did.push(`person ${place} ${pct}`); const a = await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: [{ placement: place, percentage: pct }], partial: true, actor: KIM, manual: true, reason: 'x' })); if (a.ok) want[place] = pct; else did.push(`  refused ${a.reason ?? a.error}`) }
        else if (op === 'import') { did.push('import'); await have(Object.fromEntries((world.lanes.get('X-c') ?? []).map((l) => [l.placement, l.percentage]))) }
        else if (op === 'sweep') { did.push('sweep'); await inside(() => reconcileFailedAmazonWrites({ limit: 50 })) }
        else if (op === 'pin' || op === 'unpin') { pinned = op === 'pin'; did.push(op); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { pinPlacement: pinned } })) }
        else if (op === 'lock' || op === 'unlock') { lock.on = op === 'lock'; did.push(op) }
        else if (op === 'engine off' || op === 'engine on') { if (!withPlan) continue; engine.off = op === 'engine off'; did.push(op) }
        else if (op === 'plan' || op === 'plan off') { if (!withPlan) continue; plan = op === 'plan'; did.push(op); await inside(async () => { await db().adSchedule.deleteMany({}); if (plan) await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [] as never, defaultTargetKey: 'top80' } as never }) }) }
        else if (op === 'tick') { if (!withPlan) continue; did.push('tick'); await tick() }
        else { did.push('watch'); await watch(); if (on.size && zeroExpected() && Object.keys(amazon()).length) { wrong.push(`seed ${seed}: IN A STOP ${JSON.stringify(amazon())} after ${did.join(' | ')}`); broke = true } }
        planCould ||= could()
        if (on.size && Object.values(atAmazon()).some((b) => b !== 2)) { wrong.push(`seed ${seed}: a bid is not low in a stop ${JSON.stringify(atAmazon())} after ${did.join(' | ')}`); broke = true }
      }
      world.lanesAnswer = null; if (on.size) { await later(7); await watch(); if (Object.keys(amazon()).length) wrong.push(`seed ${seed}: IN THE STOP ${JSON.stringify(amazon())} after ${did.join(' | ')}`) }
      for (const by of [...on]) { did.push(`end ${by}`); await inside(() => restoreCampaignBids('c', { actor: by as never, reason: 'x' })); await drain() }
      did.push(`(at the end: ${[pinned && 'pinned', lock.on && 'locked', plan && 'plan', engine.off && 'engine off'].filter(Boolean).join(', ') || 'nothing'})`)
      await watch(); await later(1); await watch(); await watch(); const back = amazon()[T] ?? 0, backP = amazon()[P] ?? 0; if (withPlan) await tick()
      const top = amazon()[T] ?? 0, low = Object.values(atAmazon()).join()
      if (backP !== want[P] || (amazon()[P] ?? 0) !== want[P]) wrong.push(`seed ${seed}: product pages ${amazon()[P] ?? 0}, wants ${want[P]}: ${did.join(' | ')}`)
      if (!planCould ? back !== want[T] || top !== want[T] : could() ? top !== PLAN : ![want[T], PLAN].includes(top)) wrong.push(`seed ${seed}: top ${back} then ${top}, wants ${want[T]}${planCould ? ` or ${PLAN}` : ''}: ${did.join(' | ')}`)
      if (low !== '40,35,60') wrong.push(`seed ${seed}: bids ${low}: ${did.join(' | ')}`)
      const kept = (await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).suppressedFromPlacements; if (kept != null) wrong.push(`seed ${seed}: a memory stays ${JSON.stringify(kept)}: ${did.join(' | ')}`)
    }
    expect(wrong).toEqual([])
  }, 3_600_000)
})
