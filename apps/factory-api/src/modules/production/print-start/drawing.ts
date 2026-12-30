import { createHash } from 'node:crypto'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import type { LineStands } from '@nexus/factory-domain/production/print-start/fresh'
import { designNotAgreed, drawingNotPrinted, noPage, pageBefore, PRINT_DRAWING_ACTION } from '@nexus/factory-domain/production/print-start/untold'
import { command, type CommandCaller } from '../../../core/command'
import { lineDesigns } from '../../sales/configurator/line-designs'
import type { Reader } from '../scans/store'
import { cutPagesOf, isPageOf } from './cut-pages'
import { isOfOwnDesign, readDesigns, type DesignRead, type DrawingFile } from './design-facts'
import { lookAtDesigns } from './page-counts'
import { designAnswerOf, goodsLinesOf, printOrder, type PrintLine } from './store'

/**
 * The drawing the customer said yes to is of the whole ORDER; a page on paper belongs to a LINE (its own design file). Where a line that starts has no
 * design of its own, the yes would be on no paper, and nobody would be told. So every door of the print asks it, with one press beside it:
 *
 *   POST /production/orders/:orderId/print-drawing   the approved files themselves go to the printer, all their pages, for all products of the order. They
 *                                                    are kept in the order's history; from then on no door asks for these files any more
 *
 * What is printed is what the yes was about: the files of the newest question about the design of the whole order (never one about a line, or about the own
 * designs of some lines), when its answer is a plain yes. The picture of the order can be another one: a drawing that was refused stays there until a new one
 * takes its place. A yes with a change, and a yes for the picture before, approve no drawing. A file that is a line's page already prints there; one that is no
 * picture and no PDF is no drawing for the floor.
 */
const ACTION = PRINT_DRAWING_ACTION

export interface OrderDrawing {
  readonly files: { readonly fileId: string; readonly name: string; readonly contentType: string }[]
  /** When these files were printed last; null: not all of them were. */
  readonly printedAt: string | null
}

/** Where one line stands, for a person: `NOW`: a page of the newest drawing with the customer's yes for it. `KEPT`: a page of another drawing, and a person said that it stays. `OWN`: a design that was put on it by hand. `BEFORE`, `OWN_BEFORE`: something could have changed it since. `WHICH`: its own design has several pages, and nobody said which one prints. */
export type PageStands = 'NOW' | 'KEPT' | 'OWN' | 'BEFORE' | 'OWN_BEFORE' | 'WHICH'
export function standsOf({ facts, stands, shows }: DesignRead, lineId: string): PageStands | null {
  const shown = shows.get(lineId)
  if (!shown) return null
  const old = stands.lines.get(lineId)?.state !== 'FRESH'
  if (stands.lines.get(lineId)?.than === 'WHICH') return 'WHICH'
  const { page } = shown
  return page ? (old ? 'BEFORE' : isOfOwnDesign(facts, lineId) ? 'OWN' : stands.lines.get(lineId)!.newest ? 'NOW' : 'KEPT') : old ? 'OWN_BEFORE' : 'OWN'
}

/** Everything that could change what the products of this order print, and what they can get, in one word: a person who saw another one is asked to look again. */
export const seenState = ({ facts, stands }: DesignRead): string =>
  digestOf([[...stands.lines].map(([id, { token }]) => [id, token]), facts.questions.map(({ id, answer, files }) => [id, answer, files.flatMap((file) => (file.goneAt === null ? [file.id] : []))])])
export const digestOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Of these orders: the ones whose products show pages of an approved drawing; `BEFORE`: one of them must be asked about. */
export async function ordersWithPages(db: Reader, orderIds: readonly string[]): Promise<ReadonlyMap<string, 'NOW' | 'BEFORE'>> {
  if (orderIds.length === 0) return new Map()
  const rows = await db.salesOrderLine.findMany({ where: { orderId: { in: [...orderIds] }, takenOut: false }, select: { id: true, orderId: true, quoteLineId: true } })
  const designs = await lineDesigns(db, rows)
  const cut = await cutPagesOf(db, [...designs.values()].map((design) => design.fileId))
  // Only an order with such pages is looked at in full. Which page of a line's own design prints is asked by the print, not here: no file is opened for a list.
  const some = new Set(rows.flatMap((row) => (cut.has(designs.get(row.id)?.fileId ?? '') ? [row.orderId] : [])))
  const out = new Map<string, 'NOW' | 'BEFORE'>()
  for (const orderId of some) out.set(orderId, [...(await readDesigns(db, orderId)).stands.lines.values()].some((line) => line.state === 'OLD' && line.than !== 'WHICH') ? 'BEFORE' : 'NOW')
  return out
}

/** Whether a person can say anything about the pages now: a drawing with pages to give to a product without a design of its own, or something from before that no open question and no "no" stands against. */
export const pagesToSay = ({ stands, shows, offered }: DesignRead): boolean =>
  [...stands.lines].some(([lineId, line]) => mayKeep(line) || (offered.some((one) => one.for.includes(lineId)) && !(shows.get(lineId)?.page === null && line.state === 'FRESH')))
/** What a line shows from before can stay by a person's word, but not against the customer's: while they are asked, or after their "no", there is nothing to keep. A design of several pages does not stay as it is: a person says which page. */
export const mayKeep = (line: LineStands): boolean => line.state === 'OLD' && !line.which && line.last !== 'WAITS' && line.last !== 'NO'

