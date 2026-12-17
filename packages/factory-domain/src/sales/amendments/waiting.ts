import { Dec } from '../../tax/decimal'
import { amendmentDiff, totalGoesUp, type OrderSnapshot, type SnapshotLine } from './amendments'

/**
 * What an order still waits for the customer's yes to (owner round 2026-12-17, session 2; the lead's points on "the customer's yes after
 * a price"), pure. The order has ONE mark for every change (SalesOrder.reapprovalNeededAt), so after the next change — a lower price, a
 * split, a change put back — nobody knew whether anything was still not accepted, nor what the customer had accepted last.
 *
 *   accepted   the order as it was before the first change that asks for a yes since the customer's last yes (or since the order last
 *              stopped waiting)
 *   left       nothing is left to accept when every line is as it was accepted, or asks less of the customer: no line, piece or price
 *              more. A fee on top, a change the office ticked that costs nothing more (another colour), and a new line stay to accept
 */

/** One saved change of the order (SalesOrderAmendment), with what the customer was asked about it. */
export interface SavedChange {
  readonly revision: number
  readonly before: OrderSnapshot
  readonly after: OrderSnapshot
  /** The change itself asks for the customer's yes (its total went up, or the office ticked it). */
  readonly reacceptanceNeeded: boolean
  /** The customer was asked on this version: for the change itself, or for what waited already. */
  readonly asked: boolean
  readonly feeAmount: number | null
}

/**
 * The changes since the customer's last yes, from the first that asks for one: what an ask of version `upTo` is about (that version is
 * always one of them), or what waits now (no `upTo`; empty: nothing asks). `settledAt`: the versions the customer accepted and the ones
 * at which the order stopped waiting.
 */
export function waitingChanges<T extends SavedChange>(changes: readonly T[], settledAt: Iterable<number>, upTo: number = Number.POSITIVE_INFINITY): T[] {
  const settled = Math.max(0, ...[...settledAt].filter((revision) => revision < upTo))
  const since = changes.filter((change) => change.revision > settled && change.revision <= upTo).sort((a, b) => a.revision - b.revision)
  const first = since.findIndex((change) => change.reacceptanceNeeded || change.asked || change.revision === upTo)
  return first === -1 ? [] : since.slice(first)
}

/** The change asks for the yes itself: its total went up or the office ticked it, or it is the first that waits (the office asked about it by hand). */
export const asksItself = (change: SavedChange, waiting: readonly SavedChange[]): boolean => change.reacceptanceNeeded || change === waiting[0]

/** Taken out of the order (or closed with nothing to pay): it asks nothing of the customer. */
const isOut = (line: SnapshotLine): boolean => line.closedShortQuantity !== null && line.netAmount === 0

/** What the customer reads of the changes together: the order as accepted → as it is now. A line added and taken out since is left out. */
export function acceptedAndNow(waiting: readonly SavedChange[]): { readonly accepted: OrderSnapshot; readonly now: OrderSnapshot } | null {
  const [first, last] = [waiting[0], waiting.at(-1)]
  if (!first || !last) return null
  const known = new Set(first.before.lines.map((line) => line.id))
  return { accepted: first.before, now: { ...last.after, lines: last.after.lines.filter((line) => known.has(line.id) || !isOut(line)) } }
}

/** The line asks no more than the customer accepted: the same product, no piece more, no price higher (or the customer's own price). */
function asksNoMore(line: SnapshotLine, was: SnapshotLine | undefined, theirPrice: boolean): boolean {
  if (isOut(line)) return true
  if (!was || isOut(was) || was.kind !== line.kind || was.styleId !== line.styleId || was.colourwayId !== line.colourwayId || line.quantity > was.quantity) return false
  const sizes = new Map(was.sizes.map((size) => [size.size, size]))
  const dearer = (now: string | null, before: string | null): boolean => !theirPrice && new Dec(now ?? line.unitPrice).gt(before ?? was.unitPrice)
  return !dearer(null, null) && line.sizes.every((size) => size.quantity <= (sizes.get(size.size)?.quantity ?? 0) && !dearer(size.unitPrice, sizes.get(size.size)?.unitPrice ?? null))
}

/** The lines of the order as it is now that ask more of the customer than it accepted. */
export function linesToAccept(waiting: readonly SavedChange[], theirPrices: ReadonlySet<string> = new Set()): string[] {
  const ends = acceptedAndNow(waiting)
  const was = new Map(ends?.accepted.lines.map((line) => [line.id, line]))
  return (ends?.now.lines ?? []).filter((line) => !asksNoMore(line, was.get(line.id), theirPrices.has(line.id))).map((line) => line.id)
}

/**
 * Whether something of the waiting changes is still to accept. `putBack`: the versions restored since (they ask nothing any more).
 * `theirPrices`: the lines whose price now is the customer's own price of them (its yes to it). An order that waits with no change found
 * to wait for is asked all the same: never closed by guess.
 */
export function leftToAccept(waiting: readonly SavedChange[], putBack: ReadonlySet<number>, theirPrices: ReadonlySet<string> = new Set()): boolean {
  const ends = acceptedAndNow(waiting)
  if (!ends) return true
  const { accepted, now } = ends
  const standing = waiting.filter((change) => !putBack.has(change.revision))
  if (standing.some((change) => (change.feeAmount ?? 0) > 0)) return true
  const was = new Map(accepted.lines.map((line) => [line.id, line]))
  // The difference says sizes, prices and words; a line given another product or colour in place is looked at here.
  const sameProducts = now.lines.every((line) => was.get(line.id)?.styleId === line.styleId && was.get(line.id)?.colourwayId === line.colourwayId)
  if (sameProducts && amendmentDiff(accepted, now).empty) return false
  // Ticked by the office though it costs no more: only the order as it was takes that back. (A later version asked because the order
  // waited already is no tick: the first waiting change is the one the office asked about.)
  const ticked = standing.some((change) => asksItself(change, waiting) && !totalGoesUp({ netBefore: change.before.header.netAmount, netAfter: change.after.header.netAmount }))
  if (ticked) return true
  return linesToAccept(waiting, theirPrices).length > 0
}
