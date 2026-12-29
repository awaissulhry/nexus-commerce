/**
 * "Send failed again" for many rows of the push queue (`POST /api/outbound-queue/bulk-retry`): the queue screen, Stock
 * sync's Retry failed and the Inbox.
 *
 * Before (2026-12-24) the button took every failed and dead row of a channel, of any age and any kind, whatever the
 * screen showed, and asked nothing: a price from last month could go out again over today's.
 *
 * Now the caller names the rows (`ids`) or the filter that is on the screen (`filter`, the list's own filter —
 * `outboundQueueWhere`), and these stay behind, counted by reason:
 *   newer       a newer row for the same listing (or the same shared eBay item, ad or campaign) and the same field exists;
 *   old         the row is older than 7 days;
 *   held        a price kept in Nexus while its listing is paused or a draft (`isHeldPriceRow`): the resume sends it;
 *   removal     an end or a delete of a listing: sent again only from its own row, never in bulk;
 *   not_failed  the row did not fail (it waits, it went out, or it was cancelled).
 * `planQueueRetry` counts, `retryQueueRows` does it. With `askedAt` only rows that had already failed when the question
 * was asked are taken, so a press never sends more than the number on the button.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { outboundSyncQueue, adsSyncQueue, addJobSafely } from '../../lib/queue.js'
import { adsSyncJobId, safeJobId } from '../../lib/job-id.js'
import { logger } from '../../utils/logger.js'
import { isHeldPriceRow, REPLACED_PRICE_MESSAGE } from '../pim/follower-price.js'
import { overtakenTextRows } from '../pim/newest-text.js'
import { withOutboundPriority } from '../sync-priority.js'
import { outboundQueueWhere, type OutboundQueueQuery } from './sync-activity.service.js'

export const RETRY_MAX_AGE_MS = 7 * 24 * 3600_000
/** Rows read and re-queued in one go; a bigger answer says how many are left for the next press. */
export const RETRY_MAX_ROWS = 2000
const REMOVALS = new Set(['UNPUBLISH_LISTING', 'DELETE_LISTING'])

export type LeftOutReason = 'newer' | 'old' | 'held' | 'removal' | 'not_failed'
export interface QueueRetryFilter extends Pick<OutboundQueueQuery, 'status' | 'channel' | 'syncType' | 'stuckOnly'> {
  /** The tab on the screen; `failed` = failed and given-up rows together (Stock sync, which has no tabs). */
  tab?: 'active' | 'dead' | 'failed'
  /** Only rows of these listings (Stock sync: the listings its filters leave). */
  channelListingIds?: string[]
}
export interface QueueRetryRequest { ids?: string[]; filter?: QueueRetryFilter; askedAt?: Date | null }
export interface QueueRetryPlan {
  /** Rows that go again. */
  count: number
  /** By what they carry: prices, stock numbers, everything else. */
  kinds: { price: number; stock: number; other: number }
  leftOut: Partial<Record<LeftOutReason, number>>
  /** More rows match than one press takes. */
  more: boolean
}

const ROW_SELECT = {
  id: true, channelListingId: true, syncType: true, targetChannel: true, productId: true, syncStatus: true, errorCode: true, isDead: true, createdAt: true,
} satisfies Prisma.OutboundSyncQueueSelect
type Row = Prisma.OutboundSyncQueueGetPayload<{ select: typeof ROW_SELECT }>

const FAILED: Prisma.OutboundSyncQueueWhereInput = { OR: [{ syncStatus: 'FAILED' }, { isDead: true }] }

function whereOf(request: QueueRetryRequest): Prisma.OutboundSyncQueueWhereInput {
  const asked = request.askedAt ? [{ updatedAt: { lte: request.askedAt } }] : []
  if (request.ids) return { AND: [{ id: { in: request.ids } }, ...asked] }
  const { tab = 'active', channelListingIds, ...rest } = request.filter ?? {}
  const screen: Prisma.OutboundSyncQueueWhereInput = tab === 'failed'
    ? { ...(rest.channel ? { targetChannel: rest.channel as never } : {}), ...(rest.syncType ? { syncType: rest.syncType } : {}) }
    : outboundQueueWhere({ ...rest, tab })
  return { AND: [screen, FAILED, ...(channelListingIds ? [{ channelListingId: { in: channelListingIds } }] : []), ...asked] }
}

