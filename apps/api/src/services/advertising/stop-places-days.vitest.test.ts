/**
 * Random days of a campaign with an hourly plan, percents for its places, stops of every kind, a person, a rule, and an Amazon that is busy or does not answer; and
 * beside it a twin that lives the same day without a stop. While a stop is on no percent goes up, and a quarter of an hour later all are 0; when everything is over
 * both campaigns have the same percents and nothing is remembered. The hourly job, the stops, the door, the write gate, the queue, the worker, the sweep and the
 * watch are the real ones; Amazon is a map (test-support/low-bid-calendar.ts). `SEED=n,m` lives these days again and writes them down, `DAYS=n` more of them. Made-up names and amounts.
 */
import { writeFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, inside, openWorld, queueMock, world } from '../../test-support/low-bid-world.js'
import { MINUTE, campaign, clockAt, emptyAccount, liveServer } from '../../test-support/low-bid-calendar.js'

vi.mock('../../db.js', async () => {
  const { default: real } = await dbMock() as { default: Record<PropertyKey, unknown> }
  const tick = (ask: (...a: unknown[]) => unknown) => (...a: unknown[]) => { if (vi.isFakeTimers()) vi.setSystemTime(Date.now() + 1); return ask(...a) }
  return { default: new Proxy({}, { get: (_t, model) => { const table = real[model]; if (typeof table === 'function') return tick(table as never); return !table || typeof table !== 'object' ? table : new Proxy({}, { get: (_m, p) => { const ask = Reflect.get(table, p); return typeof ask === 'function' ? tick(ask.bind(table)) : ask } }) } }) }
})
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-automation-notify.service.js', async (o) => ({ ...(await o<object>()), notifyAutomation: async () => 1 }))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { saveRankScheduleGroup, updatePlacementBidding } = await import('./ads-create.service.js'), { restoreCampaignBids, suppressCampaignBids } = await import('./ads-bid-suppression.service.js')

const T = 'PLACEMENT_TOP', R = 'PLACEMENT_REST_OF_SEARCH', P = 'PLACEMENT_PRODUCT_PAGE', LANES = [T, R, P], KIM = 'user:kim', OWNERS = ['automation:budget-manager-cron', 'automation:retail-guard', 'automation:rule-9', KIM]
const HOURS = { normal: {}, top80: { biasPct: 80 }, rest50: { placement: R, biasPct: 50 }, blend: { lanes: [{ placement: T, biasPct: 120 }, { placement: P, biasPct: 30 }] }, min: { pause: true, floorBidCents: 2 }, min900: { pause: true, floorBidCents: 2, biasPct: 900 } } as const
const T0 = Date.parse('2026-12-29T06:00:00Z'), QUARTERS = 40
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
type Lanes = Record<string, number>
const pct = (id: string): Lanes => Object.fromEntries((world.lanes.get(`X-${id}`) ?? []).filter((l) => l.percentage > 0).map((l) => [l.placement, l.percentage] as const).sort())
const both = ['c', 'd'] as const, his = (a: string) => (a === KIM ? { manual: true } : {})
const drain = async () => { for (let i = 0; i < 2; i++) await inside(() => drainAdsSyncOnce(500)) }

