/** Orders › Buyer groups in their new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { brokenRules, conditionOf, FACTS, newRule, opsOf, ruleAsks, ruleOf, ruleProblem, ruleWords, whyHeld, type Condition, type Group } from './groupsModel'

const CASES: Array<[Condition, string]> = [
  [{ field: 'totalSpentCents', op: 'gte', value: 50_000 }, 'Spent in all at least €500'],
  [{ field: 'totalOrders', op: 'gt', value: 2 }, 'Orders in all more than 2'],
  [{ field: 'lastOrderAt', op: 'gte', value: { daysAgo: 30 } }, 'Last order in the last 30 days'],
  [{ field: 'firstOrderAt', op: 'lte', value: { daysAgo: 1 } }, 'First order longer ago than 1 day'],
  [{ field: 'rfmLabel', op: 'in', value: ['CHAMPION', 'NEW'] }, 'Kind of buyer is Best buyers or New'],
  [{ field: 'fiscalKind', op: 'ne', value: 'B2B' }, 'Company or person is not Company'],
  [{ field: 'riskFlag', op: 'exists' }, 'Risk is known'],
  [{ field: 'tags', op: 'in', value: ['vip', 'club'] }, 'Tag is one of vip or club'],
]
describe('the rules of a group', () => {
  it('read in words, and go through the form unchanged', () => {
    for (const [condition, words] of CASES) { expect(ruleWords(condition)).toBe(words); expect(ruleProblem(ruleOf(condition))).toBeNull(); expect(conditionOf(ruleOf(condition))).toEqual(condition) }
  })
  it('an old "=" of a choice is the same rule as "is one of"', () => {
    expect(conditionOf(ruleOf({ field: 'rfmLabel', op: 'eq', value: 'LOST' }))).toEqual({ field: 'rfmLabel', op: 'in', value: ['LOST'] })
    expect(conditionOf(ruleOf({ field: 'tags', op: 'eq', value: 'vip' }))).toEqual({ field: 'tags', op: 'contains', value: 'vip' })
  })
  it('money is typed in euros, not in cents', () => {
    expect(conditionOf({ ...newRule('totalSpentCents'), text: '199,90' })).toEqual({ field: 'totalSpentCents', op: 'gte', value: 19_990 })
    expect(conditionOf({ ...newRule('totalSpentCents'), text: '€ 1.200,50' })).toEqual({ field: 'totalSpentCents', op: 'gte', value: 120_050 })
  })
  it('🔴 "1.200" euros is asked: it put every buyer of 1.20 in the group. 1.200 orders are 1200', () => {
    expect(ruleProblem({ ...newRule('totalSpentCents'), text: '1.200' })).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect([ruleAsks([newRule('totalOrders'), { ...newRule('totalSpentCents'), text: '1.200' }]), ruleAsks([{ ...newRule('totalSpentCents'), text: '1200' }])]).toEqual(['1.200 can be 1200 or 1,2. Type 1200 or 1,2.', undefined])
    expect(ruleProblem({ ...newRule('totalSpentCents'), text: 'much' })).toBe('“Spent in all” needs a number.')
    expect(conditionOf({ ...newRule('totalOrders'), text: '1.200' })).toEqual({ field: 'totalOrders', op: 'gte', value: 1200 })
  })
  it('offers for a tag only what the server can use', () => {
    expect(opsOf('tags').map((one) => one.value)).toEqual(['contains', 'in'])
    const group = { conditions: [{ field: 'tags', op: 'ne', value: 'vip' }, { field: 'tags', op: 'exists' }, { field: 'totalOrders', op: 'ne', value: 1 }] } as Group
    expect(brokenRules(group)).toEqual(['Tag is not vip', 'Tag is known'])
  })
  it('says what is missing', () => {
    expect([whyHeld('', []), whyHeld('A', []), whyHeld('A', [newRule('totalOrders')]), whyHeld('A', [newRule('rfmLabel')]), whyHeld('A', [{ ...newRule('lastOrderAt'), text: '3.5' }])]).toEqual(['Give the group a name first.', null, '“Orders in all” needs a number.', 'Choose something for “Kind of buyer”.', '“Last order” needs a number.'])
    for (const { id } of FACTS) expect(ruleProblem(newRule(id))).not.toBeNull()
  })
})
