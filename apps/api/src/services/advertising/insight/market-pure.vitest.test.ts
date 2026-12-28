/** Analytics: where a search loses us buyers. No advice to pay more where our ads cost too much, and nothing said from chance. */
import { describe, expect, it } from 'vitest'
import { actOf, stateOf, weekFor, weeksOf, type SearchFacts } from './market-pure.js'

const search = (seen: number, clicked: number, bought: number, more: Partial<SearchFacts> & { size?: number } = {}): SearchFacts => {
  const views = more.size ?? 100_000, step = (all: number, part: number) => ({ all, ours: Math.round(all * part) })
  return { steps: [step(views, seen), step(views / 20, clicked), step(views / 100, clicked), step(views / 200, bought)], keywords: 1, ads: { clicks: 0, orders: 0, acosPct: null }, goalPct: 30, ...more }
}
describe('what happens to us in one search', () => {
  it('each kind, with its one button', () => {
    const say = (f: SearchFacts) => { const s = stateOf(f); return [s, actOf(s, f.keywords)] }
    expect(say(search(0.02, 0.02, 0.02, { keywords: 0 }))).toEqual(['unseen', 'make'])
    expect(say(search(0.06, 0.06, 0.06))).toEqual(['low', 'raise'])
    expect(say(search(0.06, 0.06, 0.06, { keywords: 0 }))).toEqual(['low', 'make'])
    expect(say(search(0.1, 0.04, 0.04))).toEqual(['unclicked', 'product'])
    expect(say(search(0.12, 0.11, 0.03))).toEqual(['unbought', 'product'])
    expect(say(search(0.15, 0.16, 0.18))).toEqual(['win', 'follow'])
  })
  it('where our ads cost over the goal, or sold nothing in many clicks, nobody is told to raise the bid', () => {
    expect(stateOf(search(0.03, 0.03, 0.03, { ads: { clicks: 25, orders: 1, acosPct: 80 } }))).toBe('dear')
    expect(stateOf(search(0.03, 0.03, 0.03, { ads: { clicks: 25, orders: 0, acosPct: null } }))).toBe('unbought')
    // Few clicks say nothing yet, and without a goal there is no "too dear".
    expect(stateOf(search(0.03, 0.03, 0.03, { ads: { clicks: 5, orders: 1, acosPct: 80 } }))).toBe('low')
    expect(stateOf(search(0.03, 0.03, 0.03, { goalPct: null, ads: { clicks: 25, orders: 1, acosPct: 80 } }))).toBe('low')
  })
  it('a small market: no click and no order there is chance, not a loss', () => {
    expect(stateOf(search(0.1, 0, 0, { size: 1_000 }))).toBe('win')
    expect(stateOf(search(0.1, 0.1, 0, { size: 4_000 }))).toBe('win')
  })
  it('no number of ours is not a zero', () => {
    const f = search(0.1, 0.1, 0.1); f.steps = f.steps.map((s) => ({ ...s, ours: null }))
    expect([stateOf(f), actOf('unknown', 0)]).toEqual(['unknown', 'follow'])
    expect(stateOf({ ...f, steps: f.steps.map(() => ({ ours: 0, all: 0 })) })).toBe('unknown')
  })
})
describe('the week', () => {
  const it_ = { market: 'IT', periods: [{ week: '2026-12-13', state: 'thin' as const }, { week: '2026-12-06', state: 'full' as const }], best: { week: '2026-12-06', whole: true } }
  const de = { market: 'DE', periods: [{ week: '2026-12-13', state: 'full' as const }], best: { week: '2026-12-13', whole: true } }
  it('the one asked for, else the newest whole one, else the newest there is', () => {
    expect([weekFor([it_], null), weekFor([it_], '2026-12-13'), weekFor([it_], '2020-01-05'), weekFor([it_, de], null), weekFor([], null)]).toEqual(['2026-12-06', '2026-12-13', '2026-12-06', '2026-12-13', null])
    expect(weekFor([{ ...it_, best: { week: '2026-12-13', whole: false } }], null)).toBe('2026-12-13')
  })
  it('a week that is not whole in one of the markets says so', () => {
    expect(weeksOf([it_, de], 5)).toEqual([{ week: '2026-12-13', state: 'thin' }, { week: '2026-12-06', state: 'full' }])
  })
})
