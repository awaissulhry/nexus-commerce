/**
 * ISR v2 RE-6 — Rules › Automation, the pure logic (boards R14, R14b). No React, no Next: the tests import it in Node.
 *
 *   whenDoes(rule)            the "When → does" sentence from the stored trigger, conditions and actions
 *   raiseWords / stopWords    one level for all rules (Off / Propose / Auto), and the banner after an emergency stop
 *   modeOf / capsWords        "On · mode" (Dry run / Live) and "Per day" (20 · max €500)
 *   filterRules               search · State · Trigger
 *   executionWords            a run row: Acted / Dry run / No match / Skipped / Failed + what happened
 *   testVerdict / testRows    "Test": what the rule would do with one SKU, and each condition beside the SKU's own value
 *   formOf / ruleErrors / ruleBody   the rule form (lists, never JSON) ⇄ the PATCH / POST body
 *
 * Conditions and actions are picked from lists. A condition on a field the list does not know is kept as it is
 * (its key shows); an action's extra keys (tag, message, percentDiscount) survive an edit that keeps its kind.
 */
import { matrixNumberText, matrixNumberTextAmbiguous } from '@/design-system/grid/renderers/matrixCells'
import { amountError, typedAmount, typedCents, typedWhole } from '@/lib/typed-money'
import { euros, plural, whenWords } from '../_plan/planWords'

/** The rule form tests nothing: the test reads the saved rule. */
export const TEST_SAVED = 'Save the rule first. Then test it on a SKU under the list, before you switch it on.'

// ── One level for all rules, and the last emergency stop (GET …/automation/state, automation-state.service.ts) ───────

export type Ceiling = 'OFF' | 'PROPOSE' | 'AUTO'
export type RuleLevel = Ceiling | 'OBSERVE'
export interface NamedRule { id: string; name: string; level: RuleLevel }
export interface RulesState {
  /** The most any rule may do. A rule never does more; what it does is the lower one of this and its own level. */
  ceiling: Ceiling
  /** The rules that act by themselves when the ceiling is AUTO: switched on, and at Auto themselves. */
  actAtAuto: NamedRule[]
  /** How many rules are switched on. */
  on: number
  /** The rules the last emergency stop switched off and nobody switched on since; null = no stop is open. */
  stopped: { at: string; by: string | null; rules: NamedRule[] } | null
}

export const rulesStateFrom = (body: unknown): RulesState | null => {
  const b = body as Partial<RulesState> | null
  return b && LEVELS.some(l => l.value === b.ceiling) && Array.isArray(b.actAtAuto) ? (b as RulesState) : null
}

export const LEVELS: ReadonlyArray<{ value: Ceiling; label: string; does: string }> = [
  { value: 'OFF', label: 'Off', does: 'No rule runs, not even with Run now' },
  { value: 'PROPOSE', label: 'Propose', does: 'Rules run and write down what they would do, under Runs. Nothing changes' },
  { value: 'AUTO', label: 'Auto', does: 'Each rule does what its own level says: a live one acts inside its caps (drafts only, never sends)' },
]
const levelLabel = (l: Ceiling) => LEVELS.find(x => x.value === l)!.label

const names = (rules: readonly { name: string }[], shown = 6) => `${rules.slice(0, shown).map(r => r.name).join(' · ')}${rules.length > shown ? ` and ${rules.length - shown} more` : ''}`

