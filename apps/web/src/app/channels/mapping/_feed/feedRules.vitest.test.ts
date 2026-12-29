import { describe, expect, it } from 'vitest'
import { bodyOf, changesNothing, EMPTY, formOf, problemOf, ruleWords, type FeedRule } from './feedRules'

const rule = (over: Partial<FeedRule> = {}): FeedRule => ({ id: 'r', name: 'Gear', description: null, channel: 'ALL', marketplace: null, field: 'title', priority: 100, enabled: true, condition: { field: 'brand', op: 'eq', value: 'Rivano' }, action: { type: 'append', value: ' - Gear' }, ...over })

describe('rules for the product file', () => {
  it('says in words what a rule does', () => {
    expect(ruleWords(rule())).toBe('If the brand is “Rivano”: add “ - Gear” behind the title.')
    expect(ruleWords(rule({ condition: null, action: { type: 'template', template: '{name} by {brand}' } }))).toBe('For every product: the title is “{name} by {brand}”.')
    expect(ruleWords(rule({ condition: { field: 'ean', op: 'exists' }, field: 'description', action: { type: 'set', value: 'x' } }))).toBe('If the EAN is filled in: the description is “x”.')
    expect(ruleWords(rule({ condition: { field: 'sku', op: 'in', value: ['A', 'B'] } }))).toContain('is one of “A, B”')
  })
  it('🔴 a rule the file does not read says why', () => {
    expect([changesNothing(rule()), changesNothing(rule({ channel: 'AMAZON' }))]).toEqual([null, null])
    for (const over of [{ channel: 'EBAY' }, { marketplace: 'DE' }, { field: 'price' }]) expect(changesNothing(rule(over)), JSON.stringify(over)).toEqual(expect.any(String))
  })
  it('🔴 opening and saving a rule changes nothing in it', () => {
    for (const one of [rule(), rule({ condition: null }), rule({ condition: { field: 'sku', op: 'in', value: ['A', 'B'] } }), rule({ condition: { field: 'ean', op: 'exists' } }), rule({ condition: { field: 'ean', op: 'eq', value: '0451' } }), rule({ action: { type: 'template', template: '{name}' }, priority: 5 })]) {
      const { name, field, priority, condition, action } = one
      expect(bodyOf(formOf(one))).toEqual({ name, field, priority, condition, action })
    }
  })
  it('says what is missing', () => {
    const full = { ...EMPTY, name: 'a', ifValue: 'b', text: 'c' }
    expect(problemOf(full)).toBeNull()
    expect([problemOf({ ...full, name: ' ' }), problemOf({ ...full, ifValue: '' }), problemOf({ ...full, op: 'gt' }), problemOf({ ...full, text: '' }), problemOf({ ...full, order: '' })].every(Boolean)).toBe(true)
    expect(problemOf({ ...full, op: 'exists', ifValue: '' })).toBeNull()
  })
})
