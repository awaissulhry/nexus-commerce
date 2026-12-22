import { describe, expect, it } from 'vitest'
import { alwaysOf, alwaysPatch, alwaysProblem, usualUpTo } from './always'
import { EMPTY_ITEM_PLANNING, itemPlanningProblems, mergeItemPlanning, reorderNeed } from './items'

/** "You want 20 always": the one number over the item planning rules. */
describe('the number', () => {
  it('is the minimum of a min/max rule, or the point of a rule somebody set by hand; no rule: none', () => {
    expect(alwaysOf({ method: 'MIN_MAX', minStock: '20.0000', maxStock: '60.0000', reorderPoint: null })).toEqual({ always: '20', upTo: '60' })
    expect(alwaysOf({ method: 'REORDER_POINT', reorderPoint: '24.0000', minStock: null, maxStock: null })).toEqual({ always: '24', upTo: null })
    expect(alwaysOf({ method: 'ORDERS', reorderPoint: null, minStock: null, maxStock: null })).toBeNull()
    expect(alwaysOf(null)).toBeNull()
  })

  it('fills in "up to" with twice as many', () => {
    expect(usualUpTo('20')).toBe('40')
    expect(usualUpTo('1.5')).toBe('3')
    expect(usualUpTo('x')).toBe('')
  })

  it('says which of the two is wrong', () => {
    expect(alwaysProblem({ always: '20', upTo: '40' })).toBeNull()
    expect(alwaysProblem({ always: '0', upTo: '40' })).toBe('NUMBER')
    expect(alwaysProblem({ always: '', upTo: null })).toBe('NUMBER')
    expect(alwaysProblem({ always: '20', upTo: '20' })).toBe('UP_TO')
    expect(alwaysProblem({ always: '20', upTo: null })).toBeNull()
  })
})

describe('the rule it writes', () => {
  it('a new number is a valid rule: with 18 left the app asks to buy up to 40', () => {
    const { values } = mergeItemPlanning(null, alwaysPatch(null, { always: '20', upTo: null }))
    expect(itemPlanningProblems(values)).toEqual([])
    expect(values).toMatchObject({ method: 'MIN_MAX', minStock: '20', maxStock: '40' })
    expect(reorderNeed(values, { onHand: '18', onOrder: '0', reserved: '0' }).triggered).toBe(true)
    expect(reorderNeed(values, { onHand: '20', onOrder: '0', reserved: '0' }).triggered).toBe(false)
  })

  it('a rule by lots keeps its lot; "none" clears the number and leaves a valid rule', () => {
    const byLots = { ...EMPTY_ITEM_PLANNING, method: 'REORDER_POINT' as const, reorderPoint: '24', lotSize: '48' }
    const moved = mergeItemPlanning(byLots, alwaysPatch(byLots, { always: '30', upTo: null })).values
    expect(moved).toMatchObject({ method: 'REORDER_POINT', reorderPoint: '30', lotSize: '48' })
    const none = mergeItemPlanning(byLots, alwaysPatch(byLots, null)).values
    expect(none).toMatchObject({ method: 'ORDERS', reorderPoint: null, lotSize: null, minStock: null })
    expect(itemPlanningProblems(none)).toEqual([])
  })
})
