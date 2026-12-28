/**
 * "Cancel" of changes that wait to go to a channel (`POST /api/outbound-queue/:id/cancel`, `/bulk-cancel`, Channels › Activity).
 *
 * Only a change that still waits can be cancelled: PENDING, or a price that Nexus keeps while its listing is paused or a draft. Before (2026-12-24) every row took CANCELLED: one that a worker was
 * sending, one that had arrived, one that had failed. The list then said "cancelled" about a price that buyers saw. And a request
 * that named nothing cancelled every waiting change of the business. Now the caller names the rows, or a channel, and what stays
 * is counted by reason.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { HELD_PRICE_CODES, isHeldPriceRow, REPLACED_PRICE_MESSAGE } from '../pim/follower-price.js'
import { REPLACED_TEXT_MESSAGE } from '../pim/newest-text.js'
import { overtakenRows } from './queue-retry.service.js'

const WAITS: Prisma.OutboundSyncQueueWhereInput = { OR: [{ syncStatus: 'PENDING' }, { syncType: 'PRICE_UPDATE', syncStatus: 'SKIPPED', errorCode: { in: [...HELD_PRICE_CODES] } }] }

export type CancelLeftOut = 'sending' | 'not_waiting'
export interface CancelAnswer { count: number; leftOut: Partial<Record<CancelLeftOut, number>> }

export async function cancelQueueRows(request: { ids: string[] } | { channel: string }, actor: string | null): Promise<CancelAnswer> {
  const scope: Prisma.OutboundSyncQueueWhereInput = 'ids' in request ? { id: { in: [...new Set(request.ids)] } } : { targetChannel: request.channel as never }
  const leftOut: CancelAnswer['leftOut'] = {}
  if ('ids' in request) {
    for (const row of await prisma.outboundSyncQueue.findMany({ where: scope, select: { syncStatus: true, syncType: true, errorCode: true } })) {
      if (row.syncStatus === 'PENDING' || isHeldPriceRow(row)) continue
      const reason = row.syncStatus === 'IN_PROGRESS' ? 'sending' : 'not_waiting'
      leftOut[reason] = (leftOut[reason] ?? 0) + 1
    }
  }
  // The state is asked again in the write itself: a row that a worker takes between the two keeps its true state.
  const { count } = await prisma.outboundSyncQueue.updateMany({ where: { AND: [scope, WAITS] }, data: { syncStatus: 'CANCELLED' } })
  logger.info('Waiting changes cancelled by a person', { count, leftOut, actor })
  return { count, leftOut }
}

/** The way back of a cancel stands on the page for some seconds; an old one is a new decision, not an Undo. */
const UNDO_MS = 15 * 60_000
/**
 * Undo of a cancel (`POST /api/outbound-queue/bulk-uncancel`): the changes wait again as they did, and the minute drain sends them.
 * A change that got a newer one in between stays cancelled: it would put the old value back.
 */
export async function bringBackCancelled(ids: string[], actor: string | null, now = new Date()): Promise<{ count: number; stays: number }> {
  const asked = [...new Set(ids)]
  const mine = { id: { in: asked }, syncStatus: 'CANCELLED', updatedAt: { gte: new Date(now.getTime() - UNDO_MS) }, OR: [{ errorMessage: null }, { errorMessage: { notIn: [REPLACED_PRICE_MESSAGE, REPLACED_TEXT_MESSAGE] } }] } satisfies Prisma.OutboundSyncQueueWhereInput
  const rows = await prisma.outboundSyncQueue.findMany({ where: mine, select: { id: true, channelListingId: true, syncType: true, errorCode: true } })
  // The number of a stock row is read again at the send, so an older one does no harm.
  const old = await overtakenRows(rows.filter((r) => r.syncType !== 'QUANTITY_UPDATE'))
  const goes = rows.filter((r) => !old.has(r.id))
  const held = goes.filter((r) => isHeldPriceRow({ ...r, syncStatus: 'SKIPPED' })).map((r) => r.id), waits = goes.map((r) => r.id).filter((id) => !held.includes(id))
  const [a, b] = await prisma.$transaction([
    prisma.outboundSyncQueue.updateMany({ where: { AND: [mine, { id: { in: held } }] }, data: { syncStatus: 'SKIPPED' } }),
    prisma.outboundSyncQueue.updateMany({ where: { AND: [mine, { id: { in: waits } }] }, data: { syncStatus: 'PENDING' } }),
  ])
  const count = a.count + b.count
  logger.info('Cancelled changes brought back by a person', { count, asked: asked.length, actor })
  return { count, stays: asked.length - count }
}

/** Why one row cannot be cancelled, in words for the person who pressed. */
export const cannotCancelWords = (syncStatus: string): string => ({
  IN_PROGRESS: 'This change is on its way to the channel. It can no longer be cancelled.',
  SUCCESS: 'This change has already arrived at the channel. It can no longer be cancelled.',
  FAILED: 'This change did not arrive, so there is nothing to cancel.',
  CANCELLED: 'This change is already cancelled.',
}[syncStatus] ?? 'This change does not wait any more.')
