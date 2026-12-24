/**
 * The bid before a stop is forgotten only once Amazon holds it again.
 *
 * A give-back used to clear the remembered bid the moment its write was queued. Whatever happened after that — the write
 * gate said no, Amazon was busy or refused, the queue row went stale — the stop's 2¢ was all that was left. Now:
 *
 *   queued     the memory and the mark stay; the stop's holder carries `bidsGiveBackAt` (it is being lifted) and the queue
 *              row says what it is (`payload.lowBid`).
 *   landed     the ads worker calls `settleLowBidWrite`: this bid's memory goes, and with the last one the mark.
 *   not landed the worker puts Nexus's copy back to what Amazon holds; memory and mark are still there, so the next tick of
 *              the stop's owner, or the low-bid watch, asks again (`giveBackStep` says when).
 *
 * Every clearing is a compare-and-set on the bid that landed: a stop that came back meanwhile keeps its memory.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { isBelievablyPending } from '../ads-core/ad-mutation-state.js'
import { isRetryableSyncError } from './ads-write-reconcile.service.js'

/**
 * What a queued bid write is to a stop, kept on the queue row's JSON (`payload.lowBid`):
 *   stop       it lowers a bid to a stop's (or keeps it there)
 *   back       it gives a stop's remembered bid back
 *   base-back  it gives an hour's baseline back (`baseBidFromCents`)
 */
export type LowBidWrite = 'stop' | 'back' | 'base-back'

export const lowBidWriteOf = (payload: unknown): LowBidWrite | null => {
  const v = (payload as { lowBid?: unknown } | null | undefined)?.lowBid
  return v === 'stop' || v === 'back' || v === 'base-back' ? v : null
}

export type BidEntity = 'AD_GROUP' | 'AD_TARGET'
export const bidFieldOf = (entity: BidEntity) => (entity === 'AD_GROUP' ? 'defaultBid' : 'bid')

/** One write of a bid, as its typed row records it. */
export interface BidWrite {
  state: string
  intendedCents: number | null
  previousCents: number | null
  lastError: string | null
  createdAt: Date
}

const centsOf = (v: string | null | undefined): number | null => {
  const n = v == null || v.trim() === '' ? NaN : Number(v)
  return Number.isFinite(n) ? n : null
}

/** How far back a bid's writes are read: longer than an undelivered write is believed (24 h). */
const HISTORY_MS = 26 * 3_600_000
const CHUNK = 500

/**
 * The writes of these bids over the last day, newest first. A write a newer one replaced is left out (it was never sent).
 * Empty for a bid nothing wrote, and for all when they cannot be read: the caller then writes, as it always did.
 */
export async function recentBidWrites(entity: BidEntity, ids: readonly string[], now: Date = new Date()): Promise<Map<string, BidWrite[]>> {
  const out = new Map<string, BidWrite[]>()
  try {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const rows = await prisma.adMutation.findMany({
        where: { entityType: entity, entityId: { in: ids.slice(i, i + CHUNK) }, field: bidFieldOf(entity), createdAt: { gte: new Date(now.getTime() - HISTORY_MS) }, state: { not: 'SUPERSEDED' } },
        orderBy: { createdAt: 'desc' },
        select: { entityId: true, state: true, intendedValue: true, previousValue: true, lastError: true, createdAt: true },
      })
      for (const r of rows) {
        const w: BidWrite = { state: r.state, intendedCents: centsOf(r.intendedValue), previousCents: centsOf(r.previousValue), lastError: r.lastError ?? null, createdAt: r.createdAt }
        out.set(r.entityId, [...(out.get(r.entityId) ?? []), w])
      }
    }
  } catch (err) {
    logger.warn('[low-bid] the recent bid writes could not be read — writing as asked', { entity, error: err instanceof Error ? err.message : String(err) })
  }
  return out
}

const MINUTE = 60_000
/** A write Amazon could not take for now is asked again by its own queue row; one that ran out of time, after this. */
const AFTER_FAILURE_MS = 30 * MINUTE
/** Amazon refused the value itself: asking again soon gets the same answer. */
const AFTER_REJECTION_MS = 6 * 60 * MINUTE
/** The write gate refused it twice within the hour although it was asked first: at most once an hour then. */
const AFTER_REFUSALS_MS = 60 * MINUTE

