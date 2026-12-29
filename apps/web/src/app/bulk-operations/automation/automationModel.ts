/**
 * Bulk operations › Automation (AUTO-1; boards Automation-rules, Automation-approvals) — the page's words and rules,
 * pure: what a rule's trigger, conditions and actions say, what it changes live, which bulk actions can run on the
 * ticked rules and approvals (partial reach in the label, held with the reason), what a run's result says.
 */
import { durationWords, runType, type StatusWords } from '../history/historyModel'

export type AutomationTab = 'rules' | 'listings' | 'runs' | 'approvals'
export const tabOf = (param: string | null): AutomationTab => (param === 'runs' || param === 'approvals' || param === 'listings' ? param : 'rules')

export const PRICE_RIGHT = 'products.price.edit'
export const PRICE_RULE_HELD = "You need 'Price edit' to turn on a price rule."
export const PRICE_APPROVE_HELD = "You need 'Price edit' to approve price changes."

// ── Rules ──────────────────────────────────────────────────────────────────────────────

export interface LiveChanges { prices: boolean; stock: boolean }

export interface RuleRow {
  id: string
  name: string
  description: string | null
  trigger: string
  conditions: unknown
  actions: unknown
  enabled: boolean
  dryRun: boolean
  /** OFF · OBSERVE · PROPOSE · AUTO. Only AUTO acts, whatever `dryRun` says. */
  autonomyLevel?: string
  maxExecutionsPerDay: number | null
  executionCount: number
  lastExecutedAt: string | null
  lastEvaluatedAt?: string | null
  changes: LiveChanges
}

const TRIGGER_WORDS: Record<string, string> = {
  bulk_job_completed: 'A bulk job finishes',
  bulk_jobs_failing: 'Many bulk jobs fail',
  bulk_job_failed_burst: 'Many bulk jobs fail',
  schedule_fired: 'A schedule runs',
  bulk_cron_tick: 'Every 15 minutes',
}
export const triggerWords = (trigger: string) => TRIGGER_WORDS[trigger] ?? trigger
/**
 * A rule from before 28 December 2026, when Nexus could not count failed jobs. It never ran and does not begin to by itself: its start
 * keeps its old name, which nothing fires, until a person chooses the start again (api bulk-ops-actions.ts OLD_BURST_TRIGGER).
 */
export const OLD_TRIGGER = 'bulk_job_failed_burst'
export const TRIGGER_FROM_BEFORE = 'It never ran: Nexus could not count failed jobs then. Open it, choose this start again and switch it on.'
export const triggerHeld = (trigger: string): string | null => (trigger === OLD_TRIGGER ? TRIGGER_FROM_BEFORE : null)

const OP_WORDS: Record<string, string> = {
  eq: 'is', ne: 'is not', lt: 'below', lte: 'at most', gt: 'above', gte: 'at least', contains: 'has', exists: 'is set',
}

interface Leaf { field: string; op: string; value?: unknown }
function leaves(node: unknown): Leaf[] {
  if (Array.isArray(node)) return node.flatMap(leaves)
  if (!node || typeof node !== 'object') return []
  const n = node as Record<string, unknown>
  if (n.kind === 'and' || n.kind === 'or') return leaves(n.children)
  if (n.kind === 'not') return leaves(n.child)
  if (typeof n.field === 'string' && typeof n.op === 'string') return [{ field: n.field, op: n.op, value: n.value }]
  return []
}

/** The rule's conditions in words: "Every time", one condition spelled out, or how many must match. */
export function conditionWords(conditions: unknown): string {
  const all = leaves(conditions)
  if (all.length === 0) return 'Every time'
  if (all.length === 1) {
    const c = all[0]
    const field = c.field.split('.').pop() ?? c.field
    return c.op === 'exists' ? `Only when ${field} is set` : `Only when ${field} ${OP_WORDS[c.op] ?? c.op} ${String(c.value ?? '')}`.trim()
  }
  return `Only when ${all.length} conditions match`
}

type Action = Record<string, unknown>
const actionsOf = (actions: unknown): Action[] => (Array.isArray(actions) ? actions.filter((a): a is Action => !!a && typeof a === 'object') : [])

