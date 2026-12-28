/**
 * BO-AUTO AUTO-2 — "Try it" for a rule being edited, saved or not: test its When / If / Then against one of the last
 * bulk jobs that finished (or a schedule's last run), and say what each step would change. It writes nothing: no run row,
 * no counter, no job, no approval. A price or stock step reads the job's preview (count + a few now → new rows).
 */
import prisma from '../../db.js'
import { evaluateConditions, type ConditionsPayload } from './conditions-tree.js'
import { BulkActionService } from '../bulk-action.service.js'
import { BulkActionTemplateService } from '../bulk-action-template.service.js'
import { bulkJobLiveChanges, type LiveChanges } from './bulk-ops-actions.js'
import { bulkJobCompletedContext, bulkJobsFailingContext } from './bulk-ops-triggers.js'

const bulkActionService = new BulkActionService(prisma)
const templateService = new BulkActionTemplateService(prisma)

const FINISHED = ['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'CANCELLED']
const SAMPLE_SIZE = 5

export interface TrySource { id: string; kind: 'job' | 'schedule'; name: string; actionType: string; status: string | null; at: string | null }

/** What "Test against" lists: the last finished bulk jobs, or the schedules that ran last. */
export async function trySources(trigger: string, limit = 10): Promise<TrySource[]> {
  if (trigger === 'schedule_fired') {
    const rows = await prisma.scheduledBulkAction.findMany({
      where: { lastRunAt: { not: null } }, orderBy: { lastRunAt: 'desc' }, take: limit,
      select: { id: true, name: true, actionType: true, lastRunAt: true },
    })
    return rows.map((r) => ({ id: r.id, kind: 'schedule', name: r.name, actionType: r.actionType, status: null, at: r.lastRunAt?.toISOString() ?? null }))
  }
  const rows = await prisma.bulkActionJob.findMany({
    where: { status: { in: FINISHED } }, orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], take: limit,
    select: { id: true, jobName: true, actionType: true, status: true, completedAt: true, createdAt: true },
  })
  return rows.map((r) => ({ id: r.id, kind: 'job', name: r.jobName, actionType: r.actionType, status: r.status, at: (r.completedAt ?? r.createdAt).toISOString() }))
}

/** The context the rule would see: the job's (as the finished-job trigger builds it), a schedule's, or the clock's. */
export async function tryContext(trigger: string, sourceId: string | null): Promise<Record<string, unknown> | null> {
  if (trigger === 'bulk_cron_tick') return { tickAt: new Date().toISOString() }
  // The numbers of this hour: also when few jobs failed, so a person sees what the steps would do.
  if (trigger === 'bulk_jobs_failing') return (await bulkJobsFailingContext()) as unknown as Record<string, unknown>
  if (!sourceId) return null
  if (trigger === 'schedule_fired') {
    const s = await prisma.scheduledBulkAction.findUnique({ where: { id: sourceId }, select: { id: true, name: true, actionType: true, runCount: true, cronExpression: true } })
    return s ? { schedule: s, jobId: null } : null
  }
  const j = await prisma.bulkActionJob.findUnique({ where: { id: sourceId } })
  if (!j) return null
  return bulkJobCompletedContext({
    jobId: j.id, jobName: j.jobName, actionType: j.actionType, channel: j.channel, status: j.status, totalItems: j.totalItems,
    processedItems: j.processedItems, failedItems: j.failedItems, skippedItems: j.skippedItems, progressPercent: j.progressPercent,
    startedAt: j.startedAt, completedAt: j.completedAt, createdBy: j.createdBy,
  }) as unknown as Record<string, unknown>
}

export interface TryStep {
  type: string
  actionType?: string
  templateName?: string
  changes?: LiveChanges
  wouldWaitForApproval?: boolean
  affectedCount?: number
  sampleItems?: Array<{ id: string; sku: string | null; name: string | null; currentValue: unknown; newValue: unknown; status: string; reason?: string }>
  wouldPause?: number
  error?: string
}

type Action = Record<string, unknown>

async function tryStep(action: Action): Promise<TryStep> {
  const type = String(action.type)
  try {
    if (type === 'pause_schedules_matching') {
      const where: Record<string, unknown> = { enabled: true }
      if (typeof action.actionType === 'string') where.actionType = action.actionType
      return { type, wouldPause: await prisma.scheduledBulkAction.count({ where: where as never }) }
    }
    let job: { actionType: string; actionPayload: Record<string, unknown>; filters?: Record<string, unknown> | null; targetProductIds?: string[]; channel?: string } | null = null
    let templateName: string | undefined
    if (type === 'apply_bulk_template') {
      if (typeof action.templateId !== 'string') return { type, error: 'Pick a template' }
      const template = await templateService.getTemplate(action.templateId)
      if (!template) return { type, error: 'The template no longer exists' }
      templateName = template.name
      const filterOverride = action.filters !== undefined ? (action.filters as Record<string, unknown> | null) : undefined
      const s = templateService.applyParameters(template, (action.params ?? {}) as Record<string, unknown>, filterOverride)
      job = { actionType: template.actionType, actionPayload: s.actionPayload as Record<string, unknown>, filters: (s.filters ?? null) as Record<string, unknown> | null, channel: template.channel ?? undefined }
    } else if (type === 'create_bulk_job') {
      if (typeof action.actionType !== 'string') return { type, error: 'Pick a kind of job' }
      job = {
        actionType: action.actionType, actionPayload: (action.actionPayload ?? {}) as Record<string, unknown>,
        filters: (action.filters ?? null) as Record<string, unknown> | null,
        targetProductIds: Array.isArray(action.targetProductIds) ? (action.targetProductIds as string[]) : undefined,
        channel: typeof action.channel === 'string' ? action.channel : undefined,
      }
    }
    if (!job) return { type }
    const changes = bulkJobLiveChanges(job.actionType, job.actionPayload)
    const preview = await bulkActionService.previewJob({ jobName: 'Try it', ...job, filters: job.filters ?? undefined, createdBy: 'automation:try' } as never, SAMPLE_SIZE)
    return {
      type, actionType: job.actionType, templateName, changes,
      wouldWaitForApproval: (changes.prices || changes.stock) && action.requireApproval !== false,
      affectedCount: preview.affectedCount, sampleItems: preview.sampleItems,
    }
  } catch (err) {
    return { type, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Test the rule against the context. Every step is previewed only when the rule matches. */
export async function tryBulkRule(input: { conditions: unknown; actions: unknown; context: Record<string, unknown> }): Promise<{ matched: boolean; steps: TryStep[] }> {
  const matched = evaluateConditions((input.conditions ?? null) as ConditionsPayload, input.context)
  if (!matched) return { matched, steps: [] }
  const actions = Array.isArray(input.actions) ? (input.actions as Action[]) : []
  const steps: TryStep[] = []
  for (const action of actions) steps.push(await tryStep(action))
  return { matched, steps }
}
