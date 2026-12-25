/**
 * A press whose process ended while its lines were being queued (a release restarts the process): the person got no answer, and
 * nobody knows how many of their changes are there. Nothing half is sent: what was queued goes back, and the change log says so.
 * Looked at every minute, before anything is sent (workers/ads-sync.worker.ts).
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { stopLeft } from './stop-writes.js'

/** Its process says every 20 seconds that it is alive (press-record.ts). */
const LEFT_AFTER_MS = 3 * 60_000
/** The row of a press is of use for as long as somebody may ask for it, or send its id again. */
const KEPT_MS = 30 * 24 * 60 * 60_000
export const LEFT_WORDS = 'not sent: Nexus was restarted while you sent it'

export async function stopLeftPresses(now: Date = new Date()): Promise<{ stopped: number }> {
  const left = await prisma.adPress.findMany({ where: { closedAt: null, stoppedAt: null, aliveAt: { lt: new Date(now.getTime() - LEFT_AFTER_MS) } }, orderBy: { aliveAt: 'asc' }, take: 100, select: { id: true, pressedBy: true } })
  let stopped = 0
  for (const press of left) {
    const out = await stopLeft(press.id, LEFT_WORDS)
    if (out.ok) stopped++
    logger.warn('[person-press] a press was left open by a process that ended', { pressId: press.id, by: press.pressedBy, lines: out.count, ...(out.ok ? {} : { error: out.error }) })
  }
  await prisma.adPress.deleteMany({ where: { closedAt: { lt: new Date(now.getTime() - KEPT_MS) } } })
  return { stopped }
}

/** Is this row a line of a press that never closed? Its late time has come, but it is not to be sent. */
export async function pressNeverClosed(row: { holdUntil: Date | null; createdAt: Date; payload: unknown }): Promise<boolean> {
  const pressId = (row.payload as { pressId?: unknown } | null)?.pressId
  if (typeof pressId !== 'string' || !row.holdUntil || row.holdUntil.getTime() - row.createdAt.getTime() < 10 * 60_000) return false
  return (await prisma.adPress.count({ where: { id: pressId, closedAt: null } })) > 0
}
