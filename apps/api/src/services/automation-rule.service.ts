/**
 * W4.2 — AutomationRule evaluator service.
 *
 * Two layers:
 *
 *   1. Pure matcher (matchesAllConditions, getFieldPath, applyOperator)
 *      No I/O. Given a rule's conditions JSON + a context object,
 *      returns boolean. Tested deterministically.
 *
 *   2. Engine (evaluateRule, runDueRules)
 *      Loads rules from DB, evaluates each against a trigger payload,
 *      dispatches actions when conditions match, and persists an
 *      AutomationRuleExecution row. Dry-run by default — actions
 *      with side effects log what they WOULD do but don't execute.
 *
 * Conditions DSL:
 *   [{ field: 'recommendation.totalCents', op: 'lt', value: 50000 },
 *    { field: 'supplier.onTimeRate', op: 'gte', value: 0.95 }]
 *   Operators: eq | ne | lt | lte | gt | gte | in | contains | exists
 *   All conditions AND. For OR, define multiple rules sharing a trigger.
 *
 * Actions DSL:
 *   [{ type: 'auto_approve_recommendation' },
 *    { type: 'create_po' },
 *    { type: 'notify', target: 'operator', message: '...' },
 *    { type: 'log_only' }]
 *
 * Action handlers are registered at module load. Adding a new action
 * type is one entry in ACTION_HANDLERS plus the implementation.
 *
 * Daily-cap enforcement: before executing, the engine counts today's
 * executions for the rule and aborts if maxExecutionsPerDay would be
 * exceeded. A cap abort returns status 'CAP_EXCEEDED' and writes NO
 * execution row — see the long note at the check itself (ADX.1); writing
 * one made the counter feed itself and killed the engine for months.
 *
 * Per-execution value cap: actions that spend (e.g. create_po) report
 * an estimated EUR-cents value back. The engine compares against
 * maxValueCentsEur and aborts the action (not the rule) if exceeded.
 */

import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { notCapRefusal } from './automation-cap-predicate.js'
import { recordAutomationRefusal, refusalRecordedToday, type RefusalReason } from './automation-refusals.service.js'
import type { LeverHolder } from './advertising/brain/engine-skips.js'
import { poSupplierForProducts } from './replenishment/rule-context-facts.service.js'

// ─── Conditions DSL ───────────────────────────────────────────────

export type ConditionOp =
  | 'eq'
  | 'ne'
  | 'lt'
  | 'lte'
  | 'gt'
  | 'gte'
  | 'in'
  | 'contains'
  | 'exists'

export interface Condition {
  field: string
  op: ConditionOp
  value?: unknown
}

/**
 * Resolve a dotted-path lookup against a nested object. Returns
 * undefined if any segment is missing. Handles array indexes ('a.0.b').
 */
export function getFieldPath(obj: unknown, path: string): unknown {
  if (obj == null) return undefined
  const parts = path.split('.')
  let cursor: unknown = obj
  for (const part of parts) {
    if (cursor == null) return undefined
    if (typeof cursor !== 'object') return undefined
    cursor = (cursor as Record<string, unknown>)[part]
  }
  return cursor
}

/**
 * Evaluate a single (op, lhs, rhs) tuple. Type coercion is intentional
 * for numeric ops — JSON-stored 50000 vs DB-derived 50000n compares
 * equal. Throws on unknown op so a typo in the DSL surfaces loudly.
 */
export function applyOperator(op: ConditionOp, lhs: unknown, rhs: unknown): boolean {
  switch (op) {
    case 'eq':
      return lhs === rhs || Number(lhs) === Number(rhs)
    case 'ne':
      return !(lhs === rhs || Number(lhs) === Number(rhs))
    case 'lt':
      return typeof lhs === 'number' && typeof rhs === 'number'
        ? lhs < rhs
        : Number(lhs) < Number(rhs)
    case 'lte':
      return Number(lhs) <= Number(rhs)
    case 'gt':
      return Number(lhs) > Number(rhs)
    case 'gte':
      return Number(lhs) >= Number(rhs)
    case 'in':
      return Array.isArray(rhs) && rhs.includes(lhs as never)
    case 'contains':
      return typeof lhs === 'string' && typeof rhs === 'string' && lhs.includes(rhs)
    case 'exists':
      return lhs !== undefined && lhs !== null
    default: {
      const exhaustive: never = op
      throw new Error(`automation-rule: unknown operator ${exhaustive}`)
    }
  }
}

/**
 * AND-conjunction over a list of conditions against a context object.
 * Empty conditions array matches by default — a rule with no conditions
 * is a "fire on every trigger" rule (paired with high blast-radius
 * caps, this is how operators implement "do X every time").
 */
export function matchesAllConditions(
  conditions: Condition[],
  context: unknown,
): boolean {
  for (const c of conditions) {
    const lhs = getFieldPath(context, c.field)
    if (!applyOperator(c.op, lhs, c.value)) return false
  }
  return true
}

// ─── Actions DSL + handler registry ───────────────────────────────

export interface Action {
  type: string
  [key: string]: unknown
}

export interface ActionResult {
  type: string
  ok: boolean
  output?: unknown
  error?: string
  /** Optional: estimated EUR-cents value of this action.
   *  When > 0, engine compares against rule.maxValueCentsEur. */
  estimatedValueCentsEur?: number
}

export type ActionHandler = (
  action: Action,
  context: unknown,
  meta: {
    dryRun: boolean
    ruleId: string
    /**
     * R8 (MCP full control, part 06) — set when the run is a PREVIEW (`evaluateRule({ noPersist })`: the Test and
     * Simulate buttons, Claude's preview-automation). A handler that notifies by design in a dry run (`notify`,
     * `alert_operator`) reports whom it would reach and sends nothing.
     */
    preview?: boolean
    /**
     * 4e — set by `applySuggestion` when a person approved this exact change. A write a person approved is that person's
     * write: `placement_apply` then writes a lane the rank engine holds instead of skipping it, as an automated run does.
     */
    operatorApproved?: boolean
    /**
     * AA-W2-10 (D7) — set by `applySuggestion` when an approval carries the apply out (Claude's
     * decide-automation-suggestions). Every write joins the approval's change set (`changeSetId` = the approval id, so
     * undo-ad-change and approval-status find exactly its rows), its audit reason starts with `reason` (the request and
     * who decided it), and each negative it creates is added to `negatives` (undo-ad-change retires them). The actor
     * stays the rule's own: the rule writes it, and the rule's checks answer.
     */
    approval?: { changeSetId: string; reason: string; negatives: string[] }
    /**
     * A person typed the bid or the budget of this yes themselves (`resultBidCents`, `resultBudgetEur`). It is their edit, not
     * the rule's: written in their name and exactly as typed. The rule's own Min/Max, its largest step and its money of the day do
     * not bind it; their own limits ask them first (`confirmOwnLimits` is their "Send anyway").
     */
    ownNumber?: { actor: `user:${string}`; confirmOwnLimits: boolean }
    /**
     * Replenishment PR 2 — what is left of the rule's per-execution value cap (`maxValueCentsEur` minus what earlier
     * actions of this run spent), in EUR cents; absent when the rule has no cap. The engine checks the cap only BEFORE an
     * action, against value already spent, so an action that spends (`create_po`) checks its own value against this.
     */
    valueCapRemainingCentsEur?: number
  },
) => Promise<ActionResult>

/**
 * Built-in action handlers. Adding a new action type is one entry
 * here + the implementation. Each handler must:
 *   - return ActionResult with ok=true on success, ok=false + error
 *     on failure
 *   - respect the dryRun flag — read-only operations may run either
 *     way, write-side operations MUST be no-ops when dryRun=true
 *   - report estimatedValueCentsEur when the action spends EUR so the
 *     engine can enforce per-rule blast-radius caps
 */