/** Null: this value may be written now; else why it waits. `writes`: newest first (recentBidWrites). Pure. */
export function waitBeforeRetry(want: number, writes: readonly BidWrite[], now: Date = new Date()): string | null {
  const last = writes[0]
  if (!last || last.intendedCents !== want) return null
  const age = now.getTime() - last.createdAt.getTime()
  if (last.state === 'FAILED') {
    // A sign-in or permission failure is the account's, not this bid's: it may be over soon.
    const forGood = !isRetryableSyncError(last.lastError) && !/\b40[13]\b|unauthor|forbidden/i.test(last.lastError ?? '')
    return age < (forGood ? AFTER_REJECTION_MS : AFTER_FAILURE_MS) ? `Amazon did not take it (${last.lastError ?? 'no reason given'})` : null
  }
  if (last.state === 'CANCELLED') {
    const refusals = writes.filter((w) => w.state === 'CANCELLED' && w.intendedCents === want && now.getTime() - w.createdAt.getTime() < AFTER_REFUSALS_MS).length
    return refusals >= 2 ? `it was refused ${refusals} times in the last hour (${last.lastError ?? 'no reason given'})` : null
  }
  return null
}

export type GiveBackStep = { do: 'forget' } | { do: 'wait'; why: string } | { do: 'write'; resync: boolean }

/**
 * What one remembered bid still needs, asked on every give-back of it. `bid` = the bid now, `want` = the bid it goes back
 * to, `writes` = its recent writes. Pure.
 *   forget   Amazon holds `want`: it took it, or it never left it.
 *   wait     `want` is on its way, or was refused a moment ago.
 *   write    ask for it; `resync` when Nexus already reads `want` but nothing says Amazon does.
 */
export function giveBackStep(a: { bid: number; want: number; writes: readonly BidWrite[]; now?: Date }): GiveBackStep {
  const now = a.now ?? new Date()
  const last = a.writes[0]
  if (last && isBelievablyPending({ state: last.state, createdAt: last.createdAt }, now)) {
    return last.intendedCents === a.want ? { do: 'wait', why: 'it is on its way to Amazon' } : { do: 'write', resync: a.bid === a.want }
  }
  if (a.bid === a.want) {
    if (!last || (last.state === 'APPLIED' && last.intendedCents === a.want) || (last.state === 'CANCELLED' && last.previousCents === a.want)) return { do: 'forget' }
  }
  const why = waitBeforeRetry(a.want, a.writes, now)
  return why ? { do: 'wait', why } : { do: 'write', resync: a.bid === a.want }
}

/** Rows that can still be given back: not archived, and Amazon still has them. */
export const STILL_THERE = { status: { not: 'ARCHIVED' as const }, orphanedAt: null }
const NO_STOP = { bidsSuppressedAt: null, bidsSuppressedFloorCents: null, bidsSuppressedBy: null, bidsGiveBackAt: null, bidsGiveBackBy: null }

/**
 * A lifted stop's mark goes with its last remembered bid (`stop`: a campaign's, or an ad group's own). Nothing while a bid
 * is still remembered, or when the stop is not being lifted. True when the mark went.
 */
export async function closeGiveBack(stop: { campaignId: string } | { adGroupId: string }): Promise<boolean> {
  if ('adGroupId' in stop) {
    const g = await prisma.adGroup.findUnique({ where: { id: stop.adGroupId }, select: { bidsGiveBackAt: true, suppressedFromBidCents: true } })
    if (!g?.bidsGiveBackAt || g.suppressedFromBidCents != null) return false
    if (await prisma.adTarget.count({ where: { adGroupId: stop.adGroupId, suppressedFromBidCents: { not: null }, ...STILL_THERE } })) return false
    return (await prisma.adGroup.updateMany({ where: { id: stop.adGroupId, bidsGiveBackAt: g.bidsGiveBackAt }, data: NO_STOP })).count > 0
  }
  const c = await prisma.campaign.findUnique({ where: { id: stop.campaignId }, select: { bidsGiveBackAt: true } })
  if (!c?.bidsGiveBackAt) return false
  // An ad group stopped on its own keeps its memory for its own owner (its mark is on the ad group).
  const [groups, targets] = await Promise.all([
    prisma.adGroup.count({ where: { campaignId: stop.campaignId, bidsSuppressedAt: null, suppressedFromBidCents: { not: null }, ...STILL_THERE } }),
    prisma.adTarget.count({ where: { adGroup: { campaignId: stop.campaignId, bidsSuppressedAt: null }, suppressedFromBidCents: { not: null }, ...STILL_THERE } }),
  ])
  if (groups + targets) return false
  // On the time it was lifted at: a stop that came back since has cleared it, and keeps its mark.
  return (await prisma.campaign.updateMany({ where: { id: stop.campaignId, bidsGiveBackAt: c.bidsGiveBackAt }, data: NO_STOP })).count > 0
}

