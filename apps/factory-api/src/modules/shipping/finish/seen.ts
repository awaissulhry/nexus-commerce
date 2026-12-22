import { ORDER_WARNING_KINDS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import type { CommandTx } from '../../../core/command'
import type { ShipmentHeader } from '../store'

/** The end of the packing in the shipment's history; its row keeps the warnings about the leaving that were seen there. */
export const FINISH_ACTION = 'shipping.finishBox'

/** The warnings about the leaving somebody saw and passed when this shipment was packed last: "It left" asks only new ones. Office readers only. */
export async function seenAtPacking(tx: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'packedAt'>): Promise<OrderWarningKind[]> {
  if (!shipment.packedAt) return []
  // Every row since it was packed: the press that makes a new note and lets the goods leave writes more than one at the same moment.
  const rows = await tx.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipment.id, action: FINISH_ACTION, at: { gte: shipment.packedAt } }, select: { after: true } })
  const seen = new Set(rows.flatMap((row) => (row.after as { seen?: readonly string[] } | null)?.seen ?? []))
  return ORDER_WARNING_KINDS.filter((kind) => seen.has(kind))
}
