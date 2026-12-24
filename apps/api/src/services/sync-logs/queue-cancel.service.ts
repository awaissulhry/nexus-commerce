/**
 * "Cancel" of changes that wait to go to a channel (`POST /api/outbound-queue/:id/cancel`, `/bulk-cancel`, Channels › Activity).
 *
 * Only a change that still waits (PENDING) can be cancelled. Before (2026-12-24) every row took CANCELLED: one that a worker was
 * sending, one that had arrived, one that had failed. The list then said "cancelled" about a price that buyers saw. And a request
 * that named nothing cancelled every waiting change of the business. Now the caller names the rows, or a channel, and what stays
 * is counted by reason.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'

export type CancelLeftOut = 'sending' | 'not_waiting'
export interface CancelAnswer { count: number; leftOut: Partial<Record<CancelLeftOut, number>> }

export async function cancelQueueRows(request: { ids: string[] } | { channel: string }, actor: string | null): Promise<CancelAnswer> {
  const scope: Prisma.OutboundSyncQueueWhereInput = 'ids' in request ? { id: { in: [...new Set(request.ids)] } } : { targetChannel: request.channel as never }
  const leftOut: CancelAnswer['leftOut'] = {}
  if ('ids' in request) {
    const states = await prisma.outboundSyncQueue.groupBy({ by: ['syncStatus'], where: scope, _count: { _all: true } })
    for (const s of states) {
      if (s.syncStatus === 'PENDING') continue
      const reason = s.syncStatus === 'IN_PROGRESS' ? 'sending' : 'not_waiting'
      leftOut[reason] = (leftOut[reason] ?? 0) + s._count._all
    }
  }
  // The state is asked again in the write itself: a row that a worker takes between the two keeps its true state.
  const { count } = await prisma.outboundSyncQueue.updateMany({ where: { AND: [scope, { syncStatus: 'PENDING' }] }, data: { syncStatus: 'CANCELLED' } })
  logger.info('Waiting changes cancelled by a person', { count, leftOut, actor })
  return { count, leftOut }
}

/** Why one row cannot be cancelled, in words for the person who pressed. */
export const cannotCancelWords = (syncStatus: string): string => ({
  IN_PROGRESS: 'This change is on its way to the channel. It can no longer be cancelled.',
  SUCCESS: 'This change has already arrived at the channel. It can no longer be cancelled.',
  FAILED: 'This change did not arrive, so there is nothing to cancel.',
  CANCELLED: 'This change is already cancelled.',
}[syncStatus] ?? 'This change does not wait any more.')