/** One action in words, as the board's "Then: …" line. */
export function actionWords(a: Action): string {
  switch (a.type) {
    case 'apply_bulk_template': return 'run a saved template'
    case 'create_bulk_job': return `make a bulk job · ${typeof a.actionType === 'string' ? runType(a.actionType).toLowerCase() : 'kind not set'}`
    case 'pause_schedules_matching':
      return a.actionType ? `pause schedules of kind ${runType(String(a.actionType))}` : a.confirmAll === true ? 'pause every schedule' : 'pause schedules'
    case 'notify': return 'notify'
    case 'log_only': return 'log only'
    default: return String(a.type ?? 'unknown action')
  }
}

export function thenWords(actions: unknown): string {
  const list = actionsOf(actions)
  if (list.length === 0) return 'Then: nothing yet'
  return `Then: ${list.map(actionWords).join(', then ')}`
}

/** What the rule changes, for the "What it changes" column: a warning pill for live prices or stock, words otherwise. */
export function changeWords(rule: Pick<RuleRow, 'changes' | 'actions'>): { words: string; pill: boolean } {
  if (rule.changes.prices && rule.changes.stock) return { words: 'Changes live prices and stock', pill: true }
  if (rule.changes.prices) return { words: 'Changes live prices', pill: true }
  if (rule.changes.stock) return { words: 'Changes live stock', pill: true }
  const list = actionsOf(rule.actions)
  if (list.some((a) => a.type === 'pause_schedules_matching')) return { words: 'Pauses schedules', pill: false }
  if (list.some((a) => a.type === 'create_bulk_job' || a.type === 'apply_bulk_template')) return { words: 'Makes bulk jobs', pill: false }
  return { words: 'Nothing live', pill: false }
}

export const capWords = (cap: number | null) => (cap == null ? 'No cap' : cap.toLocaleString('en-GB'))

/**
 * Dry run is off, and the rule still changes nothing: only the level Auto acts, and that level has a gate of its own (api
 * automation-levels.ts). The same words as in Replenishment › Rules.
 */
export const NOT_LIVE = 'Its dry run is off, but its level is not Auto yet, so it only writes down what it would do. Ask Claude to turn it up: Nexus allows it after 14 days and 10 runs.'
export const onlyWrites = (rule: { dryRun: boolean; autonomyLevel?: string }): boolean => !rule.dryRun && !!rule.autonomyLevel && rule.autonomyLevel !== 'AUTO'

/** A price rule that is off cannot be turned on without the price right; one from before cannot until it is opened. */
export const turnOnHeld = (rule: Pick<RuleRow, 'enabled' | 'changes'> & { trigger?: string }, canPrice: boolean) =>
  rule.enabled ? undefined : (rule.trigger && triggerHeld(rule.trigger)) || (rule.changes.prices && !canPrice ? PRICE_RULE_HELD : undefined)

export interface BulkStep { label: string; ids: string[]; heldReason?: string }

/** The rules bar: Turn on (left out: price rules without the right), Turn off. Partial reach in the label. */
export function ruleBulk(ticked: readonly RuleRow[], canPrice: boolean): { on: BulkStep; off: BulkStep } {
  const off = ticked.filter((r) => !r.enabled)
  const canOn = off.filter((r) => !turnOnHeld(r, canPrice))
  const on: BulkStep = {
    label: canOn.length > 0 && canOn.length < ticked.length ? `Turn on ${canOn.length} of ${ticked.length}` : 'Turn on',
    ids: canOn.map((r) => r.id),
    heldReason: off.length === 0
      ? (ticked.length === 1 ? 'This rule is on already' : 'These rules are on already')
      : canOn.length === 0 ? turnOnHeld(off[0], canPrice) : undefined,
  }
  const onNow = ticked.filter((r) => r.enabled)
  const offStep: BulkStep = {
    label: onNow.length > 0 && onNow.length < ticked.length ? `Turn off ${onNow.length} of ${ticked.length}` : 'Turn off',
    ids: onNow.map((r) => r.id),
    heldReason: onNow.length === 0 ? (ticked.length === 1 ? 'This rule is off already' : 'These rules are off already') : undefined,
  }
  return { on, off: offStep }
}

