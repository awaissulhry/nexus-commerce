import { workOrderIs } from '../work-orders/status-words'
import { inWords, type Issue } from '../../core/errors'

/**
 * The prints of an order (owb- order workflow, S3 ss2 steps 2.2 + 2.3; settles L7, L8; design plan § 5zj B, prototype reprint.js).
 * "Print and start the work" is the FIRST print; "Print again" prints the SAME codes again (one OrderPrint AGAIN row: never a new
 * code, never a BundleReprint) with its reason — Lost, Damaged, A small change (words, at most 140), One more copy — for the pages
 * and basket cards ticked; a card of a basket whose work order was shipped or closed never prints again. Pure: apps/factory-api
 * modules/production/{print-start,prints} read the facts and write the rows.
 *
 * The print number of a page or a card ("Print N · date" from 2): the FIRST print prints every page and every basket made at it
 * (its row's `cards` stay empty: the baskets are made after the row, in the same command), so it is 1 + the AGAIN rows naming it.
 */

export const PRINT_AGAIN_REASONS = ['LOST', 'DAMAGED', 'SMALL_CHANGE', 'ONE_MORE_COPY'] as const
export type PrintAgainReason = (typeof PRINT_AGAIN_REASONS)[number]

/** The most a small change's words say (the floor reads them on a phone). */
export const SMALL_CHANGE_NOTE_MAX = 140

/** The work order states whose basket cards never print again (the work order is over); a basket whose garments left neither. */
export const NO_CARD_AGAIN_STATUSES: readonly string[] = Object.freeze(['CLOSED', 'CANCELLED'])

/**
 * owr-s3-6 (COVERAGE O3; prototype reprint.js "Print again offers measurement pages"): a page of the print is a line's DESIGN page or
 * its MEASUREMENTS page (its newest measurement sheet, page 1; body data: only for a reader of measurements). A stored page without a
 * kind (every print before owr-s3-6) is a design page.
 */
export const PRINT_PAGE_KINDS = ['DESIGN', 'MEASUREMENTS'] as const
export type PrintPageKind = (typeof PRINT_PAGE_KINDS)[number]

export interface PrintPageRef {
  readonly salesOrderLineId: string
  readonly page: number
  /** Left out: DESIGN. */
  readonly kind?: PrintPageKind | undefined
}

/** A page's kind (none stored: DESIGN). */
export const pageKindOf = (page: Pick<PrintPageRef, 'kind'>): PrintPageKind => (page.kind === 'MEASUREMENTS' ? 'MEASUREMENTS' : 'DESIGN')

export interface PrintAgainAsk {
  readonly reason: PrintAgainReason
  readonly note?: string | null | undefined
  readonly pages: readonly PrintPageRef[]
  readonly cards: readonly { readonly bundleId: string }[]
}

/** What "Print again" reads of the order: its lines (for the pages) and its baskets (for the cards). */
export interface PrintAgainFacts {
  readonly lineIds: ReadonlySet<string>
  /** owr-s3-6: the lines with a measurement page THIS reader may print (a measurement sheet, and the right to read measurements). */
  readonly measurementLineIds?: ReadonlySet<string> | undefined
  /** The order's baskets: their work order's status, their own status (ACTIVE or VOID), whether their cell's garments all left. */
  readonly baskets: ReadonlyMap<string, { readonly workOrderStatus: string; readonly status: string; readonly code: string; readonly shipped: boolean }>
}