/** The approved drawing of the whole order, when one of these lines has no page of it and no design of its own; null: each has, or nothing is approved. */
export async function drawingOf(db: Reader, orderId: string, lines: readonly PrintLine[], known?: DesignRead): Promise<OrderDrawing | null> {
  if (lines.length === 0) return null
  // Every line of the order counts for what is on paper already, whichever of them starts now: each door reads the same files.
  const read = known ?? (await readDesigns(db, orderId))
  const { facts, stands, shows } = read
  if (stands.approved.length === 0 || lines.every((line) => shows.has(line.id) && stands.lines.get(line.id)?.state === 'FRESH')) return null
  const drawings = stands.approved.map((id) => read.files.get(id)!)
  // A drawing is on paper when a line shows it as it is, and all of it, or when each of its pages is some line's page.
  const onPaper = (file: DrawingFile): boolean => {
    const pages = [...shows.values()].flatMap(({ page }) => (page && isPageOf(page, file) ? [page] : []))
    return facts.lines.some((line) => line.shows !== null && line.shows.page === null && !line.shows.several && line.shows.keys.includes(`sha:${file.sha256}`)) || (pages.length > 0 && new Set(pages.map((page) => page.page)).size >= pages[0]!.of)
  }
  const files = drawings.filter((file) => !onPaper(file))
  if (files.length === 0) return null
  const printed = facts.printed.find((print) => files.every((file) => print.files.some((keys) => keys.includes(`id:${file.id}`) || keys.includes(`sha:${file.sha256}`))))
  return { files: files.map((file) => ({ fileId: file.id, name: file.originalName, contentType: file.contentType })), printedAt: printed ? toUtcIso(new Date(printed.at)) : null }
}

/**
 * What every door asks about the design, the print's window too, by the line's number and the product's name. One rule says about which lines nothing is asked
 * (factory-domain production/print-start/fresh): what prints there was chosen or approved after the last thing that could change it. After a "no" of the
 * customer that nobody asked about again, the question names its lines itself: one tick, not two.
 */
export async function drawingProblems(db: Reader, orderId: string, lines: readonly PrintLine[], known?: DesignRead): Promise<ExtraProblem[]> {
  const { no } = await designAnswerOf(db, orderId, lines.map((line) => line.id))
  const read = known ?? (await readDesigns(db, orderId))
  const drawing = await drawingOf(db, orderId, lines, read)
  const unprinted = drawing !== null && drawing.printedAt === null
  const standOf = (line: PrintLine) => read.stands.lines.get(line.id)
  const refused = no ? lines.filter((line) => standOf(line)?.than === 'NO') : []
  const old = lines.filter((line) => standOf(line)?.state === 'OLD' && !refused.includes(line))
  const without = lines.filter((line) => standOf(line)?.state === 'NONE' && !refused.includes(line))
  const styles = [...refused, ...old, ...without].map((line) => line.styleId)
  const names = new Map((styles.length > 0 ? await db.style.findMany({ where: { id: { in: styles } }, select: { id: true, name: true } }) : []).map((style) => [style.id, style.name]))
  const named = (some: readonly PrintLine[]) => some.map((line) => ({ line: line.seq, name: names.get(line.styleId) ?? line.styleCode }))
  return [
    ...(no ? [designNotAgreed(no, named(refused))] : []),
    ...(unprinted ? [drawingNotPrinted(named(without))] : []),
    ...(old.length > 0 ? [pageBefore(old.map((line) => ({ ...named([line])[0]!, than: standOf(line)!.than ?? 'YES' })))] : []),
    ...(!unprinted && without.length > 0 ? [noPage(named(without))] : []),
  ]
}

/** What is asked about the drawing and its pages, in one word: a tick is about the products a person read, and about no other. */
const ABOUT_THE_DRAWING: ReadonlySet<string> = new Set(['PAGE_BEFORE', 'NO_PAGE', 'DRAWING_NOT_PRINTED', 'DESIGN_NO'])
export const isAboutDrawing = (code: string): boolean => ABOUT_THE_DRAWING.has(code)
export const drawingSeen = (problems: readonly ExtraProblem[]): string => digestOf(problems.flatMap((problem) => (isAboutDrawing(problem.code) ? [[problem.code, problem.words]] : [])))

const NO_DRAWING = { en: 'This order has no approved drawing that needs a print: its products have their own pages, or the customer has not said yes yet.', it: 'Questo ordine non ha un disegno approvato da stampare: i suoi prodotti hanno le loro pagine, o il cliente non ha ancora detto sì.' }

const MOVED = { en: 'Another drawing was approved since this window opened. Look at it, then print again.', it: 'Nel frattempo è stato approvato un altro disegno. Guardalo, poi stampa di nuovo.' }

/** `fileIds`: the files the person's window shows; what is kept in the history is what comes out of the printer. */
export async function printDrawing(caller: CommandCaller, orderId: string, fileIds?: readonly string[], idempotencyKey?: string): Promise<OrderDrawing> {
  const { order } = await printOrder(caller, orderId)
  await lookAtDesigns(caller, [order.id])
  const { result } = await command(caller, { name: ACTION, idempotencyKey, input: { orderId, fileIds: fileIds ?? null } }, async (tools) => {
    const drawing = await drawingOf(tools.tx, order.id, await goodsLinesOf(tools.tx, order.id))
    if (!drawing) throw new DomainError('conflict', NO_DRAWING.en, [{ path: 'refusal/NO_DRAWING', message: NO_DRAWING.en, words: NO_DRAWING }], { en: NO_DRAWING.en, it: NO_DRAWING.it })
    const now = drawing.files.map((file) => file.fileId)
    if (fileIds && !(fileIds.length === now.length && now.every((id) => fileIds.includes(id)))) throw new DomainError('conflict', MOVED.en, [{ path: 'refusal/DRAWING_MOVED', message: MOVED.en, words: MOVED }], { en: MOVED.en, it: MOVED.it })
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { fileIds: now, names: drawing.files.map((file) => file.name), printedBefore: drawing.printedAt } })
    return { ...drawing, printedAt: toUtcIso(tools.now) }
  })
  return result
}
