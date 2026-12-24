import type { FactoryClient } from '@nexus/factory-db'
import { sameThing } from '@nexus/factory-domain/production/one-first/rules'
import type { CommandTx } from '../../../core/command'
import { firstStepsOf, type FirstStands } from '../../production/one-first/store'

/**
 * "The factory makes one piece first": what the customer reads of it on their order while the rest is not started — where it stands, and the
 * line it is of. `whole`: it speaks for every line of the order (one product in one colour), else only for its own. Never what the office wrote
 * down of their answer, and nothing of a piece nobody makes any more. Read in the tenant's scope for the customer's own order.
 *
 *   MAKING    it is made; their word will be asked
 *   WAITS     it is made, or with them already: their word is asked (the one thing that waits: firstPiecesThatWait)
 *   YES       they said yes, and the rest comes · CHANGED: the product was changed since, so the rest is not certain · CHANGE: they want a change
 */
export type FirstPieceStep = FirstStands['step'] | 'CHANGED'
export interface OrderFirstPiece {
  readonly step: FirstPieceStep
  readonly lineId: string
  readonly whole: boolean
}

type Client = FactoryClient | CommandTx
const stepOf = (piece: FirstStands): FirstPieceStep => (piece.step === 'YES' && piece.other ? 'CHANGED' : piece.step)
/** Their word first: the piece that waits for it, then what they said, then one that is still made. */
const FIRST: readonly FirstPieceStep[] = ['WAITS', 'CHANGE', 'CHANGED', 'YES', 'MAKING']

export async function orderFirstPiece(client: Client, orderId: string): Promise<OrderFirstPiece | null> {
  const pieces = ((await firstStepsOf(client, [orderId])).get(orderId) ?? []).filter((piece) => !piece.lost)
  const [piece] = [...pieces].sort((a, b) => FIRST.indexOf(stepOf(a)) - FIRST.indexOf(stepOf(b)))
  if (!piece) return null
  const lines = await client.salesOrderLine.findMany({ where: { orderId, takenOut: false, kind: { not: 'FEE' } }, select: { styleId: true, colourwayId: true } })
  return { step: stepOf(piece), lineId: piece.salesOrderLineId, whole: new Set(lines.map(sameThing)).size <= 1 }
}

/** The orders whose first piece waits for the customer's word: one a row, the piece, and since when (the last thing done on it). */
export async function firstPiecesThatWait(client: Client, orderIds: readonly string[]): Promise<{ readonly orderId: string; readonly pieceId: string; readonly since: Date }[]> {
  const waiting = [...(await firstStepsOf(client, orderIds))].flatMap(([orderId, pieces]) => {
    const piece = pieces.find((one) => one.step === 'WAITS' && !one.lost)
    return piece ? [{ orderId, piece }] : []
  })
  if (waiting.length === 0) return []
  const last = { by: ['workOrderId'] as ['workOrderId'], where: { workOrderId: { in: waiting.map(({ piece }) => piece.workOrderId) } }, _max: { serverTime: true as const } }
  const done = [...(await client.basketMove.groupBy(last)), ...(await client.operationScan.groupBy(last))]
  const made = new Map((await client.firstPiece.findMany({ where: { id: { in: waiting.map(({ piece }) => piece.id) } }, select: { id: true, createdAt: true } })).map((row) => [row.id, row.createdAt]))
  return waiting.map(({ orderId, piece }) => {
    const times = done.flatMap((row) => (row.workOrderId === piece.workOrderId && row._max.serverTime ? [row._max.serverTime.getTime()] : []))
    return { orderId, pieceId: piece.id, since: times.length > 0 ? new Date(Math.max(...times)) : made.get(piece.id)! }
  })
}
