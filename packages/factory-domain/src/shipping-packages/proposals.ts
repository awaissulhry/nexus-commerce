import type { BusinessDate } from '../core/time'
import type { LineAnswer, PieceRef, PieceShare, WhenNotReady } from './rules'

/**
 * What the app proposes for a piece that is not ready, the best first. It looks only at pieces of the package's own customer (the list
 * comes in with the facts: there is no way to ask this file for anybody else's), released, on no shipment and in no other package.
 *
 *   1  SAME_PIECE  the same product, colour and size from another order. The customer gets what it asked for: it is only told.
 *   2  WAIT        ready soon: it is at Quality or Packing, or promised at most 3 days after the wanted day
 *   3  REPLACE     alike: the same product and size in another colour, then the same size of another product of the same KIND (a jacket for
 *                  a jacket, never a T-shirt for a hoodie). Several, when there are several. ALWAYS needs the customer's yes.
 *   4  WITHOUT     send the package without it
 *
 * What the customer said it wants when a piece is not ready (wait, or send the rest) comes first, after the same piece. When the first one
 * needs the customer's yes, all of them go to the customer and it picks; the office can take one off.
 *
 * A piece made to measure (one garment, one rider) has no other piece: only WAIT or WITHOUT. A wait that is not soon still stands in the
 * list, after the piece that is alike: the office picks. Pure.
 */

/** A promised day at most this many days after the wanted one is "soon". */
export const SOON_DAYS = 3

/** What makes two pieces the same, or alike. */
export interface PieceNature {
  readonly styleId: string
  readonly colourwayId: string
  readonly size: string
  /** What kind of garment it is (kindOfGarment); null: nobody said, so nothing but the same product is of its kind. */
  readonly kind: string | null
  readonly madeToMeasure: boolean
}

/** A piece of the customer's orders with what of it is free now. */
export interface OwnPiece extends PieceRef, PieceNature {
  /** Released, on no shipment and in no other package. */
  readonly ready: number
}

/** The asked line with the pieces of it that are missing. */
export interface MissingPiece extends PieceRef, PieceNature {
  readonly quantity: number
  readonly ready: number
  /** The promised day of the pieces that are not ready; null: none promised. */
  readonly readyOn: BusinessDate | null
  /** They are at Quality or Packing now. */
  readonly nearlyDone: boolean
}

export type ProposalKind = 'SAME_PIECE' | 'WAIT' | 'REPLACE' | 'WITHOUT'

export interface Proposal {
  readonly kind: ProposalKind
  /** The line's answer when it is taken. */
  readonly answer: Exclude<LineAnswer, 'KEEP'>
  /** The pieces of the asked ones that go now. */
  readonly keeps: number
  readonly instead: PieceShare | null
  readonly waitUntil: BusinessDate | null
  /** REPLACE: another colour of the same product, or another product of the same kind. */
  readonly alike: 'COLOUR' | 'PRODUCT' | null
  readonly needsCustomer: boolean
}

const dayNumber = (day: BusinessDate): number => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000)
export const daysAfter = (day: BusinessDate, from: BusinessDate): number => dayNumber(day) - dayNumber(from)

/**
 * The kind of a product, for "only the same kind may go instead": its garment kind (jacket, gloves …). For the garment kind "other" that
 * says nothing — a T-shirt and a hoodie are both "other" — so there it is the product type the office gave the product, or unknown.
 */
export const kindOfGarment = (style: { readonly productType: string; readonly productTypeProfileId: string | null }): string | null =>
  style.productType === 'OTHER' ? (style.productTypeProfileId === null ? null : `type:${style.productTypeProfileId}`) : style.productType

export const isSameKind = (a: PieceNature, b: PieceNature): boolean => a.styleId === b.styleId || (a.kind !== null && a.kind === b.kind)

const sameNature = (a: PieceNature, b: PieceNature): boolean => a.styleId === b.styleId && a.colourwayId === b.colourwayId && a.size === b.size

/** The same product, colour and size, and never a made-to-measure one: what goes in at once. */
export const isSamePiece = (a: PieceNature, b: PieceNature): boolean => !a.madeToMeasure && !b.madeToMeasure && sameNature(a, b)

/**
 * Does the customer have to say yes to this answer? Another piece: always. Waiting and leaving out: not when the customer chose just
 * that when it asked, and not when this customer is only told. The same piece of another order, and what was asked: never.
 */
export function needsCustomer(answer: LineAnswer, facts: { readonly whenNotReady: WhenNotReady; readonly justTell: boolean }): boolean {
  switch (answer) {
    case 'KEEP':
    case 'SAME_PIECE':
      return false
    case 'REPLACED':
      return true
    case 'WAIT_UNTIL':
      return !facts.justTell && facts.whenNotReady !== 'WAIT'
    case 'LEFT_OUT':
      return !facts.justTell && facts.whenNotReady !== 'SEND_REST'
  }
}

