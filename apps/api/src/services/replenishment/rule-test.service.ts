/**
 * Rules › Automation › Test: one saved rule against one SKU, with the numbers of now.
 *
 *   GET /api/fulfillment/replenishment/automation/rules/:id/on-sku?productId=
 *
 * The facts are those the rule's trigger hands it (automation-rule-evaluator.job.ts), and the verdict is the engine's own, on its
 * preview path: a dry run, no run row, no counter, no notice, also for a rule that is off. Read only.
 * Beside the verdict every condition stands with the SKU's own value, so a person sees WHY a rule leaves a SKU alone.
 */
import prisma from '../../db.js'
import { applyOperator, evaluateRule, getFieldPath, type ActionResult, type ConditionOp } from '../automation-rule.service.js'
import { replenishmentContextForProduct } from '../../jobs/automation-rule-evaluator.job.js'

/** The one fact of a rule that is money: what the order costs us. */
const COST_FIELDS: readonly string[] = ['recommendation.totalCents']

export interface RuleTestCondition {
  field: string
  op: string
  value?: unknown
  /** The SKU's own value; undefined = Nexus does not know it (then no test passes). */
  actual?: unknown
  /** Known, but this person may not see costs. */
  hidden?: true
  ok: boolean
}
export interface RuleTestAnswer {
  sku: string
  /** NOTHING: the trigger hands this SKU to no rule now. NOT_NOW: the facts are there, the trigger does not fire for them. */
  trigger: 'FIRES' | 'NOT_NOW' | 'NOTHING'
  /** Every condition is met. With trigger FIRES the rule would act. */
  matched: boolean
  conditions: RuleTestCondition[]
  actions: RuleTestAction[]
}
/** What an action would do; `pieces` of a purchase order, `supplier` = whose it would be ("preferred supplier"), `skipped` = it would leave the SKU alone, and why. */
export interface RuleTestAction { type: string; ok: boolean; error?: string; pieces?: number; supplier?: string; skipped?: string }

export class RuleTestError extends Error {
  constructor(readonly code: 'RULE_NOT_FOUND' | 'PRODUCT_NOT_FOUND', message: string) { super(message) }
}

interface Flat { field: string; op: ConditionOp; value?: unknown }
const flat = (conditions: unknown): Flat[] => (Array.isArray(conditions) ? conditions.filter((c): c is Flat => typeof (c as Flat | null)?.field === 'string') : [])

/** An action's result of the engine's preview, without a cost in it. */
export function lookOf(a: ActionResult): RuleTestAction {
  const out = (a.output ?? {}) as { wouldCreateDraftPo?: { quantity?: unknown; supplierChoice?: unknown }; quantity?: unknown; skipped?: unknown; reason?: unknown }
  const pieces = out.wouldCreateDraftPo?.quantity ?? (a.ok ? out.quantity : undefined)
  const supplier = out.wouldCreateDraftPo?.supplierChoice
  return {
    type: a.type, ok: a.ok, ...(a.error ? { error: a.error } : {}), ...(typeof pieces === 'number' ? { pieces } : {}), ...(typeof supplier === 'string' ? { supplier } : {}),
    ...(out.skipped === true ? { skipped: typeof out.reason === 'string' ? out.reason : 'SKIPPED' } : {}),
  }
}

export async function testRuleOnSku(ruleId: string, productId: string, mayCosts: boolean): Promise<RuleTestAnswer> {
  const [rule, product] = await Promise.all([
    prisma.automationRule.findFirst({ where: { id: ruleId, domain: 'replenishment' }, select: { id: true, trigger: true, conditions: true } }),
    prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true, sku: true } }),
  ])
  if (!rule) throw new RuleTestError('RULE_NOT_FOUND', 'This rule is not there any more.')
  if (!product) throw new RuleTestError('PRODUCT_NOT_FOUND', 'This SKU is not there any more.')
  const handed = await replenishmentContextForProduct(rule.trigger, product.id)
  if (!handed) return { sku: product.sku, trigger: 'NOTHING', matched: false, conditions: [], actions: [] }

  const verdict = await evaluateRule({ ruleId: rule.id, context: handed.context, forceDryRun: true, isTestRun: true, ignoreEnabled: true, noPersist: true })
  return {
    sku: product.sku,
    trigger: handed.fires ? 'FIRES' : 'NOT_NOW',
    matched: verdict.matched,
    conditions: flat(rule.conditions).map((c) => {
      const actual = getFieldPath(handed.context, c.field)
      const hidden = !mayCosts && COST_FIELDS.includes(c.field)
      return { field: c.field, op: c.op, value: c.value, ...(hidden ? { hidden: true as const } : { actual }), ok: applyOperator(c.op, actual, c.value) }
    }),
    actions: verdict.actionResults.map(lookOf),
  }
}