export const ACTION_HANDLERS: Record<string, ActionHandler> = {
  /**
   * Stub action — exercises the engine end-to-end without side
   * effects. Useful for "alert me when condition X" rules where
   * the only desired behavior is the AutomationRuleExecution row.
   */
  log_only: async (action) => ({
    type: action.type,
    ok: true,
    output: { logged: true },
  }),

  /**
   * "Notify operators". Here it only says that the rule wants it (`delivered`: false in a dry run) and writes a log line; the
   * evaluator of the domain sends it. Replenishment: services/replenishment/rule-notice.service.ts (the bell, and by mail to
   * those who want it).
   */
  notify: async (action, context, meta) => {
    const message =
      typeof action.message === 'string'
        ? action.message
        : `Rule ${meta.ruleId} matched`
    // R8 — a preview says whom it would tell and tells no one.
    if (meta.preview) {
      return { type: action.type, ok: true, output: { preview: true, delivered: false, notified: 0, wouldNotify: action.target ?? 'operator', target: action.target ?? 'operator', message } }
    }
    logger.info('automation-rule notify', {
      ruleId: meta.ruleId,
      target: action.target ?? 'operator',
      message,
      dryRun: meta.dryRun,
    })
    return {
      type: action.type,
      ok: true,
      output: { delivered: !meta.dryRun, target: action.target ?? 'operator', message },
    }
  },

  /**
   * Auto-approve a replenishment recommendation. Marks the
   * ReplenishmentRecommendation as ACTED with audit metadata —
   * ACTED is the canonical "operator acted on this rec" status per
   * R.3's lifecycle (ACTIVE → SUPERSEDED | ACTED | DISMISSED |
   * EXPIRED). The downstream PO creation is a separate action
   * (create_po_from_recommendation, W4.10) so this handler stays
   * focused on the approval intent.
   *
   * Audit trail: actedByUserId set to 'automation:<ruleId>' so the
   * Recommendation history surface (R.3) can distinguish auto-acts
   * from human-acts. Re-running on a non-ACTIVE rec is a no-op
   * (idempotent — no double-acting).
   */
  auto_approve_recommendation: async (action, context, meta) => {
    const recId =
      (getFieldPath(context, 'recommendation.id') as string | undefined) ??
      (action.recommendationId as string | undefined)
    if (!recId) {
      return { type: action.type, ok: false, error: 'No recommendation.id in context' }
    }
    if (meta.dryRun) {
      return {
        type: action.type,
        ok: true,
        output: {
          dryRun: true,
          recommendationId: recId,
          wouldTransition: 'ACTIVE → ACTED',
          wouldSetActedBy: `automation:${meta.ruleId}`,
        },
      }
    }
    // Idempotent: only transition ACTIVE recs. Already-ACTED rows
    // skip silently so re-evaluation across the same payload doesn't
    // double-write actedAt.
    const updated = await prisma.replenishmentRecommendation.updateMany({
      where: { id: recId, status: 'ACTIVE' },
      data: {
        status: 'ACTED',
        actedAt: new Date(),
        actedByUserId: `automation:${meta.ruleId}`,
      },
    })
    return {
      type: action.type,
      ok: true,
      output: {
        recommendationId: recId,
        rowsAffected: updated.count,
        skippedAlreadyActed: updated.count === 0,
      },
    }
  },

  /**
   * Create a DRAFT PurchaseOrder from a single recommendation +
   * mark the rec as ACTED. Standalone — does NOT call into the
   * R.6 sweep's grouping logic (which batches across suppliers).
   * Each rule firing creates its own one-line PO so the audit
   * trail shows "this rule created this PO" cleanly.
   *
   * Defense-in-depth (rule-level caps already validated by the
   * engine before this handler runs):
   *   - Accepts an ACTIVE rec, or a rec an automation rule marked ACTED
   *     (auto_approve_recommendation) that has no PO yet; refuses a rec a
   *     person acted on, and a rec that already has a PO (idempotent:
   *     resultingPoId is set in the same transaction)
   *   - Refuses if no preferredSupplierId (poSupplierForProducts, the same
   *     supplier the rule context's supplier.* fields describe)
   *   - Refuses if isManufactured (work-order path, not PO)
   *   - Reports estimatedValueCentsEur so the engine's
   *     maxValueCentsEur cap can intercept on the next iteration
   *
   * The PO lands as DRAFT — R.7's approval workflow (REVIEW →
   * APPROVED → SUBMITTED → ACKNOWLEDGED) still gates the actual
   * supplier-bound state. Operator reviews in /fulfillment/purchase-orders.
   */
  create_po_from_recommendation: async (action, context, meta) => {
    const recId =
      (getFieldPath(context, 'recommendation.id') as string | undefined) ??
      (action.recommendationId as string | undefined)
    if (!recId) {
      return { type: action.type, ok: false, error: 'No recommendation.id in context' }
    }

    const rec = await prisma.replenishmentRecommendation.findUnique({
      where: { id: recId },
      select: {
        id: true,
        productId: true,
        sku: true,
        status: true,
        actedByUserId: true,
        resultingPoId: true,
        reorderQuantity: true,
      },
    })
    if (!rec) {
      return { type: action.type, ok: false, error: 'Recommendation not found' }
    }
    // Auto-approve (template 1) marks the rec ACTED before this rule (template 2) runs
    // on the same trigger; such a rec is still waiting for its PO.
    const approvedByRule =
      rec.status === 'ACTED' && (rec.actedByUserId ?? '').startsWith('automation:') && rec.resultingPoId == null
    if (rec.status !== 'ACTIVE' && !approvedByRule) {
      return {
        type: action.type,
        ok: false,
        error: rec.resultingPoId
          ? `Recommendation already has PO ${rec.resultingPoId}`
          : `Recommendation status=${rec.status} (need ACTIVE, or ACTED by an automation rule without a PO)`,
      }
    }
    if (approvedByRule) {
      // Recs acted on by this handler before resultingPoId was set have a PO whose notes name them.
      const earlier = await prisma.purchaseOrder.count({
        where: { createdBy: { startsWith: 'automation:' }, notes: { contains: `from recommendation ${recId}` }, deletedAt: null },
      })
      if (earlier > 0) {
        return { type: action.type, ok: false, error: 'An automation rule already drafted a PO for this recommendation' }
      }
    }

    const rule = (await poSupplierForProducts([rec.productId])).get(rec.productId)
    if (rule?.isManufactured) {
      return {
        type: action.type,
        ok: false,
        error: 'Manufactured product — use work-order path',
      }
    }
    const supplierId = rule?.supplierId ?? null
    if (!supplierId) {
      return {
        type: action.type,
        ok: false,
        error: 'No preferredSupplierId on ReplenishmentRule',
      }
    }

    const supplier = await prisma.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true, name: true, defaultCurrency: true },
    })
    // Loaded lazily: they pull in the PO stack.
    const [{ makeOrder, announceOrder }, { draftLineCosts }, { euroCentsOf }] = await Promise.all([
      import('./buying/make-order.js'), import('./supply/draft-line-costs.service.js'), import('./buying/approval-limit.js'),
    ])
    // What the supplier gets, in the supplier's currency. Until 2026-12-24 this was the landed cost (transport and customs
    // in euro), written as the supplier's price in the supplier's currency.
    const costs = await draftLineCosts(supplierId, [rec.productId])
    const unitCostCents = costs.costOf(rec.productId)
    const totalCents = unitCostCents * rec.reorderQuantity
    const totalCentsEur = await euroCentsOf(prisma as never, totalCents, costs.currencyCode)
    if (totalCentsEur == null) {
      return { type: action.type, ok: false, error: `No exchange rate is stored for ${costs.currencyCode}: the value of this order is not known, so no rule may make it` }
    }

    if (meta.dryRun) {
      return {
        type: action.type,
        ok: true,
        estimatedValueCentsEur: totalCentsEur,
        output: {
          dryRun: true,
          recommendationId: recId,
          wouldCreatePoForSupplier: supplier?.name ?? supplierId,
          quantity: rec.reorderQuantity,
          totalCents,
          currencyCode: costs.currencyCode,
        },
      }
    }

    // Atomic: new PO + line item + rec→ACTED with resultingPoId in one
    // transaction, so we never end up with an ACTED rec without a PO (or
    // vice versa). The claim's WHERE re-checks the state: a concurrent run
    // that claimed first leaves count 0 here and this PO rolls back.
    const result = await prisma.$transaction(async (tx) => {
      const { order: po } = await makeOrder({
        source: 'RULE', supplierId, currencyCode: costs.currencyCode, createdBy: `automation:${meta.ruleId}`,
        remark: `Created by automation rule ${meta.ruleId} from recommendation ${recId} at ${new Date().toISOString()}.`,
        lines: [{ productId: rec.productId, sku: rec.sku, quantity: rec.reorderQuantity, unitCostCents }],
      }, tx)
      const claimed = rec.status === 'ACTIVE'
        ? await tx.replenishmentRecommendation.updateMany({
            where: { id: recId, status: 'ACTIVE' },
            data: {
              status: 'ACTED',
              actedAt: new Date(),
              actedByUserId: `automation:${meta.ruleId}`,
              resultingPoId: po.id,
            },
          })
        : await tx.replenishmentRecommendation.updateMany({
            where: { id: recId, status: 'ACTED', actedByUserId: { startsWith: 'automation:' }, resultingPoId: null },
            data: { resultingPoId: po.id },
          })
      if (claimed.count === 0) {
        throw new Error('Recommendation changed during action (acted on, or already has a PO)')
      }
      return po
    }).catch((err: unknown) => {
      if ((err as { code?: string })?.code === 'P2002') return null // PO number collision: nothing was written
      throw err
    })
    if (!result) {
      return { type: action.type, ok: false, error: 'PO number collision — try again on the next run' }
    }

    // After commit only: a rolled-back PO never announces itself.
    announceOrder(result)

    return {
      type: action.type,
      ok: true,
      estimatedValueCentsEur: totalCentsEur,
      output: {
        recommendationId: recId,
        purchaseOrderId: result.id,
        purchaseOrderNumber: result.poNumber,
        supplierId,
        quantity: rec.reorderQuantity,
        totalCents,
      },
    }
  },

  /**
   * Replenishment PR 2 — a DRAFT purchase order from the recommendation in the context (the Stockout emergency
   * template's action, with `supplierStrategy: 'fastest'`). Draft only, never sent; no second draft for the product or
   * the recommendation; checks its own value against the cap. See replenishment/automation-create-po.service.ts.
   */
  create_po: async (action, context, meta) => {
    const { createPoAction } = await import('./replenishment/automation-create-po.service.js')
    return createPoAction(action, context, meta)
  },

  /**
   * RP-5c — hold auto-reorder for the product in the context (the Overstock protection template's action):
   * ReplenishmentRule.autoTriggerEnabled = false, audited; nothing in a dry run. See
   * replenishment/automation-hold-reorder.service.ts.
   */
  hold_auto_reorder: async (action, context, meta) => {
    const { holdAutoReorderAction } = await import('./replenishment/automation-hold-reorder.service.js')
    return holdAutoReorderAction(action, context, meta)
  },
}

