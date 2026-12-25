/**
 * A press whose process ended while its lines were being queued (a release restarts the process): the person got no answer, and
 * nobody knows how many of their changes are there. Nothing half is sent: what was queued goes back, and the change log says so.
 * Money moved between campaigns that a newer change stands on is not taken back (stop-writes.ts moneyThatStands): people are told.
 * Looked at every minute, before anything is sent (workers/ads-sync.worker.ts).
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { stopLeft } from './stop-writes.js'

/** Its process says every 20 seconds that it is alive (press-record.ts). */
const LEFT_AFTER_MS = 3 * 60_000
/** The row of a press is of use for as long as somebody may ask for it, or send its id again. */
const KEPT_MS = 7 * 24 * 60 * 60_000
export const LEFT_WORDS = 'not sent: Nexus was restarted while you sent it'

export async function stopLeftPresses(now: Date = new Date()): Promise<{ stopped: number }> {
  const silentSince = new Date(now.getTime() - LEFT_AFTER_MS), old = new Date(now.getTime() - KEPT_MS)
  const left = await prisma.adPress.findMany({ where: { closedAt: null, stoppedAt: null, aliveAt: { lt: silentSince } }, orderBy: { aliveAt: 'asc' }, take: 100, select: { id: true, pressedBy: true } })
  let stopped = 0
  for (const press of left) {
    const out = await stopLeft(press.id, { why: LEFT_WORDS, silentSince })
    if (out.error === 'nothing_to_stop') continue // it closed well meanwhile, or spoke again
    if (out.ok) stopped++
    logger.warn('[person-press] a press was left open by a process that ended', { pressId: press.id, by: press.pressedBy, lines: out.count, stands: out.stands.length, ...(out.ok ? {} : { error: out.error }) })
    if (out.stands.length) await tellWhatStands(out.stands)
  }
  await prisma.adPress.deleteMany({ where: { OR: [{ closedAt: { lt: old } }, { stoppedAt: { lt: old } }] } })
  return { stopped }
}

async function tellWhatStands(queueIds: readonly string[]): Promise<void> {
  const lines = await prisma.adMutation.findMany({ where: { outboundQueueId: { in: [...queueIds] }, field: 'dailyBudget' }, orderBy: { createdAt: 'asc' }, select: { entityId: true, previousValue: true, intendedValue: true } })
  const names = new Map((await prisma.campaign.findMany({ where: { id: { in: lines.map((l) => l.entityId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]))
  const eur = (v: string | null) => `€${Number(v).toFixed(2)}`
  const { notifyAutomation } = await import('./ads-automation-notify.service.js')
  await notifyAutomation({
    type: 'ads_press_left', severity: 'warn', title: 'Look at these budgets: Nexus was restarted while money was moved between them',
    body: `${lines.map((l) => `${names.get(l.entityId) ?? l.entityId}: ${eur(l.previousValue)} → ${eur(l.intendedValue)}`).join('\n')}\nA newer change stands on this move, so Nexus did not take it back: it is sent. Look whether every budget is what you want.`,
    href: '/marketing/ads/campaigns', meta: { campaignIds: lines.map((l) => l.entityId) },
  })
}

/** Is this row a line of a press that never closed? Its late time has come, but it is not to be sent. */
export async function pressNeverClosed(row: { holdUntil: Date | null; createdAt: Date; payload: unknown }): Promise<boolean> {
  const pressId = (row.payload as { pressId?: unknown } | null)?.pressId
  if (typeof pressId !== 'string' || !row.holdUntil || row.holdUntil.getTime() - row.createdAt.getTime() < 10 * 60_000) return false
  return (await prisma.adPress.count({ where: { id: pressId, closedAt: null } })) > 0
}
