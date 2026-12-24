/**
 * R6.2 — the returns with a deadline, read once for everybody: the list, the command center, the notice and Claude's
 * report (`listDueReturns`). The clocks themselves are in services/returns/return-clock.ts.
 *
 * Until 24 December 2026 the 14 days were counted from "Mark received", and a restocked or scrapped return left the
 * list although the buyer had no money. Now the clock starts on the day the buyer told us, and a return stays here
 * until its money is paid, whatever its goods do. Returns of orders Amazon ships are Amazon's: never here.
 *
 * The notice (scanAndNotifyRefundDeadlines) writes one Notification per return and day at most (cooldown).
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { FACT_SELECT, MONEY_JOB, goodsOf, moneyOf, moneyWhere, type Goods, type Money } from '../returns/return-facts.js'
import type { ReturnDue } from '../returns/return-clock.js'
import { refundDeadlineOf, returnPolicyReader } from './resolver.service.js'

export interface DueReturn {
  id: string
  rmaNumber: string | null
  channel: string
  marketplace: string | null
  status: string
  refundStatus: string
  refundCents: number | null
  currencyCode: string
  goods: Goods
  money: Money
  toldAt: string
  goodsSentAt: string | null
  goodsArrivedAt: string | null
  due: ReturnDue
}

/** What `refundDeadlineOf` reads of a return, as a Prisma select. */
export const DEADLINE_SELECT = {
  ...FACT_SELECT, channel: true, marketplace: true, createdAt: true, requestedAt: true, channelRespondBy: true,
} as const

/** Every return whose money is still our job, the deadline that ends first in front. */
export async function listDueReturns(now: Date = new Date()): Promise<DueReturn[]> {
  const [rows, policyOf] = await Promise.all([
    prisma.return.findMany({
      where: { AND: [moneyWhere(...MONEY_JOB), { isFbaReturn: false }] },
      select: { ...DEADLINE_SELECT, id: true, rmaNumber: true, refundCents: true, currencyCode: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    returnPolicyReader(),
  ])
  return rows
    .map((row): DueReturn | null => {
      const check = refundDeadlineOf(row, policyOf({ channel: row.channel, marketplace: row.marketplace }), now)
      return check.due && {
        id: row.id, rmaNumber: row.rmaNumber, channel: row.channel, marketplace: row.marketplace, status: row.status, refundStatus: row.refundStatus,
        refundCents: row.refundCents, currencyCode: row.currencyCode, goods: goodsOf(row), money: moneyOf(row),
        toldAt: check.toldAt, goodsSentAt: check.goodsSentAt, goodsArrivedAt: check.goodsArrivedAt, due: check.due,
      }
    })
    .filter((row): row is DueReturn => !!row)
    .sort((a, b) => a.due.at.localeCompare(b.due.at))
}

export interface ScanResult {
  scanned: number
  safe: number
  approaching: number
  overdue: number
  notificationsFired: number
}

type DueLine = { id: string; rmaNumber: string | null; channel: string; due: ReturnDue; money: Money; goods: Goods }

/**
 * Read-only summary for the command center: the counts, and the 5 most urgent of each. `rows` when the caller has read
 * the list already.
 */
export async function summarizeRefundDeadlines(rows?: DueReturn[]): Promise<{
  approaching: number
  overdue: number
  approachingPreview: Array<DueLine & { daysUntilDeadline: number }>
  overduePreview: Array<DueLine & { daysOverdue: number }>
}> {
  const all = rows ?? await listDueReturns()
  const late = all.filter((row) => row.due.state === 'late')
  const soon = all.filter((row) => row.due.state === 'soon')
  const line = ({ id, rmaNumber, channel, due, money, goods }: DueReturn): DueLine => ({ id, rmaNumber, channel, due, money, goods })
  return {
    approaching: soon.length,
    overdue: late.length,
    approachingPreview: soon.slice(0, 5).map((row) => ({ ...line(row), daysUntilDeadline: row.due.daysLeft })),
    overduePreview: late.slice(0, 5).map((row) => ({ ...line(row), daysOverdue: -row.due.daysLeft })),
  }
}

/**
 * Side-effect-y scan: writes Notification rows for returns that are soon or late. Returns counters for the cron log.
 */
export async function scanAndNotifyRefundDeadlines(opts?: {
  notifyUserId?: string | null
  /** Re-notify cooldown (hours). Default 24. */
  cooldownHours?: number
}): Promise<ScanResult> {
  const counters: ScanResult = { scanned: 0, safe: 0, approaching: 0, overdue: 0, notificationsFired: 0 }
  const cooldownMs = (opts?.cooldownHours ?? 24) * 3_600_000
  const cooldownCutoff = new Date(Date.now() - cooldownMs)

  // Skip notification fan-out when we don't know who to notify.
  // Operators wire NEXUS_REFUND_DEADLINE_NOTIFY_USER_ID once they
  // have a single ops account; the scan still runs (and updates the
  // counters) — only the Notification side-effect is gated.
  const userId = opts?.notifyUserId ?? process.env.NEXUS_REFUND_DEADLINE_NOTIFY_USER_ID ?? null

  const rows = await listDueReturns()
  counters.scanned = rows.length

  for (const row of rows) {
    const { due } = row
    if (due.state === 'later') { counters.safe++; continue }
    if (due.state === 'soon') counters.approaching++
    else counters.overdue++
    if (!userId) continue

    // Cooldown dedup: skip if a Notification was already fired for
    // this (returnId, type) within the cooldown window.
    const recent = await prisma.notification.findFirst({
      where: {
        userId,
        type: 'refund-deadline',
        entityId: row.id,
        createdAt: { gte: cooldownCutoff },
      },
      select: { id: true },
    })
    if (recent) continue

    const late = due.state === 'late'
    const name = row.rmaNumber ?? row.id.slice(-6)
    const what = due.job === 'answer' ? 'Answer' : 'Refund'
    try {
      await prisma.notification.create({
        data: {
          userId,
          type: 'refund-deadline',
          severity: late ? 'danger' : 'warn',
          title: late ? `${what} late: ${name}` : `${what} due soon: ${name} (${due.daysLeft} days left)`,
          body: `${due.why} ${late ? due.lateMeans : `Too late means: ${due.lateMeans}`}`,
          entityType: 'Return',
          entityId: row.id,
          href: `/fulfillment/returns?drawer=${row.id}`,
          meta: {
            channel: row.channel,
            daysUntilDeadline: due.daysLeft,
            dueAt: due.at,
            code: due.code,
            status: late ? 'overdue' : 'approaching',
          } as any,
        },
      })
      counters.notificationsFired++
    } catch (err) {
      logger.warn('refund-deadline scan: notification write failed', {
        returnId: row.id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return counters
}
