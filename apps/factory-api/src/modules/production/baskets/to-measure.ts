import type { Reader } from '../scans/store'

/**
 * A garment made to measure: its basket says so before its size, because the size is only the one its pattern starts from. The measurements
 * are the rider's body data: no floor screen shows them, not even as "there is a sheet, open it". They are on the paper that the office
 * prints with the design and puts into the basket; the floor hears only whether such a paper was printed (`paper`).
 *
 *   to measure   the work order makes one unit for one rider (WorkOrder.kind MADE_TO_MEASURE), or its cell names the rider's profile
 *   paper        the order's first print had the line's measurement sheet (it prints with the design when there is one), or a later print
 *                names that page. Else false: the worker looks for it and asks
 *
 * Read through the tenant's system view after the floor's own checks: the floor role reads no order, no print and no measurement sheet.
 */
export interface ToMeasure {
  readonly paper: boolean
}

/** By the basket's cell; a cell of a standard size is not in the map. */
export async function toMeasureOf(db: Reader, cells: readonly { readonly workOrderId: string; readonly workOrderSizeId: string }[]): Promise<Map<string, ToMeasure>> {
  if (cells.length === 0) return new Map()
  const units = new Set((await db.workOrder.findMany({ where: { id: { in: [...new Set(cells.map((cell) => cell.workOrderId))] }, kind: 'MADE_TO_MEASURE' }, select: { id: true } })).map((row) => row.id))
  const rows = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(cells.map((cell) => cell.workOrderSizeId))] }, OR: [{ measurementProfileId: { not: null } }, { workOrderId: { in: [...units] } }] }, select: { id: true, salesOrderLineId: true } })
  if (rows.length === 0) return new Map()
  const lineIds = [...new Set(rows.flatMap((row) => row.salesOrderLineId ?? []))]
  const lines = lineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })
  const orderOf = new Map(lines.map((line) => [line.id, line.orderId]))
  const prints = lines.length === 0 ? [] : await db.orderPrint.findMany({ where: { salesOrderId: { in: [...new Set(lines.map((line) => line.orderId))] } }, select: { salesOrderId: true, kind: true, pages: true, createdAt: true } })
  const sheets = lineIds.length === 0 ? [] : await db.storedFile.findMany({ where: { recordType: 'SalesOrderLine', recordId: { in: lineIds }, category: 'MEASUREMENTS', status: 'AVAILABLE' }, select: { recordId: true, createdAt: true } })
  const printed = (lineId: string): boolean =>
    prints.some((print) => {
      if (print.salesOrderId !== orderOf.get(lineId)) return false
      const pages = (Array.isArray(print.pages) ? print.pages : []) as { salesOrderLineId?: string; kind?: string }[]
      if (pages.some((page) => page.salesOrderLineId === lineId && page.kind === 'MEASUREMENTS')) return true
      return print.kind === 'FIRST' && pages.some((page) => page.salesOrderLineId === lineId) && sheets.some((sheet) => sheet.recordId === lineId && sheet.createdAt.getTime() <= print.createdAt.getTime())
    })
  return new Map(rows.map((row) => [row.id, { paper: row.salesOrderLineId !== null && printed(row.salesOrderLineId) }]))
}
