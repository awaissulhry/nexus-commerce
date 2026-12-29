/** Rules: "Test" on one SKU in words, and the old Stock reorder points. */
import { describe, expect, it } from 'vitest'
import { conditionWords, factWords, testRows, testVerdict, type AutoRule, type RuleTestAnswer } from './automationModel'
import { oldPointWords } from './reorderModel'

const rule = (over: Partial<AutoRule> = {}) => ({ trigger: 'recommendation_generated', enabled: true, dryRun: false, actions: [{ type: 'create_po', supplierStrategy: 'preferred' }, { type: 'notify' }], ...over }) as AutoRule
const answer = (over: Partial<RuleTestAnswer> = {}): RuleTestAnswer => ({
  sku: 'GALE-M', trigger: 'FIRES', matched: true,
  conditions: [{ field: 'recommendation.totalCents', op: 'lte', value: 50_000, actual: 25_000, ok: true }, { field: 'product.daysOfStockLeft', op: 'lt', value: 5, actual: 2, ok: true }],
  actions: [{ type: 'create_po', ok: true, pieces: 22 }, { type: 'notify', ok: true }], ...over,
})

describe('what a rule would do with one SKU', () => {
  it('takes it: every action in words, with the pieces of the order', () => {
    expect(testVerdict(answer(), rule())).toEqual({ tone: 'success', title: 'This rule takes GALE-M', text: 'It would: Draft PO at the preferred supplier, 22 pieces · notify.' })
  })
  it('says when nothing would happen all the same: off, or a dry run', () => {
    expect(testVerdict(answer(), rule({ enabled: false })).text).toContain('The rule is off: nothing happens until you switch it on.')
    expect(testVerdict(answer(), rule({ dryRun: true })).text).toContain('It is in dry run')
  })
  it('an action that would fail is a warning with its reason', () => {
    const v = testVerdict(answer({ actions: [{ type: 'create_po', ok: false, error: 'VALUE_CAP_EXCEEDED' }] }), rule())
    expect([v.tone, v.text]).toEqual(['warning', 'It would: not "Draft PO at the preferred supplier": the order is over the most € of one run.'])
  })
  it('leaves it alone: how many conditions do not fit', () => {
    const one = answer({ matched: false, actions: [], conditions: [{ field: 'product.abcClass', op: 'eq', value: 'A', ok: false }] })
    expect(testVerdict(one, rule()).text).toBe('1 of 1 condition does not fit.')
    expect(testVerdict({ ...one, conditions: [...one.conditions, ...answer().conditions] }, rule())).toMatchObject({ title: 'This rule leaves GALE-M alone', text: '1 of 3 conditions does not fit.' })
  })
  it('does not see it: no stored suggestion, not that close, no jump', () => {
    const none = answer({ trigger: 'NOTHING', matched: false, conditions: [], actions: [] })
    expect(testVerdict(none, rule()).text).toBe('Nexus has no stored suggestion for it. Suggestions are stored each night at 04:30.')
    expect(testVerdict(none, rule({ trigger: 'demand_spike_detected' })).text).toBe('Its sales did not jump against the forecast.')
    expect(testVerdict(answer({ trigger: 'NOT_NOW' }), rule({ trigger: 'stockout_imminent' }))).toMatchObject({ title: 'This rule does not see GALE-M now', text: 'Its conditions fit, but the SKU does not run out within 3 days.' })
  })
  it('each condition beside the value of the SKU; not known and a hidden cost say so', () => {
    expect(testRows(answer())).toEqual([{ wants: 'value ≤ €500', has: '€250', ok: true }, { wants: 'days of cover < 5 d', has: '2 d', ok: true }])
    const rows = testRows(answer({ conditions: [{ field: 'recommendation.totalCents', op: 'lte', value: 50_000, hidden: true, ok: true }, { field: 'supplier.onTimeRate', op: 'gte', value: 0.9, ok: false }] }))
    expect(rows.map(r => r.has)).toEqual(['cost hidden', 'not known'])
  })
  it('the words of a condition did not change', () => {
    expect(conditionWords({ field: 'supplier.onTimeRate', op: 'gte', value: 0.9 })).toBe('supplier on time ≥ 90 %')
    expect(conditionWords({ field: 'recommendation.urgency', op: 'in', value: ['HIGH', 'CRITICAL'] })).toBe('urgency HIGH or CRITICAL')
    expect(conditionWords({ field: 'spike.velocityRatio', op: 'gt', value: 2 })).toBe('sales ÷ forecast > 2×')
    expect(conditionWords({ field: 'product.abcClass', op: 'eq', value: '' })).toBe('abc class ')
    expect(factWords('supplier.backupAvailable', false)).toBe('no')
  })
})

it('an old reorder point names its warehouse', () => {
  expect(oldPointWords({ places: [{ code: 'IT-MAIN', point: 1200 }, { code: 'IT-2', point: 5 }] })).toBe('IT-MAIN: 1,200 · IT-2: 5')
})