/** Raising asks, with what happens then; lowering only makes the rules do less, so it is done at once (null). */
export function raiseWords(from: Ceiling, to: Ceiling, state: Pick<RulesState, 'actAtAuto' | 'on'>): { title: string; words: string; rules: NamedRule[]; button: string } | null {
  const rank = (l: Ceiling) => LEVELS.findIndex(x => x.value === l)
  if (rank(to) <= rank(from)) return null
  const on = plural(state.on, 'rule', 'rules')
  if (to === 'PROPOSE') return { title: 'Let the rules run again?', words: `${on} ${state.on === 1 ? 'is' : 'are'} switched on. ${state.on === 1 ? 'It runs' : 'They run'} at the next check and ${state.on === 1 ? 'writes' : 'write'} down what ${state.on === 1 ? 'it' : 'they'} would do. Nothing else changes.`, rules: [], button: 'Set to Propose' }
  const n = state.actAtAuto.length
  return n
    ? { title: `Let ${plural(n, 'rule', 'rules')} act by ${n === 1 ? 'itself' : 'themselves'}?`, words: 'From the next check on, without asking, inside their caps:', rules: state.actAtAuto, button: 'Set to Auto' }
    : { title: 'Set all rules to Auto?', words: `No rule acts by itself then: of ${on} switched on, none is live. A rule that becomes live later may act.`, rules: [], button: 'Set to Auto' }
}
export const levelSaved = (to: Ceiling): string => `All rules: ${levelLabel(to)}. ${LEVELS.find(l => l.value === to)!.does}.`

/** The banner after an emergency stop: who, when, and which rules are off since. */
export function stopWords(stop: NonNullable<RulesState['stopped']>, now: Date = new Date()): { title: string; text: string } {
  const n = stop.rules.length
  return {
    title: `Emergency stop: ${plural(n, 'rule is', 'rules are')} switched off`,
    text: `${stop.by ?? 'Somebody'} pressed it ${whenWords(stop.at, now)}: ${names(stop.rules)}. ${n === 1 ? 'It keeps its' : 'They keep their'} settings.`,
  }
}

/** The level a rule has when it is switched on (ads-autonomy.ts resolveAutonomy): the stored level, else its dry-run switch. */
export function ownLevel(r: Pick<AutoRule, 'dryRun' | 'autonomyLevel'>): RuleLevel {
  const l = r.autonomyLevel
  return l === 'OFF' || l === 'OBSERVE' || l === 'PROPOSE' || l === 'AUTO' ? l : r.dryRun ? 'PROPOSE' : 'AUTO'
}
export const LEVEL_TAG: Record<RuleLevel, { word: string; tone: 'neutral' | 'info' | 'warning' }> = {
  OFF: { word: 'Off', tone: 'neutral' }, OBSERVE: { word: 'Dry run', tone: 'info' }, PROPOSE: { word: 'Dry run', tone: 'info' }, AUTO: { word: 'Live', tone: 'warning' },
}

// ── The read ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RuleCondition { field: string; op: string; value?: unknown }
export interface RuleAction { type: string; [k: string]: unknown }

/** One AutomationRule row as GET …/automation/rules answers it (the fields the page reads). */
export interface AutoRule {
  id: string
  name: string
  description: string | null
  trigger: string
  conditions: unknown
  actions: unknown
  enabled: boolean
  dryRun: boolean
  /** The rule's own level: OFF · OBSERVE · PROPOSE · AUTO. Only AUTO acts, whatever the dry-run switch says. */
  autonomyLevel?: string | null
  maxExecutionsPerDay: number | null
  maxValueCentsEur: number | null
  lastEvaluatedAt?: string | null
  lastMatchedAt?: string | null
  lastExecutedAt?: string | null
  matchCount?: number
  executionCount?: number
  updatedAt: string
}

export interface RuleExecution {
  id: string
  startedAt: string
  status: string
  dryRun: boolean
  errorMessage: string | null
  actionResults: unknown
}

export const conditionsOf = (rule: Pick<AutoRule, 'conditions'>): RuleCondition[] =>
  Array.isArray(rule.conditions) ? (rule.conditions as unknown[]).filter((c): c is RuleCondition => !!c && typeof c === 'object' && typeof (c as RuleCondition).field === 'string') : []

