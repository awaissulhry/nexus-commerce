/**
 * W7.1 — Bulk-ops action handlers for the AutomationRule engine.
 *
 * Extends the replenishment-domain handler registry with action types
 * the bulk-operations surface uses. Loaded once at module init via
 * `registerBulkOpsActions()`; handlers mutate ACTION_HANDLERS in
 * place so the existing evaluator dispatch keeps working.
 *
 * Action types added:
 *
 *   apply_bulk_template
 *     Fires a saved BulkActionTemplate with operator-supplied params.
 *     The template's actionPayload gets parameters substituted in,
 *     then handed to BulkActionService.createJob → processJob.
 *     Respects dryRun: in dry mode, computes the substituted payload
 *     and returns it as `output.preview` without writing anything.
 *
 *   create_bulk_job
 *     Inline bulk-job creation when the action carries actionType +
 *     actionPayload + filters directly. Used by rules that don't
 *     route through the template library (e.g. "any time stock < 5
 *     on a HELMET, run an INVENTORY_UPDATE +50 reorder buffer").
 *
 *   pause_schedules_matching
 *     Bulk-pauses ScheduledBulkAction rows whose actionType matches.
 *     Used by safety-net rules: "if more than 50 jobs failed in the
 *     last hour, pause all scheduled bulk-actions until investigated".
 *
 * Triggers — string constants only, since trigger emission lives
 * elsewhere (W7.2 wires BulkActionService events to the engine):
 *
 *   bulk_job_completed     emitted from BulkActionService.processJob
 *                          on terminal status (COMPLETED / FAILED /
 *                          PARTIALLY_COMPLETED / CANCELLED)
 *   bulk_jobs_failing      the 15-minute clock counts: 5 or more bulk
 *                          jobs FAILED in the last hour
 *                          (fireBulkJobsFailing); once an hour per rule
 *   schedule_fired         emitted by the schedule worker on each
 *                          successful schedule fire
 *   bulk_cron_tick         15-min recurring tick (mirrors
 *                          replenishment 'cron_tick'), context
 *                          carries domain='bulk-operations'
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import {
  ACTION_HANDLERS,
  getFieldPath,
  type ActionHandler,
} from '../automation-rule.service.js'
import { BulkActionService, bulkJobChangesPrices } from '../bulk-action.service.js'
import { BulkActionTemplateService } from '../bulk-action-template.service.js'
import { BulkApprovalService } from './bulk-approval.service.js'

const bulkActionService = new BulkActionService(prisma)
const templateService = new BulkActionTemplateService(prisma)
const approvalService = new BulkApprovalService(prisma)

export const BULK_OPS_TRIGGERS = [
  'bulk_job_completed',
  'bulk_jobs_failing',
  'schedule_fired',
  'bulk_cron_tick',
] as const

/**
 * The name this start had while nothing counted failed jobs (until 28 December 2026). A rule that carries it never ran, so it must not
 * begin to by itself now that Nexus counts: nothing fires this name. A person opens the rule, chooses "Many bulk jobs fail" again and
 * switches it on. No new rule can take it.
 */
export const OLD_BURST_TRIGGER = 'bulk_job_failed_burst'
export const OLD_BURST_WORDS = 'This rule is from the time when Nexus could not count failed jobs, so it never ran. Open it, choose “Many bulk jobs fail” again, save it and switch it on.'

export type BulkOpsTrigger = (typeof BULK_OPS_TRIGGERS)[number]

export const BULK_OPS_ACTION_TYPES = [
  'apply_bulk_template',
  'create_bulk_job',
  'pause_schedules_matching',
] as const

/**
 * BO-AUTO (AUTO-1) — what a rule's bulk job changes live. A price or stock job made by a rule waits for a person's
 * approval by default (P3 P2-11): the rule queues a BulkAutomationApproval and no job exists until someone approves.
 */
export interface LiveChanges {
  prices: boolean
  stock: boolean
}

/** Override fields that set a price or its rule; fields that set the quantity or the buffer. */
const OVERRIDE_PRICE_KEYS = ['priceOverride', 'followMasterPrice', 'pricingRule', 'priceAdjustmentPercent']
const OVERRIDE_STOCK_KEYS = ['quantityOverride', 'followMasterQuantity', 'stockBuffer']

/**
 * Does a bulk job change live prices or live stock? A template payload may still hold placeholders the override reader
 * refuses, so for an override the field names decide too: a price field is a price change whatever its value.
 */
