/**
 * The bid brain with the tax taken out of the break-even (ads-core/left-for-ads.ts):
 *
 *   own target   a target of the keyword, the campaign or the product keeps the cap it had (the break-even with the tax in it);
 *                a target of the category, the market or the account is capped by the new one
 *   LAUNCH, CLEAR_STOCK   start from the new break-even, whoever set the target
 *   never up     whatever the facts, a lower break-even gives no higher aim, band or explore bid
 *   0            nothing is left for ads: a ceiling, not "no break-even known"
 */
import { describe, expect, it } from 'vitest'
import { decide, type TargetFacts } from './decide.js'
import { exploreOption, mulberry32, type ExploreOption } from './explore.js'
import { buildFacts, type AdGroupRow, type CampaignRow, type MarketRows, type RunRows, type StrategyRead } from './facts.js'
import { BRAIN_PHASES, isGoal, resolveGoal, type Goal, type GoalInputs } from './goal.js'
import { profitBestBid } from './response.js'

const ok = (input: GoalInputs): Goal => { const g = resolveGoal(input); if (!isGoal(g)) throw new Error('no goal'); return g }

describe('the goal', () => {
  const band = { target: { kind: 'ACOS' as const, pct: 45 }, band: { loPct: 35, hiPct: 50 } }
  it('an own target keeps the cap it had; the others are held to the new one', () => {
    expect(ok({ ...band, breakEvenAcos: 0.42, ownTargetCapAcos: 0.52 })).toMatchObject({ aim: 0.45, lo: 0.35, hi: 0.5 })
    expect(ok({ ...band, breakEvenAcos: 0.42 })).toMatchObject({ aim: 0.42, hi: 0.42 })
  })
  it('an own target over the old cap is held there, as before', () => {
    expect(ok({ ...band, breakEvenAcos: 0.3, ownTargetCapAcos: 0.4 })).toMatchObject({ aim: 0.4, hi: 0.4 })
  })
  it('LAUNCH starts from the new break-even and never under the band; CLEAR_STOCK aims at the new one', () => {
    const own = { target: { kind: 'ACOS' as const, pct: 20 }, ownTargetCapAcos: 0.52 }
    expect(ok({ ...own, phase: 'LAUNCH', launchDay: 0, breakEvenAcos: 0.42 }).aim).toBeCloseTo(0.63)
    expect(ok({ ...own, phase: 'LAUNCH', launchDay: 0, breakEvenAcos: 0 }).aim).toBeCloseTo(0.23)
    expect(ok({ ...own, phase: 'CLEAR_STOCK', breakEvenAcos: 0.42 }).aim).toBeCloseTo(0.42)
  })

  it('never up: 40,000 random goals, with and without an own target', () => {
    const r = mulberry32(26_12), between = (a: number, b: number) => a + r() * (b - a), maybe = <T>(x: T): T | null => (r() < 0.5 ? x : null)
    let lower = 0
    for (let i = 0; i < 40_000; i++) {
      const today = between(0, 0.8), breakEvenAcos = Math.max(0, today - between(0, 0.3))
      const kind = r() < 0.8 ? 'ACOS' as const : 'TACOS' as const
      const input: GoalInputs = {
        target: { kind, pct: between(1, 90) }, acosFallbackPct: maybe(between(5, 60)), band: maybe({ loPct: maybe(between(1, 60)), hiPct: maybe(between(5, 120)) }),
        phase: maybe(BRAIN_PHASES[Math.floor(r() * BRAIN_PHASES.length)]!), launchDay: maybe(Math.floor(between(0, 40))), storageSavingAcos: maybe(between(0, 0.1)), brandTerm: r() < 0.5,
        sales: maybe({ totalCents: between(1, 1e6), adCents: between(1, 1e6) }), season: maybe({ demand: maybe(between(0.5, 1.6)), velocity: maybe(between(0.5, 1.6)) }),
      }
      const was = resolveGoal({ ...input, breakEvenAcos: today }), now = resolveGoal({ ...input, breakEvenAcos, ...(r() < 0.5 ? { ownTargetCapAcos: today } : {}) })
      if (!isGoal(was) || !isGoal(now)) { expect(isGoal(was)).toBe(isGoal(now)); continue }
      if (now.aim > was.aim + 1e-9 || now.hi > was.hi + 1e-9 || now.lo > was.lo + 1e-9) throw new Error(`${i}: ${JSON.stringify({ input, today, breakEvenAcos, was, now })}`)
      if (now.aim < was.aim) lower++
    }
    expect(lower).toBeGreaterThan(5_000)
  })
})

