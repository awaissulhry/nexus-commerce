/**
 * W7.7 — Bulk-automation approval service.
 *
 * Pure CRUD over BulkAutomationApproval rows + the resume path that
 * fires the gated action when an operator approves. Distinct from
 * the AutomationRule evaluator (W4) and the bulk-ops triggers (W7.2)
 * — those produce the data this service queues; this service owns
 * the operator's approve/reject lifecycle.
 *
 * Approve/reject preserve the original triggerPayload + actionPlan
 * so the resumed action sees the exact same context the rule was
 * evaluating against, even if the underlying entity has changed
 * since the gate fired.
 */

import type {
  BulkAutomationApproval,
  PrismaClient,
} from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { ACTION_HANDLERS } from '../automation-rule.service.js'
import { BulkActionService, assertBulkJobPricePermission } from '../bulk-action.service.js'
import type { ResolvedBulkJob } from './bulk-ops-actions.js'

/** A queued approval is a person's decision: the job is made with that person's permissions (S1 F5). */
type Can = (permission: string) => boolean
const allowAll: Can = () => true

const DEFAULT_EXPIRY_HOURS = 24

export interface CreateApprovalInput {
  ruleId: string
  ruleName: string
  triggerPayload: Record<string, unknown>
  actionPlan: Array<Record<string, unknown>>
  threshold: 'value' | 'manual' | 'safety'
  estimatedValueCentsEur?: number | null
  expiresAt?: Date
  createdBy?: string | null
}

export class BulkApprovalService {
  constructor(private prisma: PrismaClient = prisma) {}

  async create(input: CreateApprovalInput): Promise<BulkAutomationApproval> {
    return this.prisma.bulkAutomationApproval.create({
      data: {
        ruleId: input.ruleId,
        ruleName: input.ruleName,
        triggerPayload: input.triggerPayload as never,
        actionPlan: input.actionPlan as never,
        threshold: input.threshold,
        estimatedValueCentsEur: input.estimatedValueCentsEur ?? null,
        expiresAt:
          input.expiresAt ??
          new Date(Date.now() + DEFAULT_EXPIRY_HOURS * 60 * 60 * 1000),
        createdBy: input.createdBy ?? null,
      },
    })
  }

