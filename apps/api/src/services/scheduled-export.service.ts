/**
 * W9.4 — Scheduled exports + delivery hook.
 *
 * Recurring export runs that hand the rendered artifact to a
 * delivery transport. Mirror of W8.4's ScheduledImportService:
 * one-time / recurring / cron-with-start-gate dispatch logic
 * with a tiny per-row firing path.
 *
 * v0 supports delivery='email' (logged to Notification — the
 * actual SMTP/Resend dispatch is gated behind the same
 * NEXUS_ENABLE_OUTBOUND_EMAILS flag the dashboard digest uses,
 * so dev never accidentally fires real mail). delivery='webhook'
 * POSTs the bytes to deliveryTarget. delivery='ftp' is in the
 * schema enum but rejected at create time so operators don't
 * queue a path that doesn't exist yet.
 *
 * EXP-2 (Bulk Operations, 2026-12-08) — safely:
 *  - Every run follows the rights of ONE signed-in person (`createdById`, set from the session at save or by "Save
 *    again", with an audit row). A schedule without one (saved before) leaves money columns out.
 *  - A webhook goes only to an https host on the allowed list (env `EXPORT_WEBHOOK_HOSTS`, comma separated; empty =
 *    none) that resolves to public internet addresses only — checked at save AND on every send (`safePost`: pinned
 *    DNS, no redirects, bounded time). Private, loopback, link-local and metadata addresses are always refused.
 *  - Each run records what happened to the file: SENT · NOTIFICATION_SAVED · NOT_SENT (+ the reason) · FAILED.
 *  - An export set to e-mail is never e-mailed: it is saved as a notification for the schedule's person.
 */

import type { PrismaClient, ScheduledExport } from '@prisma/client'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import {
  ExportWizardService,
  type TargetEntity,
} from './export-wizard.service.js'
import { filePermissions } from './export/export-rights.js'
import { SafeFetchError, assertPublicUrl, safePost } from './net/safe-fetch.js'
import type {
  ColumnSpec,
  ExportFormat,
} from './export/renderers.js'

async function parseCron(
  expression: string,
  options: { tz?: string; currentDate?: Date } = {},
) {
  const mod = await import('cron-parser')
  const parser = (mod as any).default ?? mod
  return parser.parseExpression(expression, {
    tz: options.tz,
    currentDate: options.currentDate,
  })
}

export type DeliveryMode = 'email' | 'webhook' | 'ftp'

export interface CreateScheduledExportInput {
  name: string
  description?: string | null
  format: ExportFormat
  targetEntity: TargetEntity
  columns: ColumnSpec[]
  filters?: Record<string, unknown> | null
  delivery: DeliveryMode
  deliveryTarget?: string | null
  scheduledFor?: string | Date | null
  cronExpression?: string | null
  timezone?: string
  /** The signed-in person (the route reads it from the session, never from the body). */
  createdById?: string | null
}

/** What happened to a run's file. */
export type DeliveryStatus = 'SENT' | 'NOTIFICATION_SAVED' | 'NOT_SENT'
export interface DeliveryOutcome { status: DeliveryStatus; error: string | null }

/** The webhook hosts files may be sent to (env `EXPORT_WEBHOOK_HOSTS`, comma separated). Empty = none. */
export function allowedWebhookHosts(): string[] {
  return (process.env.EXPORT_WEBHOOK_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
}

/**
 * Why a webhook address may not receive files, in plain words, or null when it may (the list and the address form; the
 * public-address check needs DNS and runs separately, at save and on every send).
 */
export function webhookRefusal(address: string | null | undefined): string | null {
  if (!address) return 'The webhook has no address.'
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return 'The webhook address is not a full https:// address.'
  }
  if (url.protocol !== 'https:') return 'The webhook address must start with https://.'
  const allowed = allowedWebhookHosts()
  if (allowed.length === 0) return 'No webhook host is allowed yet. Ask an owner to add the host to the allowed list.'
  if (!allowed.includes(url.hostname.toLowerCase())) return `${url.hostname} is not on the allowed list of webhook hosts.`
  return null
}

const PRIVATE_ADDRESS = 'It points to a private network address. Nexus sends files only to public internet addresses.'

/** The person-facing reason for a refused address (`safeFetch`'s words are about a source link). */
function refusedWords(error: SafeFetchError): string {
  return /public internet address/.test(error.message) ? PRIVATE_ADDRESS : `The webhook address was refused: ${error.message}.`
}