// ─── Engine ────────────────────────────────────────────────────────

export interface EvaluateRuleArgs {
  ruleId: string
  context: unknown
  /** When true, force dry-run regardless of rule.dryRun. Used by the
   *  "test rule" flow on the rule-builder UI, and by the evaluator cron
   *  when account autonomy is set to SUGGEST. */
  forceDryRun?: boolean
  /** ADX.2 — set ONLY by the "test rule" endpoint. A test run is an operator
   *  poking a rule with a hand-supplied context; it must not put proposals in
   *  the Suggestions queue. Every other dry-run SHOULD, because a dry-run that
   *  produces no reviewable artifact is invisible. Distinct from forceDryRun,
   *  which the cron sets for the whole account under autonomy=SUGGEST. */
  isTestRun?: boolean
  /**
   * EA7 — the tick's CLAIM SET, shared by every rule in one `evaluateAllRulesForTrigger` call.
   *
   * Keyed `<entityId>:<field>`; the value is the rule that took it. A rule whose actions write a
   * field already claimed by an earlier (higher-priority) rule yields instead of writing — one
   * budget move per campaign per tick, decided by declared order rather than by row order.
   *
   * Absent ⇒ no arbitration, which is what every single-rule caller (the test endpoint, the
   * per-rule replay) wants: they are not racing anyone.
   */
  claims?: Map<string, string>
  /**
   * RA.AUTO — evaluate a DISABLED rule anyway, without enabling it.
   *
   * `enabled` is the gate on whether a rule runs by itself, and it must stay that. But the
   * question "what would this do if I turned it on" is the whole point of a simulation, and a
   * disabled rule is the main thing anyone wants to ask it about.
   *
   * Before this existed, the only way to answer it was the `/automation-rules/:id/test` route's
   * trick of writing `enabled: true`, evaluating, and writing it back in a `finally` — which put
   * a real armed rule in the database for the duration, against an evaluator cron that ticks
   * every 15 minutes, and left the rule armed for good if the process died in between.
   *
   * ONLY ever combined with `forceDryRun: true` by its callers. Nothing here enforces that
   * pairing, so a future caller must keep it: this flag says "ignore the gate", not "it is safe".
   */
  ignoreEnabled?: boolean
  /**
   * R3 (MCP full control, part 06 gap 6) — a PREVIEW: evaluate and report, and leave nothing behind.
   *
   * No `AutomationRuleExecution` row, no `evaluationCount` / `matchCount` / `executionCount` / `last*At`, no refusal
   * record, no suggestion and no "rule fired" event. The graduation gate (gate-status and graduate in
   * advertising.routes.ts) counts those numbers — 10 evaluations, 1 match — and the daily cap counts those rows, so a
   * preview that wrote them could open the road to Auto, or spend the rule's own cap, without the rule ever running on
   * a tick. Always a dry run: an action nothing records must never act.
   *
   * Set by the Test route and `simulateOneRule`. Every tick leaves it unset and records exactly as before.
   *
   * R8 — and it notifies nobody: handlers get `meta.preview`, and `notify` / `alert_operator` report whom they would
   * reach instead of ringing every operator's bell (which a tick's dry run still does, by design).
   */
  noPersist?: boolean
  /**
   * A replenishment rule as it stands in an open form, NOT stored (Rules › "Test on today's data",
   * replenishment/rule-draft-test.service.ts): it is evaluated in place of a stored one. Always a preview, whatever else the caller says:
   * a dry run that writes nothing and tells nobody. `ruleId` is then only the name the actions see. Its runs a day are the caller's to count.
   */
  draft?: DraftRule
}

export interface DraftRule { trigger: string; conditions: unknown; actions: unknown; maxValueCentsEur: number | null }

export interface EvaluateRuleResult {
  ruleId: string
  matched: boolean
  /**
   * EA7 added `YIELDED`: the rule matched, and a higher-priority rule in the same tick had already
   * claimed the field it writes. Deliberately its OWN status — it is not NO_MATCH (the rule did
   * apply) and not CAP_EXCEEDED (nothing was refused; another rule simply went first).
   */
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'DRY_RUN' | 'NO_MATCH' | 'CAP_EXCEEDED' | 'YIELDED'
  actionResults: ActionResult[]
  durationMs: number
  executionId?: string
  errorMessage?: string
}

/**
 * Evaluate one rule against a context. The full lifecycle:
 *   1. Load the rule (including counters + caps)
 *   2. Match conditions; if none match, increment evaluationCount
 *      and return NO_MATCH (no execution row written)
 *   3. Enforce maxExecutionsPerDay
 *   4. Dispatch each action through its handler
 *   5. Enforce maxValueCentsEur per spend-action
 *   6. Persist AutomationRuleExecution + update rule counters
 *
 * The function returns even on failure — caller (cron / route)
 * decides whether to surface the failure to the operator.
 */
// Phase 2 — extract campaign/marketplace context from the trigger payload for SSE events.
function extractExecutionContext(ctx: unknown): { marketplace: string | null; campaignId: string | null; campaignName: string | null; externalCampaignId: string | null } {
  const c = ctx as Record<string, unknown> | null | undefined
  const camp = c?.campaign as Record<string, unknown> | undefined
  return {
    marketplace: (c?.marketplace as string | null) ?? null,
    campaignId: (camp?.id as string | null) ?? null,
    campaignName: (camp?.name as string | null) ?? null,
    externalCampaignId: (camp?.externalCampaignId as string | null) ?? null,
  }
}

/**
 * AUTO.P0 — the entity a refusal was noticed on, for the refusal record's last-instance fields.
 *
 * Deliberately narrow: it names the campaign when the trigger context carries one and nothing
 * otherwise. Half the advertising triggers are account-grain — a SCHEDULE context is
 * `{ budget, trigger, marketplace }` with no entity at all — and inventing one from the
 * marketplace would put a refusal on a row it did not happen to.
 */
