/**
 * Rules › Automation › New rule / Edit rule › "Test on today's data": the rule as it stands in the window, not saved, against every SKU its
 * trigger hands it now.
 *
 *   POST /api/fulfillment/replenishment/automation/rules/try   { ruleId?, name, trigger, conditions, actions, dryRun, maxExecutionsPerDay, maxValueCentsEur }
 *
 * The body must be one that the form may save (`draftProblems`: the same words per field). The facts are those of the tick
 * (automation-rule-evaluator.job.ts `replenishmentContextsFor`), the verdict and the actions are the engine's own preview (`evaluateRule`
 * with `draft`): no rule, no run row, no counter, no order, no notice. Read only.
 * Every SKU is matched; what the actions would do is worked out for the first `TRIED` of those that fit: each asks the database for its
 * supplier, its cost and its open drafts. No cost goes out, only yes or no, as in the test of a saved rule.
 */
import prisma from '../../db.js'
import { evaluateRule } from '../automation-rule.service.js'
import { notCapRefusal } from '../automation-cap-predicate.js'
import { evaluateConditions, validateConditions, type ConditionsPayload } from '../automation/conditions-tree.js'
import { OPS_DOMAIN_SPECS } from '../automation/ops-rule-save.service.js'
import { replenishmentContextsFor } from '../../jobs/automation-rule-evaluator.job.js'
import { lookOf, RuleTestError, type RuleTestAction } from './rule-test.service.js'

/** As many SKUs as one tick looks at. */
export const SEEN_MAX = 5_000
/** So many of the SKUs that fit get their actions worked out. */
export const TRIED = 20
/** So many are named. */
export const NAMED = 5

export type DraftField = 'name' | 'trigger' | 'conditions' | 'actions' | 'maxPerDay' | 'maxEuros' | 'dryRun'
export class RuleDraftError extends Error {
  readonly code = 'RULE_DRAFT_WRONG'
  readonly statusCode = 400
  constructor(readonly fields: Partial<Record<DraftField, string>>) { super(Object.values(fields)[0] ?? 'The rule is not complete.') }
}

const DRAFTS_A_PO = ['create_po', 'create_po_from_recommendation']
const spec = OPS_DOMAIN_SPECS.replenishment
const ACTIONS = [...spec.actions, 'notify', 'log_only']
const LIST_MAX = 50
const NUMBER_OPS = ['lt', 'lte', 'gt', 'gte']

/** Why condition n cannot be tested; null = it can. */
function conditionProblem(c: { op?: unknown; value?: unknown }): boolean {
  if (c.op === 'exists') return false
  if (NUMBER_OPS.includes(String(c.op))) return typeof c.value !== 'number' || !Number.isFinite(c.value)
  if (c.op === 'in') return !Array.isArray(c.value) || c.value.length === 0 || c.value.some((v) => v == null || v === '')
  return c.value == null || c.value === '' || typeof c.value === 'object'
}

/** What is wrong with the rule, per field, in the words of the form. Empty = the form may save it. Pure. */
export function draftProblems(body: Record<string, unknown>): Partial<Record<DraftField, string>> {
  const wrong: Partial<Record<DraftField, string>> = {}
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) wrong.name = 'Give the rule a name.'
  else if (name.length > 120) wrong.name = 'At most 120 characters.'
  if (typeof body.trigger !== 'string' || !spec.triggers.includes(body.trigger)) wrong.trigger = 'Pick when the rule runs.'

  const conditions = body.conditions ?? []
  if (!Array.isArray(conditions) || conditions.length > LIST_MAX) wrong.conditions = `A list of at most ${LIST_MAX} conditions.`
  else {
    const bad = conditions.findIndex((c) => !validateConditions([c] as ConditionsPayload).ok || conditionProblem(c as { op?: unknown; value?: unknown }))
    if (bad >= 0) wrong.conditions = `Condition ${bad + 1}: pick a fact, a test and a value.`
  }

  const actions = Array.isArray(body.actions) ? body.actions as Array<{ type?: unknown }> : []
  const types = actions.map((a) => String(a?.type ?? ''))
  if (!types.length || types.length > LIST_MAX) wrong.actions = 'Pick what the rule does.'
  else {
    const odd = types.find((type) => !ACTIONS.includes(type))
    if (odd !== undefined) wrong.actions = `“${odd || 'no name'}” is not something a replenishment rule can do.`
  }

  const per = body.maxExecutionsPerDay
  if (per == null) wrong.maxPerDay = 'Say how many runs a day at most.'
  else if (!Number.isInteger(per) || (per as number) < 1 || (per as number) > 1000) wrong.maxPerDay = 'A whole number from 1 to 1,000.'
  const cents = body.maxValueCentsEur
  if (cents != null && (!Number.isInteger(cents) || (cents as number) <= 0)) wrong.maxEuros = 'Whole euros, like 10000.'
  else if (cents == null && types.some((type) => DRAFTS_A_PO.includes(type))) wrong.maxEuros = 'A rule that drafts a PO needs a most € a run.'
  if (typeof body.dryRun !== 'boolean') wrong.dryRun = 'Say if it is a dry run.'
  return wrong
}