/** A schedule as the Exports page lists it: who its runs follow, and whether they need someone to save it again. */
export interface ScheduledExportRow extends ScheduledExport {
  /** The name of the person the runs follow, or null when nobody saved it since 2026-12-08. */
  personName: string | null
  /** Its runs would hold money columns but follow nobody: "Save this schedule again to include cost columns." */
  needsPerson: boolean
  /** Why its webhook cannot receive files now (allowed list, address form), or null. Not for e-mail. */
  webhookRefusal: string | null
}

export async function computeNextRun(
  row: {
    scheduledFor: Date | null
    cronExpression: string | null
    timezone: string
    runCount: number
  },
  from: Date = new Date(),
): Promise<Date | null> {
  if (!row.cronExpression) {
    if (!row.scheduledFor) return null
    if (row.runCount > 0) return null
    return row.scheduledFor
  }
  const interval = await parseCron(row.cronExpression, {
    tz: row.timezone,
    currentDate: from,
  })
  const cronNext = interval.next().toDate()
  if (row.scheduledFor && cronNext < row.scheduledFor) {
    return row.scheduledFor
  }
  return cronNext
}

const WEBHOOK_TIMEOUT_MS = 30_000

export class ScheduledExportService {
  private exportService: ExportWizardService
  constructor(private prisma: PrismaClient = prisma) {
    this.exportService = new ExportWizardService(prisma)
  }

