import type { FactoryClient, Prisma, ShipmentStatus } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { FIRST_PIECE_OVER, firstStepOf, mustCount, sameThing, type FirstPieceState, type FirstStep } from '@nexus/factory-domain/production/one-first/rules'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../../sales/orders/access'
import { basketPlacesOf } from '../baskets/board-store'
import type { Reader as ScanReader } from '../scans/store'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { seenAnotherVersion, whichPiece } from './yes'

export type Reader = FactoryClient | CommandTx

export const PIECE = {
  id: true,
  version: true,
  state: true,
  note: true,
  companyId: true,
  partyId: true,
  salesOrderId: true,
  salesOrderLineId: true,
  size: true,
  siteId: true,
  workOrderId: true,
  styleRevisionId: true,
  createdAt: true,
  answeredAt: true,
  workOrder: { select: { number: true, status: true } },
  line: { select: { seq: true, styleId: true, colourwayId: true, style: { select: { name: true } }, colourway: { select: { name: true } } } },
} as const satisfies Prisma.FirstPieceSelect

/** The pieces of these orders that are not over: one at most of each product in each colour (rules sameThing), the oldest first. */
export const livePieces = (db: Reader | ScanReader, orderIds: readonly string[]) =>
  db.firstPiece.findMany({ where: { salesOrderId: { in: [...orderIds] }, state: { notIn: [...FIRST_PIECE_OVER] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: PIECE })
export type PieceRow = Awaited<ReturnType<typeof livePieces>>[number]

/** What the piece speaks for, in its order. */
export const thingOfPiece = (piece: { readonly salesOrderId: string; readonly line: { readonly styleId: string; readonly colourwayId: string } }): string => `${piece.salesOrderId}|${sameThing(piece.line)}`

/**
 * Of these pieces, the ones whose rest is started: another work order (none of a first piece) makes the same product in the same colour for their
 * order and is out on the floor, or was. Which print it was does not matter: an order may start in parts.
 */
export async function restStarted(db: Reader | ScanReader, pieces: readonly PieceRow[]): Promise<Set<string>> {
  if (pieces.length === 0) return new Set()
  const orderIds = [...new Set(pieces.map((piece) => piece.salesOrderId))]
  const own = (await db.firstPiece.findMany({ where: { salesOrderId: { in: orderIds } }, select: { workOrderId: true } })).map((row) => row.workOrderId)
  const cells = await db.workOrderSize.findMany({
    where: { salesOrderLine: { is: { orderId: { in: orderIds } } }, workOrderId: { notIn: own }, workOrder: { status: { notIn: ['DRAFT', 'CANCELLED'] }, kind: { not: 'REPAIR' } } },
    select: { salesOrderLine: { select: { orderId: true, styleId: true, colourwayId: true } } },
  })
  const started = new Set(cells.flatMap((cell) => (cell.salesOrderLine ? [`${cell.salesOrderLine.orderId}|${sameThing(cell.salesOrderLine)}`] : [])))
  return new Set(pieces.filter((piece) => started.has(thingOfPiece(piece))).map((piece) => piece.id))
}

/**
 * The pieces the customer has a word about: the live ones, and of a product and colour whose other piece was taken back again the last one that was
 * replaced — nobody said yes, and what they said to it stands.
 */
export async function answeredPieces(db: Reader | ScanReader, orderIds: readonly string[]): Promise<PieceRow[]> {
  const live = await livePieces(db, orderIds)
  const replaced = await db.firstPiece.findMany({ where: { salesOrderId: { in: [...orderIds] }, state: 'REPLACED' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: PIECE })
  const seen = new Set(live.map(thingOfPiece))
  return [...live, ...replaced.filter((piece) => !seen.has(thingOfPiece(piece)) && seen.add(thingOfPiece(piece)))]
}

/** The piece the person may act on with this right, else 404 in the words of an unknown one. */
export async function pieceFor(caller: CommandCaller, pieceId: string, permission: Permission): Promise<PieceRow> {
  const context = officeContextOf(caller)
  const piece = isUuid(pieceId) ? await caller.withClient((db) => db.firstPiece.findUnique({ where: { id: pieceId }, select: PIECE })) : null
  if (!piece || !can(actorOf(context), permission, { companyId: piece.companyId, partyId: piece.partyId })) throw new NotFoundError('First piece not found.')
  return piece
}

/** Work that is over: its piece is made, also where the site makes no baskets at print. */
const MADE = ['COMPLETED', 'CLOSED']

/** Where a first piece stands, as the lists and the pages show it. */
export interface FirstStands {
  readonly step: FirstStep
  readonly id: string
  readonly version: number
  readonly note: string | null
  readonly workOrderId: string
  /** The yes was for another version: which, and what changed since. */
  readonly other: Words | null
  /** What to ask when they say yes: is this piece changed to the version the order takes now? null: nothing to ask. */
  readonly ask: Words | null
  /** Its work was cancelled: nobody makes it any more. */
  readonly lost: boolean
  readonly salesOrderLineId: string
  readonly size: string
  /** "Race suit · Black": which of the order's first pieces it is. */
  readonly label: string
}
/** The first pieces of these orders whose rest is still to start (the database asks the same of one line: factory_rest_waits). */
export async function piecesWithRest(db: Reader | ScanReader, orderIds: readonly string[]): Promise<PieceRow[]> {
  const pieces = orderIds.length === 0 ? [] : await answeredPieces(db, orderIds)
  const started = await restStarted(db, pieces)
  return pieces.filter((piece) => !started.has(piece.id))
}

/** Of these lines, the ones no work was started for: they are on no work order, or only on prepared ones. */
export async function linesWithoutWork(db: Reader | ScanReader, lineIds: readonly string[]): Promise<Set<string>> {
  if (lineIds.length === 0) return new Set()
  const cells = await db.workOrderSize.findMany({ where: { salesOrderLineId: { in: [...lineIds] }, workOrder: { status: { notIn: ['DRAFT', 'CANCELLED'] }, kind: { not: 'REPAIR' } } }, distinct: ['salesOrderLineId'], select: { salesOrderLineId: true } })
  const started = new Set(cells.map((cell) => cell.salesOrderLineId))
  return new Set(lineIds.filter((id) => !started.has(id)))
}

/** What needs a person first. */
const URGENT: Readonly<Record<FirstStep, number>> = { CHANGE: 0, WAITS: 1, YES: 2, MAKING: 3 }

/** Where the first pieces of each order stand: on the floor, made and waiting for the answer, answered; what needs a person first. One whose rest is started is left out. */
export async function firstStepsOf(db: ScanReader, orderIds: readonly string[]): Promise<Map<string, FirstStands[]>> {
  const out = new Map<string, FirstStands[]>()
  if (orderIds.length === 0) return out
  const pieces = await livePieces(db, orderIds)
  if (pieces.length === 0) return out
  const started = await restStarted(db, pieces)
  const ready = await readyPieces(db, pieces)
  for (const piece of pieces) {
    const step = firstStepOf({ state: piece.state as FirstPieceState, ready: ready.has(piece.id), restStarted: started.has(piece.id) })
    if (!step) continue
    const stands: FirstStands = {
      step,
      id: piece.id,
      version: piece.version,
      note: piece.note,
      workOrderId: piece.workOrderId,
      other: step === 'YES' ? await seenAnotherVersion(db as Reader, piece) : null,
      ask: step === 'YES' ? null : ((await whichPiece(db as Reader, piece))?.words ?? null),
      lost: piece.workOrder.status === 'CANCELLED',
      salesOrderLineId: piece.salesOrderLineId,
      size: piece.size,
      label: [piece.line.style?.name, piece.line.colourway?.name].filter(Boolean).join(' · '),
    }
    out.set(piece.salesOrderId, [...(out.get(piece.salesOrderId) ?? []), stands].sort((a, b) => URGENT[a.step] - URGENT[b.step]))
  }
  return out
}

/** Whether the piece that is there may be left out of the order when another one is made first; it must count once it was packed or its work is over. */
export async function oldPieceCounts(db: Reader, piece: Pick<PieceRow, 'workOrderId' | 'workOrder'>): Promise<ReturnType<typeof mustCount>> {
  const packed = await sentPieces(db, [piece.workOrderId], ['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED'])
  return mustCount({ packedOrShipped: packed.size > 0, workOver: MADE.includes(piece.workOrder.status) })
}

/** Of these work orders, the ones with a garment on a shipment that stands so. */
async function sentPieces(db: ScanReader, workOrderIds: readonly string[], states: readonly ShipmentStatus[]): Promise<Set<string>> {
  const cells = new Map((await db.workOrderSize.findMany({ where: { workOrderId: { in: [...workOrderIds] } }, select: { id: true, workOrderId: true } })).map((cell) => [cell.id, cell.workOrderId]))
  if (cells.size === 0) return new Set()
  const lines = await db.shipmentLine.findMany({ where: { workOrderSizeId: { in: [...cells.keys()] }, shipment: { status: { in: [...states] } } }, select: { workOrderSizeId: true } })
  return new Set(lines.flatMap((line) => (line.workOrderSizeId ? [cells.get(line.workOrderSizeId)!] : [])))
}

/** The pieces that are made: their basket passed its last step, their work is over, or the piece left the house (the customer has it). */
export async function readyPieces(db: ScanReader, pieces: readonly Pick<PieceRow, 'id' | 'workOrderId' | 'workOrder'>[]): Promise<Set<string>> {
  const baskets = await db.bundle.findMany({ where: { workOrderId: { in: pieces.map((piece) => piece.workOrderId) }, status: 'ACTIVE' }, select: { id: true, workOrderId: true } })
  const places = await basketPlacesOf(db, baskets.map((basket) => basket.id))
  const left = await sentPieces(db, pieces.map((piece) => piece.workOrderId), ['SHIPPED', 'DELIVERED'])
  return new Set(
    pieces
      .filter((piece) => {
        const own = baskets.filter((basket) => basket.workOrderId === piece.workOrderId)
        return MADE.includes(piece.workOrder.status) || left.has(piece.workOrderId) || (own.length > 0 && own.every((basket) => places.get(basket.id)?.operationId === null))
      })
      .map((piece) => piece.id),
  )
}

/** Somebody started, finished or counted something of it. */
export async function workedOn(db: Reader, workOrderId: string): Promise<boolean> {
  return (await db.operationScan.count({ where: { workOrderId } })) > 0 || (await db.cutLog.count({ where: { workOrderId } })) > 0
}