interface BidPayload { entityType: string; entityId: string; fieldChanges: Array<{ field: string; oldValue?: string | null; newValue: string | null }> }

/** The bid a queued write sets, when it is a bid write of an ad group or a target. */
function bidWriteOf(p: BidPayload): { entity: BidEntity; id: string; cents: number } | null {
  if (p.entityType !== 'AD_GROUP' && p.entityType !== 'AD_TARGET') return null
  const cents = centsOf(p.fieldChanges?.find((c) => c.field === bidFieldOf(p.entityType as BidEntity))?.newValue ?? null)
  return cents == null ? null : { entity: p.entityType, id: p.entityId, cents }
}

const STOP_SELECT = { bidsSuppressedAt: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true } as const

/** The bid's row with its memories and the stop that holds it (its ad group's own, else its campaign's). */
async function readBid(entity: BidEntity, id: string) {
  if (entity === 'AD_GROUP') {
    const g = await prisma.adGroup.findUnique({ where: { id }, select: { id: true, campaignId: true, defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, ...STOP_SELECT, campaign: { select: STOP_SELECT } } })
    return g && { bid: g.defaultBidCents, remembered: g.suppressedFromBidCents, base: g.baseBidFromCents, adGroupId: g.id, campaignId: g.campaignId, ownStop: g.bidsSuppressedAt ? g : null, campaignStop: g.campaign }
  }
  const t = await prisma.adTarget.findUnique({ where: { id }, select: { bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, adGroup: { select: { id: true, campaignId: true, ...STOP_SELECT, campaign: { select: STOP_SELECT } } } } })
  return t && { bid: t.bidCents, remembered: t.suppressedFromBidCents, base: t.baseBidFromCents, adGroupId: t.adGroup?.id, campaignId: t.adGroup?.campaignId, ownStop: t.adGroup?.bidsSuppressedAt ? t.adGroup : null, campaignStop: t.adGroup?.campaign ?? null }
}

/**
 * The ads worker calls this once a write landed. A give-back that landed forgets the bid it gave back, and closes the stop
 * with its last one. Any bid above the stop's that lands while the stop is being lifted counts as its give-back: the hour's
 * change on top of it may be the write that reached Amazon. Never throws: the write already landed, and the owner's next
 * tick (or the low-bid watch) finds a memory left here and settles it.
 */
