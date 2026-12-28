/**
 * Bulk operations › Automation › the rule editor's rules (AUTO-2, board Automation-editor), pure: the rule as a form, read
 * from and written back to the API's shape (`AutomationRule`: trigger, conditions, actions, enabled, dryRun,
 * maxExecutionsPerDay), what changed, why Save is held, and the words of the page.
 *
 * Nothing stored is lost: a condition tree the page cannot draw (nested, NOT, `exists`) is kept as it is and shown in words;
 * an action keeps every field the page does not edit (`raw`), and a kind of job the page does not edit is kept as saved.
 */
import { matrixNumberText } from '@/design-system/grid/renderers/matrixCells'
import type { RuleDraft, RuleField, RuleOperator, RuleRow } from '@/design-system/patterns/RuleBuilder'
import { amountError, typedWhole } from '@/lib/typed-money'
import { OLD_TRIGGER } from '../automationModel'

// ── When ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** `bulk_job_failed_burst`: only on a rule from before; it stands in no list, so a person chooses again. */
export type Trigger = 'bulk_job_completed' | 'bulk_jobs_failing' | 'bulk_job_failed_burst' | 'schedule_fired' | 'bulk_cron_tick'
export const TRIGGERS: ReadonlyArray<{ id: Trigger; title: string; desc: string; words: string }> = [
  { id: 'bulk_job_completed', title: 'A bulk job finishes', desc: 'After any bulk job ends: done, partly done, failed or cancelled', words: 'a bulk job finishes' },
  { id: 'bulk_jobs_failing', title: 'Many bulk jobs fail', desc: 'When 5 or more bulk jobs failed in the last hour. At most once an hour', words: 'many bulk jobs fail' },
  { id: 'schedule_fired', title: 'A schedule runs', desc: 'After a scheduled bulk action starts its job', words: 'a schedule runs' },
  { id: 'bulk_cron_tick', title: 'Every 15 minutes', desc: 'On a clock, for tidy-up rules', words: 'the 15-minute clock ticks' },
]
const isTrigger = (v: unknown): v is Trigger => TRIGGERS.some((t) => t.id === v)
const OLD_START = { id: OLD_TRIGGER as Trigger, title: 'Many bulk jobs fail', desc: '', words: 'many bulk jobs fail (from before)' }
export const triggerOf = (id: Trigger) => (id === OLD_TRIGGER ? OLD_START : TRIGGERS.find((t) => t.id === id) ?? TRIGGERS[0])

// ── If ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const JOB_KINDS = [
  { value: 'PRICING_UPDATE', label: 'Price update' },
  { value: 'INVENTORY_UPDATE', label: 'Stock update' },
  { value: 'STATUS_UPDATE', label: 'Status update' },
  { value: 'ATTRIBUTE_UPDATE', label: 'Attribute update' },
] as const
const JOB_STATUSES = [
  { value: 'COMPLETED', label: 'Done' },
  { value: 'PARTIALLY_COMPLETED', label: 'Partly done' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'CANCELLED', label: 'Cancelled' },
]
const CHANNELS = [
  { value: 'AMAZON', label: 'Amazon' },
  { value: 'EBAY', label: 'eBay' },
  { value: 'SHOPIFY', label: 'Shopify' },
  { value: 'ETSY', label: 'Etsy' },
]
const IS: RuleOperator[] = ['eq', 'ne']
const TEXT: RuleOperator[] = ['contains', 'eq', 'ne']
const NUMBER: RuleOperator[] = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne']
/** A field the engine reads as a 0–1 fraction, shown as a percentage. */
const PERCENT_FIELDS = new Set(['job.failureRate', 'jobs.failureRate'])

