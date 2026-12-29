/**
 * A rule keeps its days when it is saved again, and a template keeps its days and its place. The builder read the stored
 * days only for the bid types: a budget or placement rule on 30 days opened on 7 and its next save wrote 7.
 */
import { describe, expect, it } from 'vitest'
import { newWindow, storedWindow, templateGroups, windowOf, windowOptions, windowToSave } from './ruleBuilderWindow'

/** Open a stored rule for an edit and save it unchanged, as the builder does. */
const savedAgain = (slug: string, action: { windowDays?: unknown }) => windowToSave(slug, storedWindow(action) ?? newWindow(slug))

describe('the days a rule looks back over', () => {
  it.each(['budget', 'placement', 'bid'])('a %s rule saved again keeps its 30 days', (slug) => {
    expect(savedAgain(slug, { windowDays: 30 })).toEqual({ windowDays: 30 })
  })
  it('a rule without days gets its type’s own: 7 for budget and placement, 14 for bid', () => {
    expect(savedAgain('budget', {})).toEqual({ windowDays: 7 })
    expect(savedAgain('placement', { windowDays: null })).toEqual({ windowDays: 7 })
    expect(savedAgain('bid', {})).toEqual({ windowDays: 14 })
  })
  it('a type without the field sends none', () => {
    expect(windowToSave('sov', '30')).toEqual({})
    expect(windowToSave('negative-targeting', '30')).toEqual({})
  })
  it('stays inside what the engine reads (7 to 90), and an unreadable text is the type’s default', () => {
    expect([windowOf('budget', '3'), windowOf('budget', '400'), windowOf('budget', 'x'), windowOf('bid', '')]).toEqual([7, 90, 7, 14])
    expect(storedWindow({ windowDays: 'soon' })).toBeNull()
  })
  it('the list shows the rule’s own days when they are not one of its choices', () => {
    expect(windowOptions(['7', '14', '30'], '30').map((o) => o.value)).toEqual(['7', '14', '30'])
    expect(windowOptions(['7', '14', '30'], '21')).toContainEqual({ value: '21', label: 'Last 21 Days' })
    expect(windowOptions(['7', '14', '30'], '21').map((o) => o.value)).toEqual(['7', '14', '21', '30'])
  })
})

describe('a template saved from the builder', () => {
  const card = { conditions: [{ metric: 'ACOS', op: 'lte', value: '25' }], budgetOp: 'set', budgetValue: '25', placeTarget: 'pdp' }
  it('a placement template keeps its place', () => {
    expect(templateGroups('placement', [card])[0].action).toEqual({ op: 'set', value: '25', placeTarget: 'pdp' })
    expect(templateGroups('placement', [{ conditions: [] }])[0].action).toEqual({ op: 'set', value: '', placeTarget: 'tos' })
  })
  it('a budget template has no place', () => {
    expect(templateGroups('budget', [card])[0].action).toEqual({ op: 'set', value: '25' })
  })
})
