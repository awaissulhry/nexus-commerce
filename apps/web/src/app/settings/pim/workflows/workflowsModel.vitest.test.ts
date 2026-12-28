/** Settings › Catalog set-up › Workflows in their new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { changeCalls, createBody, formOf, moved, newForm, stepFixed, whyHeld, withStep, type StageRow, type WorkflowRow } from './workflowsModel'

const ROW: WorkflowRow = { id: 'w1', code: 'standard', label: 'Standard', description: null }
const stage = (id: string, sortOrder: number, more: Partial<StageRow> = {}): StageRow => ({ id, code: id, label: id.toUpperCase(), sortOrder, slaHours: null, isPublishable: false, isInitial: false, isTerminal: false, ...more })
const STAGES = [stage('end', 2, { isTerminal: true }), stage('mid', 1, { slaHours: 24 }), stage('start', 0, { isInitial: true })]

describe('a new workflow', () => {
  it('begins with four steps; the first line is the beginning, the last one the end', () => {
    const body = createBody({ ...newForm(), label: 'Standard way' })
    expect([body.code, body.stages.map((one) => [one.code, one.isInitial, one.isTerminal, one.isPublishable, one.slaHours])]).toEqual(['standard_way', [['draft', true, false, false, null], ['in_review', false, false, false, 24], ['approved', false, false, true, 12], ['published', false, true, true, null]]])
    expect(createBody({ ...newForm(), label: 'S', ends: false }).stages.some((one) => one.isTerminal)).toBe(false)
  })
  it('says why it waits', () => {
    const f = { ...newForm(), label: 'S' }
    expect([whyHeld(newForm()), whyHeld(f), whyHeld({ ...f, steps: withStep(f) }), whyHeld({ ...f, steps: [f.steps[0], f.steps[0]] }), whyHeld({ ...f, steps: [{ ...f.steps[0], hours: '2x' }] })])
      .toEqual(['Give it a name first.', null, 'Step 4 has no name.', '“Draft” stands there twice.', 'The hours of “Draft” are no number.'])
  })
})
describe('a change', () => {
  const before = formOf(ROW, STAGES)
  it('reads the steps in their way, whatever the order of the answer', () => {
    expect(before.steps.map((one) => one.id)).toEqual(['start', 'mid', 'end'])
    expect(before.ends).toBe(true)
  })
  it('sends only what changed; a new step comes in before the end', () => {
    expect(changeCalls('w1', before, before)).toEqual([])
    const steps = withStep(before).map((one) => (one.id ? one : { ...one, label: 'Photos', hours: '8' }))
    expect(changeCalls('w1', before, { ...before, steps })).toEqual([
      { method: 'POST', path: '/workflows/w1/stages', body: { code: 'photos', label: 'Photos', sortOrder: 2, slaHours: 8, isPublishable: false } },
      { method: 'PATCH', path: '/workflow-stages/end', body: { sortOrder: 3 } },
    ])
  })
  it('takes a step out, renames another, and leaves the first and the last where they are', () => {
    const after = { ...before, label: 'New', steps: before.steps.filter((one) => one.id !== 'mid').map((one) => (one.id === 'start' ? { ...one, label: 'Begin', publish: true } : one)) }
    expect(changeCalls('w1', before, after)).toEqual([
      { method: 'PATCH', path: '/workflows/w1', body: { label: 'New', description: null } }, { method: 'DELETE', path: '/workflow-stages/mid' },
      { method: 'PATCH', path: '/workflow-stages/start', body: { label: 'Begin', isPublishable: true } }, { method: 'PATCH', path: '/workflow-stages/end', body: { sortOrder: 1 } },
    ])
    expect([0, 1, 2].map((i) => stepFixed(before, i, false) !== null)).toEqual([true, false, true])
    expect(moved(before.steps, 0, 1).map((one) => one.id)).toEqual(['mid', 'start', 'end'])
  })
})