const JOB_FIELDS: RuleField[] = [
  { id: 'job.actionType', label: 'kind of job', kind: 'choice', operators: IS, options: [...JOB_KINDS] },
  { id: 'job.status', label: 'status', kind: 'choice', operators: IS, options: JOB_STATUSES },
  { id: 'job.jobName', label: 'job name', kind: 'text', operators: TEXT },
  { id: 'job.channel', label: 'channel', kind: 'choice', operators: IS, options: CHANNELS },
  { id: 'job.totalItems', label: 'items in the job', kind: 'number', operators: NUMBER, min: 0 },
  { id: 'job.failedItems', label: 'failed items', kind: 'number', operators: NUMBER, min: 0 },
  { id: 'job.failureRate', label: 'failure rate', kind: 'number', operators: NUMBER, unit: '%', min: 0, max: 100 },
]
const SCHEDULE_FIELDS: RuleField[] = [
  { id: 'schedule.actionType', label: 'kind of job', kind: 'choice', operators: IS, options: [...JOB_KINDS] },
  { id: 'schedule.name', label: 'schedule name', kind: 'text', operators: TEXT },
  { id: 'schedule.runCount', label: 'times it ran', kind: 'number', operators: NUMBER, min: 0 },
]
const FAILING_FIELDS: RuleField[] = [
  { id: 'jobs.failed', label: 'failed jobs in the last hour', kind: 'number', operators: NUMBER, min: 5 },
  { id: 'jobs.failureRate', label: 'part of the jobs that failed', kind: 'number', operators: NUMBER, unit: '%', min: 0, max: 100 },
]
/** What a rule on this trigger may check (none: it always runs, up to its cap). */
export function fieldsOf(trigger: Trigger): RuleField[] {
  if (trigger === 'bulk_job_completed') return JOB_FIELDS
  if (trigger === 'schedule_fired') return SCHEDULE_FIELDS
  if (trigger === 'bulk_jobs_failing') return FAILING_FIELDS
  return []
}
export function ifSubtitle(trigger: Trigger): string {
  if (trigger === 'bulk_job_completed') return 'Checks the bulk job that finished'
  if (trigger === 'schedule_fired') return 'Checks the schedule that ran'
  if (trigger === 'bulk_jobs_failing') return 'Checks the bulk jobs of the last hour'
  return 'Nothing to check for this start'
}
export function everyTimeWords(trigger: Trigger): string {
  if (trigger === 'bulk_job_completed') return 'The rule runs after every bulk job that finishes, up to its daily cap.'
  if (trigger === 'schedule_fired') return 'The rule runs after every schedule that runs, up to its daily cap.'
  if (trigger === 'bulk_jobs_failing') return 'The rule runs when 5 or more bulk jobs failed in the last hour: once an hour, up to its daily cap.'
  return 'The rule runs every 15 minutes, up to its daily cap.'
}

// ── Then ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type StepType = 'apply_bulk_template' | 'create_bulk_job' | 'pause_schedules_matching' | 'notify' | 'log_only'
export const STEP_KINDS: ReadonlyArray<{ type: StepType; name: string; desc: string }> = [
  { type: 'apply_bulk_template', name: 'Run a saved template', desc: 'A saved bulk change, with its values filled in' },
  { type: 'create_bulk_job', name: 'Make a bulk job', desc: 'A price, stock or status update on chosen products' },
  { type: 'pause_schedules_matching', name: 'Pause schedules', desc: 'Pauses the scheduled bulk actions of one kind' },
  { type: 'notify', name: 'Notify', desc: 'Tells the team that the rule ran' },
  { type: 'log_only', name: 'Log only', desc: 'Records the run and changes nothing' },
]
const isStepType = (v: unknown): v is StepType => STEP_KINDS.some((k) => k.type === v)
export const stepKindOf = (type: StepType) => STEP_KINDS.find((k) => k.type === type) ?? STEP_KINDS[4]

/** The kinds of job "Make a bulk job" edits, and how each changes its value. */
export const MAKE_KINDS = ['PRICING_UPDATE', 'INVENTORY_UPDATE', 'STATUS_UPDATE'] as const
export type MakeKind = (typeof MAKE_KINDS)[number]
export const PRICE_HOWS = [
  { value: 'PERCENT', label: 'Change by %' },
  { value: 'DELTA', label: 'Change by €' },
  { value: 'ABSOLUTE', label: 'Set to €' },
  { value: 'ROUND_DOWN_TO_99', label: 'Round down to .99' },
]
export const STOCK_HOWS = [
  { value: 'ABSOLUTE', label: 'Set to' },
  { value: 'DELTA', label: 'Change by' },
]
export const STATUSES = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'DRAFT', label: 'Draft' },
]