/** What a row carries. A quantity is read again at the send; a price goes out as the row holds it. */
const kindOf = (syncType: string | null): keyof QueueRetryPlan['kinds'] =>
  syncType === 'PRICE_UPDATE' || syncType === 'BUSINESS_PRICE_UPDATE' ? 'price' : syncType === 'QUANTITY_UPDATE' ? 'stock' : 'other'

const later = Prisma.sql`(n."createdAt", n.id) > (o."createdAt", o.id)`
const newerThan = Prisma.sql`${later} AND n."syncStatus" <> 'CANCELLED'`
/** A newer price that a person cancelled: Nexus holds that price, so the one before it is old all the same (as at the sender, `pim/newest-price.ts`). */
const newerPriceStopped = Prisma.sql`(n."syncStatus" = 'CANCELLED' AND n."syncType" = 'PRICE_UPDATE' AND o."syncType" = 'PRICE_UPDATE' AND jsonb_typeof(n.payload->'price') = 'number' AND n."errorMessage" IS DISTINCT FROM ${REPLACED_PRICE_MESSAGE})`
const sameField = Prisma.sql`(n."syncType" = o."syncType"
  OR (n.payload->'price' IS NOT NULL AND o.payload->'price' IS NOT NULL)
  OR (n.payload->'quantity' IS NOT NULL AND o.payload->'quantity' IS NOT NULL))`
/** What a row without a listing is for: an ad, a campaign, or a shared eBay item of one product. */
const target = (row: Prisma.Sql) => Prisma.sql`COALESCE(${row}.payload->>'entityId', ${row}.payload->>'campaignId', ${row}."externalListingId" || ':' || COALESCE(${row}."productId", ''))`

/** Of these rows, the ids that a newer row for the same place and field has overtaken. `forSending`: a newer price that was cancelled counts too. */
export async function overtakenRows(rows: ReadonlyArray<Pick<Row, 'id' | 'channelListingId'>>, forSending = false): Promise<Set<string>> {
  // Texts are compared field by field: a newer description says nothing about an older title (`pim/newest-text.ts`).
  const { texts, overtaken } = await overtakenTextRows(rows.filter((r) => r.channelListingId).map((r) => r.id), forSending)
  const named = rows.filter((r) => r.channelListingId && !texts.has(r.id)).map((r) => r.id)
  const others = rows.filter((r) => !r.channelListingId).map((r) => r.id)
  const [byListing, byTarget] = await Promise.all([
    named.length === 0 ? [] : prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT o.id FROM "OutboundSyncQueue" o WHERE o.id = ANY(${named}::text[]) AND EXISTS (
        SELECT 1 FROM "OutboundSyncQueue" n WHERE n."channelListingId" = o."channelListingId" AND ((${newerThan} AND ${sameField})${forSending ? Prisma.sql` OR (${later} AND ${newerPriceStopped})` : Prisma.empty}))`),
    // One equality on the target, so the database hashes the queue once instead of reading it per row.
    others.length === 0 ? [] : prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT o.id FROM "OutboundSyncQueue" o WHERE o.id = ANY(${others}::text[]) AND EXISTS (
        SELECT 1 FROM "OutboundSyncQueue" n WHERE ${target(Prisma.sql`n`)} = ${target(Prisma.sql`o`)} AND n."syncType" = o."syncType"
          AND n."channelListingId" IS NULL AND ${newerThan})`),
  ])
  return new Set([...overtaken, ...[...byListing, ...byTarget].map((r) => r.id)])
}

