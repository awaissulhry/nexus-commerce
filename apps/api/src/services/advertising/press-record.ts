/**
 * The row of a press (AdPress): that it is open, that its process is alive, and that somebody stopped it while it was open. Every
 * process sees it: the one that queues the lines, the one that takes the stop, and the worker that finds a press left behind.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { Tx } from './ads-mutation.service.js'
import type { Press } from './person-window.js'

/** How often the process that queues a press says that it is alive. */
const BEAT_MS = 20_000

/** Its row, before its first line. False: there is one with this id already. */
export async function recordPress(press: Press): Promise<boolean> {
  return (await prisma.adPress.createMany({ data: [{ id: press.id, pressedBy: press.by, aliveAt: new Date() }], skipDuplicates: true })).count > 0
}

/** Until the returned function is called: "this process is still at it". It also hears of a stop. */
export function keepAlive(press: Press): () => void {
  const beat = setInterval(() => {
    prisma.adPress.updateMany({ where: { id: press.id, closedAt: null, stoppedAt: null }, data: { aliveAt: new Date() } })
      .then(async ({ count }) => { if (!count && (await prisma.adPress.count({ where: { id: press.id, stoppedAt: { not: null } } }))) press.stopped = true })
      .catch((err: unknown) => logger.warn('[person-press] the press could not say that it is alive', { pressId: press.id, error: err instanceof Error ? err.message : String(err) }))
  }, BEAT_MS)
  beat.unref?.()
  return () => clearInterval(beat)
}

/** What a line of a stopped press hears. As any write that was not made (`isNotSent`). */
export const PRESS_STOPPED = 'not sent: this was stopped while it was still being sent'
export class PressStopped extends Error {}

/** Asked first in the transaction that queues a line: a stop waits for it, or it hears of the stop. */
export async function stillOpen(tx: Tx, press: Press): Promise<void> {
  if (!press.stopped) {
    const [row] = await tx.$queryRawUnsafe<Array<{ stoppedAt: Date | null }>>('SELECT "stoppedAt" FROM "AdPress" WHERE id = $1 FOR KEY SHARE', press.id)
    if (row?.stoppedAt) press.stopped = true
  }
  if (press.stopped) throw new PressStopped()
}

/** All of its lines are queued. True: somebody stopped it before that. */
export async function closeRecord(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx.$queryRawUnsafe<Array<{ stoppedAt: Date | null }>>('UPDATE "AdPress" SET "closedAt" = COALESCE("closedAt", $2) WHERE id = $1 RETURNING "stoppedAt"', id, new Date())
  return row?.stoppedAt != null
}

/** For the page that lost its answer: is it still being queued, was it stopped, and until when can it be stopped? Null: another business's. */
export async function pressState(id: string): Promise<{ pressId: string; open: boolean; stopped: boolean; lines: number; stopUntil: string | null } | null> {
  const press = await prisma.adPress.findUnique({ where: { id }, select: { closedAt: true, stoppedAt: true } })
  if (!press) return null
  const waiting = await prisma.adMutation.aggregate({ where: { changeSetId: id, state: 'PENDING' }, _count: { _all: true }, _min: { holdUntil: true } })
  const open = press.closedAt == null && press.stoppedAt == null
  return { pressId: id, open, stopped: press.stoppedAt != null, lines: waiting._count._all, stopUntil: open ? null : waiting._min.holdUntil?.toISOString() ?? null }
}