  async list(filters: {
    status?: string
    ruleId?: string
    limit?: number
  } = {}): Promise<BulkAutomationApproval[]> {
    const where: any = {}
    if (filters.status) where.status = filters.status
    if (filters.ruleId) where.ruleId = filters.ruleId
    return this.prisma.bulkAutomationApproval.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: Math.min(Math.max(filters.limit ?? 100, 1), 500),
    })
  }

  async get(id: string): Promise<BulkAutomationApproval | null> {
    return this.prisma.bulkAutomationApproval.findUnique({ where: { id } })
  }

  /**
   * Approve and resume the gated action plan. A step that carries its `resolvedJob` (BO-AUTO AUTO-1: a price or stock
   * job a rule queued) is made as that exact job, checked against the approver's permissions; an older step replays
   * its handler as before. The approver's price right is checked BEFORE the row is claimed, and the row is claimed
   * once (PENDING → APPROVED in one conditional write), so two people pressing Approve make one job, not two.
   */
  async approve(
    id: string,
    approvedBy: string | null,
    can: Can = allowAll,
  ): Promise<BulkAutomationApproval> {
    const row = await this.prisma.bulkAutomationApproval.findUnique({
      where: { id },
    })
    if (!row) throw new Error(`Approval not found: ${id}`)
    if (row.status !== 'PENDING') {
      throw new Error(`Approval is not PENDING (was ${row.status})`)
    }
    if (row.expiresAt < new Date()) {
      throw new Error('Approval has expired')
    }
    const plan = (row.actionPlan as Array<Record<string, unknown>>) ?? []
    for (const action of plan) {
      const job = action.resolvedJob as ResolvedBulkJob | undefined
      if (job) assertBulkJobPricePermission(job, can)
    }
    const claimed = await this.prisma.bulkAutomationApproval.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'APPROVED', approvedBy, approvedAt: new Date() },
    })
    if (claimed.count !== 1) {
      const now = await this.prisma.bulkAutomationApproval.findUnique({ where: { id }, select: { status: true } })
      throw new Error(`Approval is not PENDING (was ${now?.status ?? 'deleted'})`)
    }
    const triggerPayload = row.triggerPayload as unknown
    const actionResults: Array<{
      type: string
      ok: boolean
      output?: unknown
      error?: string
    }> = []
    const bulkActionService = new BulkActionService(this.prisma)
    for (const action of plan) {
      const job = action.resolvedJob as ResolvedBulkJob | undefined
      if (job) {
        try {
          const created = await bulkActionService.createJob({ ...job, createdBy: `automation:${row.ruleId}`, can } as never)
          void bulkActionService.processJob(created.id).catch((err) => {
            logger.warn(`[bulk-approval] processJob ${created.id} failed: ${err instanceof Error ? err.message : String(err)}`)
          })
          actionResults.push({ type: String(action.type ?? '?'), ok: true, output: { jobId: created.id, actionType: job.actionType } })
        } catch (err) {
          actionResults.push({ type: String(action.type ?? '?'), ok: false, error: err instanceof Error ? err.message : String(err) })
        }
        continue
      }
      const handler = ACTION_HANDLERS[action.type as string]
      if (!handler) {
        actionResults.push({
          type: String(action.type ?? '?'),
          ok: false,
          error: `Unknown action type: ${action.type}`,
        })
        continue
      }
      try {
        const r = await handler(action as never, triggerPayload, {
          dryRun: false,
          ruleId: row.ruleId,
          operatorApproved: true,
        })
        actionResults.push({
          type: r.type,
          ok: r.ok,
          output: r.output,
          error: r.error,
        })
      } catch (err) {
        actionResults.push({
          type: String(action.type ?? '?'),
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
    return this.prisma.bulkAutomationApproval.update({
      where: { id },
      data: { resolvedActionResults: actionResults as never },
    })
  }

  /**
   * What an approval would change NOW: a fresh preview of each queued job (count + up to `sampleSize` now → new rows).
   * Reads only. A step without a resolved job (an older row) has no preview.
   */
  async preview(id: string, sampleSize = 25): Promise<{
    approval: BulkAutomationApproval
    steps: Array<{ actionType: string | null; affectedCount: number | null; sampleItems: unknown[]; error?: string }>
  } | null> {
    const approval = await this.get(id)
    if (!approval) return null
    const bulkActionService = new BulkActionService(this.prisma)
    const plan = (approval.actionPlan as Array<Record<string, unknown>>) ?? []
    const steps = []
    for (const action of plan) {
      const job = action.resolvedJob as ResolvedBulkJob | undefined
      if (!job) {
        steps.push({ actionType: null, affectedCount: null, sampleItems: [] })
        continue
      }
      try {
        const p = await bulkActionService.previewJob({ ...job, createdBy: `automation:${approval.ruleId}` } as never, sampleSize)
        steps.push({ actionType: job.actionType, affectedCount: p.affectedCount, sampleItems: p.sampleItems })
      } catch (err) {
        steps.push({ actionType: job.actionType, affectedCount: null, sampleItems: [], error: err instanceof Error ? err.message : String(err) })
      }
    }
    return { approval, steps }
  }

  async reject(
    id: string,
    rejectedBy: string | null,
    reason: string | null,
  ): Promise<BulkAutomationApproval> {
    const row = await this.prisma.bulkAutomationApproval.findUnique({
      where: { id },
    })
    if (!row) throw new Error(`Approval not found: ${id}`)
    if (row.status !== 'PENDING') {
      throw new Error(`Approval is not PENDING (was ${row.status})`)
    }
    return this.prisma.bulkAutomationApproval.update({
      where: { id },
      data: {
        status: 'REJECTED',
        rejectedBy,
        rejectedAt: new Date(),
        rejectedReason: reason,
      },
    })
  }

  /**
   * Auto-expire pending rows past their expiresAt. Called by the
   * approval-cleanup tick or on-demand via the queue UI's
   * "Sweep expired" button.
   */
  async expireStale(): Promise<{ expired: number }> {
    const r = await this.prisma.bulkAutomationApproval.updateMany({
      where: { status: 'PENDING', expiresAt: { lt: new Date() } },
      data: { status: 'EXPIRED' },
    })
    if (r.count > 0) {
      logger.info(`[bulk-approval] auto-expired ${r.count} pending rows`)
    }
    return { expired: r.count }
  }
}