export const ruleCountWords = (n: number) => (n === 1 ? 'rule' : 'rules')

/**
 * The delete question. A deleted rule can be made again with New rule, but its runs do not come back: a lossy reversal,
 * so the DS confirm asks for a tick as well as the click (registry.ts `frictionFor` / `requiresAcknowledgement`).
 */
export function ruleDeleteQuestion(rows: readonly Pick<RuleRow, 'name'>[]): {
  title: string; consequences: string[]; confirmLabel: string; reversal: { verb: string; fidelity: 'lossy' }; acknowledge: string
} {
  const n = rows.length
  return {
    title: n === 1 ? `Delete “${rows[0].name}”?` : `Delete ${n} rules?`,
    consequences: [
      n === 1 ? 'The rule stops and is removed' : `The ${n} rules stop and are removed`,
      n === 1 ? 'Its runs leave the Runs list; bulk jobs it made stay in History › Runs' : 'Their runs leave the Runs list; bulk jobs they made stay in History › Runs',
      n === 1 ? 'Changes it queued for approval stay in Waiting for approval' : 'Changes they queued for approval stay in Waiting for approval',
    ],
    confirmLabel: n === 1 ? 'Delete' : `Delete ${n}`,
    reversal: { verb: 'Make the rule again with New rule', fidelity: 'lossy' },
    acknowledge: n === 1 ? 'I understand its runs are removed with it' : 'I understand their runs are removed with them',
  }
}

export function resultWords(verb: string, done: number, failed: number, noun = 'rule'): StatusWords {
  const plural = (k: number) => `${k} ${noun}${k === 1 ? '' : 's'}`
  if (failed === 0) return { words: `${verb} ${plural(done)}`, tone: 'success' }
  if (done === 0) return { words: `Could not change ${plural(failed)}`, tone: 'danger' }
  return { words: `${verb} ${plural(done)} · ${failed} could not be changed`, tone: 'warning' }
}

/** The head stands over both tabs with rules (Rules, Listing rules), so it counts both. */
export function automationSubtitle(rules: ReadonlyArray<Pick<RuleRow, 'enabled'>> | null): string {
  const base = 'Rules that run bulk changes on their own'
  if (!rules) return `${base} · Loading…`
  const on = rules.filter((r) => r.enabled).length
  return `${base} · ${rules.length.toLocaleString('en-GB')} ${ruleCountWords(rules.length)} · ${on.toLocaleString('en-GB')} on`
}

export const RULES_NOTE = 'A rule runs saved templates, makes bulk jobs, pauses schedules, notifies or only logs. Price and stock changes wait for approval before they run. A rule in dry run only records what it would do. Runs past the daily cap are skipped. A deleted rule takes its runs off this page.'

// ── Runs ───────────────────────────────────────────────────────────────────────────────

export interface RunRow {
  id: string
  ruleId: string
  ruleName: string
  status: string
  dryRun: boolean
  actionResults: unknown
  errorMessage: string | null
  startedAt: string
  durationMs: number | null
}

export type RunChip = 'all' | 'SUCCESS' | 'FAILED' | 'DRY_RUN' | 'NO_MATCH'
export const RUN_CHIPS: ReadonlyArray<{ key: RunChip; label: string }> = [
  { key: 'all', label: 'All' }, { key: 'SUCCESS', label: 'Done' }, { key: 'FAILED', label: 'Failed' }, { key: 'DRY_RUN', label: 'Dry run' }, { key: 'NO_MATCH', label: 'No match' },
]

interface ActionResult { type?: string; ok?: boolean; error?: string; output?: Record<string, unknown> }
const resultsOf = (x: unknown): ActionResult[] => (Array.isArray(x) ? (x as ActionResult[]) : [])