export interface TemplateParam { name: string; label: string; type: 'string' | 'number' | 'select' | 'boolean'; defaultValue?: unknown; required?: boolean; helpText?: string; options?: Array<{ value: string; label: string }> | string[] }
export interface TemplateRow { id: string; name: string; actionType: string; parameters?: TemplateParam[] | null; actionPayload?: unknown }

export interface StepForm {
  key: string
  type: StepType
  /** Every stored field the page does not edit, kept as it was. */
  raw: Record<string, unknown>
  templateId: string | null
  params: Record<string, string>
  productType: string
  brand: string
  /** "Make a bulk job": its kind; another stored kind is kept as saved (`keptKind`). */
  jobKind: MakeKind | null
  keptKind: string | null
  how: string
  value: string
  status: string
  pauseKind: string
  message: string
}

let stepCounter = 0
export const newStepKey = () => `step-${++stepCounter}`
export function newStep(type: StepType, key = newStepKey()): StepForm {
  return { key, type, raw: {}, templateId: null, params: {}, productType: '', brand: '', jobKind: type === 'create_bulk_job' ? 'PRICING_UPDATE' : null, keptKind: null, how: 'PERCENT', value: '', status: 'ACTIVE', pauseKind: '', message: '' }
}

const str = (v: unknown) => (v == null ? '' : String(v))
const EDITED_KEYS = ['type', 'templateId', 'params', 'filters', 'actionType', 'actionPayload', 'requireApproval', 'message']

function stepFromAction(a: Record<string, unknown>): StepForm {
  const type: StepType = isStepType(a.type) ? a.type : 'log_only'
  const step = newStep(type)
  step.raw = Object.fromEntries(Object.entries(a).filter(([k]) => !EDITED_KEYS.includes(k)))
  const filters = (a.filters && typeof a.filters === 'object' ? a.filters : {}) as Record<string, unknown>
  step.productType = str(filters.productType)
  step.brand = str(filters.brand)
  const otherFilters = Object.fromEntries(Object.entries(filters).filter(([k]) => k !== 'productType' && k !== 'brand'))
  if (Object.keys(otherFilters).length) step.raw.filters = otherFilters
  if (type === 'apply_bulk_template') {
    step.templateId = typeof a.templateId === 'string' ? a.templateId : null
    step.params = Object.fromEntries(Object.entries((a.params ?? {}) as Record<string, unknown>).map(([k, v]) => [k, str(v)]))
  }
  if (type === 'create_bulk_job') {
    const payload = (a.actionPayload ?? {}) as Record<string, unknown>
    const kind = str(a.actionType)
    if ((MAKE_KINDS as readonly string[]).includes(kind)) {
      step.jobKind = kind as MakeKind
      step.how = str(payload.adjustmentType) || (kind === 'INVENTORY_UPDATE' ? 'ABSOLUTE' : 'PERCENT')
      step.value = str(payload.value)
      step.status = str(payload.status) || 'ACTIVE'
    } else {
      step.jobKind = null
      step.keptKind = kind || null
      step.raw.actionType = a.actionType
      step.raw.actionPayload = a.actionPayload
    }
  }
  if (type === 'pause_schedules_matching') step.pauseKind = str(a.actionType)
  if (type === 'notify') step.message = str(a.message)
  return step
}

/**
 * The number of a price or stock step, "-5" too; undefined when it is none. A percent is the decimal it looks like, pieces are whole
 * ("1.200" is 1200), and euros that read two ways are asked: "Set to € 1.200" was a price of 1.20 for every product of the rule.
 */
