import { DomainError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { designNotAgreed, drawingNotPrinted, PRINT_DRAWING_ACTION } from '@nexus/factory-domain/production/print-start/untold'
import { command, type CommandCaller } from '../../../core/command'
import { yesesForBefore } from '../../../platform/approvals-out/picture-before'
import { carriedRequestsOf, carriedWhere } from '../../sales/orders/design-records'
import type { Reader } from '../scans/store'
import { designAnswerOf, designFilesOf, goodsLinesOf, printOrder, type PrintLine } from './store'

/**
 * The drawing the customer said yes to is of the whole ORDER; a page on paper belongs to a LINE (its own design file). Where a line that starts has no
 * design of its own, the yes would be on no paper, and nobody would be told. So every door of the print asks it, with one press beside it:
 *
 *   POST /production/orders/:orderId/print-drawing   the approved files themselves go to the printer, all their pages, for all products of the order. They
 *                                                    are kept in the order's history; from then on no door asks for these files any more
 *
 * What is printed is what the yes was about: the files of the newest question about the design of the whole order (never one about a line), when its answer
 * is a plain yes. The picture of the order can be another one: a drawing that was refused stays there until a new one takes its place. A yes with a
 * change, and a yes for the picture before, approve no drawing. A file that is a line's page already prints there; one that is no picture and no PDF is no
 * drawing for the floor.
 */
const ACTION = PRINT_DRAWING_ACTION

export interface OrderDrawing {
  readonly files: readonly { readonly fileId: string; readonly name: string; readonly contentType: string }[]
  /** When these files were printed last; null: not all of them were. */
  readonly printedAt: string | null
}

/** The files the customer said a plain yes to, for the whole order, as they saw them; none: no such yes. */
async function approvedFilesOf(db: Reader, orderId: string) {
  const fromRequest = carriedWhere(await carriedRequestsOf(db, [orderId]))
  const newest = await db.approvalRequest.findFirst({
    where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: [{ recordType: 'SalesOrder', recordId: orderId }, ...(fromRequest ? [fromRequest] : [])] },
    select: { id: true, kind: true, recordType: true, recordId: true, status: true, createdAt: true, reversedAt: true, markupFileId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  if (newest?.status !== 'APPROVED' || newest.reversedAt !== null || (await yesesForBefore(db, [newest])).size > 0) return []
  return db.storedFile.findMany({
    where: { recordType: 'ApprovalRequest', recordId: newest.id, status: 'AVAILABLE', supersededAt: null, visibility: { hasSome: ['PARTNER', 'LINK'] }, ...(newest.markupFileId ? { id: { not: newest.markupFileId } } : {}) },
    select: { id: true, originalName: true, contentType: true, sha256: true, sourceFileId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
}

/** The approved drawing of the whole order, when one of these lines has no design of its own; null: each has, or nothing is approved. */
export async function drawingOf(db: Reader, orderId: string, lines: readonly PrintLine[]): Promise<OrderDrawing | null> {
  if (lines.length === 0) return null
  const own = await designFilesOf(db, lines)
  if (lines.every((line) => own.has(line.id))) return null
  const approved = (await approvedFilesOf(db, orderId)).filter((file) => file.contentType === 'application/pdf' || file.contentType.startsWith('image/'))
  if (approved.length === 0) return null
  // Every line of the order counts here, whichever of them starts now: each door reads the same files.
  const pages = [...(await designFilesOf(db, await goodsLinesOf(db, orderId))).values()].map((page) => page.fileId)
  const known = pages.length > 0 ? await db.storedFile.findMany({ where: { id: { in: pages } }, select: { id: true, sha256: true, sourceFileId: true } }) : []
  const isPage = (file: (typeof approved)[number]): boolean => known.some((page) => page.sha256 === file.sha256 || page.id === file.sourceFileId || page.sourceFileId === file.id)
  const files = approved.filter((file) => !isPage(file)).map((file) => ({ fileId: file.id, name: file.originalName, contentType: file.contentType }))
  if (files.length === 0) return null
  const prints = await db.auditLog.findMany({ where: { action: ACTION, recordType: 'SalesOrder', recordId: orderId }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true, after: true } })
  const printed = prints.find((print) => files.every((file) => ((print.after as { fileIds?: readonly string[] } | null)?.fileIds ?? []).includes(file.fileId)))
  return { files, printedAt: printed ? toUtcIso(printed.at) : null }
}

/** What every door asks about the design, the print's window too: the last answer is no yes, or the approved drawing is on no paper yet. */
export async function drawingProblems(db: Reader, orderId: string, lines: readonly PrintLine[]): Promise<ExtraProblem[]> {
  const { no } = await designAnswerOf(db, orderId, lines.map((line) => line.id))
  const drawing = await drawingOf(db, orderId, lines)
  return [...(no ? [designNotAgreed(no)] : []), ...(drawing && drawing.printedAt === null ? [drawingNotPrinted()] : [])]
}

const NO_DRAWING = { en: 'This order has no approved drawing that needs a print: its products have their own pages, or the customer has not said yes yet.', it: 'Questo ordine non ha un disegno approvato da stampare: i suoi prodotti hanno le loro pagine, o il cliente non ha ancora detto sì.' }

const MOVED = { en: 'Another drawing was approved since this window opened. Look at it, then print again.', it: 'Nel frattempo è stato approvato un altro disegno. Guardatelo, poi stampate di nuovo.' }

/** `fileIds`: the files the person's window shows; what is kept in the history is what comes out of the printer. */
export async function printDrawing(caller: CommandCaller, orderId: string, fileIds?: readonly string[], idempotencyKey?: string): Promise<OrderDrawing> {
  const { order } = await printOrder(caller, orderId)
  const { result } = await command(caller, { name: ACTION, idempotencyKey, input: { orderId, fileIds: fileIds ?? null } }, async (tools) => {
    const drawing = await drawingOf(tools.tx, order.id, await goodsLinesOf(tools.tx, order.id))
    if (!drawing) throw new DomainError('conflict', NO_DRAWING.en, [{ path: 'refusal/NO_DRAWING', message: NO_DRAWING.en, words: NO_DRAWING }])
    const now = drawing.files.map((file) => file.fileId)
    if (fileIds && !(fileIds.length === now.length && now.every((id) => fileIds.includes(id)))) throw new DomainError('conflict', MOVED.en, [{ path: 'refusal/DRAWING_MOVED', message: MOVED.en, words: MOVED }])
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { fileIds: now, names: drawing.files.map((file) => file.name), printedBefore: drawing.printedAt } })
    return { ...drawing, printedAt: toUtcIso(tools.now) }
  })
  return result
}