export interface RuleDraftAnswer {
  /** Nexus starts no rule at this trigger now, so the rule would never run. */
  never: boolean
  /** The SKUs that the trigger hands to the rule now; `more` = there are more than one check looks at. */
  seen: number
  more: boolean
  /** Of them: the SKUs whose facts fit every condition, and the runs they make (a SKU that jumps on two markets runs twice). */
  fits: number
  runs: number
  /** Runs of the stored rule today: they count against its most runs a day. 0 for a new rule. */
  usedToday: number
  /** How many SKUs fit each condition alone, in the order of the form. */
  conditions: number[]
  /** What the actions would do was worked out for so many runs. */
  tried: number
  /** Actions that would do nothing or fail there, and for how many. */
  not: Array<{ type: string; why: string; runs: number }>
  /** Some of the SKUs that fit, with what each action would do. */
  named: Array<{ sku: string; actions: RuleTestAction[] }>
}

const skuOf = (context: unknown): string => String((context as { product?: { sku?: unknown } } | null)?.product?.sku ?? '')
const skusOf = (contexts: readonly unknown[]): number => new Set(contexts.map(skuOf)).size

export async function testRuleDraft(body: Record<string, unknown>): Promise<RuleDraftAnswer> {
  const wrong = draftProblems(body)
  if (Object.keys(wrong).length) throw new RuleDraftError(wrong)
  const trigger = body.trigger as string
  const conditions = (body.conditions ?? []) as Array<Record<string, unknown>>
  const ruleId = typeof body.ruleId === 'string' && body.ruleId ? body.ruleId : null
  if (ruleId && !(await prisma.automationRule.findFirst({ where: { id: ruleId, domain: 'replenishment' }, select: { id: true } }))) throw new RuleTestError('RULE_NOT_FOUND', 'This rule is not there any more.')

  const dayStart = new Date()
  dayStart.setUTCHours(0, 0, 0, 0)
  const [contexts, usedToday] = await Promise.all([
    replenishmentContextsFor(trigger, SEEN_MAX),
    ruleId ? prisma.automationRuleExecution.count({ where: { ruleId, startedAt: { gte: dayStart }, ...notCapRefusal() } }) : 0,
  ])
  const fit = contexts.filter((context) => evaluateConditions(conditions as unknown as ConditionsPayload, context))
  const answer: RuleDraftAnswer = {
    // No job and no event hands a rule the approval of a suggestion (automation-rule-evaluator.job.ts).
    never: trigger === 'recommendation_approved',
    seen: skusOf(contexts), more: contexts.length >= SEEN_MAX, fits: skusOf(fit), runs: fit.length, usedToday,
    conditions: conditions.map((c) => skusOf(contexts.filter((context) => evaluateConditions([c] as unknown as ConditionsPayload, context)))),
    tried: 0, not: [], named: [],
  }
  const draft = { trigger, conditions, actions: body.actions, maxValueCentsEur: (body.maxValueCentsEur as number | null | undefined) ?? null }
  const not = new Map<string, RuleDraftAnswer['not'][number]>()
  for (const context of fit.slice(0, TRIED)) {
    const verdict = await evaluateRule({ ruleId: ruleId ?? 'not-saved', context, draft })
    const actions = verdict.actionResults.map(lookOf)
    answer.tried++
    for (const { type, ok, error, skipped } of actions) {
      const why = ok ? skipped : error ?? 'it would fail'
      if (!why) continue
      const line = not.get(`${type} ${why}`) ?? { type, why, runs: 0 }
      line.runs++
      not.set(`${type} ${why}`, line)
    }
    const sku = skuOf(context)
    if (answer.named.length < NAMED && !answer.named.some((one) => one.sku === sku)) answer.named.push({ sku, actions })
  }
  answer.not = [...not.values()].sort((a, b) => b.runs - a.runs)
  return answer
}