/** The most free pieces first (one order gives them all), then the id: two readers always see the same list. */
const byStock = (a: OwnPiece, b: OwnPiece): number => b.ready - a.ready || a.salesOrderLineId.localeCompare(b.salesOrderLineId)

export interface ProposeFacts {
  readonly today: BusinessDate
  /** The day the customer wants it to leave; null: as soon as it can. */
  readonly wantedOn: BusinessDate | null
  readonly whenNotReady: WhenNotReady
  readonly justTell: boolean
  /** Other pieces go in this package: without this one it is not empty. */
  readonly othersGo: boolean
}

/** At most so many other pieces are proposed; more stand under "Another piece…". */
export const ALIKE_MAX = 3

/** Every proposal for a missing piece, the best first ([]: nothing is missing). `own`: the free pieces of this customer. */
export function proposalsFor(missing: MissingPiece, own: readonly OwnPiece[], facts: ProposeFacts): Proposal[] {
  const keeps = Math.max(0, Math.min(missing.quantity, missing.ready))
  const lacking = missing.quantity - keeps
  if (lacking <= 0) return []
  const enough = missing.madeToMeasure ? [] : own.filter((piece) => !piece.madeToMeasure && piece.ready >= lacking && !(piece.salesOrderLineId === missing.salesOrderLineId && piece.size === missing.size)).sort(byStock)
  const make = (kind: ProposalKind, answer: Exclude<LineAnswer, 'KEEP'>, more: Partial<Proposal> = {}): Proposal => ({
    kind,
    answer,
    keeps,
    instead: null,
    waitUntil: null,
    alike: null,
    needsCustomer: needsCustomer(answer, facts),
    ...more,
  })
  const swap = (piece: OwnPiece): PieceShare => ({ salesOrderLineId: piece.salesOrderLineId, size: piece.size, quantity: lacking })

  const same = enough.find((piece) => sameNature(piece, missing))
  const inSize = enough.filter((piece) => piece.size === missing.size && isSameKind(missing, piece) && !sameNature(piece, missing))
  // One row for each product and colour: the same jacket of two orders is one choice.
  const alike = [...inSize.filter((piece) => piece.styleId === missing.styleId), ...inSize.filter((piece) => piece.styleId !== missing.styleId)]
    .filter((piece, index, all) => all.findIndex((other) => sameNature(other, piece)) === index)
    .slice(0, ALIKE_MAX)
  const wanted = facts.wantedOn !== null && facts.wantedOn > facts.today ? facts.wantedOn : facts.today
  const canWait = missing.readyOn !== null || missing.nearlyDone
  const soon = missing.nearlyDone || (missing.readyOn !== null && daysAfter(missing.readyOn, wanted) <= SOON_DAYS)
  // A promised day that has passed is no day to wait for: the piece is late, the words say it is at Quality or say no day.
  const waitUntil = missing.readyOn !== null && missing.readyOn >= facts.today ? missing.readyOn : null
  const wait = canWait && (waitUntil !== null || missing.nearlyDone) ? make('WAIT', 'WAIT_UNTIL', { waitUntil }) : null

  const without = facts.othersGo || keeps > 0 ? make('WITHOUT', 'LEFT_OUT') : null
  const ways = [
    ...(wait && soon ? [wait] : []),
    ...alike.map((piece) => make('REPLACE', 'REPLACED', { instead: swap(piece), alike: piece.styleId === missing.styleId ? 'COLOUR' : 'PRODUCT' })),
    ...(wait && !soon ? [wait] : []),
    ...(without ? [without] : []),
  ]
  // The customer said what it wants then: that is the first way.
  const said = facts.whenNotReady === 'WAIT' ? wait : facts.whenNotReady === 'SEND_REST' ? without : null
  return [...(same ? [make('SAME_PIECE', 'SAME_PIECE', { instead: swap(same) })] : []), ...(said ? [said] : []), ...ways.filter((way) => way !== said)]
}

/** The free pieces the office may pick by hand ("Another piece…"): of the same kind only; alike first, then other sizes, the most free first. */
export function otherPieces(missing: MissingPiece, own: readonly OwnPiece[]): OwnPiece[] {
  if (missing.madeToMeasure) return []
  const rank = (piece: OwnPiece): number => (sameNature(piece, missing) ? 0 : piece.styleId === missing.styleId && piece.size === missing.size ? 1 : piece.size === missing.size ? 2 : piece.styleId === missing.styleId ? 3 : 4)
  return own.filter((piece) => piece.ready > 0 && !piece.madeToMeasure && isSameKind(missing, piece) && !(piece.salesOrderLineId === missing.salesOrderLineId && piece.size === missing.size)).sort((a, b) => rank(a) - rank(b) || byStock(a, b))
}