  async create(input: CreateScheduledExportInput): Promise<ScheduledExport> {
    if (!input.name || !input.name.trim()) {
      throw new Error('name is required')
    }
    if (!['csv', 'xlsx', 'json', 'pdf', 'workbook'].includes(input.format)) {
      throw new Error(`Unknown format: ${input.format}`)
    }
    if (!['product', 'channelListing', 'inventory', 'catalog'].includes(input.targetEntity)) {
      throw new Error(`Unknown targetEntity: ${input.targetEntity}`)
    }
    // A Catalogue workbook is always format 'workbook' with entity 'catalog' (the export wizard's own rule).
    if ((input.format === 'workbook') !== (input.targetEntity === 'catalog')) {
      throw new Error('Unknown format: a Catalogue workbook is always a workbook')
    }
    if (input.format !== 'workbook' && (!Array.isArray(input.columns) || input.columns.length === 0)) {
      throw new Error('columns is required (non-empty)')
    }
    if (!['email', 'webhook', 'ftp'].includes(input.delivery)) {
      throw new Error(`Unknown delivery: ${input.delivery}`)
    }
    if (input.delivery === 'ftp') {
      throw new Error('FTP delivery not yet supported — use email or webhook')
    }
    if (input.delivery === 'webhook') {
      const refusal = webhookRefusal(input.deliveryTarget)
      if (refusal) throw new Error(`webhook delivery refused: ${refusal}`)
      try {
        await assertPublicUrl(input.deliveryTarget!)
      } catch (err) {
        if (err instanceof SafeFetchError) throw new Error(`webhook delivery refused: ${refusedWords(err)}`)
        throw new Error(`webhook delivery refused: the address could not be checked (${err instanceof Error ? err.message : String(err)}).`)
      }
    }
    if (input.delivery === 'email') {
      // Allow blank target — we log to Notification regardless. But if
      // a target is supplied, sanity-check it's something email-shaped
      // so a copy/paste error doesn't silently swallow.
      if (
        input.deliveryTarget &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.deliveryTarget)
      ) {
        throw new Error('email delivery target must be a valid email address')
      }
    }
    const tz = input.timezone ?? 'Europe/Rome'
    if (input.cronExpression) {
      try {
        await parseCron(input.cronExpression, { tz })
      } catch (err) {
        throw new Error(
          `Invalid cron expression '${input.cronExpression}': ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
    if (!input.scheduledFor && !input.cronExpression) {
      throw new Error('Schedule must carry either scheduledFor or cronExpression')
    }
    const scheduledFor = input.scheduledFor ? new Date(input.scheduledFor) : null
    const nextRunAt = await computeNextRun({
      scheduledFor,
      cronExpression: input.cronExpression ?? null,
      timezone: tz,
      runCount: 0,
    })
    return this.prisma.scheduledExport.create({
      data: {
        name: input.name.trim(),
        description: input.description ?? null,
        format: input.format,
        targetEntity: input.targetEntity,
        columns: input.columns as never,
        filters: (input.filters ?? null) as never,
        delivery: input.delivery,
        deliveryTarget: input.deliveryTarget ?? null,
        cronExpression: input.cronExpression ?? null,
        scheduledFor,
        timezone: tz,
        nextRunAt,
        enabled: true,
        createdBy: input.createdById ?? null,
        createdById: input.createdById ?? null,
      },
    })
  }

  /**
   * "Save again": the signed-in person becomes the one whose rights the runs follow. One transaction with an audit row
   * (who, which schedule, the person before and after), because it changes what the files hold.
   */
  async setPerson(id: string, userId: string): Promise<ScheduledExport> {
    const existing = await this.prisma.scheduledExport.findUnique({ where: { id } })
    if (!existing) throw new Error(`ScheduledExport not found: ${id}`)
    const [updated] = await this.prisma.$transaction([
      this.prisma.scheduledExport.update({ where: { id }, data: { createdById: userId } }),
      this.prisma.auditLog.create({
        data: {
          userId,
          entityType: 'ScheduledExport',
          entityId: id,
          action: 'scheduled-export.person',
          before: { createdById: existing.createdById } as never,
          after: { createdById: userId } as never,
          metadata: { name: existing.name } as never,
        },
      }),
    ])
    return updated
  }

  /** The schedules as the page lists them (newest run first due), with who they follow and what stops them. */
  async listRows(filters: { enabled?: boolean; limit?: number } = {}): Promise<ScheduledExportRow[]> {
    const rows = await this.list(filters)
    const ids = [...new Set(rows.map((r) => r.createdById).filter((id): id is string => !!id))]
    const people: { id: string; displayName: string; email: string }[] = ids.length
      ? await this.prisma.userProfile.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, email: true } })
      : []
    const name = new Map<string, string>(people.map((p) => [p.id, p.displayName.trim() || p.email]))
    return rows.map((row) => ({
      ...row,
      personName: row.createdById ? name.get(row.createdById) ?? null : null,
      needsPerson: !row.createdById && filePermissions({ format: row.format, targetEntity: row.targetEntity, columns: row.columns, withheldColumns: [] }).length > 0,
      webhookRefusal: row.delivery === 'webhook' ? webhookRefusal(row.deliveryTarget) : null,
    }))
  }

  async list(filters: { enabled?: boolean; limit?: number } = {}): Promise<ScheduledExport[]> {
    const where: any = {}
    if (filters.enabled !== undefined) where.enabled = filters.enabled
    return this.prisma.scheduledExport.findMany({
      where,
      orderBy: [{ nextRunAt: 'asc' }, { updatedAt: 'desc' }],
      take: Math.min(Math.max(filters.limit ?? 100, 1), 500),
    })
  }

  async get(id: string): Promise<ScheduledExport | null> {
    return this.prisma.scheduledExport.findUnique({ where: { id } })
  }

  async setEnabled(id: string, enabled: boolean): Promise<ScheduledExport> {
    const existing = await this.prisma.scheduledExport.findUnique({ where: { id } })
    if (!existing) throw new Error(`ScheduledExport not found: ${id}`)
    let nextRunAt: Date | null = null
    if (enabled) nextRunAt = await computeNextRun(existing, new Date())
    return this.prisma.scheduledExport.update({
      where: { id },
      data: { enabled, nextRunAt },
    })
  }

  async delete(id: string): Promise<void> {
    await this.prisma.scheduledExport
      .delete({ where: { id } })
      .catch(() => {})
  }

  async findDue(now: Date, limit = 10): Promise<ScheduledExport[]> {
    return this.prisma.scheduledExport.findMany({
      where: {
        enabled: true,
        nextRunAt: { lte: now, not: null },
      },
      orderBy: { nextRunAt: 'asc' },
      take: limit,
    })
  }

  /**
   * Run the export inline + dispatch through the configured delivery
   * transport. Returns the firing summary so the cron tick can stamp
   * lastJobId / lastStatus on the schedule row.
   */
  async fireOnce(row: ScheduledExport): Promise<{
    jobId: string
    status: string
    bytes: number
    rowCount: number
    /** Why the file was not made or not delivered, in plain words; null when all went well. */
    error: string | null
  }> {
    const job = await this.exportService.create({
      jobName: `[scheduled] ${row.name}`,
      description: row.description,
      format: row.format as ExportFormat,
      targetEntity: row.targetEntity as TargetEntity,
      columns: (row.columns as unknown as ColumnSpec[] | null) ?? [],
      filters: (row.filters as Record<string, unknown> | null) ?? null,
      scheduleId: row.id,
      // The schedule's person (from a session); nobody = no money columns (export-rights.ts fails closed).
      createdBy: row.createdById ?? null,
      runImmediately: true,
    })
    if (job.status !== 'COMPLETED') {
      return {
        jobId: job.id,
        status: job.status,
        bytes: job.bytes,
        rowCount: job.rowCount,
        error: job.errorMessage ?? null,
      }
    }
    const outcome = await this.deliver(row, job.id)
    return {
      jobId: job.id,
      status: outcome.status,
      bytes: job.bytes,
      rowCount: job.rowCount,
      error: outcome.error,
    }
  }

  /**
   * Hand the rendered artifact to the configured delivery transport.
   * 'email' logs a Notification (real SMTP send is gated behind the
   * existing NEXUS_ENABLE_OUTBOUND_EMAILS flag — out of scope for v0).
   * 'webhook' POSTs the bytes to deliveryTarget. Failures are recorded
   * but don't bubble — the export itself is still COMPLETED.
   */
  private async deliver(row: ScheduledExport, jobId: string): Promise<DeliveryOutcome> {
    if (row.delivery === 'email') return this.deliverEmail(row, jobId)
    if (row.delivery === 'webhook') return this.deliverWebhook(row, jobId)
    // 'ftp' is refused at create time.
    return { status: 'NOT_SENT', error: `Nexus cannot deliver by ${row.delivery}.` }
  }

  private async deliverEmail(row: ScheduledExport, jobId: string): Promise<DeliveryOutcome> {
    const job = await this.prisma.exportJob.findUnique({ where: { id: jobId } })
    if (!job) return { status: 'NOT_SENT', error: 'The file was not found after it was made.' }
    // Never e-mailed: a notification for the schedule's person.
    const userId = row.createdById ?? row.createdBy ?? '__system__'
    try {
      await this.prisma.notification.create({
        data: {
          userId,
          type: 'scheduled-export',
          severity: 'success',
          title: `Scheduled export ready: ${row.name}`,
          body: `Format ${job.format.toUpperCase()} · ${job.rowCount.toLocaleString()} rows · ${job.bytes.toLocaleString()} bytes${row.deliveryTarget ? ` · email target ${row.deliveryTarget}` : ''}`,
          entityType: 'ExportJob',
          entityId: job.id,
          meta: {
            scheduleId: row.id,
            deliveryTarget: row.deliveryTarget,
            format: job.format,
            rowCount: job.rowCount,
            bytes: job.bytes,
          },
          href: `/bulk-operations/exports`,
        },
      })
      return { status: 'NOTIFICATION_SAVED', error: null }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      logger.warn(`[scheduled-export] notification log failed for ${row.id}: ${message}`)
      return { status: 'NOT_SENT', error: `The notification could not be saved: ${message}` }
    }
  }

  private async deliverWebhook(row: ScheduledExport, jobId: string): Promise<DeliveryOutcome> {
    // The allowed list and the address form, checked again on every send (the list may have changed since the save).
    const refusal = webhookRefusal(row.deliveryTarget)
    if (refusal) return { status: 'NOT_SENT', error: refusal }
    const dl = await this.exportService.download(jobId, null) // the system delivers; the file already follows its person's rights
    if (!dl) return { status: 'NOT_SENT', error: 'The file was not found after it was made.' }
    try {
      const res = await safePost(row.deliveryTarget!, dl.bytes, {
        timeoutMs: WEBHOOK_TIMEOUT_MS,
        httpsOnly: true,
        headers: {
          'Content-Type': dl.contentType,
          'Content-Disposition': `attachment; filename="${dl.filename}"`,
          'X-Nexus-Schedule-Id': row.id,
          'X-Nexus-Job-Id': jobId,
        },
      })
      if (res.status < 200 || res.status >= 300) return { status: 'NOT_SENT', error: `The webhook answered HTTP ${res.status}.` }
      return { status: 'SENT', error: null }
    } catch (err) {
      const words = err instanceof SafeFetchError ? refusedWords(err) : `The webhook could not be reached: ${err instanceof Error ? err.message : String(err)}`
      logger.warn(`[scheduled-export] webhook delivery failed for ${row.id}: ${words}`)
      return { status: 'NOT_SENT', error: words }
    }
  }

  async markFired(
    id: string,
    result: {
      jobId: string | null
      status: string
      bytes?: number
      rowCount?: number
      error?: string | null
    },
  ): Promise<void> {
    const existing = await this.prisma.scheduledExport.findUnique({ where: { id } })
    if (!existing) return
    const newRunCount = existing.runCount + 1
    const now = new Date()
    const nextRunAt = await computeNextRun(
      { ...existing, runCount: newRunCount },
      now,
    )
    await this.prisma.scheduledExport
      .update({
        where: { id },
        data: {
          lastRunAt: now,
          lastJobId: result.jobId,
          lastStatus: result.status,
          lastError: result.error ?? null,
          runCount: newRunCount,
          nextRunAt,
        },
      })
      .catch((err) => {
        logger.error(
          `[scheduled-export] markFired update failed for ${id}: ${err instanceof Error ? err.message : String(err)}`,
        )
      })
  }
}
