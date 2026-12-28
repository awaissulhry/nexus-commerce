/**
 * "Take back" of a bid that was set in an hour with bids of its own (+20 %, a fixed bid, a classic multiplier).
 *
 * Such a change moves two bids: the one in force (42 → 45) and the normal one, which comes back after the hour (35 → 45). The line of the change keeps
 * both (`normalBidCents`, ads-mutation.service.ts). Put back was only the first, so after the hour the bid that was taken back became the bid for good.
 *
 * The change stands as long as the normal bid is still the one it set, whatever the bid in force is by now: the hour, the next one and a stop make
 * theirs from it. So the normal bid goes back, and the bid in force only where it is this change's too. The rest is done by whoever holds it:
 * the plan at its next look, the stop when it ends.
 */
import prisma from '../../db.js'
import { lowBidWriteOf } from './low-bid-memory.js'
import { isHeldLow, normalBidCents } from './normal-bid.js'

/** The bid in force before and after, and the normal bid before and after. */
export interface HourChange { from: number; to: number; was: number; set: number }
/** The bid now, what a stop remembers of it, and the baseline of an hour. */
export interface BidNow { bid: number; low: number | null; base: number | null }
export type WayBack =
  | { do: 'moved' }
  /** To Amazon. `base`: the normal bid behind the hour's bid; null: no hour is on. */
  | { do: 'send'; bid: number; base: number | null }
  /** Only what Nexus remembers. */
  | { do: 'remember'; low: number | null; base: number | null }

/** The normal bid of now, by the same rule as everywhere (normal-bid.ts). */
export const normalNow = (now: BidNow): number => normalBidCents({ bidCents: now.bid, suppressedFromBidCents: now.low, baseBidFromCents: now.base })

/** Pure. */
export function wayBackInHour(c: HourChange, now: BidNow): WayBack {
  if (normalNow(now) !== c.set) return { do: 'moved' }
  const base = now.base == null ? null : c.was
  if (isHeldLow({ bidCents: now.bid, suppressedFromBidCents: now.low, baseBidFromCents: now.base })) {
    // What the stop gives back: this change's bid becomes the hour's from before it. Another hour's was made from the new normal bid: not above the old one.
    return { do: 'remember', base, low: base == null ? c.was : now.low === c.to ? c.from : Math.min(now.low!, c.was) }
  }
  if (base == null) return { do: 'send', bid: c.was, base: null }
  return now.bid === c.to ? { do: 'send', bid: c.from, base } : { do: 'remember', low: now.low, base }
}

interface Line { entityType: string; entityId: string; payloadBefore: unknown; payloadAfter: unknown; outboundQueueId?: string | null; userId?: string | null }
const columnOf = (entityType: string): 'bidCents' | 'defaultBidCents' | null => (entityType === 'AD_TARGET' ? 'bidCents' : entityType === 'AD_GROUP' ? 'defaultBidCents' : null)
const num = (p: unknown, key: string): number | null => { const v = (p as Record<string, unknown> | null)?.[key]; return typeof v === 'number' ? v : null }

/**
 * What a line changed, when it was in such an hour. Null: it was not, or it is no bid. 'unknown': a line of a person from before the note of the normal bid,
 * and its queue row does not say it either.
 */
export async function hourChangeOf(line: Line): Promise<HourChange | 'unknown' | null> {
  const column = columnOf(line.entityType), from = column && num(line.payloadBefore, column), to = column && num(line.payloadAfter, column)
  if (from == null || to == null || from === to) return null
  const noted = (p: unknown) => 'normalBidCents' in ((p ?? {}) as object)
  let was = num(line.payloadBefore, 'normalBidCents'), set = num(line.payloadAfter, 'normalBidCents')
  if (!noted(line.payloadBefore)) {
    if (!line.userId?.startsWith('user:')) return null
    const row = line.outboundQueueId ? await prisma.outboundSyncQueue.findUnique({ where: { id: line.outboundQueueId }, select: { payload: true } }) : null
    const said = row?.payload as { force?: boolean; remembered?: { baseBidFromCents?: { was: number | null; set: number } } } | null, moved = said?.remembered?.baseBidFromCents
    if (said?.force === true || lowBidWriteOf(said) != null) return null // a person's stop, and what gives its bids back
    if (!moved) return 'unknown'
    was = moved.was; set = moved.set
  }
  return was == null || set == null ? null : { from, to, was, set }
}
/** The normal bid that a line left; null: it set none. Also a bid that was kept for the end of a stop. */
export async function normalSetBy(line: Line & { amazonResponseStatus?: string | null }): Promise<number | null> {
  if (line.amazonResponseStatus === 'SKIPPED') return num(line.payloadAfter, 'baseBidFromCents') ?? num(line.payloadAfter, 'suppressedFromBidCents')
  const c = await hourChangeOf(line), column = columnOf(line.entityType)
  if (c && c !== 'unknown') return c.set
  // No hour was on: the bid itself is the normal one.
  return column && (line.payloadAfter as { normalBidCents?: unknown } | null)?.normalBidCents === null ? num(line.payloadAfter, column) : null
}

export async function bidNow(entityType: string, id: string): Promise<BidNow | null> {
  const memory = { suppressedFromBidCents: true, baseBidFromCents: true } as const
  if (entityType === 'AD_TARGET') { const t = await prisma.adTarget.findUnique({ where: { id }, select: { bidCents: true, ...memory } }); return t && { bid: t.bidCents, low: t.suppressedFromBidCents, base: t.baseBidFromCents } }
  const g = await prisma.adGroup.findUnique({ where: { id }, select: { defaultBidCents: true, ...memory } })
  return g && { bid: g.defaultBidCents, low: g.suppressedFromBidCents, base: g.baseBidFromCents }
}
/** Only what Nexus remembers of this bid, while it still is as it was read. */
export async function rememberBack(entityType: string, id: string, now: BidNow, to: { low: number | null; base: number | null }): Promise<boolean> {
  const memory = { suppressedFromBidCents: now.low, baseBidFromCents: now.base }, data = { suppressedFromBidCents: to.low, baseBidFromCents: to.base }
  return (entityType === 'AD_TARGET' ? await prisma.adTarget.updateMany({ where: { id, bidCents: now.bid, ...memory }, data }) : await prisma.adGroup.updateMany({ where: { id, defaultBidCents: now.bid, ...memory }, data })).count > 0
}

/** Why a line that nobody knows more of does not go back: only the bid of the hour would, and the new one stayed the normal bid. */
export const NOT_KNOWN = (cents: string): string => `Not put back: this change is older than Nexus' note of the normal bid from before it, and it stands in an hour with bids of its own. Only the bid of this hour would go back; the normal bid would stay ${cents}. Set the bid you want, then both change.`
