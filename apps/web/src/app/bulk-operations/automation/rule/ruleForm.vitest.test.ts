import { describe, expect, it } from 'vitest'
import {
  NEW_RULE_FORM,
  TRIGGERS,
  approvalBanner,
  changedFields,
  conditionsOf,
  draftOf,
  editorSubtitle,
  fieldsOf,
  formFromRule,
  leaveQuestion,
  newStep,
  ruleBody,
  saveHeld,
  stepAsks,
  type RuleForm,
  type StoredRule,
  type TemplateRow,
} from './ruleForm'

const templates: TemplateRow[] = [{ id: 'tpl-round', name: 'Round prices', actionType: 'PRICING_UPDATE', parameters: [{ name: 'to', label: 'Round to', type: 'select', required: true }] }]
const stored = (over: Partial<StoredRule> = {}): StoredRule => ({
  id: 'r1', name: 'Helmets', description: null, trigger: 'bulk_job_completed', enabled: true, dryRun: false, maxExecutionsPerDay: 20,
  conditions: { kind: 'and', children: [{ kind: 'leaf', field: 'job.actionType', op: 'eq', value: 'PRICING_UPDATE' }, { kind: 'leaf', field: 'job.failureRate', op: 'gt', value: 0.2 }] },
  actions: [{ type: 'apply_bulk_template', templateId: 'tpl-round', params: { to: '90' }, filters: { productType: 'Helmet', status: 'ACTIVE' }, jobName: 'kept' }],
  ...over,
})
const ok = { canPrice: true, conditionHeld: null, templates }

describe('reading a stored rule and writing it back', () => {
  it('🔴 a round trip keeps everything: conditions (failure rate as %), template step, filters the page does not edit, extra fields', () => {
    const form = formFromRule(stored(), templates)
    expect(form.ifMode).toBe('only')
    expect(form.draft.rows.map((r) => [r.field, r.operator, r.value])).toEqual([['job.actionType', 'eq', 'PRICING_UPDATE'], ['job.failureRate', 'gt', '20']])
    expect(form.steps[0]).toMatchObject({ type: 'apply_bulk_template', templateId: 'tpl-round', productType: 'Helmet' })
    const body = ruleBody(form, templates)
    expect(body.conditions).toEqual(stored().conditions)
    expect(body.actions).toEqual(stored().actions)
    expect(changedFields(form, form, templates)).toEqual([])
  })

  it('a tree the page cannot draw (NOT, exists) is kept as it is', () => {
    const tree = { kind: 'not', child: { kind: 'leaf', field: 'job.status', op: 'eq', value: 'FAILED' } }
    const form = formFromRule(stored({ conditions: tree }), templates)
    expect(form.keptConditions).toEqual(tree)
    expect(ruleBody(form, templates).conditions).toEqual(tree)
    expect(draftOf([{ field: 'job.status', op: 'exists' }], 'bulk_job_completed')).toBeNull()
  })

  it('a kind of job the page does not edit is kept as saved', () => {
    const action = { type: 'create_bulk_job', actionType: 'MARKETPLACE_OVERRIDE_UPDATE', actionPayload: { priceOverride: 16 }, targetProductIds: ['p1'], channel: 'AMAZON' }
    const form = formFromRule(stored({ actions: [action] }), templates)
    expect(form.steps[0]).toMatchObject({ jobKind: null, keptKind: 'MARKETPLACE_OVERRIDE_UPDATE' })
    expect(ruleBody(form, templates).actions[0]).toEqual({ ...action, filters: {} })
  })

  it('"Every time" saves no conditions', () => {
    expect(conditionsOf({ ...formFromRule(stored(), templates), ifMode: 'every' })).toEqual([])
  })
})

describe('Wait for approval', () => {
  it('🔴 on (default): no flag is written; off: every price or stock step says requireApproval false, other steps stay clean', () => {
    const form: RuleForm = { ...NEW_RULE_FORM, name: 'x', steps: [{ ...newStep('create_bulk_job'), value: '5', productType: 'Helmet' }, newStep('log_only')] }
    expect(ruleBody(form, templates).actions[0]).not.toHaveProperty('requireApproval')
    const off = ruleBody({ ...form, approval: false }, templates).actions
    expect(off[0]).toMatchObject({ actionType: 'PRICING_UPDATE', actionPayload: { adjustmentType: 'PERCENT', value: 5 }, filters: { productType: 'Helmet' }, requireApproval: false })
    expect(off[1]).toEqual({ type: 'log_only' })
  })

  it('a stored rule with a step marked off reads as off', () => {
    const form = formFromRule(stored({ actions: [{ ...(stored().actions as object[])[0], requireApproval: false }] }), templates)
    expect(form.approval).toBe(false)
    expect(approvalBanner(false, { prices: true, stock: false })).toMatchObject({ tone: 'warning', title: 'Price changes will run without a person' })
  })
})