/** One action's outcome in words. */
function outcomeWords(r: ActionResult): string {
  if (r.ok === false) return r.error ?? 'Failed'
  const o = r.output ?? {}
  const n = typeof o.affectedCount === 'number' ? o.affectedCount : null
  const changes = o.changes as LiveChanges | undefined
  const what = changes?.prices ? 'price' : changes?.stock ? 'stock' : ''
  if (o.waitingForApproval) return `${n ?? 'Some'} ${what ? `${what} ` : ''}change${n === 1 ? '' : 's'} wait for approval`
  if (o.nothingToChange) return 'Nothing to change'
  if (o.dryRun) {
    if (typeof o.wouldPause === 'number') return `Would pause ${o.wouldPause} schedule${o.wouldPause === 1 ? '' : 's'}`
    if (o.wouldWaitForApproval) return 'Would queue a change for approval'
    return 'Would make a bulk job'
  }
  if (typeof o.jobId === 'string') return 'Started a bulk job'
  if (typeof o.paused === 'number') return `Paused ${o.paused} schedule${o.paused === 1 ? '' : 's'}`
  if (r.type === 'notify') return 'Notified'
  if (r.type === 'log_only') return 'Written to the run log'
  return 'Done'
}

/** A run's result (pill) and what happened (text), with a pointer to the approvals when one waits. */
export function runResult(run: Pick<RunRow, 'status' | 'actionResults' | 'errorMessage'>): StatusWords & { text: string; waiting: boolean } {
  const results = resultsOf(run.actionResults)
  const waiting = results.some((r) => r.ok !== false && r.output?.waitingForApproval)
  const text = results.length > 0 ? results.map(outcomeWords).join(' · ') : run.status === 'NO_MATCH' ? 'Conditions did not match' : run.status === 'CAP_EXCEEDED' ? 'Skipped: over the daily cap' : run.errorMessage ?? '—'
  if (waiting) return { words: 'Waiting for approval', tone: 'warning', text, waiting }
  const by: Record<string, StatusWords> = {
    SUCCESS: { words: 'Done', tone: 'success' }, PARTIAL: { words: 'Partly done', tone: 'warning' }, FAILED: { words: 'Failed', tone: 'danger' },
    DRY_RUN: { words: 'Dry run', tone: 'info' }, NO_MATCH: { words: 'No match', tone: 'neutral' }, CAP_EXCEEDED: { words: 'Over the daily cap', tone: 'neutral' },
    YIELDED: { words: 'Another rule went first', tone: 'neutral' },
  }
  return { ...(by[run.status] ?? { words: run.status, tone: 'neutral' }), text, waiting }
}

/** The Runs note before its link to History › Runs. */
export const RUNS_NOTE_LEAD = 'Every time a rule is checked. A bulk job a rule makes shows in'

// ── Waiting for approval ───────────────────────────────────────────────────────────────

export interface SampleItem { id: string; sku: string | null; name: string | null; currentValue: unknown; newValue: unknown; status?: string; reason?: string }
export interface ApprovalStep {
  type?: string
  resolvedJob?: { actionType: string; jobName?: string; channel?: string; filters?: Record<string, unknown> | null; targetProductIds?: string[]; actionPayload?: Record<string, unknown> }
  changes?: LiveChanges
  preview?: { affectedCount: number; sampleItems: SampleItem[] }
}
export interface ApprovalRow {
  id: string
  ruleId: string
  ruleName: string
  triggerPayload: unknown
  actionPlan: ApprovalStep[] | unknown
  status: string
  createdAt: string
  expiresAt: string
}

export const stepsOf = (a: Pick<ApprovalRow, 'actionPlan'>): ApprovalStep[] => (Array.isArray(a.actionPlan) ? (a.actionPlan as ApprovalStep[]) : [])

export function approvalChanges(a: Pick<ApprovalRow, 'actionPlan'>): LiveChanges {
  const out = { prices: false, stock: false }
  for (const s of stepsOf(a)) { out.prices ||= !!s.changes?.prices; out.stock ||= !!s.changes?.stock }
  return out
}
export const changesPill = (c: LiveChanges) =>
  c.prices && c.stock ? 'Changes live prices and stock' : c.prices ? 'Changes live prices' : c.stock ? 'Changes live stock' : 'Changes nothing live'

/** "Price update · Raise 5 %" — the queued job's kind and, when it reads plainly, its value. */
export function approvalWhat(a: Pick<ApprovalRow, 'actionPlan'>): string {
  const steps = stepsOf(a)
  if (steps.length === 0) return 'No change recorded'
  return steps.map((s) => (s.resolvedJob ? runType(s.resolvedJob.actionType) : actionWords(s as Action))).join(' · ')
}

