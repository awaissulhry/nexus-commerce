import { FIELDS } from '@nexus/shared/permissions'
import { expect, it } from 'vitest'
import { answerWithoutLimit, seesLimit, withoutLimit } from './limit-words.js'

const may = (...permissions: string[]) => ({ isOwner: false, permissions: new Set(permissions) })

it('🔴 every sentence that names the limit keeps its words and loses the number; the rate a person typed stays', () => {
  for (const [said, left] of [
    ['rate 30% exceeds break-even 15.5% (pass an explicit override with a reason to force)', 'rate 30% exceeds break-even (pass an explicit override with a reason to force)'],
    ['rate 30% exceeds break-even 15.5% — override: launch push', 'rate 30% exceeds break-even — override: launch push'],
    ['dynamic cap: rate 20% is still over break-even 15%, but lower than the 30% it has now', 'dynamic cap: rate 20% is still over break-even, but lower than the 30% it has now'],
    ['clamped from 18% (break-even 15.5%) · campaign cap 12%', 'clamped from 18% (break-even) · campaign cap 12%'],
    ['break-even without the tax 41.7% × 0.6', 'break-even without the tax'], ['break-even with the tax in it 52.21% × 0.6, lower than the default', 'break-even with the tax in it, lower than the default'],
    ['bid 40¢, held to break-even 42.0%', 'bid 40¢, held to break-even'],
  ] as const) expect(withoutLimit(said)).toBe(left)
  for (const said of ['break-even unknown (no product cost on file) — margin not verified', 'a rate above break-even is never set', 'ACoS 38% is over the goal 30%', 'Break-even in 12 days']) expect(withoutLimit(said)).toBe(said)
})
it('🔴 a condition that was measured against the limit says that it was met, and not at which number', () => {
  const at = new Date(), rows = [{ metric: 'acos_pct', benchmark: 'break_even', multiplier: 0.8, value: 30, cmp: 12.4, pass: true }, { metric: 'rate_minus_breakeven', op: 'gt', threshold: 0, value: 4.5, cmp: 0, pass: true }, { metric: 'clicks', threshold: 5, value: 9, cmp: 5, pass: true }]
  expect(answerWithoutLimit({ at, n: 3, none: null, list: [{ reasoning: { conditionResults: rows, clampNote: 'clamped from 18% (break-even 15.5%)' } }] })).toEqual({ at, n: 3, none: null, list: [{ reasoning: {
    conditionResults: [{ ...rows[0], cmp: null }, { ...rows[1], value: null }, rows[2]], clampNote: 'clamped from 18% (break-even)',
  } }] })
})
it('who may see it: the owner, who may see all money, and who may see margins', () => {
  expect([seesLimit({ isOwner: true, permissions: new Set() }), seesLimit(may(FIELDS.financialsView)), seesLimit(may(FIELDS.financialsMarginsView))]).toEqual([true, true, true])
  expect([seesLimit(may()), seesLimit(may(FIELDS.financialsAdspendView, FIELDS.financialsRevenueView)), seesLimit(undefined)]).toEqual([false, false, false])
})
