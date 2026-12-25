/** A person's own number for an ask: it replaces the RESULT, on the family of the ask only, and is written down as an override. */
import { describe, expect, it } from 'vitest'
import { overriddenAction } from './ads-suggestion-decide.service.js'

const place = { type: 'placement_apply', op: 'decPct', value: 30, placement: 'PLACEMENT_REST_OF_SEARCH', campaignId: 'c1', minPct: 0, maxPct: 200 }
describe('overriddenAction: the % of a place', () => {
  it('sets the % the person typed and keeps the place, the campaign and the limits of the rule', () => {
    expect(overriddenAction(place, { resultPlacementPct: 25 })).toEqual({ action: { ...place, op: 'set', value: 25 }, overridden: true, overrideRecord: { resultPlacementPct: 25 } })
    expect(overriddenAction(place, { resultPlacementPct: 0 }).action).toMatchObject({ op: 'set', value: 0 })
  })
  it('never turns another ask into a write on a place, and takes no number under 0', () => {
    const budget = { type: 'budget_apply', op: 'incPct', value: 20 }
    expect(overriddenAction(budget, { resultPlacementPct: 25 })).toEqual({ action: budget, overridden: false, overrideRecord: null })
    expect(overriddenAction(place, { resultPlacementPct: -5 }).overridden).toBe(false)
  })
  it('an own bid and an own budget are `set` too, the one word the handlers know for a fixed value', () => {
    expect(overriddenAction({ type: 'bid_apply', op: 'incPct', value: 10, adTargetId: 't1' }, { resultBidCents: 35 }).action).toEqual({ type: 'bid_apply', op: 'set', value: 0.35, adTargetId: 't1' })
    expect(overriddenAction({ type: 'budget_apply', op: 'decPct', value: 20, minEur: 5 }, { resultBudgetEur: 7.25 }).action).toEqual({ type: 'budget_apply', op: 'set', value: 7.25, minEur: 5 })
  })
  it('without a number the ask runs as it was asked', () => {
    expect(overriddenAction(place)).toEqual({ action: place, overridden: false, overrideRecord: null })
  })
})
