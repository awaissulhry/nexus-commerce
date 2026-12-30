import { said, ConflictError } from '@nexus/factory-domain/core/errors'
import { reversalOf } from '@nexus/factory-domain/inventory/ledger/moves'
import { quantityOut, statusAfterReceipt, type TransferStatus } from '@nexus/factory-domain/inventory/transfers/rules'
import type { CommandTools } from '../../../core/command'
import { InsufficientStockError, postMoves } from '../ledger/post-moves'
import { decOf, type TransferRowData } from './store'
import { transferChanged } from './transfers'

/**
 * A press of a transfer taken back, inside the caller's command (which holds the transfer's row and asked who may): "It left" with a paper made
 * before, and "It came". Each move is reversed, then the transfer is where it was before the press. The paper and its number stay. What the
 * goods became at the other plant (its lots, its hides with their labels) stays named on the lines: when they come after all, it is the same.
 * The database holds the same: it lets a transfer go back only by what its reversed moves say, never after the office wrote a difference.
 */

const MOVE = {
  id: true, siteId: true, reason: true, itemId: true, itemColourId: true, lotId: true, hideId: true, fromLocationId: true, toLocationId: true, quantity: true, uom: true, baseQuantity: true,
  receiptLineId: true, workOrderId: true, reference: true, reversalOfId: true, transferLineId: true,
} as const

/** Who takes it back: an office person, or a worker with the phone. */
interface Presser {
  readonly id: string
  readonly deviceId?: string | null
}

/** A part of it was moved or used since the press. */
export class UsedSince extends ConflictError {}

async function reverse(tools: CommandTools, moveIds: readonly string[], note: string, key: string) {
  const moves = await tools.tx.stockMove.findMany({ where: { id: { in: [...moveIds] } }, select: MOVE, orderBy: { id: 'asc' } })
  try {
    // First out of the plant it came to, then back onto the road.
    const order = [...moves.filter((move) => move.reason === 'TRANSFER_IN'), ...moves.filter((move) => move.reason !== 'TRANSFER_IN')]
    await postMoves(tools, order.map((move) => ({ ...reversalOf({ ...move, quantity: move.quantity.toString(), baseQuantity: move.baseQuantity.toString() } as Parameters<typeof reversalOf>[0], note), uom: move.uom, transferLineId: move.transferLineId })), { key, issuePath: (index) => `moves/${index}` })
  } catch (error) {
    if (error instanceof InsufficientStockError) throw new UsedSince(error.message)
    throw error
  }
  return moves
}

/** It did not leave after all: ready to leave again, with the same paper. */
export async function leavingBackInCommand(tools: CommandTools, row: TransferRowData, by: Presser, key: string): Promise<void> {
  const lines = await tools.tx.transferLine.findMany({ where: { transferId: row.id }, select: { id: true } })
  const left = await tools.tx.stockMove.findMany({ where: { transferLineId: { in: lines.map((line) => line.id) }, reason: 'TRANSFER' }, select: { id: true, reversalOfId: true } })
  const back = new Set(left.flatMap((move) => (move.reversalOfId ? [move.reversalOfId] : [])))
  await reverse(tools, left.filter((move) => move.reversalOfId === null && !back.has(move.id)).map((move) => move.id), said(`Transfer ${row.number}: it did not leave.`, `Trasferimento ${row.number}: non è partito.`), key)
  await tools.tx.transferOrder.update({ where: { id: row.id }, data: { status: 'DRAFT', shippedAt: null, shippedById: null }, select: { id: true } })
  await tools.tx.transferLine.updateMany({ where: { transferId: row.id }, data: { shippedQuantity: null } })
  tools.audit({ action: 'inventory.transfers.leaveBack', recordType: 'TransferOrder', recordId: row.id, companyId: row.companyId, siteId: row.fromSiteId, before: { status: 'SHIPPED' }, after: { status: 'DRAFT', paper: true, ddtNumber: row.ddtNumber, by: by.id, ...(by.deviceId ? { deviceId: by.deviceId } : {}) } })
  transferChanged(tools, row, 'SHIPPED_BACK', 'DRAFT', 'SHIPPED', { ddtNumber: row.ddtNumber })
}

/** What one press took in did not come after all: it is on its way again; what other presses took in stays here. */
export async function arrivalBackInCommand(tools: CommandTools, row: TransferRowData, moveIds: readonly string[], by: Presser, key: string): Promise<void> {
  const moves = await reverse(tools, moveIds, said(`Transfer ${row.number}: it did not come.`, `Trasferimento ${row.number}: non è arrivato.`), key)
  const lines = await tools.tx.transferLine.findMany({ where: { transferId: row.id }, select: { id: true, shippedQuantity: true, receivedQuantity: true, differenceReasonCode: true } })
  const after = lines.map((line) => ({ ...line, received: moves.filter((move) => move.reason === 'TRANSFER_IN' && move.transferLineId === line.id).reduce((left, move) => left.minus(decOf(move.baseQuantity)), decOf(line.receivedQuantity)) }))
  const previous = row.status as TransferStatus
  const status = statusAfterReceipt('SHIPPED', after.map((line) => ({ shippedQuantity: line.shippedQuantity?.toString() ?? null, receivedQuantity: quantityOut(line.received), differenceReasonCode: line.differenceReasonCode })))
  // The header first: the lines of a transfer that is closed never change.
  if (status !== previous) await tools.tx.transferOrder.update({ where: { id: row.id }, data: { status, receivedAt: null, receivedById: null }, select: { id: true } })
  for (const line of after) {
    if (line.received.equals(decOf(line.receivedQuantity))) continue
    await tools.tx.transferLine.update({ where: { id: line.id }, data: { receivedQuantity: quantityOut(line.received), version: { increment: 1 } }, select: { id: true } })
  }
  tools.audit({ action: 'inventory.transfers.receiveBack', recordType: 'TransferOrder', recordId: row.id, companyId: row.companyId, siteId: row.fromSiteId, before: { status: previous }, after: { status, by: by.id, ...(by.deviceId ? { deviceId: by.deviceId } : {}), moveIds: [...moveIds] } })
  transferChanged(tools, row, 'RECEIVED_BACK', status, previous, { ddtNumber: row.ddtNumber })
}