describe('whose target it is', () => {
  const strategy = (o: Partial<StrategyRead> = {}): StrategyRead => ({ target: { kind: 'ACOS', pct: 45 }, acosPct: 45, band: null, goal: null, minBidCents: null, maxBidCents: null, maxChangePct: null, ...o })
  const campaign = (o: Partial<CampaignRow> = {}): CampaignRow => ({ id: 'c1', status: 'ENABLED', pinBids: false, pinnedBy: null, bidsSuppressedAt: null, bidsSuppressedFloorCents: null, bidsSuppressedBy: null, minBidCents: null, maxBidCents: null, ownTargetAcos: undefined, allowlisted: true, ...o })
  const group: AdGroupRow = { id: 'g1', campaignId: 'c1', status: 'ENABLED', bidsSuppressedAt: null, bidsSuppressedFloorCents: null, bidsSuppressedBy: null, families: ['fam'] }
  const goalOf = (c: Partial<CampaignRow>, s: StrategyRead | null, extra: Partial<RunRows> = {}) => {
    const m: MarketRows = {
      market: 'IT', dataDay: '2026-09-29', campaigns: new Map([['c1', campaign(c)]]), adGroups: new Map([['g1', group]]), prices: new Map(),
      targets: [{ id: 't1', adGroupId: 'g1', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'lamp', status: 'ENABLED', bidCents: 30, suppressedFromBidCents: null } as unknown as MarketRows['targets'][number]],
      evidence: new Map([['t1', { clicks: 40, orders: 2, salesCents: 16_000, costCents: 1_000 }]]),
    }
    return buildFacts(m, { marketBrakes: [], strategy: new Map(s ? [['g1', s]] : []), accountDefaultPct: 45, personHeld: new Set(), holds: [], enrollments: new Map(), lastSteps: new Map(), breakEven: new Map([['g1', 0.42]]), breakEvenToday: new Map([['g1', 0.52]]), ...extra })[0]!.goal
  }
  it('of the keyword, the campaign or the product: the cap it had', () => {
    expect(goalOf({}, strategy(), { keywordOwn: new Map([['t1', { acos: { pct: 45 } }]]) as unknown as RunRows['keywordOwn'] }).ownTargetCapAcos).toBe(0.52)
    expect(goalOf({ ownTargetAcos: 0.45 }, strategy()).ownTargetCapAcos).toBe(0.52)
    expect(goalOf({}, strategy({ ownTarget: true })).ownTargetCapAcos).toBe(0.52)
  })
  it('of the category, the market or the account: the new one', () => {
    expect(goalOf({}, strategy()).ownTargetCapAcos).toBeUndefined()
    expect(goalOf({}, null).ownTargetCapAcos).toBeUndefined()
    expect(goalOf({}, strategy()).breakEvenAcos).toBe(0.42)
  })
  it('the switch off (one number only): the goal carries nothing new', () => {
    expect(goalOf({ ownTargetAcos: 0.45 }, strategy(), { breakEvenToday: undefined })).not.toHaveProperty('ownTargetCapAcos')
  })
})

describe('nothing is left for ads', () => {
  const ev = (clicks: number, orders = 0, salesCents = 0, costCents = 0) => ({ clicks, orders, salesCents, costCents })
  /** A thin keyword whose parent converts much better, silent for two weeks after it sold: the brain would wake it up. */
  const silent = (goal: GoalInputs, current: number): TargetFacts => ({
    targetId: 'kw', currentCents: current, dataDay: '2026-09-29', listPriceCents: 9000, parentCpcRatio: 0.88, goal, limits: { maxBidCents: 120, maxChangePct: 25 },
    chain: [{ level: 'target', evidence: ev(300, 1, 8_000, 9_000) }, { level: 'product', evidence: ev(2000, 60, 480_000, 60_000) }, { level: 'market', evidence: ev(9000, 90, 720_000, 270_000) }],
  })
  const activity = { impressions14: 0, impressions90: 9000, clicks14: 0, orders90: 3 }
  const wake = (goal: GoalInputs, current: number): number | null => {
    const f = silent(goal, current), o = exploreOption(f, decide(f), activity as never)
    return 'kind' in o ? (o as ExploreOption).bidCents : null
  }
  it('a break-even of 0 is a ceiling: the brain wakes nothing up toward a bid that only loses', () => {
    let woke = 0
    for (const phase of [null, 'PROFIT', 'GROW'] as const) for (let current = 5; current <= 80; current += 5) {
      const own = { target: { kind: 'ACOS' as const, pct: 40 }, phase, ownTargetCapAcos: 0.3 }
      const was = wake({ target: own.target, phase, breakEvenAcos: 0.3 }, current), now = wake({ ...own, breakEvenAcos: 0 }, current)
      if (was != null) woke++
      expect(now).toBeNull()
    }
    expect(woke).toBeGreaterThan(0)
  })
  it('the best bid says "held to break-even 0%", not "no break-even known"', () => {
    expect(profitBestBid({ cr: 0.02, aovCents: 8000, ratio: 0.85, breakEven: 0, goal: { lo: 0.1, hi: 0.3, phase: 'PROFIT' }, eps: 0.8, currentCents: 30, capped: false })).toMatchObject({ cents: 0, none: null, held: expect.stringContaining('break-even 0%') })
  })
})
