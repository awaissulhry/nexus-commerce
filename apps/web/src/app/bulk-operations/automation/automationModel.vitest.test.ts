import { describe, expect, it } from 'vitest'
import {
  triggerHeld, ruleDeleteQuestion, PRICE_APPROVE_HELD, PRICE_RULE_HELD, approvalBulk, approvalCause, approvalFirstChange, approvalProducts, automationSubtitle, changeWords,
  conditionWords, expiresWords, ruleBulk, runResult, tabOf, thenWords, tookWords, triggerWords, turnOnHeld, type ApprovalRow, type RuleRow,
} from './automationModel'

const rule = (over: Partial<RuleRow> = {}): RuleRow => ({
  id: over.id ?? 'r', name: 'Rule', description: null, trigger: 'bulk_job_completed', conditions: [], actions: [{ type: 'log_only' }],
  enabled: false, dryRun: true, maxExecutionsPerDay: 100, executionCount: 0, lastExecutedAt: null, changes: { prices: false, stock: false }, ...over,
})

const approval = (over: Partial<ApprovalRow> = {}, prices = true): ApprovalRow => ({
  id: over.id ?? 'a', ruleId: 'r', ruleName: 'Round helmets', triggerPayload: { job: { jobName: 'Raise helmets 5 %' } }, status: 'PENDING',
  createdAt: '2026-12-09T10:43:00Z', expiresAt: '2026-12-10T10:43:00Z',
  actionPlan: [{
    type: 'create_bulk_job', resolvedJob: { actionType: prices ? 'PRICING_UPDATE' : 'INVENTORY_UPDATE' }, changes: { prices, stock: !prices },
    preview: { affectedCount: 14, sampleItems: [{ id: 'p', sku: 'S', name: 'n', currentValue: 199.45, newValue: 199.9, status: 'processed' }] },
  }],
  ...over,
})

describe('automation words', () => {
  it('tabs, triggers, conditions and actions in plain words', () => {
    expect(tabOf('approvals')).toBe('approvals')
    expect(tabOf('nope')).toBe('rules')
    expect(triggerWords('schedule_fired')).toBe('A schedule runs')
    expect(conditionWords([])).toBe('Every time')
    expect(conditionWords({ kind: 'and', children: [{ kind: 'leaf', field: 'job.status', op: 'eq', value: 'FAILED' }] })).toBe('Only when status is FAILED')
    expect(conditionWords([{ field: 'a', op: 'gt', value: 1 }, { field: 'b', op: 'exists' }])).toBe('Only when 2 conditions match')
    expect(thenWords([{ type: 'create_bulk_job', actionType: 'PRICING_UPDATE' }, { type: 'notify' }])).toMatch(/^Then: make a bulk job · .+, then notify$/)
    expect(thenWords([])).toBe('Then: nothing yet')
  })

  it('what a rule changes: a pill only for live prices or stock', () => {
    expect(changeWords(rule({ changes: { prices: true, stock: false } }))).toEqual({ words: 'Changes live prices', pill: true })
    expect(changeWords(rule({ changes: { prices: false, stock: true } }))).toEqual({ words: 'Changes live stock', pill: true })
    expect(changeWords(rule({ actions: [{ type: 'pause_schedules_matching', actionType: 'PRICING_UPDATE' }] }))).toEqual({ words: 'Pauses schedules', pill: false })
    expect(changeWords(rule())).toEqual({ words: 'Nothing live', pill: false })
  })

  it('subtitle counts rules, never 0 while loading', () => {
    expect(automationSubtitle(null)).toContain('Loading…')
    expect(automationSubtitle([rule({ enabled: true }), rule()])).toBe('Rules that run bulk changes on their own · 2 rules · 1 on')
  })

  it('a run says its result; a queued change says it waits', () => {
    expect(runResult({ status: 'SUCCESS', errorMessage: null, actionResults: [{ type: 'create_bulk_job', ok: true, output: { waitingForApproval: true, affectedCount: 22, changes: { prices: false, stock: true } } }] }))
      .toMatchObject({ words: 'Waiting for approval', tone: 'warning', text: '22 stock changes wait for approval', waiting: true })
    expect(runResult({ status: 'NO_MATCH', errorMessage: null, actionResults: [] })).toMatchObject({ words: 'No match', text: 'Conditions did not match' })
    expect(runResult({ status: 'DRY_RUN', errorMessage: null, actionResults: [{ ok: true, output: { dryRun: true, wouldPause: 2 } }] })).toMatchObject({ words: 'Dry run', text: 'Would pause 2 schedules' })
    expect(runResult({ status: 'FAILED', errorMessage: null, actionResults: [{ ok: false, error: 'Pick a kind' }] })).toMatchObject({ tone: 'danger', text: 'Pick a kind' })
    expect(tookWords(600)).toBe('0.6 s')
    expect(tookWords(null)).toBe('—')
  })
})

