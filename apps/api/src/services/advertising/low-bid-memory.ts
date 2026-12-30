/**
 * The bid before a stop is forgotten only once Amazon holds it again.
 *
 * A give-back used to clear the remembered bid the moment its write was queued. Whatever happened after that — the write
 * gate said no, Amazon was busy or refused, the queue row went stale — the stop's 2¢ was all that was left. Now:
 *
 *   lifted     the stop's mark goes at once: nothing holds the campaign any more, and a new stop may come. It carries
 *              `bidsGiveBackAt` (bids are on their way back) and every memory stays; the queue row says what it is
 *              (`payload.lowBid`).
 *   landed     the ads worker calls `settleLowBidWrite`: this bid's memory goes, and with the last one `bidsGiveBackAt`.
 *   not landed the worker puts Nexus's copy back to what Amazon holds; the memory is still there, so the next tick of the
 *              stop's owner, or the quarter-hourly finish (ads-low-bid-watch.service.ts), asks again (`giveBackStep`).
 *   refused by Amazon for good   asked twice, six hours apart; then `bidsGiveBackAt` goes without that bid, and a person is
 *              told which bid and why (refusedBids).
 *              The bid keeps its memory: it reads as held low, and any later stop's give-back asks for it once more.
 *
 * Every clearing is a compare-and-set on the bid that landed: a stop that came back meanwhile keeps its memory.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { isBelievablyPending } from '../ads-core/ad-mutation-state.js'
import { backToOf } from './normal-bid.js'
import { AIM, aimWords } from './refused-bid-words.js'
import { isRetryableSyncError } from './ads-write-reconcile.service.js'

/**
 * What a queued bid write is to a stop, kept on the queue row's JSON (`payload.lowBid`):
 *   stop       it lowers a bid to a stop's (or keeps it there)
 *   back       it gives a stop's remembered bid back
 *   base-back  it gives an hour's baseline back (`baseBidFromCents`)
 *   brain-back the bid brain gives a keyword back after its own floor: the brain decides when (no mark holds it up), and
 *              forgets the bid before as it is sent. When it does not land, that bid is kept again (keepLostGiveBack)
 */
export type LowBidWrite = 'stop' | 'back' | 'base-back' | 'brain-back'

export const lowBidWriteOf = (payload: unknown): LowBidWrite | null => {
  const v = (payload as { lowBid?: unknown } | null | undefined)?.lowBid
  return v === 'stop' || v === 'back' || v === 'base-back' || v === 'brain-back' ? v : null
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
  actor?: string | null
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
        select: { entityId: true, state: true, intendedValue: true, previousValue: true, lastError: true, createdAt: true, actor: true },
      })
      for (const r of rows) {
        const w: BidWrite = { state: r.state, intendedCents: centsOf(r.intendedValue), previousCents: centsOf(r.previousValue), lastError: r.lastError ?? null, createdAt: r.createdAt, actor: r.actor ?? null }
        out.set(r.entityId, [...(out.get(r.entityId) ?? []), w])
      }
    }
  } catch (err) {
    logger.warn('[low-bid] the recent bid writes could not be read — writing as asked', { entity, error: err instanceof Error ? err.message : String(err) })
  }
  return out
}