/** One day. `calm`: the same day without a stop and with an Amazon that always answers; every number that was sent. */
async function day(seed: number, calm = false): Promise<string[]> {
  const r = random(seed), one = <X>(of: readonly X[]): X => of[Math.floor(r() * of.length)]!, told: string[] = []
  clockAt(T0 - 20 * MINUTE); await emptyAccount()
  for (const id of both) {
    await campaign(id, 'IT', 40, [35, 60]); const start = LANES.filter(() => r() < 2 / 3).map((placement) => ({ placement, percentage: 10 }))
    world.lanes.set(`X-${id}`, start); await inside(() => db().campaign.update({ where: { id }, data: { dynamicBidding: { placementBidding: start } } }))
  }
  world.lanes.set('X-d', world.lanes.get('X-c')!); await inside(async () => db().campaign.update({ where: { id: 'd' }, data: { dynamicBidding: { placementBidding: world.lanes.get('X-c')! } } }))
  await inside(async () => { for (const [key, spec] of Object.entries(HOURS)) await db().rankTarget.create({ data: { key, name: key, placement: T, biasPct: null, ...spec } as never }) })
  // Hours of the day in blocks; one block with a low bid at most, so that both enter it as often.
  let low = false; const blocks: Array<{ startHour: number; endHour: number; targetKey: string }> = []
  if (r() < 0.8) for (let h = 6; h < 17;) { const to = Math.min(17, h + 1 + Math.floor(r() * 4)), key = one(Object.keys(HOURS).filter((k) => !low || !k.startsWith('min'))); if (key.startsWith('min')) low = true; blocks.push({ startHour: h, endHour: to, targetKey: key }); h = to }
  if (blocks.length) for (const id of both) await inside(() => saveRankScheduleGroup({ name: id, campaignIds: [id], windows: blocks.map((b) => ({ ...b, days: [0, 1, 2, 3, 4, 5, 6] })), defaultTargetKey: 'normal', timezone: 'UTC', enabled: true } as never))
  const on = new Set<string>(); let quiet = 0
  const stopped = () => on.size > 0
  // Amazon is busy only around a stop. Without one a change that did not arrive has rules of its own, which are not told here.
  const answersAgain = async () => { if (!stopped() && (await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).suppressedFromPlacements == null) world.lanesAnswer = null }
  const place = (id: string, adjustments: Array<{ placement: string; percentage: number }>, actor: string) => inside(() => updatePlacementBidding({ campaignId: id, adjustments, partial: true, actor, reason: 'test', ...his(actor) }))
  for (let q = 0; q < QUARTERS; q++) {
    const at = T0 + q * 15 * MINUTE, last = q >= QUARTERS - 8, before = pct('c'), was = stopped(), from = world.sentLanes.length, events: string[] = []
    await answersAgain(); clockAt(at); await inside(() => runRankDefendCron()); await drain()
    clockAt(at + 3 * MINUTE); let moved = false
    const x = r(), who = one(OWNERS), lane = one(LANES), n = Math.round(r() * 30) * 10, answer = r()
    if (!calm) {
      if (last) { world.lanesAnswer = null; for (const a of on) { await inside(() => restoreCampaignBids('c', { actor: a as never, reason: 'test', ...his(a) })); events.push(`end ${a}`) } moved ||= on.size > 0; on.clear() }
      else {
        if (answer < 0.12) { world.lanesAnswer = { of: 'X-c', ...(r() < 0.5 ? { takes: false, error: 'HTTP 429 Too Many Requests' } : { takes: true, error: 'fetch failed: timeout' }) }; events.push(world.lanesAnswer.error) } else if (answer < 0.5) world.lanesAnswer = null
        if (x < 0.16 && !on.has(who)) { await inside(() => suppressCampaignBids('c', { actor: who as never, reason: 'test', ...his(who) })); on.add(who); moved = true; events.push(`stop ${who}`) }
        else if (x < 0.36 && on.size) { const a = one([...on]); await inside(() => restoreCampaignBids('c', { actor: a as never, reason: 'test', ...his(a) })); if (a === KIM) on.clear(); else on.delete(a) /* a person ends every stop */; moved = true; events.push(`end ${a}`) }
      }
    }
    await answersAgain()
    if (!last && x > 0.8) { for (const id of both) await place(id, [{ placement: lane, percentage: n }], KIM); events.push(`kim ${lane} ${n}`) }
    else if (!last && x > 0.72 && (stopped() || !world.lanesAnswer)) { const asked = await place('c', [{ placement: lane, percentage: n }], 'automation:rule-7'); if (!stopped()) await place('d', [{ placement: lane, percentage: n }], 'automation:rule-7'); else if (n > (before[lane] ?? 0)) expect({ seed, q, ok: asked.ok }).toEqual({ seed, q, ok: false }); events.push(`rule ${lane} ${n}`) }
    await drain(); clockAt(at + 7 * MINUTE); await inside(() => runLowBidWatchOnce()); await drain()
    told.push(`${q} ${events.join(', ')} → ${JSON.stringify(pct('c'))} | ${JSON.stringify(pct('d'))}`)
    if (process.env.SEED) writeFileSync(`${process.env.TMPDIR ?? '/tmp'}/day-${seed}.txt`, `${JSON.stringify(blocks)}\n${told.join('\n')}\n`)
    // No percent went up while a stop was on.
    if (was && stopped() && !moved) { let now = before; for (const s of world.sentLanes.slice(from).filter((l) => l.id === 'X-c')) { const next = Object.fromEntries(s.lanes.map((l) => [l.placement, l.percentage])); for (const l of LANES) expect({ seed, q, l, up: (next[l] ?? 0) > (now[l] ?? 0) }).toEqual({ seed, q, l, up: false }); now = next } }
    quiet = world.lanesAnswer ? 0 : quiet + 1
    if (stopped() && quiet > 0) expect({ seed, q, on: [...on], at: pct('c') }).toEqual({ seed, q, on: [...on], at: {} })
  }
  const c = await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))
  // Only the plan's own Min-bid hour may hold it still, as it holds the twin.
  const d = await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'd' } }))
  expect({ seed, held: c.bidsSuppressedAt != null, plan: c.bidsSuppressedBy?.startsWith('automation:rank-defend-') ?? true, memory: c.suppressedFromPlacements }).toEqual({ seed, held: d.bidsSuppressedAt != null, plan: true, memory: null })
  // The last hour with a percent of its own was a low one, and the stop went over it: its percent was meant for the low bid, so it does not come with the normal one.
  const own = blocks.filter((b) => !['normal', 'min'].includes(b.targetKey)).at(-1)
  if (own?.targetKey === 'min900') { for (const l of LANES) expect({ seed, l, more: (pct('c')[l] ?? 0) > Math.max(900, pct('d')[l] ?? 0) }).toEqual({ seed, l, more: false }) } else expect({ seed, at: pct('c') }).toEqual({ seed, at: pct('d') })
  expect({ seed, bids: ['g', 'k1', 'k2'].map((k) => world.amazon.get(`X-c-${k}`)) }).toEqual({ seed, bids: ['g', 'k1', 'k2'].map((k) => world.amazon.get(`X-d-${k}`)) })
  return [...world.sent.map((s) => `${s.id} ${s.cents}`), ...world.sentLanes.map((s) => `${s.id} ${JSON.stringify(s.lanes)}`)]
}

const SEEDS = process.env.SEED ? process.env.SEED.split(',').map(Number) : Array.from({ length: Number(process.env.DAYS ?? 8) }, (_, i) => Number(process.env.FROM ?? 1) + i)
beforeAll(async () => { await openWorld(); liveServer() }, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await closeWorld() }, 30_000)
describe('random days', () => {
  it.each(SEEDS)('🔴 day %i: with stops, beside its twin without', async (seed) => { await day(seed) }, 300_000)
  // Without a stop nothing is different: `SENT_TO=file` writes every number that was sent, to compare it with another version.
  it.runIf(process.env.SENT_TO)('the same days without a stop', async () => { const all: Record<string, string[]> = {}; for (const seed of SEEDS) all[seed] = await day(seed, true); writeFileSync(process.env.SENT_TO!, JSON.stringify(all, null, 1)) }, 1_500_000)
})
