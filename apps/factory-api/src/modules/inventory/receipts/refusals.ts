import type { Prisma } from '@nexus/factory-db'
import { RECEIPT_STOPS, type ReceiptStop } from '@nexus/factory-domain/inventory/receipts/released'
import type { CommandTx } from '../../../core/command'

/** Why a receipt that has every yes could not be posted (../receiving/tolerance-hold.ts writes it, ../receiving/released.ts asks again). Read only. */
export const RELEASED_HELD_ACTION = 'inventory.postReleasedReceiptHeld'

export interface ReceiptRefusal {
  readonly stop: ReceiptStop
  readonly words: string
}

/** Why the worker could not post it, the newest first. (A refusal from before the stops were kept has only its words.) */
export async function refusalsOf(db: Pick<CommandTx, 'auditLog'>, receiptId: string): Promise<ReceiptRefusal[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'GoodsReceipt', recordId: receiptId, action: RELEASED_HELD_ACTION }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  return rows.map((row) => {
    const after = row.after as { stop?: string; words?: string } | null
    return { stop: RECEIPT_STOPS.find((stop) => stop === after?.stop) ?? 'OTHER', words: after?.words ?? '' }
  })
}

/** Open, of a purchase order, and no line waits for a yes any more. */
export const RELEASED_RECEIPT = { status: 'OPEN', purchaseOrderId: { not: null }, lines: { some: {}, none: { heldForApprovalAt: { not: null } } } } as const satisfies Prisma.GoodsReceiptWhereInput
