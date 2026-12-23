import { DomainError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { drawingNotPrinted } from '@nexus/factory-domain/production/print-start/untold'
import { command, type CommandCaller } from '../../../core/command'
import type { Reader } from '../scans/store'
import { designAnswerOf, designFilesOf, goodsLinesOf, printOrder, type PrintLine } from './store'

/**
 * The drawing the customer said yes to is the picture of the ORDER; a page on paper belongs to a LINE (its own design file). Where the lines that start have
 * no design of their own, the yes would be on no paper, and nobody would be told. So every door of the print asks it, with one press beside it:
 *
 *   POST /production/orders/:orderId/print-drawing   the approved file itself goes to the printer, all its pages, for all products of the order. It is
 *                                                    kept in the order's history; from then on no door asks for this file any more
 *
 * A file that is no picture and no PDF is no drawing for the floor.
 */
const ACTION = 'production.printDrawing'

export interface OrderDrawing {
  readonly fileId: string
  readonly name: string
  readonly contentType: string
  /** When this file was printed last; null: never. */
  readonly printedAt: string | null
}

/** The approved drawing of the whole order, when one of these lines has no design of its own; null: each has, or nothing is approved. */
export async function drawingOf(db: Reader, orderId: string, lines: readonly PrintLine[]): Promise<OrderDrawing | null> {
  if (lines.length === 0) return null
  const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { pictureFileId: true } })
  if (!order?.pictureFileId) return null
  const own = await designFilesOf(db, lines)
  if (lines.every((line) => own.has(line.id))) return null
  if (!(await designAnswerOf(db, orderId, lines.map((line) => line.id))).yes) return null
  const file = await db.storedFile.findFirst({ where: { id: order.pictureFileId, status: 'AVAILABLE' }, select: { id: true, originalName: true, contentType: true } })
  if (!file || !(file.contentType === 'application/pdf' || file.contentType.startsWith('image/'))) return null
  const printed = await db.auditLog.findFirst({ where: { action: ACTION, recordType: 'SalesOrder', recordId: orderId, after: { path: ['fileId'], equals: file.id } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true } })
  return { fileId: file.id, name: file.originalName, contentType: file.contentType, printedAt: printed ? toUtcIso(printed.at) : null }
}

/** What a door asks: the approved drawing is on no paper yet. */
export async function drawingProblems(db: Reader, orderId: string, lines: readonly PrintLine[]): Promise<ExtraProblem[]> {
  const drawing = await drawingOf(db, orderId, lines)
  return drawing && drawing.printedAt === null ? [drawingNotPrinted()] : []
}

const NO_DRAWING = { en: 'This order has no approved drawing that needs a print: its products have their own pages, or the customer has not said yes yet.', it: 'Questo ordine non ha un disegno approvato da stampare: i suoi prodotti hanno le loro pagine, o il cliente non ha ancora detto sì.' }

export async function printDrawing(caller: CommandCaller, orderId: string, idempotencyKey?: string): Promise<OrderDrawing> {
  const { order } = await printOrder(caller, orderId)
  const { result } = await command(caller, { name: ACTION, idempotencyKey, input: { orderId } }, async (tools) => {
    const drawing = await drawingOf(tools.tx, order.id, await goodsLinesOf(tools.tx, order.id))
    if (!drawing) throw new DomainError('conflict', NO_DRAWING.en, [{ path: 'refusal/NO_DRAWING', message: NO_DRAWING.en, words: NO_DRAWING }])
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { fileId: drawing.fileId, name: drawing.name, printedBefore: drawing.printedAt } })
    return { ...drawing, printedAt: toUtcIso(tools.now) }
  })
  return result
}
