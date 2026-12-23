import type { FactoryClient } from '@nexus/factory-db'
import { sameThing, type FirstStep } from '@nexus/factory-domain/production/one-first/rules'
import type { CommandTx } from '../../../core/command'
import { firstStepsOf } from '../../production/one-first/store'

/**
 * "The factory makes one piece first": what the customer reads of it on their order while the rest is not started — where it stands, and the
 * line it is of. `whole`: it speaks for every line of the order (one product in one colour), else only for its own. Never what the office wrote
 * down of their answer, and nothing of a piece nobody makes any more. Read in the tenant's scope for the customer's own order.
 */
export interface OrderFirstPiece {
  readonly step: FirstStep
  readonly lineId: string
  readonly whole: boolean
}

/** Their word first: the piece that waits for it, then what they said, then one that is still made. */
const FIRST: readonly FirstStep[] = ['WAITS', 'CHANGE', 'YES', 'MAKING']

export async function orderFirstPiece(client: FactoryClient | CommandTx, orderId: string): Promise<OrderFirstPiece | null> {
  const pieces = ((await firstStepsOf(client, [orderId])).get(orderId) ?? []).filter((piece) => !piece.lost)
  const [piece] = [...pieces].sort((a, b) => FIRST.indexOf(a.step) - FIRST.indexOf(b.step))
  if (!piece) return null
  const lines = await client.salesOrderLine.findMany({ where: { orderId, takenOut: false, kind: { not: 'FEE' } }, select: { styleId: true, colourwayId: true } })
  return { step: piece.step, lineId: piece.salesOrderLineId, whole: new Set(lines.map(sameThing)).size <= 1 }
}
