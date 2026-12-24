import { DomainError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { designNotAgreed, drawingNotPrinted, noPage, pageBefore, PRINT_DRAWING_ACTION } from '@nexus/factory-domain/production/print-start/untold'
import { command, type CommandCaller } from '../../../core/command'
import { yesesForBefore } from '../../../platform/approvals-out/picture-before'
import { lineDesigns } from '../../sales/configurator/line-designs'
import { carriedRequestsOf, carriedWhere } from '../../sales/orders/design-records'
import type { Reader } from '../scans/store'
import { cutPagesOf, isPageOf, type CutPage } from './cut-pages'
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
  readonly files: { readonly fileId: string; readonly name: string; readonly contentType: string }[]
  /** When these files were printed last; null: not all of them were. */
  readonly printedAt: string | null
}

/** The newest question about the design of the whole order, and what the customer said to it. */
export interface LastWord {
  readonly requestId: string | null
  /** `YES`: a plain yes that stands. `WAITS`: they have not answered. `NO`: anything else, also no question at all. */
  readonly answer: 'YES' | 'WAITS' | 'NO'
  /** What it is about, as they see it. */
  readonly files: readonly { readonly id: string; readonly originalName: string; readonly contentType: string; readonly sha256: string | null; readonly sourceFileId: string | null }[]
  /** The pages of a drawing before that went along with the question themselves: each is asked as it is, and none is a drawing of the order. */
  readonly pages: ReadonlySet<string>
}
export async function lastWordOf(db: Reader, orderId: string): Promise<LastWord> {
  const fromRequest = carriedWhere(await carriedRequestsOf(db, [orderId]))
  const newest = await db.approvalRequest.findFirst({
    where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: [{ recordType: 'SalesOrder', recordId: orderId }, ...(fromRequest ? [fromRequest] : [])] },
    select: { id: true, kind: true, recordType: true, recordId: true, status: true, createdAt: true, reversedAt: true, markupFileId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const answer = newest?.status === 'OPEN' ? ('WAITS' as const) : newest?.status === 'APPROVED' && newest.reversedAt === null && (await yesesForBefore(db, [newest])).size === 0 ? ('YES' as const) : ('NO' as const)
  if (!newest || answer === 'NO') return { requestId: newest?.id ?? null, answer, files: [], pages: new Set() }
  const files = await db.storedFile.findMany({
    where: { recordType: 'ApprovalRequest', recordId: newest.id, status: 'AVAILABLE', supersededAt: null, visibility: { hasSome: ['PARTNER', 'LINK'] }, ...(newest.markupFileId ? { id: { not: newest.markupFileId } } : {}) },
    select: { id: true, originalName: true, contentType: true, sha256: true, sourceFileId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  // A drawing of one page and its page are the same thing: a copy of it is a drawing.
  const cut = await cutPagesOf(db, files.flatMap((file) => (file.sourceFileId ? [file.sourceFileId] : [])))
  const pages = files.flatMap((file) => ((cut.get(file.sourceFileId ?? '')?.of ?? 1) > 1 ? [file.sourceFileId!] : []))
  return { requestId: newest.id, answer, files: files.filter((file) => !pages.includes(file.sourceFileId ?? '')), pages: new Set(pages) }
}

/** Of these orders: the ones whose products show pages of an approved drawing; `BEFORE`: one of them is of a drawing that the last word is not about. */
export async function ordersWithPages(db: Reader, orderIds: readonly string[]): Promise<ReadonlyMap<string, 'NOW' | 'BEFORE'>> {
  if (orderIds.length === 0) return new Map()
  const rows = await db.salesOrderLine.findMany({ where: { orderId: { in: [...orderIds] }, takenOut: false }, select: { id: true, orderId: true, quoteLineId: true } })
  const designs = await lineDesigns(db, rows)
  const cut = await cutPagesOf(db, [...designs.values()].map((design) => design.fileId))
  // Only an order with such pages is looked at in full.
  const some = new Set(rows.flatMap((row) => (cut.has(designs.get(row.id)?.fileId ?? '') ? [row.orderId] : [])))
  const out = new Map<string, 'NOW' | 'BEFORE'>()
  for (const orderId of some) out.set(orderId, [...(await standingOf(db, orderId)).shows.values()].some((one) => one.at === 'BEFORE') ? 'BEFORE' : 'NOW')
  return out
}

/** A PDF or a picture: what a printer and the floor can show. */
export const isDrawing = (file: { readonly contentType: string }): boolean => file.contentType === 'application/pdf' || file.contentType.startsWith('image/')

/** The design each product shows now, against the last word: ONE answer for the print, the window that places the pages, and the designer's desk. */
export interface Standing {
  readonly word: LastWord
  /** The APPROVED files a printer can show. */
  readonly drawings: LastWord['files']
  readonly lines: readonly PrintLine[]
  /**
   * By line; one that shows nothing is left out. `OWN`: put on it by hand, or asked itself. `NOW`: a page of the drawing the last word is about, or one that a person
   * said it keeps. `BEFORE`: a page of another drawing. Nothing takes a page away by itself: a yes can be about one product alone.
   */
  readonly shows: ReadonlyMap<string, { readonly fileId: string; readonly contentType: string; readonly at: 'OWN' | 'NOW' | 'BEFORE'; readonly page: CutPage | null }>
}
export async function standingOf(db: Reader, orderId: string): Promise<Standing> {
  const word = await lastWordOf(db, orderId)
  const about = word.files.filter(isDrawing)
  const lines = await goodsLinesOf(db, orderId)
  const designs = await designFilesOf(db, lines)
  const cut = await cutPagesOf(db, [...designs.values()].map((design) => design.fileId))
  return {
    word,
    drawings: word.answer === 'YES' ? about : [],
    lines,
    shows: new Map([...designs].map(([lineId, { fileId, contentType }]) => {
      const page = cut.get(fileId) ?? null
      const now = page !== null && ((word.requestId !== null && page.keptFor.has(word.requestId)) || about.some((file) => isPageOf(page, file)))
      return [lineId, { fileId, contentType, page, at: page === null || word.pages.has(fileId) ? 'OWN' : now ? 'NOW' : 'BEFORE' }] as const
    })),
  }
}

/** Of the approved drawings: the ones that are some product's own design as they are. They say nothing about another product. */
export async function ownDrawings(db: Reader, { drawings, shows }: Standing): Promise<Set<string>> {
  const own = [...shows.values()].filter((one) => one.page === null).map((one) => one.fileId)
  const known = own.length > 0 && drawings.length > 0 ? await db.storedFile.findMany({ where: { id: { in: own } }, select: { id: true, sha256: true } }) : []
  return new Set(drawings.filter((file) => known.some((design) => design.sha256 === file.sha256 || design.id === file.sourceFileId)).map((file) => file.id))
}

/** The approved drawings whose pages belong to the products: what is one product's own design, as it is, is offered to no other. */
export async function drawingsToShare(db: Reader, standing: Standing): Promise<LastWord['files']> {
  const own = await ownDrawings(db, standing)
  return standing.drawings.filter((file) => !own.has(file.id))
}

/** Whether a person can say anything about the pages now: a drawing with pages to give, or a page from before that a yes did not speak about. */
export const pagesToSay = async (db: Reader, standing: Standing): Promise<boolean> =>
  standing.word.answer === 'YES' && ([...standing.shows.values()].some((one) => one.at === 'BEFORE') || (await drawingsToShare(db, standing)).length > 0)

/** The approved drawing of the whole order, when one of these lines has no design of its own; null: each has, or nothing is approved. */
export async function drawingOf(db: Reader, orderId: string, lines: readonly PrintLine[], known?: Standing): Promise<OrderDrawing | null> {
  if (lines.length === 0) return null
  // Every line of the order counts for what is on paper already, whichever of them starts now: each door reads the same files.
  const standing = known ?? (await standingOf(db, orderId))
  const { drawings, shows } = standing
  // A page of a drawing that the last yes is not about is no page of the approved one.
  if (drawings.length === 0 || lines.every((line) => shows.has(line.id) && shows.get(line.id)!.at !== 'BEFORE')) return null
  // A drawing is on paper when a line shows it as it is, or when each of its pages is some line's page.
  const own = await ownDrawings(db, standing)
  const isPage = (file: (typeof drawings)[number]): boolean => {
    const pages = [...shows.values()].flatMap(({ page }) => (page && isPageOf(page, file) ? [page] : []))
    return own.has(file.id) || (pages.length > 0 && new Set(pages.map((page) => page.page)).size >= pages[0]!.of)
  }
  const files = drawings.filter((file) => !isPage(file)).map((file) => ({ fileId: file.id, name: file.originalName, contentType: file.contentType }))
  if (files.length === 0) return null
  const prints = await db.auditLog.findMany({ where: { action: ACTION, recordType: 'SalesOrder', recordId: orderId }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true, after: true } })
  const printed = prints.find((print) => files.every((file) => ((print.after as { fileIds?: readonly string[] } | null)?.fileIds ?? []).includes(file.fileId)))
  return { files, printedAt: printed ? toUtcIso(printed.at) : null }
}

/**
 * What every door asks about the design, the print's window too: the last answer is no yes; the approved drawing is on no paper yet, with the products that
 * have no page; a page prints that the last word is not about; or a product of an order with an approved drawing starts without any page of it. By name.
 */
export async function drawingProblems(db: Reader, orderId: string, lines: readonly PrintLine[]): Promise<ExtraProblem[]> {
  const { no } = await designAnswerOf(db, orderId, lines.map((line) => line.id))
  const standing = await standingOf(db, orderId)
  const drawing = await drawingOf(db, orderId, lines, standing)
  const unprinted = drawing !== null && drawing.printedAt === null
  const before = standing.word.answer === 'NO' ? [] : lines.filter((line) => standing.shows.get(line.id)?.at === 'BEFORE')
  // A drawing of the whole order is there (not only some product's own design), and it was not printed as a whole.
  const without = !drawing?.printedAt && (await drawingsToShare(db, standing)).length > 0 ? lines.filter((line) => !standing.shows.has(line.id)) : []
  const styles = [...before, ...without].map((line) => line.styleId)
  const names = new Map((styles.length > 0 ? await db.style.findMany({ where: { id: { in: styles } }, select: { id: true, name: true } }) : []).map((style) => [style.id, style.name]))
  const named = (some: readonly PrintLine[]) => some.map((line) => ({ line: line.seq, name: names.get(line.styleId) ?? line.styleCode }))
  return [
    ...(no ? [designNotAgreed(no)] : []),
    ...(unprinted ? [drawingNotPrinted(named(without))] : []),
    ...(before.length > 0 ? [pageBefore(named(before), standing.word.answer === 'WAITS')] : []),
    ...(!unprinted && without.length > 0 ? [noPage(named(without))] : []),
  ]
}

const NO_DRAWING = { en: 'This order has no approved drawing that needs a print: its products have their own pages, or the customer has not said yes yet.', it: 'Questo ordine non ha un disegno approvato da stampare: i suoi prodotti hanno le loro pagine, o il cliente non ha ancora detto sì.' }

const MOVED = { en: 'Another drawing was approved since this window opened. Look at it, then print again.', it: 'Nel frattempo è stato approvato un altro disegno. Guardalo, poi stampa di nuovo.' }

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