export const actionsOf = (rule: Pick<AutoRule, 'actions'>): RuleAction[] =>
  Array.isArray(rule.actions) ? (rule.actions as unknown[]).filter((a): a is RuleAction => !!a && typeof a === 'object' && typeof (a as RuleAction).type === 'string') : []

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The triggers a replenishment rule may use (ops-rule-save.service.ts OPS_DOMAIN_SPECS.replenishment), in menu order. */
export const TRIGGERS: ReadonlyArray<{ value: string; label: string; form: string }> = [
  { value: 'recommendation_generated', label: 'A suggestion is made', form: 'A suggestion is made (nightly 04:30)' },
  { value: 'recommendation_approved', label: 'A suggestion was approved', form: 'A suggestion was approved' },
  { value: 'stockout_imminent', label: 'Runs out within the lead time', form: 'Runs out within the lead time (nightly + every 15 min)' },
  { value: 'demand_spike_detected', label: 'Sales spike against the forecast', form: 'Sales spike against the forecast (detector)' },
  { value: 'imbalance_detected', label: 'One location much fuller than another', form: 'One location much fuller than another (detector)' },
  { value: 'cron_tick', label: 'Every night', form: 'Every night' },
]

/** A trigger in words. A code the evaluator does not run keeps its code and says so (never blank, never dressed up). */
export const triggerWords = (t: string) => TRIGGERS.find(x => x.value === t)?.label ?? (t?.trim() ? `"${t}" (not a trigger Nexus runs)` : 'No trigger')

type FieldKind = 'money' | 'number' | 'percent' | 'list' | 'bool' | 'text'

/** The facts a condition can test (the evaluator's rule context), with their words and how a value is typed. */
export const FIELDS: ReadonlyArray<{ value: string; label: string; kind: FieldKind; unit?: string }> = [
  { value: 'recommendation.totalCents', label: 'Value', kind: 'money' },
  { value: 'recommendation.urgency', label: 'Urgency', kind: 'list' },
  { value: 'product.abcClass', label: 'ABC class', kind: 'list' },
  { value: 'product.daysOfStockLeft', label: 'Days of cover', kind: 'number', unit: 'd' },
  { value: 'product.velocityTrend', label: 'Sales trend', kind: 'number' },
  { value: 'product.daysOfHistory', label: 'Days of sales history', kind: 'number', unit: 'd' },
  { value: 'product.daysSinceLastMovement', label: 'Days without movement', kind: 'number', unit: 'd' },
  { value: 'product.forecastedDemand90d', label: 'Forecast 90 d', kind: 'number', unit: 'u' },
  { value: 'supplier.onTimeRate', label: 'Supplier on time', kind: 'percent' },
  { value: 'supplier.relationshipMonths', label: 'Months with the supplier', kind: 'number' },
  { value: 'supplier.autoTriggerEnabled', label: 'Supplier auto-PO', kind: 'bool' },
  { value: 'supplier.backupAvailable', label: 'Backup supplier', kind: 'bool' },
  { value: 'spike.velocityRatio', label: 'Sales ÷ forecast', kind: 'number', unit: '×' },
  { value: 'spike.confidenceExcludesBaseline', label: 'Spike is sure', kind: 'bool' },
  { value: 'imbalance.ratio', label: 'Imbalance', kind: 'number' },
  { value: 'imbalance.surplusLocation', label: 'Location with too much', kind: 'text' },
  { value: 'imbalance.shortageLocation', label: 'Location short', kind: 'text' },
]

const fieldOf = (key: string) => FIELDS.find(f => f.value === key)

export const OPS: ReadonlyArray<{ value: string; label: string; sign: string }> = [
  { value: 'eq', label: 'is', sign: '=' },
  { value: 'ne', label: 'is not', sign: '≠' },
  { value: 'lt', label: 'less than', sign: '<' },
  { value: 'lte', label: 'at most', sign: '≤' },
  { value: 'gt', label: 'more than', sign: '>' },
  { value: 'gte', label: 'at least', sign: '≥' },
  { value: 'in', label: 'is one of', sign: 'in' },
  { value: 'contains', label: 'contains', sign: 'has' },
  { value: 'exists', label: 'is known', sign: 'known' },
]

const opOf = (op: string) => OPS.find(o => o.value === op)

/** A stored value as the person reads and types it (money in euros, a rate in %). */
export function valueText(field: string, value: unknown): string {
  const kind = fieldOf(field)?.kind
  if (value == null) return ''
  if (Array.isArray(value)) return value.map(String).join(', ')
  if (kind === 'money' && typeof value === 'number') return value % 100 === 0 ? String(value / 100) : (value / 100).toFixed(2)
  if (kind === 'percent' && typeof value === 'number') return String(Math.round(value * 1000) / 10)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return String(value)
}