describe('held, never disabled — partial reach in the label', () => {
  const price = rule({ id: 'p', changes: { prices: true, stock: false } })
  const stock = rule({ id: 's', changes: { prices: false, stock: true } })
  it('turning on a price rule needs Price edit; the rest still turn on', () => {
    expect(turnOnHeld(price, false)).toBe(PRICE_RULE_HELD)
    expect(turnOnHeld(price, true)).toBeUndefined()
    expect(turnOnHeld({ ...price, enabled: true }, false)).toBeUndefined()
    expect(ruleBulk([price, stock], false).on).toMatchObject({ label: 'Turn on 1 of 2', ids: ['s'], heldReason: undefined })
    expect(ruleBulk([price], false).on).toMatchObject({ ids: [], heldReason: PRICE_RULE_HELD })
    expect(ruleBulk([price, stock], true).on).toMatchObject({ label: 'Turn on', ids: ['p', 's'] })
    expect(ruleBulk([price], true).off.heldReason).toBe('This rule is off already')
  })

  it('approving price changes needs Price edit; stock changes still approve', () => {
    const p = approval({ id: 'p' }, true)
    const st = approval({ id: 's' }, false)
    expect(approvalBulk([p, st], false)).toMatchObject({ label: 'Approve 1 of 2', ids: ['s'], heldReason: undefined })
    expect(approvalBulk([p], false)).toMatchObject({ ids: [], heldReason: PRICE_APPROVE_HELD })
    expect(approvalBulk([p, st], true)).toMatchObject({ label: 'Approve', ids: ['p', 's'] })
  })
})

describe('an approval row', () => {
  it('products, the first now → new, what started it, when it expires', () => {
    const a = approval()
    expect(approvalProducts(a)).toBe(14)
    expect(approvalFirstChange(a)).toEqual({ from: '199.45', to: '199.9' })
    expect(approvalCause(a)).toBe('The bulk job “Raise helmets 5 %” finished')
    expect(approvalCause({ triggerPayload: { schedule: { name: 'End of winter' } } })).toBe('The schedule “End of winter” ran')
    const now = new Date('2026-12-10T08:00:00Z').getTime()
    expect(expiresWords(a.expiresAt, now)).toEqual({ words: 'Expires in 3 h', soon: true })
    expect(expiresWords(a.expiresAt, new Date('2026-12-09T11:00:00Z').getTime()).soon).toBe(false)
    expect(approvalProducts({ actionPlan: [{ type: 'notify' }] })).toBeNull()
  })
})

describe('the delete question', () => {
  it('says what goes, in the right number, with an honest lossy reversal and a tick', () => {
    const one = ruleDeleteQuestion([{ name: 'A' }])
    expect(one).toMatchObject({ title: 'Delete “A”?', confirmLabel: 'Delete', reversal: { fidelity: 'lossy' } })
    expect(one.consequences[1]).toMatch(/^Its runs/)
    const two = ruleDeleteQuestion([{ name: 'A' }, { name: 'B' }])
    expect(two).toMatchObject({ title: 'Delete 2 rules?', confirmLabel: 'Delete 2', acknowledge: 'I understand their runs are removed with them' })
    expect(two.consequences[1]).toMatch(/^Their runs/)
  })
})

describe('a rule whose dry run is off', () => {
  it('🔴 is not called live while its level is not Auto: the engine only writes down then', async () => {
    const { NOT_LIVE, onlyWrites } = await import('./automationModel')
    expect(['OBSERVE', 'PROPOSE', 'AUTO', undefined].map((autonomyLevel) => onlyWrites({ dryRun: false, autonomyLevel }))).toEqual([true, true, false, false])
    expect(onlyWrites({ dryRun: true, autonomyLevel: 'PROPOSE' })).toBe(false)
    const { readFileSync } = await import('node:fs')
    // The one that decides, and the gate that the sentence names.
    const api = (path: string) => readFileSync(new URL(`../../../../../api/src/services/${path}`, import.meta.url), 'utf8')
    expect(api('automation-rule.service.ts')).toMatch(/const dryRun = !levelActs\(level\)/)
    expect(NOT_LIVE).toMatch(/after 14 days and 10 runs/)
  })
})

describe('a rule from before Nexus could count failed jobs', () => {
  it('🔴 cannot be switched on in the list, alone or among others, and says why; the start itself works now', () => {
    expect(triggerHeld('bulk_job_failed_burst')).toBe('It never ran: Nexus could not count failed jobs then. Open it, choose this start again and switch it on.')
    for (const t of ['bulk_job_completed', 'bulk_jobs_failing', 'schedule_fired', 'bulk_cron_tick']) expect(triggerHeld(t)).toBeNull()
    expect(triggerWords('bulk_jobs_failing')).toBe('Many bulk jobs fail')
    const old = { id: 'old', enabled: false, trigger: 'bulk_job_failed_burst', changes: { prices: false, stock: false } } as RuleRow, other = { ...old, id: 'new', trigger: 'bulk_jobs_failing' }
    expect(turnOnHeld(old, true)).toMatch(/^It never ran/)
    expect(ruleBulk([old, other], true).on).toMatchObject({ ids: ['new'], label: 'Turn on 1 of 2' })
    expect(ruleBulk([old], true).on).toMatchObject({ ids: [], heldReason: expect.stringMatching(/^It never ran/) })
  })
})
