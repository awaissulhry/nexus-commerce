/**
 * The end of a "Take back". The press puts the old value in the queue and marks the change as taken back; when that write does not arrive after all (the
 * gate refuses it as it leaves, or Amazon does), Nexus has the newer value again, and so has Amazon: then the change stands. Its mark goes, so that the
 * change log offers "Take back" again, and says why it did not work.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'

const NOT_TAKEN_BACK = 'Not taken back: '
/** What the log says about a change whose way back did not arrive; null: nothing of that. Pure. */
export const notTakenBack = (row: { rolledBackAt: Date | null; rollbackReason: string | null }): string | null => (!row.rolledBackAt && row.rollbackReason?.startsWith(NOT_TAKEN_BACK) ? row.rollbackReason : null)
/** The change that the write of a queue row takes back (`takesBack`: a person's; `undoOf`: a yes to a rule's question). */
const takesBack = (evidence: unknown): string[] => { const e = evidence as { takesBack?: unknown; undoOf?: unknown } | null, id = e?.takesBack ?? e?.undoOf; return typeof id === 'string' && id ? [id] : [] }

/** This write ended without reaching Amazon. Never throws: the worker goes on. */
export async function takeBackEnded(queueId: string, why: string | null | undefined): Promise<void> {
  try {
    const rows = await prisma.advertisingActionLog.findMany({ where: { outboundQueueId: queueId }, select: { evidence: true } }), ids = rows.flatMap((r) => takesBack(r.evidence))
    if (ids.length) await prisma.advertisingActionLog.updateMany({ where: { id: { in: ids }, rolledBackAt: { not: null } }, data: { rolledBackAt: null, rollbackReason: `${NOT_TAKEN_BACK}${why?.trim() || 'Amazon did not get the old value'}`.slice(0, 500) } })
  } catch (err) {
    logger.warn('[take-back] a way back did not arrive, and its change could not be marked as standing', { queueId, error: err instanceof Error ? err.message : String(err) })
  }
}

/** The worker can be faster than the mark: called after the mark is written, it looks if the way back has ended already. */
export async function takeBackStands(actionLogId: string | null | undefined): Promise<void> {
  if (!actionLogId) return
  const own = await prisma.advertisingActionLog.findUnique({ where: { id: actionLogId }, select: { outboundQueueId: true } }).catch(() => null)
  const queued = own?.outboundQueueId ? await prisma.outboundSyncQueue.findUnique({ where: { id: own.outboundQueueId }, select: { errorCode: true, errorMessage: true } }).catch(() => null) : null
  // Amazon was busy too often: that one is sent again (ads-write-reconcile.service.ts), so it is still on its way back.
  if (queued?.errorCode && ENDED.has(queued.errorCode)) await takeBackEnded(own!.outboundQueueId!, queued.errorMessage?.replace(/^\[ADS-WRITE-GATE-DENY\] \w+: /, ''))
}
/** What the worker writes when nothing of a write reaches Amazon and Nexus has the value of before it again. */
const ENDED: ReadonlySet<string> = new Set(['WRITE_GATE_DENIED', 'NO_CONNECTION', 'AMAZON_PERMANENT_REJECTION'])