async function sortRows(request: QueueRetryRequest): Promise<{ rows: Row[]; stays: Array<{ id: string; reason: LeftOutReason }>; plan: QueueRetryPlan }> {
  const found = await prisma.outboundSyncQueue.findMany({ where: whereOf(request), select: ROW_SELECT, orderBy: { createdAt: 'desc' }, take: RETRY_MAX_ROWS + 1 })
  const more = found.length > RETRY_MAX_ROWS
  const leftOut: QueueRetryPlan['leftOut'] = {}
  const stays: Array<{ id: string; reason: LeftOutReason }> = []
  const leave = (reason: LeftOutReason, id: string) => { leftOut[reason] = (leftOut[reason] ?? 0) + 1; stays.push({ id, reason }) }
  const cutoff = Date.now() - RETRY_MAX_AGE_MS
  const candidates = found.slice(0, RETRY_MAX_ROWS).filter((row) => {
    if (isHeldPriceRow(row)) { leave('held', row.id); return false }
    if (row.syncStatus !== 'FAILED' && !row.isDead) { leave('not_failed', row.id); return false }
    if (REMOVALS.has(row.syncType)) { leave('removal', row.id); return false }
    return true
  })
  const overtaken = await overtakenRows(candidates, true)
  const rows = candidates.filter((row) => {
    // The newer value is the better reason: an old row with a newer value beside it is not "too old", it is replaced.
    if (overtaken.has(row.id)) { leave('newer', row.id); return false }
    if (row.createdAt.getTime() < cutoff) { leave('old', row.id); return false }
    return true
  })
  const kinds = { price: 0, stock: 0, other: 0 }
  for (const row of rows) kinds[kindOf(row.syncType)]++
  return { rows, stays, plan: { count: rows.length, kinds, leftOut, more } }
}

/** How many rows would go again, and how many stay behind and why. Reads only. */
export async function planQueueRetry(request: QueueRetryRequest): Promise<QueueRetryPlan> {
  return (await sortRows(request)).plan
}
/** The same, with the rows by name. */
export async function planQueueRetryNamed(request: QueueRetryRequest): Promise<QueueRetryPlan & { goes: string[]; stays: Array<{ id: string; reason: LeftOutReason }> }> {
  const { rows, stays, plan } = await sortRows(request)
  return { ...plan, goes: rows.map((r) => r.id), stays }
}

/** Put the rows back in the queue and hand each to its worker. */
export async function retryQueueRows(request: QueueRetryRequest): Promise<QueueRetryPlan> {
  const { rows, plan } = await sortRows(request)
  if (rows.length === 0) return plan
  await prisma.outboundSyncQueue.updateMany({
    // Still failed now: a row a worker took meanwhile is not pulled back.
    where: { AND: [{ id: { in: rows.map((r) => r.id) } }, FAILED] },
    data: { syncStatus: 'PENDING', retryCount: 0, errorMessage: null, errorCode: null, nextRetryAt: null, isDead: false, diedAt: null },
  })
  // RT.2 — addJobSafely (bounded, circuit-broken); a bare .add() against an unreachable Redis blocks for ever.
  await Promise.all(rows.map((r) => r.channelListingId
    ? addJobSafely(outboundSyncQueue, 'sync-job',
        { queueId: r.id, productId: r.productId, channelListingId: r.channelListingId, targetChannel: r.targetChannel, syncType: r.syncType },
        withOutboundPriority({ jobId: safeJobId(r.channelListingId, r.syncType, 'retry', Date.now()) }, r.syncType))
    : r.syncType.startsWith('AD_') // B2 — ads rows go on the ads queue
      ? adsSyncQueue.add('ads-sync', { queueId: r.id, syncType: r.syncType }, { jobId: safeJobId(adsSyncJobId(r.id), 'retry', Date.now()) }).catch(() => {})
      : Promise.resolve()))
  logger.info('Bulk retry by operator', { count: rows.length, leftOut: plan.leftOut, filter: request.filter ? { ...request.filter, channelListingIds: request.filter.channelListingIds?.length } : 'ids' })
  return plan
}