export function bulkJobLiveChanges(actionType: string | null | undefined, actionPayload: unknown): LiveChanges {
  if (!actionType) return { prices: false, stock: false }
  const payload = (actionPayload && typeof actionPayload === 'object' ? actionPayload : {}) as Record<string, unknown>
  const keys = Object.keys(payload)
  const isOverride = actionType === 'MARKETPLACE_OVERRIDE_UPDATE'
  return {
    prices: bulkJobChangesPrices(actionType, payload) || (isOverride && keys.some((k) => OVERRIDE_PRICE_KEYS.includes(k))),
    stock: actionType === 'INVENTORY_UPDATE' || (isOverride && keys.some((k) => OVERRIDE_STOCK_KEYS.includes(k))),
  }
}

/** What a rule's actions change live, together (a template is read for its kind of job). */
export async function ruleLiveChanges(actions: unknown): Promise<LiveChanges> {
  const out: LiveChanges = { prices: false, stock: false }
  if (!Array.isArray(actions)) return out
  for (const a of actions as Array<Record<string, unknown>>) {
    if (!a || typeof a !== 'object') continue
    let c: LiveChanges = { prices: false, stock: false }
    if (a.type === 'create_bulk_job') {
      c = bulkJobLiveChanges(a.actionType as string | undefined, a.actionPayload)
    } else if (a.type === 'apply_bulk_template' && typeof a.templateId === 'string') {
      const template = await templateService.getTemplate(a.templateId)
      if (template) c = bulkJobLiveChanges(template.actionType, template.actionPayload)
    }
    out.prices ||= c.prices
    out.stock ||= c.stock
  }
  return out
}

/** The job a rule would make, kept on its approval so Approve makes exactly this job. */
export interface ResolvedBulkJob {
  jobName: string
  actionType: string
  channel?: string
  actionPayload: Record<string, unknown>
  filters?: Record<string, unknown>
  targetProductIds?: string[]
}

/** A dry run says what the job changes live and whether it would wait for a person. */
function gateWords(action: Record<string, unknown>, actionType: string, actionPayload: unknown): { changes: LiveChanges; wouldWaitForApproval: boolean } {
  const changes = bulkJobLiveChanges(actionType, actionPayload)
  return { changes, wouldWaitForApproval: (changes.prices || changes.stock) && action.requireApproval !== false }
}

/** How many sample rows an approval keeps from the preview made when it was queued. */
const APPROVAL_SAMPLE_SIZE = 5

/**
 * Make the rule's job now, or — for a price or stock job, unless the action says `requireApproval: false` — queue it for
 * a person. A queued job keeps the preview of what it would change when it was queued (count + a few now → new rows).
 * `meta.operatorApproved` (an old approval replaying its handler) always makes the job.
 */