/** Why the print again is refused, field by field (empty: it may print). */
export function printAgainProblems(ask: PrintAgainAsk, facts: PrintAgainFacts): Issue[] {
  const problems: Issue[] = []
  const note = ask.note?.trim() ?? ''
  if (ask.reason === 'SMALL_CHANGE' && note === '') problems.push({ path: 'body/note', ...inWords('Say in words what changed: the floor reads it with the design.', 'Scrivi che cosa è cambiato: il reparto lo legge insieme al disegno.') })
  if (note.length > SMALL_CHANGE_NOTE_MAX) problems.push({ path: 'body/note', ...inWords(`At most ${SMALL_CHANGE_NOTE_MAX} characters.`, `Al massimo ${SMALL_CHANGE_NOTE_MAX} caratteri.`) })
  if (ask.pages.length === 0 && ask.cards.length === 0) problems.push({ path: 'body/pages', ...inWords('Tick at least one page or one basket card to print again.', 'Spunta almeno una pagina o un cartellino da ristampare.') })
  const seenPages = new Set<string>()
  ask.pages.forEach((page, index) => {
    const at = `body/pages/${index}`
    if (!facts.lineIds.has(page.salesOrderLineId)) problems.push({ path: `${at}/salesOrderLineId`, ...inWords('Not a line of this order.', 'Non è una riga di questo ordine.') })
    if (!Number.isSafeInteger(page.page) || page.page < 1) problems.push({ path: `${at}/page`, ...inWords('A page is a number from 1.', 'Una pagina è un numero da 1.') })
    // owr-s3-6: a measurement page — page 1 of the line's measurement sheet, for a reader of measurements only.
    if (pageKindOf(page) === 'MEASUREMENTS') {
      if (!(facts.measurementLineIds?.has(page.salesOrderLineId) ?? false)) problems.push({ path: `${at}/kind`, ...inWords('This line has no measurement page you may print.', 'Questa riga non ha una pagina delle misure che puoi stampare.') })
      else if (page.page !== 1) problems.push({ path: `${at}/page`, ...inWords('A measurement page prints its first page.', 'Di una pagina delle misure si stampa la prima pagina.') })
    }
    const key = `${page.salesOrderLineId}|${page.page}|${pageKindOf(page)}`
    if (seenPages.has(key)) problems.push({ path: at, ...inWords('This page is ticked twice.', 'Questa pagina è spuntata due volte.') })
    seenPages.add(key)
  })
  const seenCards = new Set<string>()
  ask.cards.forEach((card, index) => {
    const at = `body/cards/${index}/bundleId`
    const basket = facts.baskets.get(card.bundleId)
    if (!basket) problems.push({ path: at, ...inWords('Not a basket of this order.', 'Non è un cesto di questo ordine.') })
    else if (basket.status !== 'ACTIVE') problems.push({ path: at, ...inWords(`Basket ${basket.code} is void: its card never prints again.`, `Il cesto ${basket.code} è annullato: il suo cartellino non si ristampa più.`) })
    else if (basket.shipped) problems.push({ path: at, ...inWords(`Basket ${basket.code} left with its goods: its card never prints again.`, `Il cesto ${basket.code} è partito con la sua merce: il suo cartellino non si ristampa più.`) })
    else if (NO_CARD_AGAIN_STATUSES.includes(basket.workOrderStatus)) problems.push({ path: at, ...inWords(`The work order of basket ${basket.code} is ${basket.workOrderStatus}: its card never prints again.`, `L’ordine di lavoro del cesto ${basket.code} è ${workOrderIs(basket.workOrderStatus)}: il suo cartellino non si ristampa più.`) })
    if (seenCards.has(card.bundleId)) problems.push({ path: at, ...inWords('This basket card is ticked twice.', 'Questo cartellino è spuntato due volte.') })
    seenCards.add(card.bundleId)
  })
  return problems
}

/** A basket card never prints again (S3 lead settle 09:13 `shipped`): its cell's garments left, or its work order is closed or cancelled. */
export const cardShipped = (workOrderStatus: string, garmentsLeft: boolean): boolean => garmentsLeft || NO_CARD_AGAIN_STATUSES.includes(workOrderStatus)

/** An OrderPrint row as the print numbers read it. */
export interface PrintRow {
  readonly kind: 'FIRST' | 'AGAIN'
  readonly pages: readonly PrintPageRef[]
  readonly cards: readonly { readonly bundleId: string }[]
}

