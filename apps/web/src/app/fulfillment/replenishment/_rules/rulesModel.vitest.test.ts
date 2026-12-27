import { describe, expect, it } from 'vitest'
import {
  emptyRuleForm, executionWords, filterRules, filterWords, formOf, ruleBody, ruleErrors, whenDoes, type AutoRule,
} from './automationModel'
import {
  autoPoPatch, dryRunLines, dryRunTiles, dueBySupplier, editErrors, lastWords, supplierEdit, switchWords,
  type AutoPoSupplier, type DryRunAnswer,
} from './autoPoModel'
import {
  LEAVE, NO_REORDER_FILTERS, bulkForm, bulkRows, bulkWords, clearOverrides, filterReorder, pointCell, qtyCell,
  REORDER_FAMILY, familySupplier, reorderErrors, reorderForm, reorderRows, rulePatch, safetyWords, spanWords, staleWords, supplierPatch,
  type ReorderSource, type StoredRule,
} from './reorderModel'

const rule = (over: Partial<AutoRule> = {}): AutoRule => ({
  id: 'r1', name: 'Stockout emergency', description: null, trigger: 'stockout_imminent',
  conditions: [{ field: 'product.abcClass', op: 'eq', value: 'A' }, { field: 'product.daysOfStockLeft', op: 'lt', value: 3 }],
  actions: [{ type: 'create_po', supplierStrategy: 'fastest' }, { type: 'notify', target: 'operator', message: 'Emergency PO' }],
  enabled: true, dryRun: false, maxExecutionsPerDay: 5, maxValueCentsEur: 1_000_000, updatedAt: '2026-12-14T09:00:00.000Z', ...over,
})