/** When each of these bids was last wished (kept in the log while a stop was on), and which number: the newest wish of the last day. */
export async function lastWishes(entity: BidEntity, ids: readonly string[], now: Date = new Date()): Promise<Map<string, { cents: number; at: Date }>> {
  const out = new Map<string, { cents: number; at: Date }>()
  try {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const kept = await prisma.advertisingActionLog.findMany({
        where: { entityType: entity, entityId: { in: ids.slice(i, i + CHUNK) }, actionType: 'AD_BID_UPDATE', outboundQueueId: null, amazonResponseStatus: 'SKIPPED', rolledBackAt: null, createdAt: { gte: new Date(now.getTime() - HISTORY_MS) } },
        orderBy: { createdAt: 'desc' }, select: { entityId: true, payloadAfter: true, createdAt: true },
      })
      for (const k of kept) { const cents = (k.payloadAfter as { suppressedFromBidCents?: unknown } | null)?.suppressedFromBidCents; if (typeof cents === 'number' && !out.has(k.entityId)) out.set(k.entityId, { cents, at: k.createdAt }) }
    }
  } catch (err) {
    logger.warn('[low-bid] the last wishes could not be read — a refused number waits its hours', { entity, error: err instanceof Error ? err.message : String(err) })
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

/** Amazon's last word on the value itself (archived, out of range, unknown). A sign-in failure is the account's: it may be over soon. */
export const finalNo = (error: string | null | undefined): boolean => !isRetryableSyncError(error) && !/\b40[13]\b|unauthor|forbidden/i.test(error ?? '')
/** Amazon refused this write itself. */
export const refusedForGood = (w: BidWrite): boolean => w.state === 'FAILED' && finalNo(w.lastError)

/** Null: this value may be written now; else why it waits. `writes`: newest first (recentBidWrites). Pure. */
export function waitBeforeRetry(want: number, writes: readonly BidWrite[], now: Date = new Date()): string | null {
  const last = writes[0]
  if (!last || last.intendedCents !== want) return null
  const age = now.getTime() - last.createdAt.getTime()
  if (last.state === 'FAILED') {
    return age < (refusedForGood(last) ? AFTER_REJECTION_MS : AFTER_FAILURE_MS) ? `Amazon did not take it (${last.lastError ?? 'no reason given'})` : null
  }
  if (last.state === 'CANCELLED') {
    const refusals = writes.filter((w) => w.state === 'CANCELLED' && w.intendedCents === want && now.getTime() - w.createdAt.getTime() < AFTER_REFUSALS_MS).length
    return refusals >= 2 ? `it was refused ${refusals} times in the last hour (${last.lastError ?? 'no reason given'})` : null
  }
  return null
}

export type GiveBackStep = { do: 'forget' } | { do: 'wait'; why: string } | { do: 'write'; resync: boolean }

/**
 * Do these writes (newest first, none of them on its way) prove that Amazon holds `want`? The last one it took says so; or,
 * when it took none of them, it still holds the bid from before the first — if that write was to leave `want` and none was
 * ever sent (CANCELLED). Everything else proves nothing: Nexus's own copy (a sync that read an old list, another give-back a
 * moment ago), a refused re-send of `want` itself, a call that failed half-way, or no write at all. Pure.
 */
export function amazonHolds(want: number, writes: readonly BidWrite[]): boolean {
  const taken = writes.find((w) => w.state === 'APPLIED')
  if (taken) return taken.intendedCents === want && !writes.slice(0, writes.indexOf(taken)).some((w) => w.state !== 'CANCELLED')
  const first = writes[writes.length - 1]
  return !!first && first.previousCents === want && first.intendedCents !== want && writes.every((w) => w.state === 'CANCELLED')
}

/**
 * What one remembered bid still needs, asked on every give-back of it. `bid` = the bid now, `want` = the bid it goes back
 * to, `writes` = its recent writes, `wishedAt` = when a person last set `want` as a wish. Pure.
 *   forget   Amazon holds `want` (amazonHolds).
 *   wait     `want` is on its way, or was refused a moment ago.
 *   write    ask for it; `resync` when Nexus already reads `want` but nothing proves that Amazon does.
 */
export function giveBackStep(a: { bid: number; want: number; writes: readonly BidWrite[]; wishedAt?: Date | null; now?: Date }): GiveBackStep {
  const now = a.now ?? new Date()
  const last = a.writes[0]
  if (last && isBelievablyPending({ state: last.state, createdAt: last.createdAt }, now)) {
    return last.intendedCents === a.want ? { do: 'wait', why: 'it is on its way to Amazon' } : { do: 'write', resync: a.bid === a.want }
  }
  if (a.bid === a.want && amazonHolds(a.want, a.writes)) return { do: 'forget' }
  // A new wish does not wait for what was said to an older one of the same number.
  const why = waitBeforeRetry(a.want, a.wishedAt ? a.writes.filter((w) => w.createdAt > a.wishedAt!) : a.writes, now)
  return why ? { do: 'wait', why } : { do: 'write', resync: a.bid === a.want }
}

/** Rows that can still be given back: not archived, and Amazon still has them. */
export const STILL_THERE = { status: { not: 'ARCHIVED' as const }, orphanedAt: null }
/** No stop: its mark, and what is left of the last one. Everything that sets or clears a mark writes all five columns. */
export const NO_MARK = { bidsSuppressedAt: null, bidsSuppressedFloorCents: null, bidsSuppressedBy: null, bidsGiveBackAt: null, bidsGiveBackBy: null }
/** A stop in force. */
export const markOf = (floorCents: number, by: string, since: Date = new Date()) =>
  ({ bidsSuppressedAt: since, bidsSuppressedFloorCents: floorCents, bidsSuppressedBy: by, bidsGiveBackAt: null, bidsGiveBackBy: null })
/** A stop just lifted: nothing holds the campaign, and its bids are on their way back. */
export const liftedBy = (by: string, at: Date = new Date()) => ({ ...NO_MARK, bidsGiveBackAt: at, bidsGiveBackBy: by })
const NOT_LIFTING = { bidsGiveBackAt: null, bidsGiveBackBy: null }

/** One bid whose old value Amazon refuses for good: which, and in Amazon's words why. */
export interface RefusedBid { entity: BidEntity; id: string; name: string; bidCents: number; wantCents: number; why: string; /** The ad group it stands in; not at the bid of an ad group itself. */ group?: string; /** Nexus knows no older bid of it either (refused-wish.ts lastBidsAtAmazon). */ unknown?: true }

/**
 * A lift is over with its last remembered bid (`stop`: a campaign's, or an ad group's own). False while a bid is still to
 * be asked for, or when nothing is being lifted. With `refused`, bids Amazon refuses for good no longer keep it open: they
 * are put there for the caller to tell a person, and keep their memory. True when it was closed now.
 */
export async function closeGiveBack(stop: { campaignId: string } | { adGroupId: string }, opts: { now?: Date; refused?: RefusedBid[]; /** Finds another bid to ask for (refused-wish.ts lastBidsAtAmazon); answers those that stay refused. */ older?: (refused: readonly RefusedBid[]) => Promise<RefusedBid[]> } = {}): Promise<boolean> {
  const own = 'adGroupId' in stop
  const lifted = own
    ? await prisma.adGroup.findUnique({ where: { id: stop.adGroupId }, select: { bidsGiveBackAt: true } })
    : await prisma.campaign.findUnique({ where: { id: stop.campaignId }, select: { bidsGiveBackAt: true } })
  if (!lifted?.bidsGiveBackAt) return false
  // An ad group stopped on its own keeps its memory for its own owner (its mark is on the ad group).
  const remembered = { suppressedFromBidCents: { not: null }, ...STILL_THERE }
  const groups = await prisma.adGroup.findMany({ where: own ? { id: stop.adGroupId, ...remembered } : { campaignId: stop.campaignId, bidsSuppressedAt: null, ...remembered }, select: { id: true, name: true, defaultBidCents: true, suppressedFromBidCents: true } })
  const targets = await prisma.adTarget.findMany({ where: { adGroup: own ? { id: stop.adGroupId } : { campaignId: stop.campaignId, bidsSuppressedAt: null }, ...remembered }, select: { id: true, ...AIM, bidCents: true, suppressedFromBidCents: true, adGroup: { select: { name: true } } } })
  if (groups.length + targets.length) {
    if (!opts.refused) return false
    const left = [
      ...groups.map((g) => ({ entity: 'AD_GROUP' as const, id: g.id, name: `the default bid of ${g.name}`, bidCents: g.defaultBidCents, wantCents: g.suppressedFromBidCents as number })),
      ...targets.map((t) => ({ entity: 'AD_TARGET' as const, id: t.id, name: aimWords(t), group: t.adGroup.name, bidCents: t.bidCents, wantCents: t.suppressedFromBidCents as number })),
    ]
    const refused = await refusedBids(left, opts.now).then((r) => (r.length && opts.older ? opts.older(r) : r))
    if (refused.length < left.length) return false
    opts.refused.push(...refused)
  }
  // On the time it was lifted at: a stop that came back since has cleared it, and keeps its mark.
  const where = { bidsSuppressedAt: null, bidsGiveBackAt: lifted.bidsGiveBackAt }
  const closed = own
    ? await prisma.adGroup.updateMany({ where: { id: stop.adGroupId, ...where }, data: NOT_LIFTING })
    : await prisma.campaign.updateMany({ where: { id: stop.campaignId, ...where }, data: NOT_LIFTING })
  return closed.count > 0
}

/** Of these remembered bids: those whose way back Amazon refused for good, the last time and the time before (hours apart: waitBeforeRetry), and for the same bid: a refused wish is not asked for again, the bid from before it is (refused-wish.ts). */
export async function refusedBids(bids: ReadonlyArray<Omit<RefusedBid, 'why'>>, now: Date = new Date()): Promise<RefusedBid[]> {
  const of = (entity: BidEntity) => bids.filter((b) => b.entity === entity).map((b) => b.id)
  const writes = { AD_GROUP: await recentBidWrites('AD_GROUP', of('AD_GROUP'), now), AD_TARGET: await recentBidWrites('AD_TARGET', of('AD_TARGET'), now) }
  return bids.flatMap((b) => {
    const asked = (writes[b.entity].get(b.id) ?? []).slice(0, 2)
    return asked.length === 2 && asked[0]!.intendedCents === asked[1]!.intendedCents && asked.every((w) => refusedForGood(w) && (w.intendedCents ?? 0) > b.bidCents) ? [{ ...b, why: asked[0]!.lastError ?? 'no reason given' }] : []
  })
}

interface BidPayload { entityType: string; entityId: string; fieldChanges: Array<{ field: string; oldValue?: string | null; newValue: string | null }> }

/** The bid a queued write sets, when it is a bid write of an ad group or a target. */
export function bidWriteOf(p: BidPayload): { entity: BidEntity; id: string; cents: number } | null {
  if (p.entityType !== 'AD_GROUP' && p.entityType !== 'AD_TARGET') return null
  const cents = centsOf(p.fieldChanges?.find((c) => c.field === bidFieldOf(p.entityType as BidEntity))?.newValue ?? null)
  return cents == null ? null : { entity: p.entityType, id: p.entityId, cents }
}

const STOP_SELECT = { bidsSuppressedAt: true, bidsGiveBackAt: true } as const

/** The bid's row with its memories, and what its ad group and its campaign say of a stop. */
async function readBid(entity: BidEntity, id: string) {
  if (entity === 'AD_GROUP') {
    const g = await prisma.adGroup.findUnique({ where: { id }, select: { id: true, campaignId: true, defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, ...STOP_SELECT, campaign: { select: STOP_SELECT } } })
    return g && { bid: g.defaultBidCents, remembered: g.suppressedFromBidCents, base: g.baseBidFromCents, adGroupId: g.id, campaignId: g.campaignId, group: g, campaign: g.campaign }
  }
  const t = await prisma.adTarget.findUnique({ where: { id }, select: { bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, adGroup: { select: { id: true, campaignId: true, ...STOP_SELECT, campaign: { select: STOP_SELECT } } } } })
  return t && { bid: t.bidCents, remembered: t.suppressedFromBidCents, base: t.baseBidFromCents, adGroupId: t.adGroup?.id, campaignId: t.adGroup?.campaignId, group: t.adGroup, campaign: t.adGroup?.campaign ?? null }
}

/**
 * The ads worker calls this once a write landed. A give-back that landed forgets the bid it gave back, and closes the lift
 * with its last one. So does any write that landed at the remembered bid itself: the hour's change or a person's bid on top
 * of a give-back moved the memory with it (ads-mutation.service.ts memoryToSave). Never while a stop is in force: it set
 * this memory again. Never throws: the write already landed, and the next look finds a memory left here and settles it.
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
    if (row.group?.bidsSuppressedAt || row.campaign?.bidsSuppressedAt) return
    if (kind !== 'back' && w.cents !== row.remembered) return
    await forget({ suppressedFromBidCents: null }, { suppressedFromBidCents: row.remembered })
    if (row.group?.bidsGiveBackAt) await closeGiveBack({ adGroupId: row.adGroupId! })
    if (row.campaign?.bidsGiveBackAt) await closeGiveBack({ campaignId: row.campaignId! })
  } catch (err) {
    logger.warn('[low-bid] a landed bid could not be settled — the next give-back settles it', { entityType: payload.entityType, entityId: payload.entityId, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * Does a stop's memory stand behind this write (or an hour's baseline, when it gives that back)? Then a write that did not
 * land is put back in Nexus whatever the reason, so the row shows the bid Amazon holds and the next try starts from it. Any
 * other bid that ran out of retries keeps its value for the failed-write sweep, as before — an hour's own bid too: put back,
 * it read as a bid somebody else had set, and the hour let go of it. False when it cannot be read.
 */
export async function hasBidMemory(payload: BidPayload, kind: LowBidWrite | null): Promise<boolean> {
  const w = bidWriteOf(payload)
  if (!w) return false
  try {
    const row = await readBid(w.entity, w.id)
    return !!row && (row.remembered != null || (kind === 'base-back' && row.base != null))
  } catch { return false }
}

/** A give-back whose bid nothing but its queue row holds (keepLostGiveBack): the bid brain's, or a forced raise of an older release. Pure. */
export function isLoneGiveBack(payload: BidPayload, stored: unknown): boolean {
  if (lowBidWriteOf(stored) === 'brain-back') return true
  const row = (stored ?? {}) as { force?: unknown; lowBid?: unknown; actor?: unknown; reason?: unknown }
  if (row.force !== true || 'lowBid' in row || /^automation:(bid-brain|ads-brain)/.test(String(row.actor ?? '')) || /^rollback/i.test(String(row.reason ?? ''))) return false
  const w = bidWriteOf(payload)
  const from = centsOf(payload.fieldChanges?.find((c) => c.field === bidFieldOf(payload.entityType as BidEntity))?.oldValue ?? null)
  return w != null && from != null && w.cents > from
}

/**
 * A give-back whose old bid was forgotten when it was queued: only the queue row still holds it. When that write does not
 * land, the bid is kept again on its row, and is asked for like any other.
 *   the release before this one   known by its queue row: every forced bid write of this release says what it is to a stop
 *                                 (`lowBid`, null for nothing), an older one has no such key. An undo is no give-back. Its
 *                                 campaign reads as a lift that is not finished.
 *   the bid brain's               it asks again from its own log while it runs; the bid kept here is what is left when it
 *                                 was switched off before that.
 * Call it after Nexus's copy was put back. True when the old bid was kept. Never throws.
 */
export async function keepLostGiveBack(payload: BidPayload, stored: unknown): Promise<boolean> {
  const w = bidWriteOf(payload)
  if (!w || !isLoneGiveBack(payload, stored)) return false
  const row = stored as { actor?: unknown }
  try {
    const now = await readBid(w.entity, w.id)
    // The bid from before, where the row knows it: the brain may have wanted more next, and that is its own to decide again.
    const back = backToOf(stored) ?? w.cents
    if (!now || now.remembered != null || now.base != null || now.bid >= back) return false
    const where = { id: w.id, suppressedFromBidCents: null }
    const kept = w.entity === 'AD_GROUP'
      ? await prisma.adGroup.updateMany({ where: { ...where, defaultBidCents: now.bid }, data: { suppressedFromBidCents: back } })
      : await prisma.adTarget.updateMany({ where: { ...where, bidCents: now.bid }, data: { suppressedFromBidCents: back } })
    if (!kept.count) return false
    if (lowBidWriteOf(stored) !== 'brain-back') await prisma.campaign.updateMany({ where: { id: now.campaignId!, bidsSuppressedAt: null, bidsGiveBackAt: null }, data: { bidsGiveBackAt: new Date(), bidsGiveBackBy: String(row.actor ?? 'automation:low-bid-watch') } })
    logger.info('[low-bid] a give-back whose old bid was forgotten did not land — it is remembered again', { entity: w.entity, id: w.id, bidCents: now.bid, wantCents: back })
    return true
  } catch (err) {
    logger.warn('[low-bid] the bid of a give-back that did not land could not be kept', { entity: w.entity, id: w.id, wantCents: w.cents, error: err instanceof Error ? err.message : String(err) })
    return false
  }
}

// ── A sync from Amazon ──────────────────────────────────────────────────────────────────────────────────────────────

/** What a sync needs to know of a bid's row before it writes Amazon's bid over it (STOP_FLOORS_SELECT: the stops above it). */
export const SYNC_BID_SELECT = { bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, lastSyncStatus: true } as const
export const SYNC_BID_SELECT_AD_GROUP = { defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, lastSyncStatus: true } as const
export interface SyncedBidRow { id: string; bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null; lastSyncStatus: string | null }

/** Below this, a bid is a stop's: no engine writes one, and a person who does is asked (ads-mutation.service.ts). */
export const ONLY_A_STOP_BIDS_THIS_LOW = 5
/** A list read this soon after a write may still show the bid from before it. */
const LIST_LAG_MS = 15 * MINUTE

/**
 * A sync never takes a stop's low bid for the normal bid, nor a stop's memory for settled. `data` is what the sync is about
 * to write (after its pending edits were held back); this changes it in place.
 *
 *   remembered    the row follows Amazon's bid — a low bid that never landed shows as the full bid it is, and the watch
 *                 lowers it — and the memory stays. A bid Nexus never wrote there is a person's, made at Amazon: it is the
 *                 normal bid from now on, so it goes to the memory and comes back when the stop ends.
 *   an hour's     the same for a bid in an hour with its own bids (`baseBidFromCents`, no stop): a bid a person made at Amazon
 *                 is what the hour gives back.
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
    if (base != null && read != null && read !== row.bidCents && read !== base && !(await nexusKnows(entity, row.id, read, now))) data.baseBidFromCents = read
    if (read != null && read < ONLY_A_STOP_BIDS_THIS_LOW && row.bidCents > read && row.lastSyncStatus === 'FAILED') {
      for (const k of [column, 'lastSyncedAt', 'lastSyncStatus', 'lastSyncError']) delete data[k]
    }
    return
  }
  if (read == null) { delete data[column]; return }
  const lowest = Math.max(ONLY_A_STOP_BIDS_THIS_LOW - 1, ...stopFloorsCents.map((f) => f ?? 0))
  if (read === row.bidCents || read === remembered || read === base || read <= lowest) return
  if (await nexusKnows(entity, row.id, read, now)) return
  data.suppressedFromBidCents = read
  if (base != null) data.baseBidFromCents = read
  logger.info('[low-bid] a bid changed at Amazon while a stop holds it — it comes back when the stop ends', { entity, id: row.id, was: remembered, now: read })
}

/** Is this bid Nexus's own at Amazon: one it wrote or replaced lately, or a list read so soon after a write that it may be old? */
async function nexusKnows(entity: BidEntity, id: string, cents: number, now: Date): Promise<boolean> {
  const writes = (await recentBidWrites(entity, [id], now)).get(id) ?? []
  return writes.some((w) => w.intendedCents === cents || w.previousCents === cents || now.getTime() - w.createdAt.getTime() < LIST_LAG_MS)
}