export async function settleLowBidWrite(payload: BidPayload, kind: LowBidWrite | null): Promise<void> {
  const w = bidWriteOf(payload)
  if (!w) return
  try {
    const row = await readBid(w.entity, w.id)
    if (!row || (row.remembered == null && row.base == null)) return
    const forget = async (data: { suppressedFromBidCents?: null; baseBidFromCents?: null }, was: { suppressedFromBidCents?: number; baseBidFromCents?: number }) =>
      w.entity === 'AD_GROUP'
        ? prisma.adGroup.updateMany({ where: { id: w.id, defaultBidCents: w.cents, ...was }, data })
        : prisma.adTarget.updateMany({ where: { id: w.id, bidCents: w.cents, ...was }, data })
    if (kind === 'base-back' && row.base != null) await forget({ baseBidFromCents: null }, { baseBidFromCents: row.base })
    if (row.remembered == null) return
    const stop = row.ownStop ?? row.campaignStop
    if (!stop?.bidsSuppressedAt || !stop.bidsGiveBackAt) return
    const low = Math.min(stop.bidsSuppressedFloorCents ?? 2, row.remembered)
    if (w.cents <= low && w.cents !== row.remembered) return
    await forget({ suppressedFromBidCents: null }, { suppressedFromBidCents: row.remembered })
    await closeGiveBack(row.ownStop ? { adGroupId: row.adGroupId! } : { campaignId: row.campaignId! })
  } catch (err) {
    logger.warn('[low-bid] a landed bid could not be settled — the next give-back settles it', { entityType: payload.entityType, entityId: payload.entityId, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * Does Nexus hold a memory behind this write? Then a write that did not land is put back in Nexus whatever the reason, so
 * the row shows the bid Amazon holds and the next try starts from it. (An ordinary bid that ran out of retries keeps its
 * value for the failed-write sweep, as before.) False when it cannot be read.
 */
export async function hasBidMemory(payload: BidPayload): Promise<boolean> {
  const w = bidWriteOf(payload)
  if (!w) return false
  try {
    const row = await readBid(w.entity, w.id)
    return !!row && (row.remembered != null || row.base != null)
  } catch { return false }
}

// ── A sync from Amazon ──────────────────────────────────────────────────────────────────────────────────────────────

/** What a sync needs to know of a bid's row before it writes Amazon's bid over it (STOP_FLOORS_SELECT: the stops above it). */
export const SYNC_BID_SELECT = { bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, lastSyncStatus: true } as const
export const SYNC_BID_SELECT_AD_GROUP = { defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, lastSyncStatus: true } as const
export interface SyncedBidRow { id: string; bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null; lastSyncStatus: string | null }

/** Below this, a bid is a stop's: no engine writes one, and a person who does is asked (ads-mutation.service.ts). */
const ONLY_A_STOP_BIDS_THIS_LOW = 5
/** A list read this soon after a write may still show the bid from before it. */
const LIST_LAG_MS = 15 * MINUTE

/**
 * A sync never takes a stop's low bid for the normal bid, nor a stop's memory for settled. `data` is what the sync is about
 * to write (after its pending edits were held back); this changes it in place.
 *
 *   remembered    the row follows Amazon's bid — a low bid that never landed shows as the full bid it is, and the watch
 *                 lowers it — and the memory stays. A bid Nexus never wrote there is a person's, made at Amazon: it is the
 *                 normal bid from now on, so it goes to the memory and comes back when the stop ends.
 *   no bid read   the row keeps its own.
 *   failed        a bid that was to leave a stop's 2¢ and failed keeps its value and its "failed" sign, so the failed-write
 *                 sweep sends it again; the sync used to take the 2¢ and wipe the sign. Any other failed bid is synced as
 *                 before.
 */
export async function keepStopMemory(entity: BidEntity, row: SyncedBidRow, amazonCents: number | null, stopFloorsCents: ReadonlyArray<number | null | undefined>, data: Record<string, unknown>, now: Date = new Date()): Promise<void> {
  const column = entity === 'AD_GROUP' ? 'defaultBidCents' : 'bidCents'
  if (!(column in data)) return // a write is on its way: held back already
  const read = amazonCents != null && amazonCents > 0 ? amazonCents : null
  const { suppressedFromBidCents: remembered, baseBidFromCents: base } = row
  if (remembered == null) {
    if (read != null && read < ONLY_A_STOP_BIDS_THIS_LOW && row.bidCents > read && row.lastSyncStatus === 'FAILED') {
      for (const k of [column, 'lastSyncedAt', 'lastSyncStatus', 'lastSyncError']) delete data[k]
    }
    return
  }
  if (read == null) { delete data[column]; return }
  const lowest = Math.max(ONLY_A_STOP_BIDS_THIS_LOW - 1, ...stopFloorsCents.map((f) => f ?? 0))
  if (read === row.bidCents || read === remembered || read === base || read <= lowest) return
  const writes = (await recentBidWrites(entity, [row.id], now)).get(row.id) ?? []
  if (writes.some((w) => w.intendedCents === read || w.previousCents === read || now.getTime() - w.createdAt.getTime() < LIST_LAG_MS)) return
  data.suppressedFromBidCents = read
  if (base != null) data.baseBidFromCents = read
  logger.info('[low-bid] a bid changed at Amazon while a stop holds it — it comes back when the stop ends', { entity, id: row.id, was: remembered, now: read })
}
