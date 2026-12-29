/**
 * One notice for things that come one by one: ten refused bids of one press are refused by the worker one after the other, and
 * gave ten notices within two seconds. While the last notice of the same kind for the same campaign is young, it takes the new
 * lines in, and is unread again for who had read it. Best effort, as every notice.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { notifyAutomation } from './ads-automation-notify.service.js'

const YOUNG_MS = 10 * 60_000
/** So many lines are kept to count and to show; what is shown of them says `body`. */
const MOST = 500

export interface GrowingNotice {
  type: string
  campaignId: string
  lines: readonly string[]
  title: (count: number) => string
  body: (lines: readonly string[]) => string
  href: string
}

export async function growNotice(n: GrowingNotice, now: Date = new Date()): Promise<void> {
  const text = (lines: readonly string[]) => ({ title: n.title(lines.length), body: n.body(lines), meta: { campaignId: n.campaignId, campaignIds: [n.campaignId], lines: lines.slice(0, MOST) } })
  try {
    const grew = await prisma.$transaction(async (tx) => {
      const open = await tx.$queryRawUnsafe<Array<{ id: string; lines: unknown }>>(`SELECT id, meta->'lines' AS lines FROM "Notification"
        WHERE type = $1 AND "createdAt" > $2 AND meta->>'campaignId' = $3 ORDER BY id FOR UPDATE`, n.type, new Date(now.getTime() - YOUNG_MS), n.campaignId)
      for (const o of open) await tx.notification.update({ where: { id: o.id }, data: { ...text([...(Array.isArray(o.lines) ? (o.lines as string[]) : []), ...n.lines]), readAt: null } })
      return open.length
    })
    if (!grew) await notifyAutomation({ type: n.type, severity: 'warn', href: n.href, ...text(n.lines) })
  } catch (err) {
    logger.warn('[ads-notice] a notice could not be written', { type: n.type, campaignId: n.campaignId, error: err instanceof Error ? err.message : String(err) })
  }
}