describe('automation rules', () => {
  it('says when → does in words, from the stored JSON', () => {
    const w = whenDoes(rule())
    expect(w.when).toBe('Runs out within the lead time · abc class A · days of cover < 3 d')
    expect(w.does).toBe('Draft PO at the fastest supplier · notify')
    const small = whenDoes(rule({ trigger: 'recommendation_generated', conditions: [{ field: 'recommendation.totalCents', op: 'lte', value: 50000 }], actions: [{ type: 'auto_approve_recommendation' }] }))
    expect(small.when).toBe('A suggestion is made · value ≤ €500')
    expect(small.does).toBe('Approve the suggestion')
  })

  it('every server trigger and action has words; an unknown code stays visible', () => {
    for (const t of ['recommendation_generated', 'recommendation_approved', 'stockout_imminent', 'demand_spike_detected', 'imbalance_detected', 'cron_tick']) {
      expect(whenDoes(rule({ trigger: t, conditions: [] })).when).not.toContain('_')
    }
    for (const a of ['auto_approve_recommendation', 'create_po_from_recommendation', 'create_po', 'hold_auto_reorder', 'log_only']) {
      expect(whenDoes(rule({ actions: [{ type: a }] })).does).not.toContain('_')
    }
    expect(whenDoes(rule({ trigger: 'stockout_risk', conditions: [], actions: [{ type: 'notify' }] }))).toEqual({ when: '"stockout_risk" (not a trigger Nexus runs)', does: 'Notify operators' })
    expect(whenDoes(rule({ actions: [{ type: 'mystery_move' }] })).does).toBe('mystery_move')
  })

  it('filters by state, trigger and search, and words the filtered-empty line', () => {
    const rules = [rule(), rule({ id: 'r2', name: 'Demand spike', enabled: false, trigger: 'demand_spike_detected' })]
    expect(filterRules(rules, { q: '', states: ['on'], triggers: [] }).map(r => r.id)).toEqual(['r1'])
    expect(filterRules(rules, { q: 'spike', states: [], triggers: [] }).map(r => r.id)).toEqual(['r2'])
    expect(filterWords({ q: '', states: ['on'], triggers: ['demand_spike_detected'] })).toBe('State: On · Trigger: Sales spike against the forecast.')
  })

  it('round-trips the form: € in whole euros, extra action keys kept', () => {
    const f = formOf(rule())
    expect(f.maxEuros).toBe('10000')
    expect(f.action).toBe('create_po')
    expect(f.strategy).toBe('fastest')
    const body = ruleBody({ ...f, maxPerDay: '3' }, rule())
    expect(body.maxExecutionsPerDay).toBe(3)
    expect(body.maxValueCentsEur).toBe(1_000_000)
    expect(body.conditions).toEqual([{ field: 'product.abcClass', op: 'eq', value: 'A' }, { field: 'product.daysOfStockLeft', op: 'lt', value: 3 }])
    expect(body.actions).toEqual([{ type: 'create_po', supplierStrategy: 'fastest' }, { type: 'notify', target: 'operator', message: 'Emergency PO' }])
  })

  it('types condition values: money to cents, a rate to a fraction, a list split', () => {
    const f = { ...emptyRuleForm(), name: 'x', conditions: [
      { field: 'recommendation.totalCents', op: 'lt', value: '500' },
      { field: 'supplier.onTimeRate', op: 'gte', value: '95' },
      { field: 'recommendation.urgency', op: 'in', value: 'critical, high' },
    ] }
    expect(ruleBody(f).conditions).toEqual([
      { field: 'recommendation.totalCents', op: 'lt', value: 50000 },
      { field: 'supplier.onTimeRate', op: 'gte', value: 0.95 },
      { field: 'recommendation.urgency', op: 'in', value: ['CRITICAL', 'HIGH'] },
    ])
  })

  it('a decimal comma stays one: "12,50" is 12.50 euro, "12,5" is 12.5; a number that reads two ways is asked', () => {
    const typed = (field: string, value: string, op = 'lte') => {
      const f = { ...emptyRuleForm(), name: 'x', conditions: [{ field, op, value }] }
      return ruleErrors(f).conditions ?? (ruleBody(f).conditions[0] as { value: unknown }).value
    }
    expect(typed('recommendation.totalCents', '12,50')).toBe(1250)
    expect(typed('recommendation.totalCents', '1.234,56')).toBe(123456)
    expect(typed('recommendation.totalCents', '1.200')).toBe('Condition 1: 1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect(typed('supplier.onTimeRate', '92,5')).toBe(0.925)
    expect(typed('product.daysOfStockLeft', '12,5')).toBe(12.5)
    expect(typed('product.velocityTrend', '-3')).toBe(-3)
    expect(typed('product.daysOfStockLeft', '3, 5', 'in')).toEqual([3, 5])
    expect(typed('product.daysOfStockLeft', '3, soon', 'in')).toBe('Condition 1: pick a fact, a test and a value.')
    // What is stored comes back as it was typed, cents too.
    const kept = rule({ conditions: [{ field: 'recommendation.totalCents', op: 'lte', value: 1250 }] })
    expect(formOf(kept).conditions[0].value).toBe('12.50')
    expect(ruleBody(formOf(kept), kept).conditions).toEqual([{ field: 'recommendation.totalCents', op: 'lte', value: 1250 }])
  })

  it('most € a run: whole euros, "10.000" is ten thousand, "12,5" is refused (it was 125)', () => {
    const most = (maxEuros: string) => { const f = { ...emptyRuleForm(), name: 'x', maxEuros }; return ruleErrors(f).maxEuros ?? ruleBody(f).maxValueCentsEur }
    expect([most('10000'), most('10.000'), most('10,000'), most('12,5'), most('abc')]).toEqual([1_000_000, 1_000_000, 1_000_000, 'Whole euros, like 10000.', 'Whole euros, like 10000.'])
  })

  it('validation words', () => {
    expect(ruleErrors({ ...emptyRuleForm(), name: '' }).name).toBe('Give the rule a name.')
    expect(ruleErrors({ ...emptyRuleForm(), name: 'x', maxPerDay: '0' }).maxPerDay).toBe('A whole number from 1 to 1,000.')
    expect(ruleErrors({ ...emptyRuleForm(), name: 'x', action: 'create_po', maxEuros: '' }).maxEuros).toBe('A rule that drafts a PO needs a most € a run.')
    expect(ruleErrors({ ...emptyRuleForm(), name: 'x', conditions: [{ field: 'product.daysOfStockLeft', op: 'lt', value: 'soon' }] }).conditions)
      .toBe('Condition 1: pick a fact, a test and a value.')
    expect(ruleErrors({ ...emptyRuleForm(), name: 'x' })).toEqual({})
  })

  it('run rows: result word and what happened', () => {
    expect(executionWords({ id: 'e', startedAt: '', status: 'SUCCESS', dryRun: false, errorMessage: null, actionResults: [{ type: 'create_po', ok: true }, { type: 'notify', ok: true }] }))
      .toEqual({ result: 'Acted', tone: 'success', what: 'Draft PO at the preferred supplier' })
    expect(executionWords({ id: 'e', startedAt: '', status: 'FAILED', dryRun: false, errorMessage: 'No price for GALE-JKT-BLK-L', actionResults: [] }).what).toBe('No price for GALE-JKT-BLK-L')
    expect(executionWords({ id: 'e', startedAt: '', status: 'NO_MATCH', dryRun: true, errorMessage: null, actionResults: [] }).result).toBe('No match')
  })
})

const supplier = (over: Partial<AutoPoSupplier> = {}): AutoPoSupplier => ({
  id: 's1', name: 'Casco Lab Srl', autoTriggerEnabled: false, autoTriggerMaxQtyPerPo: null, autoTriggerMaxCostCentsPerPo: null,
  autoTriggerEventPrep: false, updatedAt: '2026-12-14T09:00:00.000Z', ...over,
})

describe('auto-PO', () => {
  it('the switch is words, never a control; unknown is said', () => {
    expect(switchWords({ env: { flag: 'NEXUS_ENABLE_AUTO_PO_CRON', cronOn: false, scheduler: { value: '0', on: false } } }).title).toBe('Auto-PO is OFF in production')
    expect(switchWords(null).state).toBe('Unknown · set in the scheduler')
  })

  it('sends only what changed, with the supplier updatedAt; empty ceiling = default (null)', () => {
    const s = supplier({ autoTriggerMaxQtyPerPo: 500 })
    expect(autoPoPatch(s, supplierEdit(s))).toBeNull()
    expect(autoPoPatch(s, { ...supplierEdit(s), enabled: true, qty: '', euros: '15,000' }))
      .toEqual({ autoTriggerEnabled: true, autoTriggerMaxQtyPerPo: null, autoTriggerMaxCostCentsPerPo: 1_500_000, expectedUpdatedAt: s.updatedAt })
    // "12,5" was 125 euros, "15.000" was refused.
    expect(autoPoPatch(s, { ...supplierEdit(s), euros: '15.000' })).toMatchObject({ autoTriggerMaxCostCentsPerPo: 1_500_000 })
    expect(editErrors({ ...supplierEdit(s), euros: '12,5' })).toHaveProperty('euros')
    expect(autoPoPatch(s, { ...supplierEdit(s), euros: '12,5' })).not.toBeNull()
    expect(editErrors({ enabled: true, qty: '1.5', euros: 'x', eventPrep: false })).toEqual({ qty: 'Whole units, or empty for the default.', euros: 'Whole euros, or empty for the default.' })
  })

  it('SKUs due: Critical or High, needs a reorder, bought in', () => {
    const due = dueBySupplier([
      { preferredSupplierId: 's1', urgency: 'CRITICAL', needsReorder: true, isManufactured: false },
      { preferredSupplierId: 's1', urgency: 'MEDIUM', needsReorder: true, isManufactured: false },
      { preferredSupplierId: 's1', urgency: 'HIGH', needsReorder: true, isManufactured: true },
      { preferredSupplierId: 's2', urgency: 'HIGH', needsReorder: false, isManufactured: false },
    ])
    expect(due.get('s1')).toBe(1)
    expect(due.has('s2')).toBe(false)
  })

  it('the dry run: tiles, line rows and the Last column', () => {
    const d: DryRunAnswer = {
      runLogId: 'x', dryRun: true, eligibleCount: 3, posCreated: 0, declinedNoOptIn: 1, declinedQtyCeiling: 0, declinedCostCeiling: 0, declinedPerProductOptOut: 0, errorCount: 0,
      suppliers: [
        { supplierId: 's1', supplierName: 'Casco Lab Srl', optedIn: true, decision: 'WOULD_CREATE', declineReason: null, po: { lines: 1, totalQty: 48, totalCostCentsEur: 294000 },
          lines: [
            { recommendationId: 'a', productId: 'p1', sku: 'XAVIA-HLM-BLK-M', quantity: 48, unitCostCents: 6125, currency: 'EUR', decision: 'ORDER', skipReason: null },
            { recommendationId: 'b', productId: 'p2', sku: 'XAVIA-HLM-WHT-M', quantity: 24, unitCostCents: 6646, currency: 'EUR', decision: 'SKIP', skipReason: 'DRAFT_PO_EXISTS' },
          ] },
        { supplierId: 's2', supplierName: 'Shenzhen Ridewear Co.', optedIn: false, decision: 'DECLINED', declineReason: 'NO_SUPPLIER_OPT_IN', po: null,
          lines: [{ recommendationId: 'c', productId: 'p3', sku: 'GALE-JKT-BLK-M', quantity: 216, unitCostCents: 3450, currency: 'EUR', decision: 'SKIP', skipReason: null }] },
      ],
    }
    const t = dryRunTiles(d)
    expect(t[1]).toEqual({ label: 'Would draft', value: '1 PO', sub: '48 u · €2,940' })
    expect(t[2]).toEqual({ label: 'Not drafted', value: '2', sub: '1 no opt-in · 1 draft' })
    const lines = dryRunLines(d)
    expect(lines[0]).toMatchObject({ sku: 'XAVIA-HLM-BLK-M', result: 'Would draft', value: '€2,940', supplierSub: 'would be PO · 1 line' })
    expect(lines.map(l => l.result)).toEqual(['Would draft', 'Has a draft', 'No opt-in'])
    expect(lastWords(d, 's1')).toBe('Dry run: would draft 1 PO · 48 u')
    expect(lastWords(d, 's2')).toBe('Dry run: no opt-in')
    expect(lastWords(null, 's1')).toBe('—')
  })
})

const source = (over: Partial<ReorderSource> = {}): ReorderSource => ({
  productId: 'p1', sku: 'GALE-JKT-BLK-L', name: 'GALE Touring Jacket', thumbnailUrl: null, fulfillmentMethod: 'BOTH',
  preferredSupplierId: 's1', supplierName: 'Shenzhen Ridewear Co.', leadTimeDays: 52, moq: null, casePack: 24, isManufactured: false,
  reorderPoint: 120, reorderQuantity: 144, safetyStockUnits: 16, velocity: 1.8, ruleActive: true, urgency: 'LOW', needsReorder: false, ...over,
})

const stored = (over: Partial<StoredRule> = {}): StoredRule => ({
  id: 'rr1', productId: 'p1', minStock: null, reorderPoint: null, reorderQuantity: 144, preferredSupplierId: 's1', isManufactured: false,
  isActive: true, autoTriggerEnabled: true, notes: null, updatedAt: '2026-12-14T09:39:00.000Z', ...over,
})

describe('reorder settings', () => {
  it('a size keeps its product (table rules R14); the family row says one number or the span, one supplier or several', () => {
    const rows = reorderRows([
      source({ parentId: 'fam', parentSku: 'GALE', parentName: 'GALE Jacket', parentThumbnailUrl: 'fam.jpg' }),
      source({ productId: 'p2', sku: 'GALE-L', parentId: 'fam' }),
      source({ productId: 'p3', sku: 'SOLO' }),
    ], new Map())
    expect(REORDER_FAMILY.headOf(rows[0]!)).toEqual({ id: 'fam', sku: 'GALE', name: 'GALE Jacket', thumbnailUrl: 'fam.jpg' })
    expect(REORDER_FAMILY.headOf(rows[2]!)).toBeNull()
    expect([spanWords([24, 24]), spanWords([40, 12, 1200]), spanWords([])]).toEqual(['24', '12–1,200', '—'])
    expect(familySupplier([rows[0]!, rows[1]!])).toBe(rows[0]!.supplierName)
    expect(familySupplier([rows[0]!, { ...rows[1]!, supplierName: 'Casco Lab Srl' }])).toBe('Several suppliers')
  })

  it('override precedence: a number set by hand wins, else auto', () => {
    const [r] = reorderRows([source()], new Map([['p1', stored()]]))
    expect(pointCell(r!)).toEqual({ value: 120, by: 'auto' })
    expect(qtyCell(r!)).toEqual({ value: 144, by: 'by hand' })
    expect(safetyWords(r!)).toBe('≈ 9 d · 16 u')
    const [none] = reorderRows([source({ ruleActive: undefined })], new Map())
    expect(none!.stored).toBeNull()
    expect(none!.autoPo).toBe(true)
    expect(none!.channels).toEqual(['FBA', 'FBM'])
  })

  it('the form saves only what changed; empty = auto', () => {
    const [r] = reorderRows([source()], new Map([['p1', stored()]]))
    const f = reorderForm(r!, { leadTimeDaysOverride: null, moq: 1 })
    expect(f.reorderQuantity).toBe('144')
    expect(f.reorderPoint).toBe('')
    expect(rulePatch(r!, f)).toEqual({})
    expect(rulePatch(r!, { ...f, reorderPoint: '130', reorderQuantity: '' })).toEqual({ reorderPoint: 130, reorderQuantity: null })
    expect(rulePatch(r!, clearOverrides(f))).toEqual({ reorderQuantity: null })
    expect(supplierPatch({ ...f, leadTime: '40', moq: '24' }, { leadTimeDaysOverride: null, moq: 1 })).toEqual({ leadTimeDaysOverride: 40, moq: 24 })
    expect(supplierPatch(f, { leadTimeDaysOverride: null, moq: 1 })).toEqual({})
  })

  it('validation words', () => {
    const f = bulkForm()
    expect(reorderErrors({ ...f, leadTime: '400', moq: '0', reorderPoint: '-1' })).toEqual({
      leadTime: 'Whole days from 0 to 365, or empty.', moq: 'Whole units of 1 or more, or empty.', reorderPoint: 'Whole units of 0 or more, or empty for auto.',
    })
  })

  it('bulk: "Leave as is" changes nothing; each row carries its own token', () => {
    const rows = reorderRows([source(), source({ productId: 'p2', sku: 'GALE-JKT-BLK-M' })], new Map([['p1', stored()]]))
    expect(bulkRows(rows, bulkForm())).toEqual([])
    expect(bulkRows(rows, { ...bulkForm(), autoPo: 'off', supplierId: LEAVE })).toEqual([
      { productId: 'p1', expectedUpdatedAt: '2026-12-14T09:39:00.000Z', autoTriggerEnabled: false },
      { productId: 'p2', expectedUpdatedAt: null, autoTriggerEnabled: false },
    ])
    expect(bulkWords({ saved: [{ productId: 'p2' }], notSaved: [{ productId: 'p1', code: 'STALE_RULE', error: 'x' }] }, id => (id === 'p1' ? 'GALE-JKT-BLK-L' : id)))
      .toEqual({ tone: 'warning', text: '1 SKU saved · 1 not saved: GALE-JKT-BLK-L changed first' })
  })

  it('filters and the 409 words', () => {
    const rows = reorderRows([source(), source({ productId: 'p2', sku: 'XAVIA-GLV-RED-L', isManufactured: true, preferredSupplierId: null })], new Map([['p1', stored()]]))
    expect(filterReorder(rows, { ...NO_REORDER_FILTERS, buyMake: ['make'] }).map(r => r.productId)).toEqual(['p2'])
    expect(filterReorder(rows, { ...NO_REORDER_FILTERS, byHand: ['qty'] }).map(r => r.productId)).toEqual(['p1'])
    expect(filterReorder(rows, { ...NO_REORDER_FILTERS, suppliers: ['none'] }).map(r => r.productId)).toEqual(['p2'])
    expect(staleWords('GALE-JKT-BLK-L', { error: 'Someone changed these reorder settings after you opened them. Here is what is saved now.' }))
      .toBe('GALE-JKT-BLK-L: Someone changed these reorder settings after you opened them. Here is what is saved now. Your changes stay in the form.')
  })
})
