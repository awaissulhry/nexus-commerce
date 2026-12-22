import { measurementFilesOf } from '../print-start/store'
import type { Reader } from '../scans/store'

/**
 * The baskets made to one person's measures, by their cell: the line is a made-to-measure one, or it carries a measurement sheet of its own (a suit
 * ordered in a size, with the sheet beside it). Their size says only where the pattern starts. The measures are body data: they stay off every
 * phone, and `onPaper` says that the order has a page of them to print. Read through the tenant's system view for the floor.
 */
export async function toMeasureOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, { readonly onPaper: boolean }>> {
  if (cellIds.length === 0) return new Map()
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(cellIds)] } }, select: { id: true, salesOrderLineId: true, workOrder: { select: { kind: true } } } })
  const sheets = await measurementFilesOf(db, [...new Set(cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))].map((id) => ({ id })))
  return new Map(
    cells.flatMap((cell) => {
      const onPaper = cell.salesOrderLineId !== null && sheets.has(cell.salesOrderLineId)
      return onPaper || cell.workOrder.kind === 'MADE_TO_MEASURE' ? [[cell.id, { onPaper }] as const] : []
    }),
  )
}
