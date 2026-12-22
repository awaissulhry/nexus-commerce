import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { otherPieces, proposalsFor, type MissingPiece, type OwnPiece, type Proposal } from '@nexus/factory-domain/shipping-packages/proposals'
import { sameWay, type LineAnswerInput, type OfferInput } from '@nexus/factory-domain/shipping-packages/answers'
import { pieceKey, type PackageLineFacts } from '@nexus/factory-domain/shipping-packages/rules'
import type { PackageRule } from '@nexus/factory-domain/shipping-packages/transport'
import { stepNowOf } from '../../production/baskets/step-now'
import { freePieces, type CustomerPieces, type PieceRow } from './pieces'
import { dayOf, lineFacts, type PackageRow, type Reader } from './store'

/**
 * What the app knows of each asked piece now, and what it proposes for one that is not ready (rules: factory-domain
 * shipping-packages/proposals). Only pieces of the package's own customer come in (./pieces.ts starts from the customer).
 */

/** Where the missing pieces are made now, in the words of the factory's departments. */
export interface WhereNow {
  readonly name: string
  readonly nameI18n: Readonly<Record<string, string>>
}

export interface LineOutlook {
  readonly line: PackageLineFacts
  /** The asked pieces that are ready for this package. */
  readonly ready: number
  readonly missing: number
  readonly readyOn: BusinessDate | null
  readonly where: WhereNow | null
  readonly nearlyDone: boolean
  /** The best first; empty when nothing is missing. */
  readonly proposals: readonly Proposal[]
  /** The customer's other free pieces the office may pick by hand. */
  readonly others: readonly OwnPiece[]
}

interface PlaceNow {
  readonly where: WhereNow | null
  readonly nearlyDone: boolean
}

/** Where the baskets of these pieces stand: the department of the one that is furthest behind, and whether all are at Quality, Packing or through. */
async function whereNow(db: Reader, partyId: string, pieces: readonly { readonly salesOrderLineId: string; readonly size: string }[]): Promise<Map<string, PlaceNow>> {
  const out = new Map<string, PlaceNow>()
  if (pieces.length === 0) return out
  const cells = await db.workOrderSize.findMany({ where: { salesOrderLineId: { in: [...new Set(pieces.map((piece) => piece.salesOrderLineId))] }, partyId, workOrder: { kind: { not: 'REPAIR' } } }, select: { id: true, salesOrderLineId: true, size: true, workOrderId: true } })
  const wanted = new Map(cells.flatMap((cell) => (cell.salesOrderLineId ? [[cell.id, pieceKey({ salesOrderLineId: cell.salesOrderLineId, size: cell.size })] as const] : [])))
  const baskets = await db.bundle.findMany({ where: { workOrderSizeId: { in: [...wanted.keys()] }, status: { not: 'VOID' } }, select: { id: true, workOrderId: true, workOrderSizeId: true } })
  if (baskets.length === 0) return out
  const at = await stepNowOf(db, baskets)
  const byPiece = new Map<string, NonNullable<ReturnType<(typeof at)['get']>>[]>()
  const through = new Map<string, boolean>()
  for (const basket of baskets) {
    const key = wanted.get(basket.workOrderSizeId)
    if (!key) continue
    const place = at.get(basket.id) ?? null
    // No department: the basket is through (ready to ship), or its step has none. Late steps: the check and the packing table.
    through.set(key, (through.get(key) ?? true) && (place === null || place.workCentreKind === 'INSPECTION' || place.workCentreKind === 'PACKING'))
    byPiece.set(key, [...(byPiece.get(key) ?? []), ...(place ? [place] : [])])
  }
  for (const [key, places] of byPiece) {
    const behind = [...places].sort((a, b) => a.number - b.number)[0] ?? null
    out.set(key, { where: behind ? { name: behind.name, nameI18n: behind.nameI18n } : null, nearlyDone: through.get(key) ?? false })
  }
  return out
}

