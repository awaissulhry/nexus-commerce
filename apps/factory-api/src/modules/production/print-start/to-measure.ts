import { newId } from '@nexus/factory-domain/core/ids'
import { sizesAsMade, TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import type { CommandTools } from '../../../core/command'
import type { PrintLine } from './store'

/**
 * An order confirmed before its made-to-measure pieces were said to be so: the line has its pieces and no size, and its product has no size anybody
 * could pick. Its print says it on the line, "to measure", and starts them; the shipment and the papers read it there too. A line that has all its
 * sizes, and any product with sizes of its own, stay as they are.
 */
export async function keepToMeasureInCommand(tools: CommandTools, lines: readonly PrintLine[]): Promise<void> {
  const { tx, now } = tools
  const rows = await tx.salesOrderLine.findMany({
    where: { id: { in: lines.map((line) => line.id) }, kind: 'SIZE_GRID', closedShortAt: null, style: { is: { mtmAllowed: true, sizes: { isEmpty: true } } } },
    select: { id: true, seq: true, orderId: true, companyId: true, partyId: true, quantity: true, sizes: { select: { id: true, size: true, quantity: true } }, style: { select: { mtmAllowed: true, sizes: true } } },
  })
  for (const line of rows) {
    const made = sizesAsMade(line, line.style)
    if (made === line.sizes) continue
    const measured = made.find((row) => row.size === TO_MEASURE_SIZE)!
    const own = line.sizes.find((row) => row.size === TO_MEASURE_SIZE)
    if (own) await tx.salesOrderLineSize.update({ where: { id: own.id }, data: { quantity: measured.quantity, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    else await tx.salesOrderLineSize.create({ data: { id: newId(), lineId: line.id, partyId: line.partyId, size: TO_MEASURE_SIZE, quantity: measured.quantity }, select: { id: true } })
    await tx.salesOrderLine.update({ where: { id: line.id }, data: { updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.lineToMeasure', recordType: 'SalesOrder', recordId: line.orderId, companyId: line.companyId, after: { lineId: line.id, seq: line.seq, pieces: measured.quantity } })
  }
}