/** How many products the queue-time preview reached (null when the row has no preview). */
export function approvalProducts(a: Pick<ApprovalRow, 'actionPlan'>): number | null {
  const counts = stepsOf(a).map((s) => s.preview?.affectedCount).filter((n): n is number => typeof n === 'number')
  return counts.length ? counts.reduce((x, y) => x + y, 0) : null
}

export function valueText(v: unknown): string {
  if (v == null || v === '') return '—'
  if (typeof v === 'number') return v.toLocaleString('en-GB', { maximumFractionDigits: 2 })
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** The first product's now → new from the queue-time preview, for the list's "Now → New" column. */
export function approvalFirstChange(a: Pick<ApprovalRow, 'actionPlan'>): { from: string; to: string } | null {
  for (const s of stepsOf(a)) {
    const first = s.preview?.sampleItems?.find((i) => i.status !== 'skipped')
    if (first) return { from: valueText(first.currentValue), to: valueText(first.newValue) }
  }
  return null
}

/** "From the run that a bulk job finishing started" — what woke the rule, from the trigger payload. */
export function approvalCause(a: Pick<ApprovalRow, 'triggerPayload'>): string {
  const t = (a.triggerPayload ?? {}) as Record<string, unknown>
  const trigger = typeof t.trigger === 'string' ? t.trigger : null
  const job = (t.bulk ?? t.job) as Record<string, unknown> | undefined
  const schedule = t.schedule as Record<string, unknown> | undefined
  if (job && typeof job.jobName === 'string') return `The bulk job “${job.jobName}” finished`
  if (schedule && typeof schedule.name === 'string') return `The schedule “${schedule.name}” ran`
  if (typeof t.tickAt === 'string') return 'The 15-minute check ran'
  return trigger ? triggerWords(trigger) : 'The rule ran'
}

const HOUR = 3_600_000
export function expiresWords(expiresAt: string, now = Date.now()): { words: string; soon: boolean } {
  const left = new Date(expiresAt).getTime() - now
  if (left <= 0) return { words: 'Expired', soon: true }
  if (left < 6 * HOUR) {
    const h = Math.max(1, Math.round(left / HOUR))
    return { words: `Expires in ${h} h`, soon: true }
  }
  return { words: `Expires in ${Math.round(left / HOUR)} h`, soon: false }
}

/** The approvals bar: Approve leaves out price changes when the person lacks the right ("Approve 1 of 2"). */
export function approvalBulk(ticked: readonly ApprovalRow[], canPrice: boolean): BulkStep {
  const ok = ticked.filter((a) => canPrice || !approvalChanges(a).prices)
  const lacking = ticked.length - ok.length
  return {
    label: ok.length > 0 && ok.length < ticked.length ? `Approve ${ok.length} of ${ticked.length}` : 'Approve',
    ids: ok.map((a) => a.id),
    heldReason: ok.length === 0 && lacking > 0
      ? `${PRICE_APPROVE_HELD}${lacking < ticked.length ? ` Untick the ${lacking} price change${lacking === 1 ? '' : 's'} to approve the rest.` : ''}`
      : undefined,
  }
}

export const approvalCountWords = (n: number) => (n === 1 ? 'change' : 'changes')

export const REJECT_CONSEQUENCES = [
  'Nothing is changed on the products',
  'The rules stay on; their next runs can queue new changes',
  'Who rejected it, and why, is kept with the change',
]

/** The approvals note, before and after its link to History › Runs. */
export const APPROVALS_NOTE_LEAD = 'Approve starts the bulk job at once; it then shows in'
export const APPROVALS_NOTE_REST = 'Values are worked out again when the job runs. Reject drops the change: nothing is changed. A change nobody approves within 24 hours expires. Approving price changes needs \'Price edit\'. Amazon FBA stock is never changed from here.'

/** How long a rule check took: "0.6 s" under 10 s, whole seconds above (History's words). */
export function tookWords(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 10_000) return `${(ms / 1000).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`
  return durationWords(ms)
}
