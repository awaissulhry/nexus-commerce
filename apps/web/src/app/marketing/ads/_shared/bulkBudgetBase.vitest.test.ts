/**
 * Editing correctness (group 3) — a budget worked out from another one says which: "+10 %" may be built on a number a schedule
 * or an engine changed meanwhile. The write carries the budget it saw (`expectedDailyBudget`), and the server refuses the
 * campaign when its budget moved since (apps/api ads-undo-changed-since.vitest.test.ts). The Ad Manager sends it with every
 * budget (`campaigns/_manager/changes.vitest.test.ts`).
 */
import { describe, expect, it } from 'vitest'
import { bulkBudgetPatch } from './budgetInput'

describe('a bulk Set / +% / −% sends the budget it was worked out from', () => {
  it('+10 % on €12.34: €13.57, from €12.34', () => {
    expect(bulkBudgetPatch(12.34, 'incPct', 10)).toEqual({ dailyBudget: 13.57, expectedDailyBudget: 12.34 })
  })
  it('−50 % stops at €1.00 and still names the budget it saw', () => {
    expect(bulkBudgetPatch(1.5, 'decPct', 50)).toEqual({ dailyBudget: 1, expectedDailyBudget: 1.5 })
  })
  it('Set to €20.00 names the budget it saw too', () => {
    expect(bulkBudgetPatch(15, 'set', 20)).toEqual({ dailyBudget: 20, expectedDailyBudget: 15 })
  })
})