/** Whether a print kept what each page of it was (its design, its sheet of measures); one with a page from before the kinds says nothing of it. No page: it had none. */
export const keepsKinds = (print: { readonly pages: readonly { readonly kind?: PrintPageRef['kind'] }[] }): boolean => print.pages.every((page) => page.kind !== undefined)

/**
 * The print number of a page: 1 (the FIRST print) + the AGAIN rows naming it, of the same kind (pass the rows up to the print shown). A sheet of
 * measures that no first print had (who pressed may not read it) has its first print with "Print again".
 */
export function pagePrintNo(rows: readonly PrintRow[], page: PrintPageRef): number {
  const kind = pageKindOf(page)
  const firsts = rows.filter((row) => row.kind === 'FIRST')
  const stayedOut = kind === 'MEASUREMENTS' && firsts.length > 0 && firsts.every(keepsKinds) && !firsts.some((row) => row.pages.some((entry) => entry.salesOrderLineId === page.salesOrderLineId && pageKindOf(entry) === kind))
  const again = rows.filter((row) => row.kind === 'AGAIN' && row.pages.some((entry) => entry.salesOrderLineId === page.salesOrderLineId && entry.page === page.page && pageKindOf(entry) === kind)).length
  return stayedOut ? Math.max(1, again) : 1 + again
}

/** The print number of a basket card: 1 (made and printed at the FIRST print) + the AGAIN rows naming it. */
export function cardPrintNo(rows: readonly PrintRow[], bundleId: string): number {
  return 1 + rows.filter((row) => row.kind === 'AGAIN' && row.cards.some((entry) => entry.bundleId === bundleId)).length
}

/** The words of the floor note a small change writes on each work order of the pieces ticked (settle L7). */
export const smallChangeNote = (note: string): string => `The design changed: ${note.trim()}`

/** The words a solved PAPER help call keeps (settle L7): its code and its note. */
export const PRINTED_AGAIN = Object.freeze({ resolutionCode: 'PRINTED_AGAIN', resolutionNote: 'The office printed it again' })

/**
 * The order statuses "Print and start the work" may start: CONFIRMED, IN_PRODUCTION for an order made in parts, and PARTLY_SHIPPED: its first
 * piece is with the customer already and the rest was never started. The FIRST print is asked beside it, always: an order is started once.
 */
export const PRINT_START_ORDER_STATUSES: readonly string[] = Object.freeze(['CONFIRMED', 'IN_PRODUCTION', 'PARTLY_SHIPPED'])

/** The preview's state: READY (may print), PRINTED (a FIRST print exists), NOT_CONFIRMED (the order may not start). */
export type PrintStartState = 'READY' | 'PRINTED' | 'NOT_CONFIRMED'
export function printStartState(order: { readonly status: string }, firstPrintedAt: Date | null): PrintStartState {
  if (firstPrintedAt !== null) return 'PRINTED'
  return PRINT_START_ORDER_STATUSES.includes(order.status) ? 'READY' : 'NOT_CONFIRMED'
}

/** The refusal words of a second FIRST print and of an order that may not start (409). */
/** What is left of a printed order cannot start: its pieces have no size yet. */
export const NO_SIZE_YET_WORDS = { en: 'What is left has no size yet. Write the size on its line, then start it.', it: 'Quello che resta non ha ancora la taglia. Scrivi la taglia sulla riga, poi avvialo.' } as const
export const printedAlreadyWords = (day: string): string => `Printed on ${day}: the work started then. Use Print again… to print pages or basket cards again.`
export const notConfirmedWords = (status: string): string => `The order is ${status}: the work starts once it is confirmed.`

/** The words of a basket card on a site that makes its baskets at cutting (settle L6). */
export const BASKETS_AT_CUTTING_WORDS = 'Basket cards print at cutting on this site.'
