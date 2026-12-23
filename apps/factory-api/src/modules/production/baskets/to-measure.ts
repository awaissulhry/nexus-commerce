import { TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import { measurementFilesOf } from '../print-start/store'
import type { Reader } from '../scans/store'

/**
 * A garment made to one person's measures: its basket says so before its size, because the size is only the one its pattern starts from. The
 * measures are that person's body data. They are on the paper that the office prints with the design and puts into the basket, and the floor hears
 * whether such a paper was printed (`paper`). One screen shows the numbers: the phone of who lays the garment out or cuts it, for the basket they
 * have started (./measures-in-hand.ts); a sheet that came as a file never opens on the floor.
 *
 *   to measure   the work order makes one unit for one rider (WorkOrder.kind MADE_TO_MEASURE), its cell names the rider's profile, or its line
 *                carries a measurement sheet of its own (a suit ordered in a size, with the sheet beside it), or the cell says "to measure"
 *   paper        a print names the line's measurement sheet among its pages. A first print from before the kinds were kept (its pages say none):
 *                the sheet was there when the line's page was printed. Else false: the worker looks for it and asks
 *
 * Read through the tenant's system view after the floor's own checks: the floor role reads no order, no print and no measurement sheet.
 */
export interface ToMeasure {
  readonly paper: boolean
}

/** By the basket's cell; a cell of a standard size is not in the map. */
export async function toMeasureOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, ToMeasure>> {
  if (cellIds.length === 0) return new Map()
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(cellIds)] } }, select: { id: true, size: true, salesOrderLineId: true, measurementProfileId: true, workOrder: { select: { kind: true } } } })
  const own = await measurementFilesOf(db, [...new Set(cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))].map((id) => ({ id })))
  const rows = cells.filter((cell) => cell.workOrder.kind === 'MADE_TO_MEASURE' || cell.measurementProfileId !== null || cell.size === TO_MEASURE_SIZE || (cell.salesOrderLineId !== null && own.has(cell.salesOrderLineId)))
  if (rows.length === 0) return new Map()
  const lineIds = [...new Set(rows.flatMap((row) => row.salesOrderLineId ?? []))]
  const lines = lineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })
  const orderOf = new Map(lines.map((line) => [line.id, line.orderId]))
  const prints = lines.length === 0 ? [] : await db.orderPrint.findMany({ where: { takenBackBy: { is: null }, salesOrderId: { in: [...new Set(lines.map((line) => line.orderId))] } }, select: { salesOrderId: true, kind: true, pages: true, createdAt: true } })
  const sheets = lineIds.length === 0 ? [] : await db.storedFile.findMany({ where: { recordType: 'SalesOrderLine', recordId: { in: lineIds }, category: 'MEASUREMENTS', status: 'AVAILABLE' }, select: { recordId: true, createdAt: true } })
  const printed = (lineId: string): boolean =>
    prints.some((print) => {
      if (print.salesOrderId !== orderOf.get(lineId)) return false
      const pages = (Array.isArray(print.pages) ? print.pages : []) as { salesOrderLineId?: string; kind?: string }[]
      if (pages.some((page) => page.salesOrderLineId === lineId && page.kind === 'MEASUREMENTS')) return true
      return print.kind === 'FIRST' && pages.some((page) => page.salesOrderLineId === lineId && page.kind === undefined) && sheets.some((sheet) => sheet.recordId === lineId && sheet.createdAt.getTime() <= print.createdAt.getTime())
    })
  return new Map(rows.map((row) => [row.id, { paper: row.salesOrderLineId !== null && printed(row.salesOrderLineId) }]))
}

/** Who a garment is made for, as far as a floor screen has to leave it out: the names on its record of measures, and whether the customer is a private person. */
export interface MeasuredPerson {
  readonly name: string | null
  readonly privateCustomer: boolean
}

/**
 * The record of measures a garment was fitted with, when that fitting asked for the repair this work order does; else null. Its alteration sheet
 * brings numbers of a body to every step of the work (sales/fittings/of-repair.ts), so no step says whose they are.
 */
export const fittedProfileOf = async (db: Reader, workOrderId: string): Promise<string | null> => (await fittedProfilesOf(db, [workOrderId])).get(workOrderId) ?? null

/** The same for many work orders, by their ids; one that no fitting asked for is not in the map. */
export async function fittedProfilesOf(db: Reader, workOrderIds: readonly string[]): Promise<Map<string, string>> {
  if (workOrderIds.length === 0) return new Map()
  const repairs = await db.repairOrder.findMany({ where: { workOrderId: { in: [...new Set(workOrderIds)] } }, select: { id: true, workOrderId: true } })
  if (repairs.length === 0) return new Map()
  const orderOf = new Map(repairs.map((repair) => [repair.id, repair.workOrderId!]))
  const fittings = await db.fittingResult.findMany({ where: { alterationRepairId: { in: [...orderOf.keys()] } }, select: { alterationRepairId: true, measurementProfileId: true } })
  return new Map(fittings.map((fitting) => [orderOf.get(fitting.alterationRepairId!)!, fitting.measurementProfileId]))
}

/**
 * By the basket's cell, of those made to one person's measures (`toMeasureOf`); `fitted`: the record of a repair's garment (`fittedProfileOf`). Beside the numbers of a body no page of the floor says whose they are: a
 * column of the customer that names the person is left out, and so is the code of a customer who is a private person (it can be their surname).
 */
export async function measuredPersonsOf(db: Reader, cellIds: readonly string[], fitted: string | null = null): Promise<Map<string, MeasuredPerson>> {
  if (cellIds.length === 0) return new Map()
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(cellIds)] } }, select: { id: true, partyId: true, measurementProfileId: true, workOrder: { select: { partyId: true } } } })
  const records = await db.measurementProfile.findMany({ where: { id: { in: [...cells.flatMap((cell) => cell.measurementProfileId ?? []), ...(fitted ? [fitted] : [])] } }, select: { id: true, riderName: true } })
  const parties = await db.party.findMany({ where: { id: { in: cells.flatMap((cell) => cell.workOrder.partyId ?? cell.partyId ?? []) } }, select: { id: true, kind: true } })
  const nameOf = new Map(records.map((row) => [row.id, row.riderName]))
  const kindOf = new Map(parties.map((row) => [row.id, row.kind]))
  return new Map(cells.map((cell) => [cell.id, { name: nameOf.get(cell.measurementProfileId ?? fitted ?? '') ?? null, privateCustomer: kindOf.get(cell.workOrder.partyId ?? cell.partyId ?? '') === 'PERSON' }]))
}