function refusalEntityOf(ctx: unknown): { entityType?: string | null; entityId?: string | null } {
  const c = ctx as Record<string, unknown> | null | undefined
  const campaignId = (c?.campaign as Record<string, unknown> | undefined)?.id
  if (typeof campaignId === 'string' && campaignId) return { entityType: 'CAMPAIGN', entityId: campaignId }
  const targetId = (c?.adTarget as Record<string, unknown> | undefined)?.id
  if (typeof targetId === 'string' && targetId) return { entityType: 'AD_TARGET', entityId: targetId }
  return {}
}

/** ONE BRAIN AB-6 — the refusal reason of each lever holder (follow-up of #527: each named as what it is). */
const HELD_REASON: Record<LeverHolder, string> = { productBrain: 'BRAIN_OWNED', ownerLock: 'OWNER_LOCKED', bidBrain: 'BID_BRAIN' }
/** The words of a held-lever reason when no skip said its own. */
const HELD_WORDS: Record<string, string> = {
  BRAIN_OWNED: 'a product\'s brain owns that lever',
  OWNER_LOCKED: 'the Owner holds that lever at his own value',
  BID_BRAIN: 'the bid brain runs those keyword bids',
}

/**
 * ONE BRAIN AB-6 — record, per holder and lever, the writes this run left to their lever's holder, each named as what it
 * is (follow-up of #527): `BRAIN_OWNED:<lever>` a product's brain owns it, `OWNER_LOCKED:<lever>` the Owner holds it at
 * his own value, `BID_BRAIN:bids` the bid brain runs the campaign's keyword bids — the refusal record automation-activity
 * reads. A skip is not a failure: the rule matched and its lever has another owner. A rule that does not write (a dry run)
 * is counted once a day per reason (BB-9's rule for its cap); a writing rule counts each write it left. Never throws.
 */
