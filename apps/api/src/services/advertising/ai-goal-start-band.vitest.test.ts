/** A new goal starts inside of the person's own limits. Made-up names and numbers. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
const { policyBand, startInside, stricter } = await import('./ai-goal-start-band.js')
const { planGoalScaffold } = await import('./ai-goal-materialize.service.js')
type Held = Parameters<typeof startInside>[2]

const limit = (cents: number, place: 'market' | 'portfolio' | 'line' | 'goal' = 'market', label = 'Italy') => ({ cents, place, label })
const row = (grain: string, scopeId: string, label: string, minBidCents: number | null, maxBidCents: number | null) => ({ grain, scopeId, label, minBidCents, maxBidCents })
const goal = (over: object = {}) => ({ name: 'Lamps', aiTarget: 'SALES', budgetMode: 'SHARED', totalBudgetCents: 4000, products: [{ asin: 'A1', sku: 'S1' }], seedKeywords: ['red lamp', 'lamp'], productTargets: ['B0RIVAL001'], marketplace: 'IT', ...over })

describe('which limit holds', () => {
  it('a portfolio before its market, each side on its own; of two lines the stricter one', () => {
    const rows = [row('MARKET', 'IT', 'Italy', 25, 70), row('PORTFOLIO', 'pf', 'Lamps IT', null, 90), row('LINE', 'l1', 'Table lamps', null, 60), row('LINE', 'l2', 'Head lamps', null, 40)]
    expect(policyBand(rows.slice(0, 1), [])).toEqual({ max: limit(70), min: limit(25) })
    expect(policyBand(rows.slice(0, 2), [])).toEqual({ max: limit(90, 'portfolio', 'Lamps IT'), min: limit(25) })
    expect(policyBand(rows, ['l1', 'l2'])).toEqual({ max: limit(40, 'line', 'Head lamps'), min: limit(25) }); expect(policyBand([], [])).toEqual({ max: null, min: null })
  })
  it('the lower highest bid and the higher lowest bid win; on a tie the first keeps its words', () => {
    expect(stricter({ max: limit(70), min: limit(5) }, { max: limit(50, 'goal', 'G'), min: limit(20, 'goal', 'G') })).toEqual({ max: limit(50, 'goal', 'G'), min: limit(20, 'goal', 'G') })
    expect(stricter({ max: limit(70), min: null }, { max: limit(70, 'goal', 'G'), min: null }).max).toEqual(limit(70))
  })
  it('one line for each side, with the bid that was furthest outside; the highest bid wins where they cross', () => {
    const note: Held = [], band = { max: limit(70), min: limit(25) }
    expect([75, 90, 50, 10, 20].map((c) => startInside(c, band, note))).toEqual([70, 70, 50, 25, 25])
    expect(note).toEqual([{ side: 'max', fromCents: 90, toCents: 70, place: 'market', label: 'Italy' }, { side: 'min', fromCents: 10, toCents: 25, place: 'market', label: 'Italy' }])
    expect(startInside(10, { max: limit(20), min: limit(30) }, [])).toBe(10)
  })
})

describe('the first bids of a goal', () => {
  it('every kind of first bid stands inside of the limit, and the plan says which one moved it', () => {
    const s = planGoalScaffold(goal(), { autoBaseCents: 80, bidCentsByKeyword: { 'red lamp': 95, lamp: 40 }, band: { max: limit(70), min: null } })
    expect(s.startBidCents).toBe(70); expect(s.startHeld).toEqual([{ side: 'max', fromCents: 95, toCents: 70, place: 'market', label: 'Italy' }])
    const of = (role: string) => s.campaigns.find((c) => c.role === role)!
    expect(of('RESEARCH').seeds.map((k) => k.bidCents)).toEqual([70, 40]); expect(of('PERF').seeds.map((k) => k.bidCents)).toEqual([70, 40]); expect(of('AUTO').autoGroups.map((g) => g.bidEur)).toEqual([0.7, 0.7, 0.52, 0.48])
  })
  it('the highest bid of the goal itself holds the start too; without any limit nothing moves', () => {
    const own = planGoalScaffold(goal({ bidMaxCents: 50 }), { band: { max: limit(70), min: null } })
    expect([own.startBidCents, own.startHeld]).toEqual([50, [{ side: 'max', fromCents: 83, toCents: 50, place: 'goal', label: 'Lamps' }]])
    const free = planGoalScaffold(goal()); expect([free.startBidCents, free.startHeld]).toEqual([75, []])
  })
})
