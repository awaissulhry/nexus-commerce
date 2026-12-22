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

/**
 * Whether the paper with the measures of this cell's line was printed: a print names that page, or the order's first print was made after the
 * sheet came (it prints with the design). Else the worker looks for the paper in the basket and asks.
 */
export async function measuresPrinted(db: Reader, cellId: string): Promise<boolean> {
  const cell = await db.workOrderSize.findUnique({ where: { id: cellId }, select: { salesOrderLineId: true } })
  const line = cell?.salesOrderLineId ? await db.salesOrderLine.findUnique({ where: { id: cell.salesOrderLineId }, select: { id: true, orderId: true } }) : null
  if (!line) return false
  const [prints, sheets] = [
    await db.orderPrint.findMany({ where: { salesOrderId: line.orderId }, select: { kind: true, pages: true, createdAt: true } }),
    await db.storedFile.findMany({ where: { recordType: 'SalesOrderLine', recordId: line.id, category: 'MEASUREMENTS', status: 'AVAILABLE' }, select: { createdAt: true } }),
  ]
  return prints.some((print) => {
    const pages = (Array.isArray(print.pages) ? print.pages : []) as { salesOrderLineId?: string; kind?: string }[]
    const ofLine = pages.filter((page) => page.salesOrderLineId === line.id)
    return ofLine.some((page) => page.kind === 'MEASUREMENTS') || (print.kind === 'FIRST' && ofLine.length > 0 && sheets.some((sheet) => sheet.createdAt.getTime() <= print.createdAt.getTime()))
  })
}
