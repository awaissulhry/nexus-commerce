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

/** An id a page may give its press. */
export const isPressId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)

/** Its row, before its first line. `used`: there is one with this id already; `stopped`: this person stopped it before it came (`recordStopFirst`). */
export async function recordPress(press: Press): Promise<'new' | 'used' | 'stopped'> {
  if ((await prisma.adPress.createMany({ data: [{ id: press.id, pressedBy: press.by, aliveAt: new Date() }], skipDuplicates: true })).count) return 'new'
  const there = await prisma.adPress.findUnique({ where: { id: press.id }, select: { pressedBy: true, openedAt: true, stoppedAt: true } })
  const neverCame = there?.stoppedAt != null && there.stoppedAt.getTime() === there.openedAt.getTime()
  return neverCame && there.pressedBy === press.by ? 'stopped' : 'used'
}

/**
 * The stop overtook its press: the row is written as stopped, so the press hears of it when it comes. False: somebody has this id
 * (the press came in this very moment, or it is another business's).
 */
export async function recordStopFirst(tx: Tx, id: string, by: string | null): Promise<boolean> {
  const now = new Date()
  return (await tx.adPress.createMany({ data: [{ id, pressedBy: by, openedAt: now, aliveAt: now, closedAt: now, stoppedAt: now }], skipDuplicates: true })).count > 0
}

/** Until the returned function is called: "this process is still at it". It also hears of a stop. */
export function keepAlive(press: Press): () => void {
  const beat = setInterval(() => {
    prisma.adPress.updateMany({ where: { id: press.id, closedAt: null, stoppedAt: null }, data: { aliveAt: new Date() } })
      .then(async ({ count }) => {
        if (count) return
        const by = whoStopped(await prisma.adPress.findUnique({ where: { id: press.id }, select: { stoppedAt: true, closedAt: true } }))
        // Once it is closing (`stopUntil`), its own close says who stopped it: the row is closed then, and that is no stop.
        if (!press.stopUntil) press.stopped ??= by
      })
      .catch((err: unknown) => logger.warn('[person-press] the press could not say that it is alive', { pressId: press.id, error: err instanceof Error ? err.message : String(err) }))
  }, BEAT_MS)
  beat.unref?.()
  return () => clearInterval(beat)
}

/** What a line of a stopped press hears. As any write that was not made (`isNotSent`). */
export const PRESS_STOPPED = 'not sent: this was stopped while it was still being sent'
/** Nobody stopped it: its process said nothing for minutes, so Nexus took it for left behind (left-presses.ts). */
export const NEXUS_STOPPED = 'not sent: Nexus heard nothing of this for minutes while it was being sent, so Nexus stopped it. Send it again'
/** Taken for left behind too, but it had moved money, and a newer change stands on that: it is sent (stop-writes.ts letItStand). */
export const IT_IS_SENT = 'It is sent. Look at both budgets.'
export const SENT_WITHOUT_THIS = 'not sent: Nexus heard nothing of this for minutes while it was being sent. The money that it had moved between two budgets is sent, this is not. Look at both budgets'
export const stopWords = (press: Pick<Press, 'stopped'>): string => (press.stopped === 'sent' ? SENT_WITHOUT_THIS : press.stopped === 'nexus' ? NEXUS_STOPPED : PRESS_STOPPED)
/** The words of a line that a stop reached before it was sent, as a list keeps them: it is not a mistake, it can be sent again. */
export const neverSent = (words: string | null | undefined): boolean => !!words && [PRESS_STOPPED, NEXUS_STOPPED, SENT_WITHOUT_THIS].some((w) => words.endsWith(w))
export class PressStopped extends Error {}

/** Asked by the process that has the press open. A person's stop leaves it open; only Nexus closes it from outside, and it is no stop when its money stands. */
const whoStopped = (row: { stoppedAt: Date | null; closedAt: Date | null } | null | undefined): Press['stopped'] =>
  (row?.closedAt ? (row.stoppedAt ? 'nexus' : 'sent') : row?.stoppedAt ? 'person' : undefined)

/** Asked first in the transaction that queues a line: a stop waits for it, or it hears of the stop. */
export async function stillOpen(tx: Tx, press: Press): Promise<void> {
  if (!press.stopped) {
    press.stopped = whoStopped((await tx.$queryRawUnsafe<Array<{ stoppedAt: Date | null; closedAt: Date | null }>>('SELECT "stoppedAt", "closedAt" FROM "AdPress" WHERE id = $1 FOR KEY SHARE', press.id))[0])
  }
  if (press.stopped) throw new PressStopped()
}

/** All of its lines are queued, at `at` (asked again with the same moment, it is the same close). Answers who stopped it before that, if somebody did. */
export async function closeRecord(tx: Tx, id: string, at: Date): Promise<Press['stopped']> {
  const [row] = await tx.$queryRawUnsafe<Array<{ stoppedAt: Date | null; closedAt: Date | null }>>('SELECT "stoppedAt", "closedAt" FROM "AdPress" WHERE id = $1 FOR UPDATE', id)
  if (row && !row.closedAt) await tx.adPress.updateMany({ where: { id }, data: { closedAt: at } })
  return whoStopped(row && { ...row, closedAt: row.closedAt?.getTime() === at.getTime() ? null : row.closedAt })
}

/** For the page that lost its answer: is it still being queued, was it stopped, and until when can it be stopped? Null: another business's. */
export async function pressState(id: string): Promise<{ pressId: string; open: boolean; stopped: boolean; lines: number; stopUntil: string | null } | null> {
  const press = await prisma.adPress.findUnique({ where: { id }, select: { closedAt: true, stoppedAt: true } })
  if (!press) return null
  const waiting = await prisma.adMutation.aggregate({ where: { changeSetId: id, state: 'PENDING' }, _count: { _all: true }, _min: { holdUntil: true } })
  const open = press.closedAt == null && press.stoppedAt == null
  return { pressId: id, open, stopped: press.stoppedAt != null, lines: waiting._count._all, stopUntil: open ? null : waiting._min.holdUntil?.toISOString() ?? null }
}

/**
 * One at a time: work on `what` (a campaign whose bids and places change together) that may not begin while somebody else is at it. The
 * row is a press nobody can see: taken in one statement, and given back after minutes when its process ended (left-presses.ts). Null:
 * somebody is at it. No connection is held while the work runs. The returned function gives it back.
 */
export async function takeTurn(what: string, by: string | null): Promise<(() => Promise<void>) | null> {
  const id = `turn:${what}`, now = new Date()
  const { count } = await prisma.adPress.createMany({ data: [{ id, pressedBy: by, aliveAt: now }], skipDuplicates: true })
  if (!count && !(await prisma.adPress.updateMany({ where: { id, closedAt: { not: null } }, data: { pressedBy: by, openedAt: now, aliveAt: now, closedAt: null, stoppedAt: null } })).count) return null
  const done = keepAlive({ id, by, openUntil: now, waiting: [], stopUntil: null })
  return async () => { done(); await prisma.adPress.updateMany({ where: { id }, data: { closedAt: new Date() } }).catch((err: unknown) => logger.warn('[person-press] a turn could not be given back: Nexus does it in some minutes', { id, error: err instanceof Error ? err.message : String(err) })) }
}