/** A fact with its unit, as a person reads it: "€500", "85 %", "3 d", "yes"; not known → "not known". */
export function factWords(field: string, value: unknown): string {
  const f = fieldOf(field)
  if (value == null || value === '') return 'not known'
  if (f?.kind === 'money' && typeof value === 'number') return euros(value)
  if (f?.kind === 'percent' && typeof value === 'number') return `${valueText(field, value)} %`
  return `${valueText(field, value)}${f?.unit && f.unit !== '×' ? ` ${f.unit}` : f?.unit ?? ''}`
}

/** One condition in a sentence: "value ≤ €500", "class A", "days of cover < 3 d". */
export function conditionWords(c: RuleCondition): string {
  const f = fieldOf(c.field)
  const label = (f?.label ?? c.field).toLowerCase()
  if (c.op === 'exists') return `${label} known`
  if (f?.kind === 'bool') return `${label} ${c.value === true ? 'yes' : c.value === false ? 'no' : valueText(c.field, c.value)}`
  const shown = factWords(c.field, c.value ?? '') === 'not known' ? '' : factWords(c.field, c.value)
  if (c.op === 'in') return `${label} ${shown.split(', ').join(' or ')}`
  if (c.op === 'eq') return `${label} ${shown}`
  return `${label} ${opOf(c.op)?.sign ?? c.op} ${shown}`
}

const LOG_TAGS: Record<string, string> = {
  TRANSFER_SUGGESTED: 'Suggest a transfer on Stock',
  MARKDOWN_SUGGESTED: 'Suggest a markdown on Pricing',
  DISPOSAL_CANDIDATE: 'Flag a write-off on Stock',
}

export const STRATEGIES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'preferred', label: 'Preferred supplier' },
  { value: 'fastest', label: 'Fastest supplier' },
  { value: 'cheapest', label: 'Cheapest supplier' },
]

/** The actions a person picks in the form ("Then"). notify is its own switch. */
export const ACTION_KINDS: ReadonlyArray<{ value: string; label: string; draftsPo: boolean }> = [
  { value: 'auto_approve_recommendation', label: 'Approve the suggestion', draftsPo: false },
  { value: 'create_po_from_recommendation', label: 'Draft PO from the approved suggestion', draftsPo: true },
  { value: 'create_po', label: 'Draft PO (never sent)', draftsPo: true },
  { value: 'hold_auto_reorder', label: 'Hold auto-reorder for the SKU', draftsPo: false },
  { value: 'log_only', label: 'Only note it', draftsPo: false },
]

export function actionWords(a: RuleAction): string {
  if (a.type === 'notify') return 'notify'
  if (a.type === 'create_po') {
    const s = typeof a.supplierStrategy === 'string' ? a.supplierStrategy : 'preferred'
    return `Draft PO at the ${s} supplier`
  }
  if (a.type === 'log_only') {
    const pct = typeof a.percentDiscount === 'number' ? a.percentDiscount : null
    if (a.tag === 'MARKDOWN_SUGGESTED' && pct != null) return `Suggest −${pct} % on Pricing`
    return LOG_TAGS[String(a.tag)] ?? 'Only note it'
  }
  return ACTION_KINDS.find(k => k.value === a.type)?.label ?? (a.type?.trim() ? a.type : 'unnamed action')
}

/** "A suggestion is made · value < €500 · urgency HIGH → Approve the suggestion · notify" */
export function whenDoes(rule: Pick<AutoRule, 'trigger' | 'conditions' | 'actions'>): { when: string; does: string } {
  const conds = conditionsOf(rule).map(conditionWords)
  const list = actionsOf(rule)
  // Notify alone is the whole action: said in full, not as a trailing "· notify".
  const acts = list.length === 1 && list[0]!.type === 'notify' ? ['Notify operators'] : list.map(actionWords)
  return {
    when: [triggerWords(rule.trigger), ...conds].join(' · '),
    does: acts.length ? acts.join(' · ') : 'nothing',
  }
}

