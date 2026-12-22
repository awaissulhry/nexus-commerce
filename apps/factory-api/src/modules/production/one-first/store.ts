import type { FactoryClient, ShipmentStatus } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { FIRST_PIECE_OVER, firstStepOf, mustCount, type FirstPieceState, type FirstStep } from '@nexus/factory-domain/production/one-first/rules'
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
} as const

/** The order's piece that is not over: of each line at most one (the database keeps it so), the newest first. */
export const livePiece = (db: Reader, orderId: string) => db.firstPiece.findFirst({ where: { salesOrderId: orderId, state: { notIn: [...FIRST_PIECE_OVER] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: PIECE })
export type PieceRow = NonNullable<Awaited<ReturnType<typeof livePiece>>>
/** No piece of the order is left, but one was replaced by another that was taken back: the last one they answered about. */
export const answeredPiece = (db: Reader, orderId: string) => db.firstPiece.findFirst({ where: { salesOrderId: orderId, state: 'REPLACED' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: PIECE })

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
}

/** Where each order's first piece stands: on the floor, made and waiting for the answer, answered; an order whose rest is started has none. */
export async function firstStepsOf(db: ScanReader, orderIds: readonly string[]): Promise<Map<string, FirstStands>> {
  const out = new Map<string, FirstStands>()
  if (orderIds.length === 0) return out
  const pieces = await db.firstPiece.findMany({ where: { salesOrderId: { in: [...orderIds] }, state: { notIn: [...FIRST_PIECE_OVER] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: PIECE })
  if (pieces.length === 0) return out
  const started = new Set((await db.orderPrint.findMany({ where: { salesOrderId: { in: pieces.map((piece) => piece.salesOrderId) }, kind: 'FIRST' }, select: { salesOrderId: true } })).map((row) => row.salesOrderId))
  const ready = await readyPieces(db, pieces)
  for (const piece of pieces) {
    const step = firstStepOf({ state: piece.state as FirstPieceState, ready: ready.has(piece.id), restStarted: started.has(piece.salesOrderId) })
    if (!step) continue
    out.set(piece.salesOrderId, {
      step,
      id: piece.id,
      version: piece.version,
      note: piece.note,
      workOrderId: piece.workOrderId,
      other: step === 'YES' ? await seenAnotherVersion(db as Reader, piece) : null,
      ask: step === 'YES' ? null : ((await whichPiece(db as Reader, piece))?.words ?? null),
      lost: piece.workOrder.status === 'CANCELLED',
    })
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
