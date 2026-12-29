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

/** A job tries for some minutes and then gives up: a receipt whose last yes is older than this and that nobody refused is told, and asked again. */
export const RELEASED_LATE_MS = 10 * 60_000

/** When the last yes of these receipts was given (by the receipt's id). */
export async function lastYesOf(db: Pick<CommandTx, 'goodsReceiptLine' | 'approvalTask'>, receiptIds: readonly string[]): Promise<Map<string, Date>> {
  const lines = receiptIds.length === 0 ? [] : await db.goodsReceiptLine.findMany({ where: { receiptId: { in: [...receiptIds] } }, select: { id: true, receiptId: true } })
  const tasks = lines.length === 0 ? [] : await db.approvalTask.findMany({ where: { recordType: 'GoodsReceiptLine', recordId: { in: lines.map((line) => line.id) }, status: 'APPROVED', decidedAt: { not: null } }, select: { recordId: true, decidedAt: true } })
  const last = new Map<string, Date>()
  for (const task of tasks) {
    const receiptId = lines.find((line) => line.id === task.recordId)!.receiptId
    if (task.decidedAt! > (last.get(receiptId) ?? new Date(0))) last.set(receiptId, task.decidedAt!)
  }
  return last
}

/** Why it is not posted, for the page, Today and the sweep: the newest refusal; none, and its yes is some minutes old: it is late. Null: the worker is at it. */
export async function stoppedBy(db: Pick<CommandTx, 'auditLog' | 'goodsReceiptLine' | 'approvalTask'>, receiptId: string, now: Date): Promise<ReceiptRefusal | null> {
  const [refusal] = await refusalsOf(db, receiptId)
  if (refusal) return refusal
  const yes = (await lastYesOf(db, [receiptId])).get(receiptId)
  return yes && now.getTime() - yes.getTime() > RELEASED_LATE_MS ? { stop: 'LATE', words: '' } : null
}