/**
 * On · mode: what the rule does when it runs, the lower one of its own level and the level of all rules. A rule switched off still
 * shows what it would be when on. `why` = why a rule whose dry run is off does not act.
 */
export function modeOf(r: Pick<AutoRule, 'enabled' | 'dryRun' | 'autonomyLevel'>, ceiling: Ceiling = 'AUTO'): { on: boolean; word: string; tone: 'info' | 'warning' | 'neutral'; /** In the row: a few words, and the whole reason. */ note: string | null; why: string | null } {
  const own = ownLevel(r)
  if (ceiling === 'OFF') return { on: r.enabled, ...LEVEL_TAG.OFF, note: 'all rules: Off', why: 'The level of all rules is Off: no rule runs.' }
  if (own === 'AUTO' && ceiling === 'PROPOSE') return { on: r.enabled, ...LEVEL_TAG.PROPOSE, note: 'all rules: Propose', why: 'The rule is live, but the level of all rules is Propose: it writes down what it would do.' }
  const waits = own !== 'AUTO' && !r.dryRun
  return { on: r.enabled, ...LEVEL_TAG[own], note: waits ? 'not at Auto yet' : null, why: waits ? NOT_LIVE : null }
}
/** Dry run is off, and the rule still does not act (automation-levels.ts: AUTO has its own gate). */
export const NOT_LIVE = 'Its dry run is off, but its own level is not Auto yet, so it only writes down what it would do. Ask Claude to turn it up: Nexus allows it after 14 days and 10 runs.'

/** "Per day": the runs cap and the € cap of one run ("20" · "max €500"); none → "—". */
export const capsWords = (r: Pick<AutoRule, 'maxExecutionsPerDay' | 'maxValueCentsEur'>) => ({
  runs: r.maxExecutionsPerDay != null ? String(r.maxExecutionsPerDay) : '—',
  value: r.maxValueCentsEur != null ? `max ${euros(r.maxValueCentsEur)}` : 'max —',
})

