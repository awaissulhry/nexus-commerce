/**
 * Stock W2-5 — an instant move between two locations (POST /api/stock/transfer, each item of /api/stock/bulk-transfer,
 * the agent's transfer tool: all through stock-level.service `transferStock`) is also a transfer order, born RECEIVED,
 * so the Transfers list (GET /api/stock/transfer-orders) shows every move in one place.
 *
 * The row is written in the move's own transaction, after its TRANSFER_OUT / TRANSFER_IN movements (so a refused move —
 * not enough stock, an FBA or Shopify location — throws first and writes no transfer): one line with quantity =
 * quantityShipped = quantityReceived, shippedAt = receivedAt = now, a number from the transfer series (`nextNumber`),
 * and `inventory.transfer_changed` in the same transaction (outbox), as the transfer service publishes it.
 */
import { Prisma } from '@prisma/client'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import { publishEvent } from '../../lib/events/publish.js'
import { nextNumber } from './stock-transfer.service.js'

export interface InstantTransferInput {
  sourceLocationId: string
  destinationLocationId: string
  productId: string
  variationId?: string | null
  quantity: number
  notes?: string | null
  actor?: string | null
}

/** Write the RECEIVED transfer of an instant move inside the caller's transaction. Returns its id and number. */
export async function recordInstantTransferInTx(tx: Prisma.TransactionClient, input: InstantTransferInput) {
  // Moves of different products do not share a product lock: without this they all read the same last number, and
  // the unique key would refuse all but one per round. Held until the move commits (it is the move's last step).
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-transfer-number:${workspaceIdForQuery()}`}, 0))`
  const now = new Date()
  const created = await tx.stockTransfer.create({
    data: {
      number: await nextNumber(tx),
      sourceLocationId: input.sourceLocationId,
      destinationLocationId: input.destinationLocationId,
      status: 'RECEIVED',
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 2000) : null,
      createdBy: input.actor ?? null,
      shippedAt: now,
      receivedAt: now,
      lines: {
        create: [{
          productId: input.productId,
          variationId: input.variationId ?? null,
          quantity: input.quantity,
          quantityShipped: input.quantity,
          quantityReceived: input.quantity,
        }],
      },
    },
    select: { id: true, number: true, workspaceId: true },
  })
  // The fact carries the business; a row written with no business context (legacy single-business runs) has none to name.
  if (created.workspaceId) {
    await publishEvent(tx, 'inventory.transfer_changed', { transferId: created.id, status: 'RECEIVED', workspaceId: created.workspaceId })
  }
  return { id: created.id, number: created.number }
}

/**
 * A transfer order created at the same moment (createTransfer does not take the number lock) may pick the same number:
 * the unique key refuses one, its whole transaction rolls back, and it runs again (taking the next number), as
 * createTransfer does.
 */
export async function retryOnTransferNumberClash<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work()
    } catch (error) {
      if (attempt < 4 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue
      throw error
    }
  }
}