async function runOrQueueJob(
  action: Record<string, unknown>,
  context: unknown,
  meta: { ruleId: string; operatorApproved?: boolean },
  job: ResolvedBulkJob,
  extraOutput: Record<string, unknown>,
): Promise<{ type: string; ok: boolean; output?: unknown; error?: string }> {
  const changes = bulkJobLiveChanges(job.actionType, job.actionPayload)
  const gated = (changes.prices || changes.stock) && action.requireApproval !== false && !meta.operatorApproved
  if (gated) {
    const preview = await bulkActionService.previewJob({ ...job, createdBy: `automation:${meta.ruleId}` } as never, APPROVAL_SAMPLE_SIZE)
    if (preview.affectedCount === 0) {
      return { type: String(action.type), ok: true, output: { ...extraOutput, nothingToChange: true, actionType: job.actionType } }
    }
    const rule = await prisma.automationRule.findUnique({ where: { id: meta.ruleId }, select: { name: true } })
    const approval = await approvalService.create({
      ruleId: meta.ruleId,
      ruleName: rule?.name ?? meta.ruleId,
      triggerPayload: (context && typeof context === 'object' ? context : {}) as Record<string, unknown>,
      actionPlan: [{ ...action, resolvedJob: job, changes, preview: { affectedCount: preview.affectedCount, sampleItems: preview.sampleItems } }],
      threshold: 'manual',
      createdBy: `automation:${meta.ruleId}`,
    })
    return {
      type: String(action.type),
      ok: true,
      output: { ...extraOutput, waitingForApproval: true, approvalId: approval.id, affectedCount: preview.affectedCount, actionType: job.actionType, changes },
    }
  }
  const created = await bulkActionService.createJob({ ...job, createdBy: `automation:${meta.ruleId}` } as never)
  void bulkActionService.processJob(created.id).catch((err) => {
    logger.warn(
      `[automation:${meta.ruleId}] processJob ${created.id} failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  })
  return { type: String(action.type), ok: true, output: { ...extraOutput, jobId: created.id, actionType: job.actionType } }
}

const apply_bulk_template: ActionHandler = async (action, context, meta) => {
  const templateId =
    (action.templateId as string | undefined) ??
    (getFieldPath(context, 'template.id') as string | undefined)
  if (!templateId) {
    return {
      type: action.type,
      ok: false,
      error: 'apply_bulk_template requires action.templateId',
    }
  }
  const params = (action.params ?? {}) as Record<string, unknown>
  const filterOverride =
    action.filters !== undefined
      ? (action.filters as Record<string, unknown> | null)
      : undefined
  const template = await templateService.getTemplate(templateId)
  if (!template) {
    return {
      type: action.type,
      ok: false,
      error: `Template not found: ${templateId}`,
    }
  }
  let substituted
  try {
    substituted = templateService.applyParameters(
      template,
      params,
      filterOverride,
    )
  } catch (err) {
    return {
      type: action.type,
      ok: false,
      error:
        err instanceof Error ? err.message : `applyParameters failed: ${err}`,
    }
  }
  if (meta.dryRun) {
    return {
      type: action.type,
      ok: true,
      output: {
        dryRun: true,
        templateId,
        templateName: template.name,
        actionType: template.actionType,
        substitutedPayload: substituted.actionPayload,
        filters: substituted.filters,
        ...gateWords(action, template.actionType, substituted.actionPayload),
      },
    }
  }
  try {
    const result = await runOrQueueJob(
      action as Record<string, unknown>,
      context,
      meta,
      {
        jobName: `[automation:${meta.ruleId}] ${template.name}`,
        actionType: template.actionType,
        channel: template.channel ?? undefined,
        actionPayload: substituted.actionPayload as Record<string, unknown>,
        filters: (substituted.filters ?? undefined) as Record<string, unknown> | undefined,
      },
      { templateId, templateName: template.name },
    )
    void templateService.recordUsage(templateId)
    return result
  } catch (err) {
    return {
      type: action.type,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

const create_bulk_job: ActionHandler = async (action, context, meta) => {
  const actionType =
    (action.actionType as string | undefined) ??
    (getFieldPath(context, 'bulk.actionType') as string | undefined)
  if (!actionType) {
    return {
      type: action.type,
      ok: false,
      error: 'create_bulk_job requires action.actionType',
    }
  }
  const actionPayload = (action.actionPayload ?? {}) as Record<string, unknown>
  const filters =
    (action.filters as Record<string, unknown> | null | undefined) ?? null
  const targetProductIds = Array.isArray(action.targetProductIds)
    ? (action.targetProductIds as string[])
    : undefined
  const channel = (action.channel as string | undefined) ?? undefined
  const jobName =
    (action.jobName as string | undefined) ??
    `[automation:${meta.ruleId}] ${actionType}`

  if (meta.dryRun) {
    return {
      type: action.type,
      ok: true,
      output: {
        dryRun: true,
        actionType,
        actionPayload,
        filters,
        channel,
        targetCount: targetProductIds?.length ?? null,
        ...gateWords(action, actionType, actionPayload),
      },
    }
  }
  try {
    return await runOrQueueJob(
      action as Record<string, unknown>,
      context,
      meta,
      {
        jobName,
        actionType,
        channel,
        actionPayload,
        filters: filters ?? undefined,
        targetProductIds,
      },
      {},
    )
  } catch (err) {
    return {
      type: action.type,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

const pause_schedules_matching: ActionHandler = async (action, _context, meta) => {
  const actionType = action.actionType as string | undefined
  // Without a filter the action would pause every schedule — refuse
  // unless the operator explicitly opted in via `confirmAll: true`.
  if (!actionType && action.confirmAll !== true) {
    return {
      type: action.type,
      ok: false,
      error:
        'pause_schedules_matching requires either actionType filter or confirmAll=true',
    }
  }
  const where: { enabled: boolean; actionType?: string } = { enabled: true }
  if (actionType) where.actionType = actionType
  if (meta.dryRun) {
    const count = await prisma.scheduledBulkAction.count({ where })
    return {
      type: action.type,
      ok: true,
      output: { dryRun: true, wouldPause: count, where },
    }
  }
  const result = await prisma.scheduledBulkAction.updateMany({
    where,
    data: { enabled: false, nextRunAt: null },
  })
  return {
    type: action.type,
    ok: true,
    output: { paused: result.count, where },
  }
}

let registered = false

/**
 * Idempotent registration. Called once at API boot from index.ts so
 * the bulk-ops handlers are available to evaluateRule before any
 * trigger fires.
 */
export function registerBulkOpsActions(): void {
  if (registered) return
  registered = true
  ACTION_HANDLERS['apply_bulk_template'] = apply_bulk_template
  ACTION_HANDLERS['create_bulk_job'] = create_bulk_job
  ACTION_HANDLERS['pause_schedules_matching'] = pause_schedules_matching
  logger.info(
    `[automation] registered bulk-ops actions (${BULK_OPS_ACTION_TYPES.length}) and trigger constants (${BULK_OPS_TRIGGERS.length})`,
  )
}