/** "Last run": the last action, else the last check; never → "Never". */
export function lastRunWords(r: Pick<AutoRule, 'lastExecutedAt' | 'lastEvaluatedAt' | 'lastMatchedAt'>, now: Date = new Date()): { when: string; sub: string | null } {
  const at = r.lastExecutedAt ?? r.lastEvaluatedAt ?? null
  if (!at) return { when: 'Never', sub: null }
  const w = whenWords(at, now)
  return { when: w.charAt(0).toUpperCase() + w.slice(1), sub: r.lastExecutedAt ? 'acted' : r.lastMatchedAt ? 'matched' : 'checked, no match' }
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type RuleState = 'on' | 'off'

export interface RuleFilters { q: string; states: RuleState[]; triggers: string[] }

export function filterRules(rules: readonly AutoRule[], f: RuleFilters): AutoRule[] {
  const q = f.q.trim().toLowerCase()
  return rules.filter(r => {
    if (f.states.length && !f.states.includes(r.enabled ? 'on' : 'off')) return false
    if (f.triggers.length && !f.triggers.includes(r.trigger)) return false
    if (q && !`${r.name} ${r.description ?? ''}`.toLowerCase().includes(q)) return false
    return true
  })
}

export const isFiltered = (f: RuleFilters) => !!(f.q.trim() || f.states.length || f.triggers.length)

/** "State: On · Trigger: Demand spike." — the filtered-empty line (R14b). */
export function filterWords(f: RuleFilters): string {
  const parts: string[] = []
  if (f.states.length) parts.push(`State: ${f.states.map(s => (s === 'on' ? 'On' : 'Off')).join(', ')}`)
  if (f.triggers.length) parts.push(`Trigger: ${f.triggers.map(triggerWords).join(', ')}`)
  if (f.q.trim()) parts.push(`Search: "${f.q.trim()}"`)
  return parts.length ? `${parts.join(' · ')}.` : ''
}

// ── Runs ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type RunTone = 'success' | 'neutral' | 'warning' | 'danger' | 'info'

/** One run row (R14 "Runs"): the result word, its tone, and what happened in a line. */
export function executionWords(e: RuleExecution): { result: string; tone: RunTone; what: string } {
  const results = Array.isArray(e.actionResults) ? (e.actionResults as Array<{ type?: string; ok?: boolean; error?: string; output?: unknown }>) : []
  const lines = results.filter(r => r.type !== 'notify').map(r => {
    const word = actionWords({ type: String(r.type ?? 'action') })
    return r.ok === false ? `${word}: ${r.error ?? 'failed'}` : word
  })
  const what = e.errorMessage?.trim() || lines.join(' · ') || '—'
  switch (e.status) {
    case 'SUCCESS': return { result: 'Acted', tone: 'success', what }
    case 'DRY_RUN': return { result: 'Dry run', tone: 'info', what: lines.length ? `Would: ${lines.join(' · ')}` : what }
    case 'PARTIAL': return { result: 'Partly', tone: 'warning', what }
    case 'FAILED': return { result: 'Failed', tone: 'danger', what }
    case 'CAP_EXCEEDED': return { result: 'Skipped', tone: 'warning', what: e.errorMessage?.trim() || 'Over its cap for today' }
    case 'YIELDED': return { result: 'Skipped', tone: 'warning', what: e.errorMessage?.trim() || 'Another rule went first' }
    case 'NO_MATCH': return { result: 'No match', tone: 'neutral', what }
    default: return { result: e.status, tone: 'neutral', what }
  }
}

// ── Test on one SKU (GET …/automation/rules/:id/on-sku, rule-test.service.ts) ────────────────────────────────────────

export interface RuleTestAnswer {
  sku: string
  /** NOTHING: the trigger hands this SKU to no rule now. NOT_NOW: it has the facts, the trigger does not fire for them. */
  trigger: 'FIRES' | 'NOT_NOW' | 'NOTHING'
  matched: boolean
  conditions: Array<RuleCondition & { actual?: unknown; hidden?: true; ok: boolean }>
  actions: Array<{ type: string; ok: boolean; error?: string; pieces?: number }>
}

const NOTHING_HANDED: Record<string, string> = {
  cron_tick: 'The SKU is switched off.',
  demand_spike_detected: 'Its sales did not jump against the forecast.',
  imbalance_detected: 'None of its locations is much fuller than another.',
}
const ACTION_ERRORS: Record<string, string> = { VALUE_CAP_EXCEEDED: 'the order is over the most € of one run' }

/** What the rule would do with this SKU now, in one line and its reason. */
export function testVerdict(a: RuleTestAnswer, rule: Pick<AutoRule, 'trigger' | 'enabled' | 'dryRun' | 'autonomyLevel' | 'actions'>, ceiling: Ceiling = 'AUTO'): { tone: 'success' | 'neutral' | 'warning'; title: string; text: string } {
  if (a.trigger === 'NOTHING') return { tone: 'neutral', title: `This rule does not see ${a.sku} now`, text: NOTHING_HANDED[rule.trigger] ?? 'Nexus has no stored suggestion for it. Suggestions are stored each night at 04:30.' }
  const missing = a.conditions.filter(c => !c.ok).length
  if (!a.matched) return { tone: 'neutral', title: `This rule leaves ${a.sku} alone`, text: a.conditions.length ? `${missing} of ${plural(a.conditions.length, 'condition', 'conditions')} ${missing === 1 ? 'does' : 'do'} not fit.` : 'Its conditions do not fit.' }
  if (a.trigger === 'NOT_NOW') return { tone: 'neutral', title: `This rule does not see ${a.sku} now`, text: 'Its conditions fit, but the SKU does not run out within 3 days.' }
  const stored = actionsOf(rule)
  const does = a.actions.map((x, i) => {
    const words = actionWords(stored[i]?.type === x.type ? stored[i]! : { type: x.type })
    return x.ok ? `${words}${x.pieces ? `, ${plural(x.pieces, 'piece', 'pieces')}` : ''}` : `not "${words}": ${ACTION_ERRORS[x.error ?? ''] ?? x.error ?? 'it would fail'}`
  })
  const mode = !rule.enabled ? ' The rule is off: nothing happens until you switch it on.' : ceiling === 'OFF' ? ' The level of all rules is Off: nothing happens.' : modeOf(rule, ceiling).word !== 'Live' ? ' It is in dry run: it only writes down what it would do.' : ''
  return { tone: a.actions.some(x => !x.ok) ? 'warning' : 'success', title: `This rule takes ${a.sku}`, text: `It would: ${does.join(' · ') || 'nothing'}.${mode}` }
}

/** Each condition, the SKU's own value, and if it fits. */
export const testRows = (a: RuleTestAnswer): Array<{ wants: string; has: string; ok: boolean }> =>
  a.conditions.map(c => ({ wants: conditionWords(c), has: c.hidden ? 'cost hidden' : factWords(c.field, c.actual), ok: c.ok }))

// ── The form ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ConditionRow { field: string; op: string; value: string }

export interface RuleForm {
  name: string
  description: string
  trigger: string
  conditions: ConditionRow[]
  action: string
  strategy: string
  notify: boolean
  maxPerDay: string
  maxEuros: string
  dryRun: boolean
}

export const emptyRuleForm = (): RuleForm => ({
  name: '', description: '', trigger: 'recommendation_generated', conditions: [], action: 'auto_approve_recommendation',
  strategy: 'preferred', notify: true, maxPerDay: '5', maxEuros: '', dryRun: true,
})

export function formOf(rule: AutoRule): RuleForm {
  const acts = actionsOf(rule)
  const main = acts.find(a => a.type !== 'notify')
  return {
    name: rule.name,
    description: rule.description ?? '',
    trigger: rule.trigger,
    conditions: conditionsOf(rule).map(c => ({ field: c.field, op: c.op, value: valueText(c.field, c.value) })),
    action: main?.type ?? 'log_only',
    strategy: typeof main?.supplierStrategy === 'string' ? main.supplierStrategy : 'preferred',
    notify: acts.some(a => a.type === 'notify'),
    maxPerDay: rule.maxExecutionsPerDay != null ? String(rule.maxExecutionsPerDay) : '',
    maxEuros: rule.maxValueCentsEur != null ? String(Math.round(rule.maxValueCentsEur / 100)) : '',
    dryRun: rule.dryRun,
  }
}

const WHOLE = /^\d+$/

/** A typed number of a condition: "12,5" is 12.5, "1.200" reads two ways and is asked. undefined = not one clear number. */
function typedNumber(kind: string | undefined, text: string): number | undefined {
  if (kind === 'money') return typedCents(text) ?? undefined
  if (kind === 'percent') { const v = typedAmount(text); return v == null ? undefined : Math.round(v * 100) / 10_000 }
  return matrixNumberText(text)
}
const isNumberKind = (kind: string | undefined) => kind === 'money' || kind === 'number' || kind === 'percent'
/** The values of a condition as typed: a list splits at commas, any other test is one value. */
const piecesOf = (op: string, raw: string) => (op === 'in' ? raw.split(',').map(s => s.trim()).filter(Boolean) : [raw.trim()])

export type RuleFormErrors = Partial<Record<'name' | 'trigger' | 'maxPerDay' | 'maxEuros' | 'conditions', string>>

/** The form's words for what is wrong, per field. Empty object = it can be saved. */
export function ruleErrors(f: RuleForm): RuleFormErrors {
  const e: RuleFormErrors = {}
  if (!f.name.trim()) e.name = 'Give the rule a name.'
  else if (f.name.trim().length > 120) e.name = 'At most 120 characters.'
  if (!TRIGGERS.some(t => t.value === f.trigger)) e.trigger = 'Pick when the rule runs.'
  const per = f.maxPerDay.trim()
  if (!per) e.maxPerDay = 'Say how many runs a day at most.'
  else if (!WHOLE.test(per) || Number(per) < 1 || Number(per) > 1000) e.maxPerDay = 'A whole number from 1 to 1,000.'
  const eur = typedWhole(f.maxEuros)
  if (eur === undefined) e.maxEuros = 'Whole euros, like 10000.'
  else if (eur === null && ACTION_KINDS.find(k => k.value === f.action)?.draftsPo) e.maxEuros = 'A rule that drafts a PO needs a most € a run.'
  const bad = f.conditions.findIndex(c => {
    const kind = fieldOf(c.field)?.kind
    if (!c.field || !opOf(c.op)) return true
    if (c.op === 'exists') return false
    const v = c.value.trim()
    if (!v) return true
    if (isNumberKind(kind) && piecesOf(c.op, v).some(p => typedNumber(kind, p) === undefined)) return true
    if (c.op === 'in') return false
    if (kind === 'bool' && !['yes', 'no', 'true', 'false'].includes(v.toLowerCase())) return true
    return false
  })
  const unclear = bad >= 0 && isNumberKind(fieldOf(f.conditions[bad]!.field)?.kind)
    ? piecesOf(f.conditions[bad]!.op, f.conditions[bad]!.value).map(p => (matrixNumberTextAmbiguous(p) ? amountError(p) : undefined)).find(Boolean) : undefined
  if (unclear) e.conditions = `Condition ${bad + 1}: ${unclear}`
  else if (bad >= 0) e.conditions = `Condition ${bad + 1}: pick a fact, a test and a value${fieldOf(f.conditions[bad]!.field)?.kind === 'bool' ? ' (yes or no)' : ''}.`
  return e
}

function typedValue(field: string, op: string, raw: string): unknown {
  const kind = fieldOf(field)?.kind
  const one = (s: string): unknown => {
    const v = s.trim()
    if (isNumberKind(kind)) return typedNumber(kind, v)
    if (kind === 'bool') return ['yes', 'true'].includes(v.toLowerCase())
    if (kind === 'list') return v.toUpperCase()
    return v
  }
  if (op === 'in') return piecesOf(op, raw).map(one)
  return one(raw)
}

/**
 * The body for POST …/automation/rules (new) or PATCH …/rules/:id (edit). On an edit the original action of the same
 * kind keeps its extra keys (tag, message, percentDiscount); the notify action keeps its message.
 */
export function ruleBody(f: RuleForm, original?: AutoRule) {
  const before = original ? actionsOf(original) : []
  const keptMain = before.find(a => a.type === f.action)
  const main: RuleAction = { ...(keptMain ?? {}), type: f.action }
  if (f.action === 'create_po') main.supplierStrategy = f.strategy
  else delete main.supplierStrategy
  const keptNotify = before.find(a => a.type === 'notify')
  const actions: RuleAction[] = [main, ...(f.notify ? [keptNotify ?? { type: 'notify', target: 'operator', message: `Rule: ${f.name.trim()}` }] : [])]
  const conditions = f.conditions.map(c => (c.op === 'exists' ? { field: c.field, op: c.op } : { field: c.field, op: c.op, value: typedValue(c.field, c.op, c.value) }))
  const eur = typedWhole(f.maxEuros)
  return {
    name: f.name.trim(),
    description: f.description.trim() || null,
    trigger: f.trigger,
    conditions,
    actions,
    dryRun: f.dryRun,
    maxExecutionsPerDay: Number(f.maxPerDay.trim()),
    maxValueCentsEur: eur ? eur * 100 : null,
  }
}

/** The rules as CSV (Export CSV). */
export function rulesCsvRows(rules: readonly AutoRule[], ceiling: Ceiling = 'AUTO'): string[][] {
  return [
    ['Rule', 'When', 'Does', 'On', 'Mode', 'Most runs a day', 'Most € a run', 'Last run'],
    ...rules.map(r => {
      const w = whenDoes(r)
      const c = capsWords(r)
      return [r.name, w.when, w.does, r.enabled ? 'on' : 'off', modeOf(r, ceiling).word, c.runs, c.value.replace(/^max /, ''), r.lastExecutedAt ?? r.lastEvaluatedAt ?? '']
    }),
  ]
}