async function recordLeverHeld(rule: { id: string; name: string }, actionResults: ActionResult[], dryRun: boolean, context: unknown): Promise<void> {
  try {
    const { ruleResultLeverSkips } = await import('./advertising/brain/rule-skips.js')
    const held = new Map<string, { n: number; why: string | null }>()
    for (const r of actionResults) {
      const out = r.output as { brainSkip?: { holder?: unknown; lever?: unknown; reason?: unknown }; brainSkips?: { sample?: Array<{ holder?: unknown; lever?: unknown; why?: unknown }> } } | undefined
      const said = (holder: string, lever: string): string | null => {
        const own = out?.brainSkip
        if (own?.holder === holder && own.lever === lever && typeof own.reason === 'string') return own.reason
        const hit = out?.brainSkips?.sample?.find((x) => x.holder === holder && x.lever === lever && typeof x.why === 'string')
        return hit ? (hit.why as string) : null
      }
      for (const [holder, byLever] of Object.entries(ruleResultLeverSkips(r)) as Array<[LeverHolder, Record<string, number>]>) {
        for (const [lever, n] of Object.entries(byLever ?? {})) {
          const key = `${HELD_REASON[holder]}:${lever}`
          const cur = held.get(key) ?? { n: 0, why: null }
          held.set(key, { n: cur.n + (n ?? 0), why: cur.why ?? said(holder, lever) })
        }
      }
    }
    for (const [key, { n, why }] of held) {
      if (n <= 0) continue
      const reason = key as RefusalReason
      const lever = key.slice(key.indexOf(':') + 1)
      if (dryRun && await refusalRecordedToday(rule.id, reason)) continue
      await recordAutomationRefusal({
        actorId: rule.id,
        reason,
        count: dryRun ? 1 : n,
        detail: `${rule.name} left ${n} write${n === 1 ? '' : 's'} on its ${lever} lever alone — ${why ?? HELD_WORDS[key.slice(0, key.indexOf(':'))] ?? 'its lever has another owner'} (one owner per lever).${dryRun ? ' It proposes and does not write, so it is counted once a day.' : ''}`,
        ...refusalEntityOf(context),
      })
    }
  } catch (err) {
    logger.warn('[automation-rule] could not record the writes left to their lever\'s holder', { ruleId: rule.id, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * 1f — the graduation ceiling of the actions an advertising rule is about to run (`ads-graduation.ts`, the
 * function the set-time check uses), with the business's protected terms counted as the set-time check counts them
 * (R2: a D2 harvest rule on Auto acts inside its caps only with them; the ceiling of a negation is PROPOSE either way).
 * Fails CLOSED: a ceiling that cannot be computed proposes rather than acts.
 */
async function adsRunTimeCeiling(actions: unknown, opts: { harvestAutoConfirmed?: boolean } = {}): Promise<{ maxLevel: import('./advertising/ads-autonomy.js').AutonomyLevel; blockedBy: string[] }> {
  try {
    const { graduationCeiling } = await import('./advertising/ads-graduation.js')
    const actionTypes = (Array.isArray(actions) ? actions : [])
      .map((a) => String((a as { type?: unknown } | null)?.type ?? '')).filter(Boolean)
    // D1 — the actions themselves: only the Negative Targeting page's stop-waste shape may act on Auto (ads-graduation-stopwaste.ts).
    let verdict = graduationCeiling({ actionTypes, hasKeywordProtections: false, actions })
    // R2 (Keyword Harvest release review) — the business's protected terms are counted as the set-time check counts them
    // (ads-rule-crud.service.ts adsRuleLevelRefusal), only for actions whose ceiling they lift (D2's harvest rule: Auto
    // inside its caps once protected terms exist). A count that fails falls into the catch below: it proposes.
    // Release safety (Keyword Harvest re-review): the lift applies only to a harvest rule a person set to Auto through the
    // harvest path after this release (its `harvestAuto` mark, harvest/rule-reach.ts). Every other harvest rule at Auto —
    // legacy rows, a level saved another way — keeps asking exactly as before.
    if (verdict.maxLevel !== 'AUTO' && opts.harvestAutoConfirmed === true) {
      const withProtections = graduationCeiling({ actionTypes, hasKeywordProtections: true, actions })
      if (withProtections.maxLevel === 'AUTO' && await prisma.adKeywordProtection.count({ where: { mode: 'WHITELIST' } }) > 0) verdict = withProtections
    }
    return { maxLevel: verdict.maxLevel, blockedBy: verdict.blockedBy }
  } catch (err) {
    logger.error('[automation-rule] AUTO ceiling could not be computed — proposing instead of acting', {
      error: err instanceof Error ? err.message : String(err),
    })
    return { maxLevel: 'PROPOSE', blockedBy: [] }
  }
}

type StoredRule = NonNullable<Awaited<ReturnType<typeof prisma.automationRule.findUnique>>>
/** A rule of a form in the shape of a stored one: off, in dry run, with no limit of runs. */
const draftRow = (id: string, draft: DraftRule): StoredRule => ({
  id, name: 'Not saved', domain: 'replenishment', enabled: false, dryRun: true, autonomyLevel: null, maxExecutionsPerDay: null, maxWritesPerDay: null,
  trigger: draft.trigger, conditions: draft.conditions, actions: draft.actions, maxValueCentsEur: draft.maxValueCentsEur,
} as unknown as StoredRule)

export async function evaluateRule(input: EvaluateRuleArgs): Promise<EvaluateRuleResult> {
  const args: EvaluateRuleArgs = input.draft ? { ruleId: input.ruleId, context: input.context, draft: input.draft, forceDryRun: true, isTestRun: true, ignoreEnabled: true, noPersist: true } : input
  const startedAt = Date.now()
  const rule = args.draft ? draftRow(args.ruleId, args.draft) : await prisma.automationRule.findUnique({ where: { id: args.ruleId } })
  if (!rule) {
    return {
      ruleId: args.ruleId,
      matched: false,
      status: 'FAILED',
      actionResults: [],
      durationMs: Date.now() - startedAt,
      errorMessage: 'Rule not found',
    }
  }
  if (!rule.enabled && !args.ignoreEnabled) {
    return {
      ruleId: rule.id,
      matched: false,
      status: 'FAILED',
      actionResults: [],
      durationMs: Date.now() - startedAt,
      errorMessage: 'Rule disabled',
    }
  }
  // 4l (review 2.7) — OFF means off: a rule whose level is OFF is not evaluated and writes nothing, whatever `enabled`
  // and `dryRun` say (resolveAutonomy used to fall back to dryRun, so OFF + enabled + dryRun=false ran as AUTO). The
  // tick never loads one (evaluateAllRulesForTrigger); this holds for any other caller. A preview still evaluates.
  if (rule.autonomyLevel === 'OFF' && !args.noPersist) {
    return {
      ruleId: rule.id,
      matched: false,
      status: 'FAILED',
      actionResults: [],
      durationMs: Date.now() - startedAt,
      errorMessage: 'Rule is Off',
    }
  }

  // Replenishment › Rules: one level for ALL its rules, a ceiling (services/replenishment/automation-state.service.ts). Read at
  // each evaluation, so lowering it holds at once, also in the middle of a tick. A preview still evaluates.
  const ceiling = rule.domain === 'replenishment' && !args.noPersist ? await (await import('./replenishment/automation-state.service.js')).readCeiling() : 'AUTO'
  if (ceiling === 'OFF') {
    return { ruleId: rule.id, matched: false, status: 'FAILED', actionResults: [], durationMs: Date.now() - startedAt, errorMessage: 'All replenishment rules are Off' }
  }

  // EA1/EA2 — advertising builder rules store a UI-friendly shape (nested condition groups +
  // slug action types). Translate to the engine-native shape in-memory so the conditions-tree
  // + ACTION_HANDLERS below run it unchanged. Domain-gated: replenishment rules are untouched.
  // EA3 — capture the builder's per-rule control BEFORE translation overwrites the actions:
  // control='manual' forces propose-only (suggest), never auto-applies, even once graduated live.
  let adsManualSuggest = false
  // Release safety — a harvest rule's Auto is its own only once a person picked it through the harvest path (its mark,
  // read here before the translation replaces the stored action).
  let harvestAutoConfirmed = false
  if (rule.domain === 'advertising') {
    const a0 = (Array.isArray(rule.actions) ? rule.actions[0] : null) as { control?: string; harvestAuto?: { confirmedAt?: unknown } | null } | null
    adsManualSuggest = a0?.control === 'manual'
    harvestAutoConfirmed = typeof a0?.harvestAuto?.confirmedAt === 'string' && !!a0.harvestAuto.confirmedAt
    const { maybeTranslateAdsRule } = await import('./advertising/ads-rule-adapter.service.js')
    const translated = maybeTranslateAdsRule(rule as { id: string; actions?: unknown; conditions?: unknown })
    // P2.1 — a builder rule with an untranslatable condition FAILS CLOSED. The adapter used to
    // drop the condition, and a dropped AND-condition makes a rule looser — "negate at ACOS > 80%"
    // would have negated at any ACOS. The save routes refuse these with a 400 now, so this branch
    // only fires for rules written around the API; it evaluates as no-match, never as loosened.
    if (translated?.untranslatable?.length) {
      if (!args.noPersist) await prisma.automationRule.update({
        where: { id: rule.id },
        data: { evaluationCount: { increment: 1 }, lastEvaluatedAt: new Date() },
      })
      return {
        ruleId: rule.id,
        matched: false,
        status: 'NO_MATCH',
        actionResults: [],
        durationMs: Date.now() - startedAt,
      }
    }
    if (translated) {
      /**
       * BP.P4b — multi-block rules select PER CONTEXT: blocks are checked in the builder's own
       * order and the FIRST block whose conditions match this context acts — its action, not
       * `groups[0]`'s. (The old translation flattened every block's conditions into one AND-list
       * and always ran block 1's action, so a two-block rule was silently mangled.) When no
       * block matches, the first block's conditions are installed and the shared no-match path
       * below reports it — correct by construction, since "no block matched" implies block 1
       * did not. Stated in the builder UI beside "+ Criteria".
       */
      if (translated.blocks && translated.blocks.length > 1) {
        const { evaluateConditions: evalBlock } = await import('./automation/conditions-tree.js')
        const chosen = translated.blocks.find((b) => evalBlock((b.conditions ?? null) as never, args.context))
          ?? translated.blocks[0]
        rule.conditions = chosen.conditions as never
        rule.actions = chosen.actions as never
      } else {
        rule.conditions = translated.conditions as never
        rule.actions = translated.actions as never
      }
    }
  }

  // W7.3 — accept either the legacy flat-list shape OR a tree node
  // (and / or / not / leaf). evaluateConditions auto-detects and
  // dispatches. Backwards compatible: every existing rule keeps
  // evaluating exactly as before.
  const { evaluateConditions } = await import(
    './automation/conditions-tree.js'
  )
  const matched = evaluateConditions(
    (rule.conditions ?? null) as never,
    args.context,
  )

  // Always increment evaluationCount, even on no-match. Helps the UI
  // surface "this rule fires every X minutes but never matches".
  // R3 — except for a preview: the graduation gate counts this number.
  if (!args.noPersist) await prisma.automationRule.update({
    where: { id: rule.id },
    data: { evaluationCount: { increment: 1 }, lastEvaluatedAt: new Date() },
  })

  if (!matched) {
    return {
      ruleId: rule.id,
      matched: false,
      status: 'NO_MATCH',
      actionResults: [],
      durationMs: Date.now() - startedAt,
    }
  }

  /**
   * EA7 — PRIORITY ARBITRATION. Does an earlier rule in this tick already own what we write?
   *
   * 🔴 The problem this fixes: two rules matching the same campaign both wrote it, and the one
   * that "won" was whichever the database returned last. Measured on this account, every campaign
   * has 12+ actors on its bids and 4+ on its budget; the conflict detector could see all of it and
   * nothing could arbitrate. `Trim budget on weak ACOS` and `Boost budget on profitable campaigns`
   * are the live pair — different triggers, opposite directions, same field.
   *
   * A yield is recorded, never silent. `YIELDED` is a third outcome beside NO_MATCH (the rule did
   * not apply) and a gate refusal (the rule applied and was stopped) — collapsing it into either
   * would misreport why nothing happened, which is the whole class of defect this page exists to
   * remove.
   *
   * Entity grain is the CAMPAIGN, because that is the grain every ads action ultimately lands on
   * and the grain the conflict detector already reasons at.
   */
  if (args.claims && rule.domain === 'advertising') {
    const { ACTION_WRITES_FIELD } = await import('./advertising/ads-conflicts.service.js')
    /**
     * The campaign this context is about, read directly rather than through `contextIdentity` —
     * that function needs per-tick lookup maps its callers build, which this scope does not have.
     *
     * ⚠ A search-term context carries only `searchTerm.externalCampaignId`, and translating that
     * to a local id needs the same map. Those contexts therefore do NOT arbitrate yet, and that is
     * stated rather than hidden: the collisions this exists for — two rules on one campaign's
     * budget or bids — are campaign-grain, which is the case covered here.
     */
    const c = args.context as { campaign?: { id?: string | null } }
    const entity = c?.campaign?.id ?? null
    if (entity) {
      const acts = (Array.isArray(rule.actions) ? rule.actions : []) as Array<{ type?: unknown }>
      const fields = [...new Set(acts
        .map((a) => ACTION_WRITES_FIELD[String(a?.type ?? '')]?.field)
        .filter((f): f is NonNullable<typeof f> => !!f))]
      const taken = fields.find((f) => args.claims!.has(`${entity}:${f}`))
      if (taken) {
        const winner = args.claims.get(`${entity}:${taken}`)
        if (!args.noPersist) await prisma.automationRule.update({
          where: { id: rule.id },
          data: { lastMatchedAt: new Date(), matchCount: { increment: 1 } },
        })
        return {
          ruleId: rule.id,
          matched: true,
          status: 'YIELDED',
          actionResults: [],
          durationMs: Date.now() - startedAt,
          errorMessage: `Yielded ${taken} on this campaign to a higher-priority rule (${winner})`,
        }
      }
      // We take the fields we write, so later rules in this tick yield to us.
      for (const f of fields) args.claims.set(`${entity}:${f}`, rule.id)
    }
  }

  // Daily-cap enforcement before dispatching anything.
  //
  // ADX.1 — this block used to be a self-ratcheting counter, and it took the whole
  // automation engine down for months without a single visible symptom.
  //
  // The bug: the cap counted EVERY execution row for today, and then, on rejection,
  // WROTE ANOTHER execution row. So the moment a rule reached its cap, each following
  // tick appended a CAP_EXCEEDED row, which raised the number the next tick compared
  // against. The count could never fall back within a day, and every rejection fed the
  // thing doing the rejecting. Measured on prod 2026-08-04: 693,503 FAILED executions,
  // 0 SUCCESS ever; one cap-2 rule had 2 legitimate runs and 790 self-inflicted
  // rejections in a single day; 96.4% of all engine work was the engine refusing itself.
  //
  // Two changes close it:
  //   1. A cap rejection no longer writes an execution row. Executions record work that
  //      happened; a refusal is not work. This alone breaks the feedback loop.
  //   2. The count ignores historical CAP_EXCEEDED rows, so the ~693k already on prod
  //      don't keep the cap tripped until they're purged.
  //
  // Deliberately NOT changed: dry-run executions still count toward the cap. Excluding
  // them looks right (a dry-run spends nothing) but this cap is also the only bound on
  // evaluation churn — a rule can match once per entity per tick, and with 216 campaigns
  // an uncapped dry-run rule would write tens of thousands of rows a day. The cap governs
  // both live actions and dry-run churn; SPEND is bounded separately by maxValueCentsEur
  // and maxDailyAdSpendCentsEur. The right fix for "the cap is too tight" is a correctly
  // sized cap, not an exempt category.
  //
  // CAP (2026-08-14) — and then the exclusion above silently disabled the whole cap.
  //
  // `NOT: { errorMessage: 'X' }` compiles to `NOT (errorMessage = 'X')`, which in SQL's
  // three-valued logic is **NULL — not TRUE** — for the null `errorMessage` that every
  // SUCCESS and DRY_RUN row carries. So the clause meant to exclude ~693k refusals
  // excluded every real execution as well. Measured on prod: the old form matched **0**
  // of 956,629 rows in 60 days; the null-safe form matches **262,925**, still excluding
  // all 693,704 refusals. No cap had bound anything since 2026-08-04.
  //
  // 🔴 This was armed SECOND, on purpose. Turning it on against the caps as they stood
  // would have capped 18 of 21 enabled rules immediately, 8 of them on AUTO — because
  // the caps were sized in a different unit from what this counts. One evaluator tick
  // emits one context PER ACTIVE MARKETPLACE (9 here), so a SCHEDULE rule doing one
  // logical run per tick writes 9 rows, and 864 in a day; `Daily automation digest`
  // carried a cap of 1 against 811 rows. The 21 caps were re-sized in the ROWS unit
  // first (2026-08-14, `docs/2026-08-14-cap-sizing.md` §6, `scripts/_cap-apply.mts`),
  // and only then was this clause fixed. Reversing that order caps a safety rule.
  //
  // When excluding a value from a NULLABLE column anywhere, always spell out the null
  // branch. This is the fourth place in this codebase the bare `NOT` has cost us.
  if (rule.maxExecutionsPerDay != null) {
    const dayStart = new Date()
    dayStart.setUTCHours(0, 0, 0, 0)
    const todayCount = await prisma.automationRuleExecution.count({
      where: {
        ruleId: rule.id,
        startedAt: { gte: dayStart },
        // Never count refusals — including the pre-ADX.1 rows still on prod. The null
        // branch is not optional: without it this counts nothing at all.
        //
        // Imported, not spelled out here, because the Negative Targeting page reports on
        // THIS predicate. It used to keep its own copy of the clause, which meant it was
        // measuring SQL rather than the engine and went on calling the counter broken for
        // hours after it was fixed. One implementation, both readers.
        ...notCapRefusal(),
      },
    })
    if (todayCount >= rule.maxExecutionsPerDay) {
      // R3 — a preview reports the cap and records nothing: it was not refused, it only asked.
      if (args.noPersist) {
        return {
          ruleId: rule.id,
          matched: true,
          status: 'CAP_EXCEEDED',
          actionResults: [],
          durationMs: Date.now() - startedAt,
          errorMessage: 'DAILY_CAP_EXCEEDED',
        }
      }
      // BB-9 — a rule that does not write (PROPOSE, OBSERVE) is counted once a day: its first refusal is recorded and
      // published as below, every later match that day is refused silently. 'GALE IT — share of voice' (cap 1) logged
      // 425 refusals in two days, one per keyword it matched, and the count read as if the cap — not the rule — decided
      // its reach. A writing (AUTO) rule still counts each refusal: there the count is the reach its cap takes away.
      // The cap itself is unchanged.
      const { resolveAutonomy: levelOf, levelActs: writes } = await import('./advertising/ads-autonomy.js')
      const oncePerDay = !writes(levelOf(rule as { enabled: boolean; dryRun: boolean; autonomyLevel?: string | null }))
      if (oncePerDay && await refusalRecordedToday(rule.id, 'DAILY_CAP_EXCEEDED')) {
        return {
          ruleId: rule.id,
          matched: true,
          status: 'CAP_EXCEEDED',
          actionResults: [],
          durationMs: Date.now() - startedAt,
          errorMessage: 'DAILY_CAP_EXCEEDED',
        }
      }
      // AUTO.P0 — the durable half. The publish below reaches an in-process 50-event, 5-minute
      // ring buffer on one instance, which is why the `capped` chip has rendered 0 for every rule
      // since 2026-08-04 while rules were being refused tens of thousands of times a day. NOT an
      // execution row — ADX.1 removed that for good reason (the cap counted its own refusals and
      // ratcheted itself); this is an aggregated counter that can never feed back into the cap.
      // Awaited when counted once a day, so the next match (the next keyword of this tick) already sees it.
      const recorded = recordAutomationRefusal({
        actorId: rule.id,
        reason: 'DAILY_CAP_EXCEEDED',
        detail: `${rule.name} reached its daily cap of ${rule.maxExecutionsPerDay} and was refused. Further matches today are refused, not queued.${oncePerDay ? ' It proposes and does not write, so it is counted once a day.' : ''}`,
        ...refusalEntityOf(args.context),
      })
      if (oncePerDay) await recorded
      // No execution row: that is the bug. Still publish to the activity feed so a
      // capped rule is visible rather than silent.
      void import('./ads-execution-events.service.js').then(m => {
        const ctx = extractExecutionContext(args.context)
        m.publishAdsExecution({ type: 'automation.rule.fired', executionId: null, ruleId: rule.id, ruleName: rule.name, trigger: rule.trigger, status: 'CAP_EXCEEDED', dryRun: rule.dryRun, durationMs: Date.now() - startedAt, ...ctx, actionCount: 0, ts: Date.now() })
      }).catch(() => {})
      return {
        ruleId: rule.id,
        matched: true,
        status: 'CAP_EXCEEDED',
        actionResults: [],
        durationMs: Date.now() - startedAt,
        errorMessage: 'DAILY_CAP_EXCEEDED',
      }
    }
  }

  // ADX N2 — the intensity dial resolves the rule's effective level. `enabled` still gates
  // evaluation upstream, and when autonomyLevel is missing or unrecognised resolveAutonomy
  // falls back to the old dryRun binary — so a row written by an older deploy behaves
  // exactly as it did before.
  const { resolveAutonomy, levelActs, levelProposes } = await import('./advertising/ads-autonomy.js')
  const declared = resolveAutonomy(rule as { enabled: boolean; dryRun: boolean; autonomyLevel?: string | null })

  // ADX N2 — account-wide SUGGEST (shouldForceDryRun) DEMOTES an AUTO rule to PROPOSE
  // rather than silencing it. Getting this wrong is not hypothetical: the first cut of
  // this change made an AUTO rule go quiet under forceDryRun, and the ADX.2 test written
  // for exactly that case caught it. A mode whose entire purpose is "nothing acts,
  // everything asks" must not stop things asking.
  //
  // An OBSERVE rule stays OBSERVE. The operator has said they do not want proposals from
  // that one, and an account-level setting should not override a per-rule instruction
  // that is already quieter than it.
  let level: typeof declared = args.forceDryRun && declared === 'AUTO' ? 'PROPOSE' : declared
  if (ceiling === 'PROPOSE' && level === 'AUTO') level = 'PROPOSE'

  // 1f (review 2.7) — the graduation ceiling binds at RUN time too. It bound only when a level was SET
  // (`adsRuleLevelRefusal`), so a rule that reached AUTO another way — `PATCH {enabled, dryRun:false}`, a row
  // written by an older deploy, actions edited after the rule graduated — acted with actions the ceiling keeps
  // below AUTO (pause_target, negatives, anything unclassified). Judged on the actions about to run (after the
  // translation above picked this context's block), by the same function the set-time check uses.
  // A demotion, not a refusal: the rule still evaluates and PROPOSES, so a person gets the suggestion.
  if (level === 'AUTO' && rule.domain === 'advertising' && !args.noPersist) {
    const ceiling = await adsRunTimeCeiling(rule.actions, { harvestAutoConfirmed })
    if (ceiling.maxLevel !== 'AUTO') {
      logger.warn('[automation-rule] action above its AUTO ceiling — execution demoted', {
        ruleId: rule.id, ruleName: rule.name, to: ceiling.maxLevel, blockedBy: ceiling.blockedBy,
      })
      level = ceiling.maxLevel
    }
  }

  // CAP (2026-08-14) — the write cap, in the unit damage is measured in.
  //
  // `maxExecutionsPerDay` above bounds CHURN: it counts execution rows, and a row is one
  // (rule × context) match, so on a 9-marketplace account one logical run costs 9 of them. It is
  // a poor bound on harm. `Trim budget on weak ACOS` walked a campaign €100.00 → €1.00 in 39
  // Amazon writes in one day under a row cap of 10, because its trigger matched about once per
  // tick and its two numbers were never the same quantity.
  //
  // 🔴 Counted by ACTOR, never by `executionId`. `automation-action-handlers.ts:748` passes
  // `executionId: null` on every rule write — 97 rows in 60 days carry one, against 36,219 by
  // actor — so an executionId-keyed cap would read zero for every rule and never bind. That is
  // the same silent-zero this session already fixed once.
  //
  // 🔴 And reaching it DEMOTES rather than refuses. Refusing the whole execution would also refuse
  // the rule's `notify`, which is exactly how `Reduce bids on ACOS spike` disappeared: it carries
  // `maxValueCentsEur = 0`, `0 >= 0` is true on the FIRST action, and it has been failing 100% of
  // its actions — including the notification that would have reported it — in silence. A demoted
  // rule keeps evaluating, keeps proposing and keeps telling you; it just stops writing.
  let writeCapReached = false
  if (rule.maxWritesPerDay != null && levelActs(level) && !args.forceDryRun && !args.noPersist) {
    const dayStart = new Date()
    dayStart.setUTCHours(0, 0, 0, 0)
    const rowsToday = await prisma.advertisingActionLog.count({
      where: { userId: `automation:${rule.id}`, createdAt: { gte: dayStart } },
    })
    // A stop is one decision and many writes: the first of each for a bid does not count (stop-writes-count.ts).
    const writesToday = rowsToday < rule.maxWritesPerDay ? rowsToday
      : Math.max(0, rowsToday - ((await (await import('./advertising/stop-writes-count.js')).firstStopWrites(dayStart)).get(`automation:${rule.id}`) ?? 0))
    if (writesToday >= rule.maxWritesPerDay) {
      writeCapReached = true
      logger.warn('[automation-rule] write cap reached — execution demoted to dry-run', {
        ruleId: rule.id, ruleName: rule.name, writesToday, cap: rule.maxWritesPerDay,
      })
      // AUTO.P0 — recorded under its OWN reason, never folded into DAILY_CAP_EXCEEDED. This is a
      // demotion, not a refusal to run: the rule keeps evaluating, keeps proposing and keeps
      // telling you, and only stops writing. A surface that showed the two as one number would
      // report a working rule as a silenced one.
      void recordAutomationRefusal({
        actorId: rule.id,
        reason: 'WRITE_CAP_REACHED',
        detail: `${rule.name} reached its daily write cap of ${rule.maxWritesPerDay} and was demoted to dry-run for the rest of today. It still evaluates and still proposes; it does not write.`,
        ...refusalEntityOf(args.context),
      })
    }
  }

  // EA3 — Manual-control ads rules are propose-only: force dry-run so they generate suggestions
  // (audit "would do X" rows) but never auto-apply. Automate rules respect the dial + autonomy.
  // R3 — `noPersist` is always a dry run: an action nothing records must never act.
  const dryRun = !levelActs(level) || !!args.forceDryRun || adsManualSuggest || writeCapReached || !!args.noPersist
  const actions = (rule.actions ?? []) as unknown as Action[]
  const actionResults: ActionResult[] = []
  let valueSpentCentsEur = 0
  let anyOk = false
  let anyFailed = false

  for (const action of actions) {
    const handler = ACTION_HANDLERS[action.type]
    if (!handler) {
      actionResults.push({
        type: action.type,
        ok: false,
        error: `Unknown action type: ${action.type}`,
      })
      anyFailed = true
      continue
    }

    // Per-execution value cap enforcement. If this action would push
    // total spend above the cap, abort just THIS action (rule may
    // still have non-spend actions that should run).
    if (rule.maxValueCentsEur != null) {
      const projected = valueSpentCentsEur
      if (projected >= rule.maxValueCentsEur) {
        actionResults.push({
          type: action.type,
          ok: false,
          error: 'VALUE_CAP_EXCEEDED',
        })
        // AUTO.P0 — the third refusal family, and the one already doing visible damage. This sets
        // `anyFailed`, so the execution lands as status='FAILED' with a NULL errorMessage and is
        // indistinguishable from a real breakage. Measured: `Reduce bids on ACOS spike` carries
        // maxValueCentsEur=0, `0 >= 0` is true on its FIRST action, and 1,029 of 1,029 of its
        // "failures" in eight days were this. A rule that is switched off reads as a rule that is
        // broken. Recording it here does not fix the status — that is a separate change with its
        // own blast radius — but it makes the two countable apart for the first time.
        if (!args.noPersist) void recordAutomationRefusal({
          actorId: rule.id,
          reason: 'VALUE_CAP_EXCEEDED',
          detail: `${rule.name} refused its \`${action.type}\` action: this execution had already committed ${projected}¢ against a per-execution cap of ${rule.maxValueCentsEur}¢.${rule.maxValueCentsEur === 0 ? ' The cap is 0¢, so every action of this rule is refused on its first step — the rule is effectively off, not failing.' : ''}`,
          ...refusalEntityOf(args.context),
        })
        anyFailed = true
        continue
      }
    }

    // BID BRAIN BB-9 — on a campaign the brain owns, a bid or placement action becomes the brain's input (a BidDirective,
    // bid-brain/rule-directives.ts) instead of a write; a dry run says what it would ask. Every other campaign runs the
    // action as before. Inert (no read) unless the brain's ceiling is live. A failure is the action's failure, never a
    // fall-through to a write the brain's campaign refuses.
    try {
      const { ruleBrainInput } = await import('./advertising/bid-brain/rule-directives.js')
      const trigger = rule.trigger ?? (getFieldPath(args.context, 'trigger') as string | undefined) ?? null
      const brainInput = await ruleBrainInput(action, args.context, { ruleId: rule.id, trigger, dryRun }, (a) => handler(a as Action, args.context, { dryRun: true, ruleId: rule.id, preview: true }))
      if (brainInput) {
        actionResults.push(brainInput)
        if (brainInput.ok) anyOk = true
        else anyFailed = true
        continue
      }
    } catch (err) {
      actionResults.push({ type: action.type, ok: false, error: `bid brain input: ${err instanceof Error ? err.message : String(err)}` })
      anyFailed = true
      continue
    }

    // ONE BRAIN AB-6 — a lever a product's brain owns (or the Owner locked) on the one campaign this action writes is left
    // before the rule asks: a named skip in place of the write, in a dry run too, so a PROPOSE rule offers no change the
    // brain owns (brain/rule-skips.ts). Inert (no read) unless the brain's ceiling is live and something is enrolled; a
    // holder it cannot read is no skip — the write gate decides. Actions that write several campaigns skip inside.
    if (rule.domain === 'advertising') {
      const { ruleLeverSkip } = await import('./advertising/brain/rule-skips.js')
      const leverSkip = await ruleLeverSkip(action, args.context, { ruleId: rule.id })
      if (leverSkip) {
        actionResults.push(leverSkip)
        anyOk = true
        continue
      }
    }

    try {
      const result = await handler(action, args.context, {
        dryRun, ruleId: rule.id, ...(args.noPersist ? { preview: true } : {}),
        ...(rule.maxValueCentsEur != null ? { valueCapRemainingCentsEur: rule.maxValueCentsEur - valueSpentCentsEur } : {}),
      })
      actionResults.push(result)
      if (result.ok) anyOk = true
      else anyFailed = true
      if (result.estimatedValueCentsEur && result.estimatedValueCentsEur > 0) {
        valueSpentCentsEur += result.estimatedValueCentsEur
      }
    } catch (err) {
      actionResults.push({
        type: action.type,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })
      anyFailed = true
    }
  }

  // ONE BRAIN AB-6 — the writes this run left to their lever's holder, per holder and lever, in the rule's refusal
  // record (automation-activity). A rule that does not write is counted once a day per lever, as its cap refusal is (BB-9).
  if (rule.domain === 'advertising' && !args.noPersist) {
    await recordLeverHeld(rule, actionResults, dryRun, args.context)
  }

  const status: EvaluateRuleResult['status'] = dryRun
    ? 'DRY_RUN'
    : anyFailed && !anyOk
      ? 'FAILED'
      : anyFailed
        ? 'PARTIAL'
        : 'SUCCESS'

  // R3 — a preview ends here: what the rule would have done, with no run row, no counters, no suggestion and no
  // "rule fired" event (see `EvaluateRuleArgs.noPersist`).
  if (args.noPersist) {
    return {
      ruleId: rule.id,
      matched: true,
      status,
      actionResults,
      durationMs: Date.now() - startedAt,
    }
  }

  const exec = await prisma.automationRuleExecution.create({
    data: {
      ruleId: rule.id,
      triggerData: args.context as object,
      actionResults: actionResults as object,
      dryRun,
      status,
      // CAP — a write-capped execution leaves a DURABLE record, unlike a row-cap refusal, which
      // writes no row at all (ADX.1, deliberately) and survives only as a 5-minute ring-buffer
      // event. `status` stays DRY_RUN because that is what it was; this says WHY it was one.
      // Deliberately not 'DAILY_CAP_EXCEEDED', so the row-cap counter still counts it — being
      // demoted is work, and it consumed a context.
      ...(writeCapReached ? { errorMessage: 'WRITE_CAP_REACHED' } : {}),
      finishedAt: new Date(),
      durationMs: Date.now() - startedAt,
    },
    select: { id: true },
  })

  await prisma.automationRule.update({
    where: { id: rule.id },
    data: {
      matchCount: { increment: 1 },
      executionCount: { increment: 1 },
      lastMatchedAt: new Date(),
      lastExecutedAt: new Date(),
    },
  })

  // ES1 — record each proposed action as a Suggestion for operator Approve/Dismiss
  // (deduped per rule×entity×change). Fire-and-forget; never throws.
  //
  // ADX.2 — this used to be gated on `adsManualSuggest`, i.e. actions[0].control === 'manual',
  // a flag only the rule-builder UI sets. Measured on prod 2026-08-04: all 51 advertising rules
  // carry control=<none>, and the only 2 AdsRuleSuggestion rows in existence came from two
  // throwaway rules named "__ea manual 178196…" during EA3 development in June. The Propose
  // pipeline had never produced a suggestion from a real rule.
  //
  // Dry-run and Propose were conflated. `rule.dryRun` yields an execution row you'd have to go
  // looking for; the reviewable artifact was locked behind a flag nothing in production sets. So
  // a dry-run rule was invisible by construction — which is most of why the automation layer
  // felt uncontrollable even where it did run.
  //
  // Now: ANY advertising rule that matched and executed in dry-run proposes. That is what
  // Propose mode means. Volume is bounded by the upsert on (ruleId, entityId, proposedKey) —
  // a recurring 15-min tick refreshes one row rather than piling up duplicates — and
  // generateSuggestionsFromExecution already drops non-actionable results (failed, noChange,
  // skipped, noActiveWindow).
  //
  // Excluded: isTestRun. Not forceDryRun — the cron sets that for the whole account when
  // autonomy is SUGGEST, which is precisely when suggestions are the point.
  // ADX N2 — OBSERVE evaluates and records but stays silent. Without it the only way to
  // quieten a noisy rule is to switch it off, which also stops the evidence you need to
  // decide whether to trust it. adsManualSuggest still forces the propose path for
  // builder rules explicitly marked control='manual'.
  // CAP — `|| writeCapReached`. `levelProposes` is PROPOSE-only, so without this an AUTO rule that
  // hit its write cap would leave a DRY_RUN row and nothing reviewable: it wanted to act, was
  // stopped, and the operator would have no artifact to approve. A capped rule handing over what it
  // would have done is the most useful thing it can do with the rest of its day. Volume is bounded
  // by the existing upsert on (ruleId, entityId, proposedKey), so a 15-min tick refreshes one row.
  if (rule.domain === 'advertising' && dryRun && !args.isTestRun && (levelProposes(level) || adsManualSuggest || writeCapReached)) {
    void import('./advertising/ads-suggestions.service.js').then((m) =>
      m.generateSuggestionsFromExecution({
        ruleId: rule.id, ruleName: rule.name, trigger: rule.trigger, executionId: exec.id,
        context: args.context, actions: actions as unknown as Array<Record<string, unknown>>, actionResults,
      }),
    ).catch(() => {})
  }

  // Phase 2 — publish to SSE activity feed (fire-and-forget; never throws).
  void import('./ads-execution-events.service.js').then(m => {
    const ctx = extractExecutionContext(args.context)
    m.publishAdsExecution({ type: 'automation.rule.fired', executionId: exec.id, ruleId: rule.id, ruleName: rule.name, trigger: rule.trigger, status: status as never, dryRun, durationMs: Date.now() - startedAt, ...ctx, actionCount: actionResults.filter(a => a.ok).length, ts: Date.now() })
  }).catch(() => {})

  return {
    ruleId: rule.id,
    matched: true,
    status,
    actionResults,
    durationMs: Date.now() - startedAt,
    executionId: exec.id,
  }
}

/**
 * Fan out evaluation across every enabled rule for a given trigger +
 * domain. Used by the cron tick and event-driven hooks. Each rule
 * gets the same context; each gets its own EvaluateRuleResult.
 */
export async function evaluateAllRulesForTrigger(args: {
  domain: string
  trigger: string
  context: unknown
  forceDryRun?: boolean
  /**
   * ACR.7 — evaluate ONLY these rules. Before this, callers pre-filtered rules by scope and
   * then called here — which re-queried EVERY enabled rule for the trigger, so the filter was
   * a skip-optimisation and scope was partially decorative. Callers that filter must pass the
   * survivors; omitting the field keeps the old evaluate-everything behaviour for callers
   * that genuinely want it.
   */
  ruleIds?: string[]
}): Promise<EvaluateRuleResult[]> {
  /**
   * EA7 — ORDER. Lower `priority` runs first; `createdAt` breaks ties.
   *
   * 🔴 There was no `orderBy` here at all, so collision outcomes were decided by whatever order
   * Postgres happened to return. The tie-break is `createdAt` precisely so the day priority ships
   * nothing reorders: every rule shares the default of 100 and therefore keeps running in creation
   * order, which is the order it already ran in.
   */
  const rules = await prisma.automationRule.findMany({
    where: {
      domain: args.domain, trigger: args.trigger, enabled: true,
      autonomyLevel: { not: 'OFF' }, // 4l — an OFF rule is not evaluated
      ...(args.ruleIds ? { id: { in: args.ruleIds } } : {}),
    },
    select: { id: true },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  })
  // One claim set per tick, shared by every rule in it — see `EvaluateRuleArgs.claims`.
  const claims = new Map<string, string>()
  const results: EvaluateRuleResult[] = []
  for (const r of rules) {
    results.push(
      await evaluateRule({
        ruleId: r.id,
        context: args.context,
        forceDryRun: args.forceDryRun,
        claims,
      }),
    )
  }
  return results
}