export function stepNumber(step: Pick<StepForm, 'jobKind' | 'how' | 'value'>): number | undefined {
  const text = step.value.trim()
  if (step.jobKind === 'PRICING_UPDATE' && step.how !== 'PERCENT') return matrixNumberText(text)
  if (step.jobKind === 'INVENTORY_UPDATE') { const n = typedWhole(text.replace(/^-/, '')); return typeof n === 'number' ? (text.startsWith('-') ? -n : n) : undefined }
  return /^-?\d+([.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : undefined
}

/** The question of a price step in euros that reads two ways ("1.200"); undefined when there is nothing to ask. */
export const stepAsks = (step: Pick<StepForm, 'jobKind' | 'how' | 'value'>): string | undefined =>
  (step.jobKind === 'PRICING_UPDATE' && step.how !== 'PERCENT' && amountError(step.value, '')) || undefined

/** A template's own number, read by the kind of job it makes: "2,50" for "Amount to add (€)" went out as 2. */
export const templateStep = (template: TemplateRow, value: string) => ({
  jobKind: MAKE_KINDS.find((k) => k === template.actionType) ?? null, how: str((template.actionPayload as { adjustmentType?: unknown } | null | undefined)?.adjustmentType), value,
})

/** A step as the API stores it; `approval` false marks a price / stock step `requireApproval: false`. */
export function actionOf(step: StepForm, live: boolean, approval: boolean, templates: readonly TemplateRow[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = { ...step.raw, type: step.type }
  const filters: Record<string, unknown> = { ...((step.raw.filters as Record<string, unknown>) ?? {}) }
  if (step.productType.trim()) filters.productType = step.productType.trim()
  if (step.brand.trim()) filters.brand = step.brand.trim()
  delete out.filters
  if (step.type === 'apply_bulk_template') {
    out.templateId = step.templateId
    const template = templates.find((t) => t.id === step.templateId)
    const isNumber = (name: string) => template?.parameters?.some((p) => p.name === name && p.type === 'number')
    out.params = Object.fromEntries(Object.entries(step.params).filter(([, v]) => v !== '').map(([name, v]) => [name, template && isNumber(name) ? String(stepNumber(templateStep(template, v)) ?? v) : v]))
    if (Object.keys(filters).length) out.filters = filters
  }
  if (step.type === 'create_bulk_job') {
    if (step.jobKind) {
      out.actionType = step.jobKind
      out.actionPayload =
        step.jobKind === 'STATUS_UPDATE' ? { status: step.status }
          : step.how === 'ROUND_DOWN_TO_99' ? { adjustmentType: step.how }
            : { adjustmentType: step.how, value: stepNumber(step) }
    }
    out.filters = filters
  }
  if (step.type === 'pause_schedules_matching' && step.pauseKind) out.actionType = step.pauseKind
  if (step.type === 'notify' && step.message.trim()) out.message = step.message.trim()
  if (live && !approval) out.requireApproval = false
  return out
}

/** What a step changes live (a template is read for its kind of job). */
export function stepChanges(step: StepForm, templates: readonly TemplateRow[]): { prices: boolean; stock: boolean } {
  const kind = step.type === 'create_bulk_job' ? (step.jobKind ?? step.keptKind) : step.type === 'apply_bulk_template' ? templates.find((t) => t.id === step.templateId)?.actionType : null
  return { prices: kind === 'PRICING_UPDATE', stock: kind === 'INVENTORY_UPDATE' }
}
const isLive = (c: { prices: boolean; stock: boolean }) => c.prices || c.stock

// ── The form ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface RuleForm {
  name: string
  description: string
  trigger: Trigger
  ifMode: 'every' | 'only'
  draft: RuleDraft
  /** A stored condition tree the page cannot draw: kept as it is. */
  keptConditions: unknown | null
  steps: StepForm[]
  /** "Wait for approval" for every price or stock step (on by default). */
  approval: boolean
  dryRun: boolean
  cap: number | null
  enabled: boolean
}

let rowCounter = 0
export const newRowId = () => `cond-${++rowCounter}`

export const NEW_RULE_FORM: RuleForm = {
  name: '', description: '', trigger: 'bulk_job_completed', ifMode: 'every', draft: { combinator: 'and', rows: [] }, keptConditions: null,
  steps: [newStep('log_only', 'step-new')], approval: true, dryRun: true, cap: 100, enabled: false,
}

interface Leaf { field: string; op: string; value?: unknown }
const isLeaf = (n: unknown): n is Leaf => !!n && typeof n === 'object' && typeof (n as Leaf).field === 'string' && typeof (n as Leaf).op === 'string' && ((n as { kind?: string }).kind ?? 'leaf') === 'leaf'

/** Stored conditions → the builder's rows, or null when the page cannot draw them. */
export function draftOf(conditions: unknown, trigger: Trigger): RuleDraft | null {
  let combinator: 'and' | 'or' = 'and'
  let leaves: unknown[]
  if (conditions == null || (Array.isArray(conditions) && conditions.length === 0)) return { combinator, rows: [] }
  if (Array.isArray(conditions)) leaves = conditions
  else if (typeof conditions === 'object' && ['and', 'or'].includes((conditions as { kind?: string }).kind ?? '')) {
    combinator = (conditions as { kind: 'and' | 'or' }).kind
    leaves = (conditions as { children?: unknown[] }).children ?? []
  } else if (isLeaf(conditions)) leaves = [conditions]
  else return null
  const fields = fieldsOf(trigger)
  const rows: RuleRow[] = []
  for (const leaf of leaves) {
    if (!isLeaf(leaf)) return null
    const field = fields.find((f) => f.id === leaf.field)
    if (!field || !(field.operators ?? []).includes(leaf.op as RuleOperator)) return null
    const value = PERCENT_FIELDS.has(leaf.field) && typeof leaf.value === 'number' ? String(Math.round(leaf.value * 10000) / 100) : str(leaf.value)
    rows.push({ id: newRowId(), field: leaf.field, operator: leaf.op as RuleOperator, value })
  }
  return { combinator, rows }
}

/** The builder's rows → stored conditions (a tree of leaves). */
export function conditionsOf(form: Pick<RuleForm, 'ifMode' | 'draft' | 'keptConditions' | 'trigger'>): unknown {
  if (form.keptConditions != null) return form.keptConditions
  if (form.ifMode === 'every' || fieldsOf(form.trigger).length === 0 || form.draft.rows.length === 0) return []
  const fields = fieldsOf(form.trigger)
  const children = form.draft.rows.map((row) => {
    const field = fields.find((f) => f.id === row.field)
    const text = typeof row.value === 'string' ? row.value.trim().replace(',', '.') : ''
    const value = field?.kind === 'number' ? (PERCENT_FIELDS.has(field.id) ? Number(text) / 100 : Number(text)) : text
    return { kind: 'leaf', field: row.field, op: row.operator, value }
  })
  return { kind: form.draft.combinator, children }
}

export interface StoredRule {
  id: string; name: string; description: string | null; trigger: string; conditions: unknown; actions: unknown
  enabled: boolean; dryRun: boolean; autonomyLevel?: string; maxExecutionsPerDay: number | null; updatedAt?: string; changes?: { prices: boolean; stock: boolean }
}

export function formFromRule(rule: StoredRule, templates: readonly TemplateRow[]): RuleForm {
  const trigger: Trigger = isTrigger(rule.trigger) || rule.trigger === OLD_TRIGGER ? (rule.trigger as Trigger) : 'bulk_job_completed'
  const draft = draftOf(rule.conditions, trigger)
  const actions = Array.isArray(rule.actions) ? (rule.actions as Record<string, unknown>[]) : []
  const steps = actions.length ? actions.map(stepFromAction) : [newStep('log_only')]
  const liveActions = actions.filter((_a, i) => isLive(stepChanges(steps[i], templates)))
  return {
    name: rule.name, description: rule.description ?? '', trigger,
    ifMode: draft && draft.rows.length === 0 ? 'every' : 'only',
    draft: draft ?? { combinator: 'and', rows: [] },
    keptConditions: draft ? null : rule.conditions,
    steps,
    approval: liveActions.every((a) => a.requireApproval !== false),
    dryRun: rule.dryRun, cap: rule.maxExecutionsPerDay, enabled: rule.enabled && trigger !== OLD_TRIGGER,
  }
}

/** The body POST / PATCH sends. */
export function ruleBody(form: RuleForm, templates: readonly TemplateRow[]) {
  return {
    name: form.name.trim(),
    description: form.description.trim() || null,
    trigger: form.trigger,
    conditions: conditionsOf(form),
    actions: form.steps.map((step) => actionOf(step, isLive(stepChanges(step, templates)), form.approval, templates)),
    enabled: form.enabled,
    dryRun: form.dryRun,
    maxExecutionsPerDay: form.cap,
  }
}

/** What a body changes live, together. */
export function ruleChanges(form: RuleForm, templates: readonly TemplateRow[]): { prices: boolean; stock: boolean } {
  return form.steps.reduce<{ prices: boolean; stock: boolean }>((acc, step) => {
    const c = stepChanges(step, templates)
    return { prices: acc.prices || c.prices, stock: acc.stock || c.stock }
  }, { prices: false, stock: false })
}

/** The names of what changed against the saved form (the save bar's count). */
export function changedFields(initial: RuleForm, form: RuleForm, templates: readonly TemplateRow[]): string[] {
  const a = ruleBody(initial, templates)
  const b = ruleBody(form, templates)
  return (Object.keys(b) as Array<keyof typeof b>).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
}

export const PRICE_SAVE_HELD = "You need 'Price edit' to save a rule that changes prices."
export const PRICE_SWITCH_HELD = "You need 'Price edit' to change this."

/** A step's first problem in words ("Action 2: pick a template"), or null. */
export function stepProblem(step: StepForm, index: number, templates: readonly TemplateRow[]): string | null {
  const at = `Action ${index + 1}`
  if (step.type === 'apply_bulk_template') {
    if (!step.templateId) return `${at}: pick a template`
    const template = templates.find((t) => t.id === step.templateId)
    const missing = (template?.parameters ?? []).find((p) => p.required && (step.params[p.name] ?? str(p.defaultValue)) === '')
    if (missing) return `${at}: fill in ${missing.label}`
    const wrong = template?.parameters?.find((p) => p.type === 'number' && step.params[p.name] && stepNumber(templateStep(template, step.params[p.name])) === undefined)
    if (template && wrong) return `${at}: ${wrong.label}: ${stepAsks(templateStep(template, step.params[wrong.name])) ?? 'enter a number'}`
  }
  if (step.type === 'create_bulk_job' && step.jobKind && step.jobKind !== 'STATUS_UPDATE' && step.how !== 'ROUND_DOWN_TO_99') {
    if (stepNumber(step) === undefined) return `${at}: ${stepAsks(step) ?? 'enter a number'}`
  }
  if (step.type === 'create_bulk_job' && !step.productType.trim() && !step.brand.trim() && !Object.keys((step.raw.filters as object) ?? {}).length && !(Array.isArray(step.raw.targetProductIds) && step.raw.targetProductIds.length)) {
    return `${at}: say which products (a product type or a brand)`
  }
  if (step.type === 'pause_schedules_matching' && !step.pauseKind && step.raw.confirmAll !== true) return `${at}: pick which schedules`
  return null
}

/** Why Save is held, or null (the builder's own reason for an unfinished condition comes in `conditionHeld`). */
export function saveHeld(form: RuleForm, ctx: { canPrice: boolean; conditionHeld: string | null; templates: readonly TemplateRow[] }): string | null {
  if (!form.name.trim()) return 'Give the rule a name'
  if (form.ifMode === 'only' && form.keptConditions == null && fieldsOf(form.trigger).length > 0 && ctx.conditionHeld) return ctx.conditionHeld
  if (form.steps.length === 0) return 'Add an action'
  for (const [i, step] of form.steps.entries()) {
    const problem = stepProblem(step, i, ctx.templates)
    if (problem) return problem
  }
  if (form.cap != null && (!Number.isInteger(form.cap) || form.cap < 1)) return 'The daily cap is a whole number of 1 or more'
  if (ruleChanges(form, ctx.templates).prices && !ctx.canPrice) return PRICE_SAVE_HELD
  return null
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const unsavedWords = (n: number) => `${n} unsaved ${n === 1 ? 'change' : 'changes'}`

/** The question a link asks while the editor has unsaved changes. */
export const leaveQuestion = (n: number) => ({
  level: 'confirm' as const,
  title: 'Leave without saving?',
  consequences: [`Your ${unsavedWords(n)} will be lost`],
  confirmLabel: 'Leave without saving',
})

export function liveWords(c: { prices: boolean; stock: boolean }): string | null {
  if (c.prices && c.stock) return 'Changes live prices and stock'
  if (c.prices) return 'Changes live prices'
  if (c.stock) return 'Changes live stock'
  return null
}
const liveNoun = (c: { prices: boolean; stock: boolean }) => (c.prices && c.stock ? 'Price and stock' : c.prices ? 'Price' : 'Stock')

/** The approval banner: on (info) or off (warning). */
export function approvalBanner(on: boolean, c: { prices: boolean; stock: boolean }): { tone: 'info' | 'warning'; title: string; desc: string } {
  const what = c.prices && c.stock ? 'live prices and stock' : c.prices ? 'live prices' : 'live stock'
  return on
    ? {
        tone: 'info',
        title: 'Price and stock changes wait for approval before they run',
        desc: `This rule changes ${what}. Each run puts its changes in Waiting for approval, where someone with 'Price edit' approves or rejects them. Changes nobody approves expire after 24 hours.`,
      }
    : {
        tone: 'warning',
        title: `${liveNoun(c)} changes will run without a person`,
        desc: `Each run changes ${what} as soon as it starts. Turn “Wait for approval” back on unless the rule is well tried.`,
      }
}

/** The question before approval goes off (the lead's words). */
export function approvalOffQuestion(c: { prices: boolean; stock: boolean }) {
  const what = c.prices && c.stock ? 'live prices and stock' : c.prices ? 'live prices' : 'live stock'
  return {
    title: `This rule will change ${what} without anyone approving each run`,
    consequences: [
      `Each run changes ${what} as soon as it starts`,
      'Nothing goes to Waiting for approval',
      'Nexus records that you turned approval off',
    ],
    confirmLabel: 'Turn approval off',
  }
}

export function editorSubtitle(form: RuleForm, c: { prices: boolean; stock: boolean }, isNew: boolean, savedAt: string | null): string {
  const parts: string[] = []
  const live = liveWords(c)
  if (live) parts.push(live)
  parts.push(form.dryRun ? 'dry run only' : live ? (form.approval ? `${liveNoun(c).toLowerCase()} changes wait for approval` : `${liveNoun(c).toLowerCase()} changes run without approval`) : 'changes nothing live')
  parts.push(isNew ? 'not saved yet' : savedAt ? `last saved ${savedAt}` : 'saved')
  return parts.join(' · ')
}

/** What a run does with a preview, said after it ("When the rule runs, these wait for approval."). */
export function tryAfterWords(form: RuleForm, live: boolean): string {
  if (form.dryRun) return 'In dry run only, a run records these and changes nothing.'
  if (!live) return 'When the rule runs, it does this.'
  return form.approval ? 'When the rule runs, these wait for approval.' : 'When the rule runs, these change at once.'
}

/** "2 days ago", "today 10:41". */
export function agoWords(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  const days = Math.floor((now - t) / 86_400_000)
  if (days <= 0) return `today ${new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
  if (days === 1) return 'yesterday'
  return `${days} days ago`
}

export interface TrySource { id: string; kind: 'job' | 'schedule'; name: string; actionType: string; status: string | null; at: string | null }
export const sourceLabel = (s: TrySource) => [s.name, agoWords(s.at)].filter(Boolean).join(' · ')
