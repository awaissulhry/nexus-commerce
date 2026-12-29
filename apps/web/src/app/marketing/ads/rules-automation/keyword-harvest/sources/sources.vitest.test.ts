import { describe, expect, it } from 'vitest'
import type { HarvestSourceRow } from '../_shared/types'
import { detachOptions, detachPlan, EVERY_RULE, ruleReachOf, SCOPE_REFUSAL, SOURCE_SHOW, type RuleReach } from './sourcesModel'

const ref = (id: string, name = id) => ({ id, name, href: `/x/${id}` })

function src(over: Partial<HarvestSourceRow> = {}): HarvestSourceRow {
  return {
    id: 'g1', adGroup: ref('g1', 'Auto group'), campaign: ref('c1', 'Jacket Auto'), portfolio: ref('p1', 'IT jackets'), product: ref('pr1', 'Jacket'),
    role: 'AUTO', rules: [], paused: null, terms: 10, sellingTerms: 2, harvested: 1,
    ...over,
  }
}
const mapRule = { id: 'm1', name: 'Mapping rule' }
const scopeRule = { id: 's1', name: 'Scope rule' }
const reach = new Map<string, RuleReach | null>([['m1', 'mapping'], ['m2', 'mapping'], ['s1', 'scope']])

describe('sources: a chip counts exactly the rows it shows', () => {
  it('with and without a rule, sold something, harvest is off; a market Nexus only reads is not "without a rule"', () => {
    const rows = [{ s: src({ id: 'a', rules: [mapRule] }), block: null }, { s: src({ id: 'b', sellingTerms: 0 }), block: null }, { s: src({ id: 'c', paused: { by: 'user:u1', at: '2026-10-01T00:00:00Z' }, rules: [scopeRule] }), block: null }, { s: src({ id: 'd' }), block: 'Nexus may only read this market' }]
    const ids = (k: keyof typeof SOURCE_SHOW) => rows.filter(SOURCE_SHOW[k].fits).map((r) => r.s.id).join('')
    expect([ids(''), ids('with'), ids('without'), ids('sold'), ids('off')]).toEqual(['abcd', 'ac', 'b', 'acd', 'c'])
  })
})

describe('sources: which rule can be assigned or detached here', () => {
  it('a builder rule reads its mapping; an engine rule its scope; anything else is no harvest rule', () => {
    expect(ruleReachOf([{ type: 'keyword-harvesting' }])).toBe('mapping')
    expect(ruleReachOf([{ type: 'harvest_and_negate' }])).toBe('scope')
    expect(ruleReachOf([{ type: 'promote_to_exact' }])).toBe('scope')
    expect(ruleReachOf([{ type: 'bid' }])).toBeNull()
    expect(ruleReachOf(null)).toBeNull()
  })
  it('Detach offers the rules on the ticked rows (and "Every rule" when two can go)', () => {
    const rows = [src({ id: 'a', rules: [mapRule, scopeRule] }), src({ id: 'b', rules: [{ id: 'm2', name: 'Another' }] })]
    expect(detachOptions(rows, reach)).toEqual([
      { value: EVERY_RULE, label: 'Every rule here' },
      { value: 'm2', label: 'Another' },
      { value: 'm1', label: 'Mapping rule' },
      { value: 's1', label: 'Scope rule', heldReason: SCOPE_REFUSAL, note: 'By its scope' },
    ])
    expect(detachOptions([rows[0]], reach).map((o) => o.value)).toEqual(['m1', 's1'])
  })
})

describe('sources: the reviews', () => {
  const rows = [src({ id: 'a', rules: [mapRule] }), src({ id: 'b' }), src({ id: 'c', rules: [mapRule, scopeRule], paused: { by: 'user:u1', at: 'x' } })]
  it('detach: a scope rule stays (it cannot be detached here); the plan groups ad groups by rule', () => {
    expect([...detachPlan(rows, EVERY_RULE, reach)]).toEqual([['m1', ['a', 'c']]])
  })
})