/** The outlook of every line whose pieces are at the factory. `where: false` leaves the baskets unread (a list of many packages). */
export async function outlookOf(db: Reader, pack: PackageRow, pieces: CustomerPieces, rule: Pick<PackageRule, 'justTell'>, today: BusinessDate, options: { readonly where?: boolean } = {}): Promise<LineOutlook[]> {
  const lines = pack.lines.filter((line) => line.place === 'FACTORY').map(lineFacts)
  const base = lines.map((line) => ({ line, row: pieces.byKey.get(pieceKey(line)) ?? null, ready: Math.min(line.quantity, pieces.readyFor(pack.id, line)) }))
  const lacking = base.filter((entry) => entry.ready < entry.line.quantity)
  const places = options.where === false ? new Map<string, PlaceNow>() : await whereNow(db, pack.partyId, lacking.map((entry) => entry.line))
  const own = freeFor(pack, pieces)
  const goesAny = base.some((entry) => entry.ready > 0) || pack.lines.some((line) => line.place === 'OUR_WAREHOUSE')
  return base.map(({ line, row, ready }) => {
    const missing = line.quantity - ready
    const place = places.get(pieceKey(line))
    if (missing === 0 || row === null) return { line, ready, missing, readyOn: row?.readyOn ?? null, where: place?.where ?? null, nearlyDone: false, proposals: [], others: [] }
    const facts: MissingPiece = { salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: line.quantity, ready, styleId: row.styleId, colourwayId: row.colourwayId, kind: row.kind, madeToMeasure: row.madeToMeasure, readyOn: row.readyOn, nearlyDone: place?.nearlyDone ?? false }
    return {
      line,
      ready,
      missing,
      readyOn: row.readyOn,
      where: place?.where ?? null,
      nearlyDone: facts.nearlyDone,
      proposals: proposalsFor(facts, own, { today, wantedOn: dayOf(pack.wantedOn), whenNotReady: pack.whenNotReady, justTell: rule.justTell, othersGo: goesAny }),
      others: otherPieces(facts, own),
    }
  })
}

/** The free pieces, with those this package holds as "instead" now counted free for it (it may offer them again). */
export function freeFor(pack: PackageRow, pieces: CustomerPieces): OwnPiece[] {
  const held = new Map<string, number>()
  for (const line of pack.lines.map(lineFacts)) {
    for (const piece of [line.instead, ...line.offers.map((offer) => offer.instead)]) if (piece) held.set(pieceKey(piece), (held.get(pieceKey(piece)) ?? 0) + piece.quantity)
  }
  return freePieces(pieces).map((piece) => ({ ...piece, ready: piece.ready + (held.get(pieceKey(piece)) ?? 0) }))
}

/** The other ways that go to the customer with `answer`, when nobody took one off: all the app proposes that it does not know yet. */
export const otherWays = (outlook: Pick<LineOutlook, 'proposals'>, answer: Pick<LineAnswerInput, 'answer' | 'instead'>): OfferInput[] =>
  outlook.proposals
    .flatMap((proposal) => (proposal.answer === 'SAME_PIECE' ? [] : [{ answer: proposal.answer, instead: proposal.instead, waitUntil: proposal.waitUntil }]))
    .filter((way) => !sameWay(way, answer as OfferInput))

export const answerOf = (lineId: string, proposal: Proposal): LineAnswerInput => ({ lineId, answer: proposal.answer, keeps: proposal.keeps, instead: proposal.instead, waitUntil: proposal.waitUntil })
export const keepAll = (line: Pick<PackageLineFacts, 'id' | 'quantity'>): LineAnswerInput => ({ lineId: line.id, answer: 'KEEP', keeps: line.quantity, instead: null, waitUntil: null })

/** How an order stands after pieces of it went to this package: "Order 0114 then has 1 of 4 ready (promised 8 Jan)". */
export function orderAfter(pieces: CustomerPieces, piece: { readonly salesOrderLineId: string; readonly size: string }, taken: number): { readonly ready: number; readonly open: number; readonly promised: BusinessDate | null } | null {
  const row: PieceRow | undefined = pieces.byKey.get(pieceKey(piece))
  if (!row) return null
  const rows = pieces.rows.filter((entry) => entry.orderId === row.orderId)
  const days = rows.flatMap((entry) => (entry.soon > 0 && entry.readyOn ? [entry.readyOn] : []))
  return { ready: Math.max(0, rows.reduce((sum, entry) => sum + entry.ready, 0) - taken), open: Math.max(0, rows.reduce((sum, entry) => sum + entry.open, 0) - taken), promised: days.length > 0 ? days.reduce((latest, day) => (day > latest ? day : latest)) : null }
}