describe('a price a rule sets', () => {
  const step = (over: object) => ({ ...newStep('create_bulk_job'), productType: 'Helmet', how: 'ABSOLUTE', ...over })
  const held = (over: object) => saveHeld({ ...NEW_RULE_FORM, name: 'Rule', steps: [step(over)] }, ok)
  const sent = (over: object) => (ruleBody({ ...NEW_RULE_FORM, name: 'Rule', steps: [step(over)] }, templates).actions[0] as { actionPayload: { value: number } }).actionPayload.value
  it('🔴 "Set to € 1.200" is asked, never a price of 1.20', () => {
    expect(held({ value: '1.200' })).toBe('Action 1: 1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect(held({ how: 'DELTA', value: '-1.200' })).toBe('Action 1: -1.200 can be -1200 or -1,2. Type -1200 or -1,2.')
    expect(held({ value: 'ten' })).toBe('Action 1: enter a number')
    expect([stepAsks(step({ value: '1.200' })), stepAsks(step({ value: '1200' })), stepAsks(step({ how: 'PERCENT', value: '1.200' }))]).toEqual(['1.200 can be 1200 or 1,2. Type 1200 or 1,2.', undefined, undefined])
    expect([held({ value: '1.234,50' }), sent({ value: '1.234,50' }), sent({ how: 'DELTA', value: '-2,50' })]).toEqual([null, 1234.5, -2.5])
    expect(sent({ how: 'PERCENT', value: '1.250' })).toBe(1.25)
    expect(sent({ jobKind: 'INVENTORY_UPDATE', value: '1.200' })).toBe(1200)
  })
  it('🔴 the number of a template too: "2,50" of a flat markup went out as 2', () => {
    const markup: TemplateRow = { id: 'tpl-markup', name: 'Flat markup', actionType: 'PRICING_UPDATE', actionPayload: { adjustmentType: 'DELTA', value: '${delta}' }, parameters: [{ name: 'delta', label: 'Amount to add', type: 'number', required: true }] }
    const form = (delta: string): RuleForm => ({ ...NEW_RULE_FORM, name: 'Rule', steps: [{ ...newStep('apply_bulk_template'), templateId: 'tpl-markup', params: { delta } }] })
    expect(ruleBody(form('2,50'), [markup]).actions[0]).toMatchObject({ params: { delta: '2.5' } })
    expect(saveHeld(form('1.200'), { ...ok, templates: [markup] })).toBe('Action 1: Amount to add: 1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
  })
})

describe('Save is held with the first thing to fix', () => {
  const base: RuleForm = { ...NEW_RULE_FORM, name: 'Rule' }
  it('names, unfinished conditions, steps, cap and the price right, in that order', () => {
    expect(saveHeld({ ...base, name: ' ' }, ok)).toBe('Give the rule a name')
    expect(saveHeld({ ...base, ifMode: 'only' }, { ...ok, conditionHeld: 'Condition 1: pick what to check' })).toBe('Condition 1: pick what to check')
    expect(saveHeld({ ...base, steps: [newStep('apply_bulk_template')] }, ok)).toBe('Action 1: pick a template')
    expect(saveHeld({ ...base, steps: [{ ...newStep('apply_bulk_template'), templateId: 'tpl-round' }] }, ok)).toBe('Action 1: fill in Round to')
    expect(saveHeld({ ...base, steps: [{ ...newStep('create_bulk_job'), value: '5' }] }, ok)).toBe('Action 1: say which products (a product type or a brand)')
    expect(saveHeld({ ...base, cap: 0 }, ok)).toBe('The daily cap is a whole number of 1 or more')
    const price = { ...base, steps: [{ ...newStep('create_bulk_job'), value: '5', brand: 'X' }] }
    expect(saveHeld(price, { ...ok, canPrice: false })).toBe("You need 'Price edit' to save a rule that changes prices.")
    expect(saveHeld(price, ok)).toBeNull()
  })
})

describe('the subtitle', () => {
  it('says what it changes, how it runs and when it was saved', () => {
    const form = formFromRule(stored(), templates)
    expect(editorSubtitle(form, { prices: true, stock: false }, false, '2 days ago')).toBe('Changes live prices · price changes wait for approval · last saved 2 days ago')
    expect(editorSubtitle({ ...NEW_RULE_FORM }, { prices: false, stock: false }, true, null)).toBe('dry run only · not saved yet')
  })

  it('a link asks before it drops unsaved changes', () => {
    expect(leaveQuestion(1)).toEqual({ level: 'confirm', title: 'Leave without saving?', consequences: ['Your 1 unsaved change will be lost'], confirmLabel: 'Leave without saving' })
    expect(leaveQuestion(3).consequences).toEqual(['Your 3 unsaved changes will be lost'])
  })
})

describe('many bulk jobs fail', () => {
  const stored = { id: 'r', name: 'Stop the plans', description: null, trigger: 'bulk_job_failed_burst', conditions: [], actions: [{ type: 'pause_schedules_matching', confirmAll: true }], enabled: true, dryRun: false, maxExecutionsPerDay: 10 } as unknown as Parameters<typeof formFromRule>[0]
  it('🔴 a rule from before opens switched off, with no start chosen, and keeps its old name until a person chooses', () => {
    const form = formFromRule(stored, [])
    expect([form.trigger, form.enabled]).toEqual(['bulk_job_failed_burst', false])
    expect(TRIGGERS.map((t) => t.id)).toEqual(['bulk_job_completed', 'bulk_jobs_failing', 'schedule_fired', 'bulk_cron_tick'])
    expect(changedFields(form, { ...form, trigger: 'bulk_jobs_failing' }, [])).toEqual(['trigger'])
  })
  it('the start says the number that the server counts to', async () => {
    const { readFileSync } = await import('node:fs')
    const server = readFileSync(new URL('../../../../../../api/src/services/automation/bulk-ops-triggers.ts', import.meta.url), 'utf8')
    expect(server).toMatch(/FAILING_JOBS = 5\n/)
    expect(TRIGGERS.find((t) => t.id === 'bulk_jobs_failing')!.desc).toMatch(/5 or more/)
    // The names of the conditions are the ones of the context.
    for (const field of fieldsOf('bulk_jobs_failing')) expect(server).toMatch(new RegExp(`jobs: \\{[^]*?\\b${field.id.split('.')[1]}\\b`))
  })
})
