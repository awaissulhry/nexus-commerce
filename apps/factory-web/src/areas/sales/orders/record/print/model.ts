import { saysMeasured } from '@nexus/factory-domain/sales/other-products/planned-sizes'
import { AGAIN_REASONS, type AgainBody, type AgainReason, type PrintPreview, type PrintProblem, type SheetCard } from './api'
import { regionOf, usualPlaceOf, clampPlace, type PageMm, type Place, type Region } from './place/model'
import { sized } from '../../../../../lib/size'

/**
 * owb-ss4 (design plan word table "Print and start the work…", § 1 row 1, § 4.1, § 5f, § 5zj B; core.js `printCards`, reprint.js
 * `reprintModal`; settles L1, L6, L7) — the two print windows, pure.
 *
 * Print and start the work: what prints (the design pages of each piece, and one basket card for each basket — or, where the site's
 * switch is off, "Basket cards print at cutting on this site"), the work orders it makes and starts, the problems in words grouped
 * **Must be fixed first** (structure, law, money, holds) · **Warnings** (material, a credit warning, owr-print-override / owr-ov-b1: the
 * release's stops this person may pass — a made-to-measure piece without its measurements, a cell the BOM does not cover, a size out of
 * the range, a cell outside the released scope), the reason field only when a warning asks for it (one field, its label naming which), "0 of 3 placed — the code goes to the usual place" (never a stop). The act waits, with words, while the
 * preview refuses.
 *
 * Print again: nothing starts, the SAME codes; tick pages of each piece and basket cards (from the order: all ticked; a card of a shipped
 * basket is not offered), the reason in one tap (Lost · Damaged · A small change · One more copy), words required for "A small change"
 * (≤ 140). The words are `print-start`.
 */

/** The catalogues the print windows speak: their own, the Warehouse's read and refusal words, the order page's (the section kit). */
export const PRINT_NS = ['print-start', 'shipments', 'orders'] as const

/** Print and start the work, Print again: production.print.start (Sales; the Owner; the production manager and the planner since b6). */
export const mayPrintOf = (permissions: readonly string[]): boolean => permissions.includes('production.print.start')

export interface Said {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

export type StartState = 'ready' | 'refused' | 'warn' | 'printed' | 'notConfirmed'

/** Where the preview stands: printed already · not confirmed · refused (a problem must be fixed) · warnings only · ready. */
export function startStateOf(preview: Pick<PrintPreview, 'state' | 'refused' | 'problems'>): StartState {
  if (preview.state === 'PRINTED') return 'printed'
  if (preview.state === 'NOT_CONFIRMED') return 'notConfirmed'
  if (preview.refused) return 'refused'
  if (preview.problems.some((problem) => problem.class === 'WARN')) return 'warn'
  return 'ready'
}

/**
 * owr-gh-s2-print-words (glitch hunt T8): the print's problem codes this app says in its own words (print-start `start.problem.<CODE>`;
 * factory-domain production/print-start/checks CHECK_CLASS). The API's words are English: a code not named here (a product's own
 * "Release as is" stop) keeps them.
 *
 * vid PR-17 (found while scripting OFF-10, 2026-12-20): WORK_ORDERS said "a making site or a number series is missing" for EVERY refusal
 * of the print's work orders — SEED-SO-0107's was "Size 52 is not in the style's size range.". Now each cause has its code (MAKING_SITE,
 * WORK_ORDER_SERIES, SAME_SIZE_TWICE) and WORK_ORDERS says the refusal's own words (`cause`); a size out of the style's range is the
 * release's warning SIZE_RANGE, said with its line, size and range.
 */
export const PROBLEM_WORD_CODES = [
  'REVISION',
  'LABEL_TEMPLATE',
  'LABEL_NUMBER',
  'LABEL_ROOM',
  'WORK_CENTRES',
  'BOM',
  'CELLS',
  'BATCH_NUMBER',
  'CERTIFICATE',
  'COMPLIANCE_GATE',
  'CREDIT_HOLD',
  'HOLDS',
  'MATERIAL',
  'CREDIT_WARN',
  'WORK_ORDERS',
  'BASKETS',
  'PRODUCT_RELEASE',
  'SIZES_TO_FOLLOW',
  'BOM_GAP',
  'SIZE_RANGE',
  'RELEASE_SCOPE',
  'MEASUREMENTS',
  'NO_LABEL',
  'REVISION_DRAFT',
  'LABEL_RETIRED',
  'NO_WORK_CENTRE',
  'MAKING_SITE', // vid PR-17
  'WORK_ORDER_SERIES',
  'SAME_SIZE_TWICE',
  'MAKING_SITE_INACTIVE', // FR-2 (R2 #16): the two rare causes, each in its own words (were WORK_ORDERS with the API's English)
  'REVISION_OBSOLETE',
  // What the floor cannot do of a line's own way.
  'WAY_NO_PLACE',
  'WAY_TWICE',
  'WAY_LAST_STAYS',
  'WAY_AT_CUTTING',
  // The second person's yes to a price that came after the Confirm.
  'PRICE_YES_WAITS',
  'PRICE_YES_NO',
  // What a product lacks to be released.
  'NO_LINES',
  'NO_STEPS',
  'QUANTITY_NOT_POSITIVE',
  'SIZE_QUANTITY_MISSING',
  'SIZE_QUANTITIES_ALL_ZERO',
  'WASTAGE_OUT_OF_RANGE',
  'COLOUR_MISSING',
  'MATERIAL_ARCHIVED',
  'COLOUR_ARCHIVED',
  'MINUTES_NOT_POSITIVE',
  'NO_LEATHER',
  'NO_CE_CLASS',
  'PROTECTION_NOT_SAID',
  'CHANGE_ORDER_NOT_APPROVED',
  'CHANGE_ORDER_NOT_EFFECTIVE',
  // Said by the server in both languages (`said`); these stand in when it does not.
  'SEVERAL_TO_MEASURE',
  'SEVERAL_SHEETS',
  'CERTIFICATE_LATER',
  'SHEET_KEPT_BACK',
  'CUSTOMER_ASKS',
  'OLD_VERSION',
  'DESIGN_NO',
  'DRAWING_NOT_PRINTED',
  'PAGE_BEFORE',
  'NO_PAGE',
  'DESIGN_WAITS',
  'DESIGN_BEFORE',
  'LEATHER_NOT_FOLLOWED',
  'MADE_FOR',
  'REST_WITHOUT_YES',
  'FIRST_YES_WAITS',
  'NO_START_SIZE',
  'MEASURES_NOT_COMPARED',
  'NO_MEASURE_COMPARED',
  'CERTIFICATE_CHECK',
] as const

const worded: ReadonlySet<string> = new Set(PROBLEM_WORD_CODES)

/** What a code's words need from the API's `params` (absent: the words need none). vid PR-17: names as well as numbers. */
const NEEDS: Readonly<Record<string, readonly string[]>> = {
  SIZES_TO_FOLLOW: ['line', 'count'],
  NO_START_SIZE: ['line', 'size'],
  MEASURES_NOT_COMPARED: ['line'],
  NO_MEASURE_COMPARED: ['line'],
  FIRST_YES_WAITS: ['line', 'count'],
  BASKETS: ['count', 'max'],
  MAKING_SITE: ['style'],
  SAME_SIZE_TWICE: ['style', 'lines', 'size'],
  WORK_ORDERS: ['style', 'cause'],
  MAKING_SITE_INACTIVE: ['style'], // FR-2
  REVISION_OBSOLETE: ['style', 'revision'],
  WAY_NO_PLACE: ['line', 'department'],
  WAY_TWICE: ['line', 'department'],
  WAY_LAST_STAYS: ['line', 'department'],
  WAY_AT_CUTTING: ['lines'],
  NO_LABEL: ['style'],
  LABEL_NUMBER: ['style'],
  LABEL_ROOM: ['style'],
}

/** A piece made to measure: its size is no size of the product, so what is asked is whether its measures are there. */
export const isMeasured = (problem: { readonly code: string; readonly params?: Readonly<Record<string, string | number>> | undefined }): boolean => problem.code === 'SIZE_RANGE' && saysMeasured(String(problem.params?.size ?? ''))

/** The words the server has in both languages, with the person the line is for before them; null: it has none. */
export const saidOf = (problem: Pick<PrintProblem, 'said' | 'who'>, locale: string): string | null => (problem.said ? `${problem.who ? `${problem.who} · ` : ''}${problem.said[locale === 'it' ? 'it' : 'en']}` : null)

/** A problem in this app's words (its code's key and numbers), or null: the API's words say it. */
export function problemPhraseOf(problem: Pick<PrintProblem, 'code' | 'params'>): { readonly key: string; readonly params: Readonly<Record<string, string | number>> } | null {
  if (!worded.has(problem.code)) return null
  const params = problem.params ?? {}
  // A number or name the words need and the API did not send: its words say it.
  if ((NEEDS[problem.code] ?? []).some((name) => params[name] === undefined)) return null
  if (problem.code === 'CERTIFICATE' && params.noSizes === 1) return { key: 'start.problem.CERTIFICATE_NO_SIZES', params }
  if (isMeasured(problem) && params.line !== undefined) return { key: 'start.problem.SIZE_MEASURED', params }
  // vid PR-17: a size out of the range with its line, size and range — those words; none sent: the warning's general words.
  if (problem.code === 'SIZE_RANGE' && params.line !== undefined && params.size !== undefined && params.range !== undefined) {
    return { key: params.range === '' ? 'start.problem.SIZE_RANGE_NONE' : 'start.problem.SIZE_RANGE_LINE', params: { ...params, range: sized(String(params.range)) } }
  }
  return { key: `start.problem.${problem.code}`, params }
}

/** The product a problem's label is made for ("Make the standard label" beside it); null: another problem. */
export const labelStyleOf = (problem: Pick<PrintProblem, 'code' | 'params'>): string | null => {
  const styleId = problem.code === 'NO_LABEL' || problem.code === 'LABEL_NUMBER' ? problem.params?.styleId : undefined
  return typeof styleId === 'string' ? styleId : null
}

/** The product nobody spoke about yet: "does it protect the rider?" is answered beside the problem; null: another problem. */
export const protectionStyleOf = (problem: Pick<PrintProblem, 'code' | 'product'>): string | null => (problem.code === 'PROTECTION_NOT_SAID' ? (problem.product?.id ?? null) : null)

/** What a problem's row says, as one key: rows that say the same are one row (one cell after another of one check). */
const rowKeyOf = (problem: PrintProblem): string => {
  const phrase = problemPhraseOf(problem)
  return JSON.stringify([problem.class === 'WARN', problem.workOrderNumber, problem.product?.code ?? null, phrase ? [phrase.key, phrase.params] : problem.words])
}

/**
 * The problems in two groups: what must be fixed first (it holds the act) and the warnings (it goes on). owr-gh-s2-print-words (T8):
 * the rows say each problem by its code, so the problems of one check of one work order (one per cell) say the same: one row.
 */
export function problemGroupsOf(problems: readonly PrintProblem[]): { readonly mustFix: readonly PrintProblem[]; readonly warnings: readonly PrintProblem[] } {
  const seen = new Set<string>()
  const rows = problems.filter((problem) => {
    const key = rowKeyOf(problem)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { mustFix: rows.filter((problem) => problem.class !== 'WARN'), warnings: rows.filter((problem) => problem.class === 'WARN') }
}

/**
 * The same thing of several products (or work orders) is one row that names them all; what has its own line or size stays its own row, and so does
 * a sentence of the server that names its product: each has its own answer. The number of the rows is the number the window and its button say.
 */
export function sameThingOnce(problems: readonly PrintProblem[]): { readonly problem: PrintProblem; readonly about: readonly string[] }[] {
  const rows = new Map<string, { problem: PrintProblem; about: string[] }>()
  for (const problem of problems) {
    const key = JSON.stringify([problem.code, problem.said?.en ?? null, problem.params ?? (problemPhraseOf(problem) ? null : problem.words)])
    const row = rows.get(key) ?? { problem, about: [] }
    const name = problem.product?.name ?? problem.product?.code ?? problem.workOrderNumber
    if (name && !row.about.includes(name)) row.about.push(name)
    rows.set(key, row)
  }
  return [...rows.values()]
}

// ---- owb-ss-lm2a (look match; prototype office.js modal 'cards'): the pieces, their pages, what prints in one sentence ------------

export type StartPageKind = 'DESIGN' | 'MEASUREMENTS'

/** A page that prints with the first print: the line's design page, then its measurement page (as the print sheet orders them). */
export interface StartPage {
  /** `<salesOrderLineId>:<kind>` */
  readonly key: string
  readonly salesOrderLineId: string
  readonly kind: StartPageKind
  readonly fileId: string
  readonly contentType: string | null
}

/**
 * A piece (an order line) with its pages. owr-s3-fin2 (audit row 53; office.js:163-164): a line with no page that prints is shown too —
 * "code on the basket card only" — and the note says it (before, it was left out of the window).
 */
export interface StartPiece {
  readonly salesOrderLineId: string
  readonly label: string
  readonly pages: readonly StartPage[]
  /**
   * owr-s3-25 (25A; prototype ui.js:220 qrLayer): the number written under its pages' code — the server's `codeNumber`: the line's work
   * order number when it is made, else the design's form (the order's number and the line's place), which the print replaces. Empty: none said.
   */
  readonly codeNumber: string
  /** owr-s3-25 (26A; prototype office.js:163 itemPic, ui.js:289 basketPic): its garment picture; null: none (its design page stands in). */
  readonly picture: { readonly fileId: string; readonly contentType: string } | null
  /** What its product is called, with the line's number: two lines of one product are told apart by it, and by whose they are. */
  readonly name: string
  readonly seq: number
  readonly who: string | null
  /** Its page against the approved drawing; null: no page. */
  readonly at: 'NOW' | 'KEPT' | 'BEFORE' | 'OWN' | 'OWN_BEFORE' | 'WHICH' | null
}

export function startPiecesOf(pages: PrintPreview['pages']): StartPiece[] {
  return pages.flatMap((piece) => {
    const list: StartPage[] = []
    if (piece.fileId) list.push({ key: `${piece.salesOrderLineId}:DESIGN`, salesOrderLineId: piece.salesOrderLineId, kind: 'DESIGN', fileId: piece.fileId, contentType: piece.contentType })
    if (piece.measurement) list.push({ key: `${piece.salesOrderLineId}:MEASUREMENTS`, salesOrderLineId: piece.salesOrderLineId, kind: 'MEASUREMENTS', fileId: piece.measurement.fileId, contentType: piece.measurement.contentType })
    return [{ salesOrderLineId: piece.salesOrderLineId, label: piece.label, pages: list, codeNumber: piece.codeNumber ?? '', picture: piece.picture ?? null, name: piece.name ?? piece.label, seq: piece.seq ?? 0, who: piece.who ?? null, at: piece.at ?? null }]
  })
}

/**
 * "5 pages on 5 sheets and 13 basket cards print": every page of every piece, each on its own sheet (the print sheet puts one page on
 * one A4); the cards — null where the site prints them at cutting.
 */
export function printSumOf(preview: Pick<PrintPreview, 'pages' | 'baskets' | 'basketsAtPrint'>): { readonly pages: number; readonly sheets: number; readonly cards: number | null } {
  const pages = startPiecesOf(preview.pages).reduce((sum, piece) => sum + piece.pages.length, 0)
  return { pages, sheets: pages, cards: preview.basketsAtPrint ? preview.baskets.count : null }
}

/** An A4 upright: a page not drawn yet is measured as one. */
/** Who gets the work this print starts: the order's teams by name, the one in charge said when there are more; none: each team can take it. */
export function teamsSaid(teams: readonly { readonly name: string; readonly inCharge: boolean }[], t: (key: string, params?: Record<string, string | number>) => string): string {
  if (teams.length === 0) return t('start.teams.none')
  return t('start.teams.to', { names: teams.map((team) => (team.inCharge && teams.length > 1 ? t('start.teams.inCharge', { name: team.name }) : team.name)).join(', ') })
}

export const A4_UPRIGHT: PageMm = Object.freeze({ widthMm: 210, heightMm: 297 })

/**
 * A page's code in words — "code top right · 20 mm · by Dina": its saved place (kept on the page), else the usual place (top right,
 * 20 mm); who placed it (a saved place only).
 */
export function codeWordsOf(saved: (Place & { readonly placedBy?: { readonly name: string } }) | null, page: PageMm, /* owr-s3-6: a measurement page's usual place is bottom right */ kind: StartPageKind = 'DESIGN'): { readonly region: Region; readonly mm: number; readonly by: string | null; readonly place: Place } {
  const place = saved ? clampPlace(saved, page) : usualPlaceOf(page, kind)
  return { region: regionOf(place, page), mm: Math.round(place.sizeMm), by: saved?.placedBy?.name ?? null, place }
}

// ---- Print again ---------------------------------------------------------------------------------------------------------------

/**
 * owr-s3-fin2 (finish audit row 49; prototype app.js:165 reprint): what the office is told once the print again is made — "Printed again:
 * N pages and N basket cards. The scan codes are the same." then the baskets that now say "The design changed", then "The worker who
 * lost the page is told." when a call was solved.
 */
export function againDoneOf(answer: { readonly pages: number; readonly cards: number; readonly changedBaskets: number; readonly solvedCalls: number }, t: (key: string, params?: Record<string, string | number>) => string): string {
  return [
    t('again.done', { pages: t('start.sum.pages', { count: answer.pages }), cards: t('start.sum.cards', { count: answer.cards }) }),
    answer.changedBaskets > 0 ? t('again.doneTold', { count: answer.changedBaskets }) : null,
    answer.solvedCalls > 0 ? t('again.doneSolved') : null,
  ]
    .filter(Boolean)
    .join(' ')
}

/** The longest words of "A small change" (the floor reads them on the basket). */
export const NOTE_MAX = 140

/** A page of a piece: `<salesOrderLineId>:<page>`. */
export const pageKey = (salesOrderLineId: string, page: number): string => `${salesOrderLineId}:${page}`

export interface AgainPage {
  readonly key: string
  readonly salesOrderLineId: string
  readonly label: string
  readonly page: number
  /** owr-s3-6 (COVERAGE O3; prototype reprint.js): a design page, or the line's measurement page (page 1 of its newest sheet). */
  readonly kind: StartPageKind
  /** owb-ss-lm2b: the design file (the window draws the page small) and its type. */
  readonly fileId: string
  readonly contentType: string | null
  /** owr-s3-25 (25A): the number under its code (after the print: its work order's); empty: none said. */
  readonly codeNumber: string
}

/** A piece's page as Print again reads it (the preview's page, its owb-ss-lm2a fields aside). */
type AgainPiece = Pick<PrintPreview['pages'][number], 'salesOrderLineId' | 'label' | 'fileId' | 'pageCount'> & { readonly contentType?: string | null; readonly measurement?: PrintPreview['pages'][number]['measurement']; readonly codeNumber?: string }

/** owr-s3-6: a measurement page's own key (the same line's design page 1 is `line:1`). */
export const measurementKey = (salesOrderLineId: string): string => `${salesOrderLineId}:MEASUREMENTS`

/**
 * The pages of each piece that can print again: its design pages (a piece with no mockup file has none), then — owr-s3-6 (COVERAGE O3;
 * prototype reprint.js tiles `pagesOf`): its measurement page, for a reader of measurements (the preview sends it to them only).
 */
export function againPagesOf(pages: readonly AgainPiece[]): AgainPage[] {
  return pages.flatMap((piece) => {
    const design: AgainPage[] = piece.fileId
      ? Array.from({ length: Math.max(1, piece.pageCount ?? 1) }, (_, index) => ({ key: pageKey(piece.salesOrderLineId, index + 1), salesOrderLineId: piece.salesOrderLineId, label: piece.label, page: index + 1, kind: 'DESIGN' as const, fileId: piece.fileId!, contentType: piece.contentType ?? null, codeNumber: piece.codeNumber ?? '' }))
      : []
    const measurement: AgainPage[] = piece.measurement ? [{ key: measurementKey(piece.salesOrderLineId), salesOrderLineId: piece.salesOrderLineId, label: piece.label, page: 1, kind: 'MEASUREMENTS', fileId: piece.measurement.fileId, contentType: piece.measurement.contentType, codeNumber: piece.codeNumber ?? '' }] : []
    return [...design, ...measurement]
  })
}

/** The key of the page a door asks for (a design page by its number; the measurement page: its own). */
export const askedKeyOf = (only: { readonly salesOrderLineId: string; readonly page: number; readonly kind?: StartPageKind }): string => (only.kind === 'MEASUREMENTS' ? measurementKey(only.salesOrderLineId) : pageKey(only.salesOrderLineId, only.page))

/** The basket cards offered: every card of the order but a shipped basket's (L7: a card of a shipped basket never prints again). */
export const againCardsOf = (cards: readonly SheetCard[]): SheetCard[] => cards.filter((card) => card.shipped !== true)

export interface AgainForm {
  readonly pages: ReadonlySet<string>
  readonly cards: ReadonlySet<string>
  readonly reason: AgainReason | null
  readonly note: string
}

/**
 * What is ticked when the window opens from the order: every page and every card offered; no reason yet — owb-ss-lm2b: "Lost" when
 * the floor said a page of a basket is lost (the window knows why it was opened: walk 118).
 */
export function againFormOf(pages: readonly AgainPage[], cards: readonly SheetCard[]): AgainForm {
  return { pages: new Set(pages.map((page) => page.key)), cards: new Set(cards.map((card) => card.bundleId)), reason: cards.some((card) => card.pageLost === true) ? 'LOST' : null, note: '' }
}

/** owb-ss-lm2b: the pieces of Print again — their pages (in the window's order) and how many of their baskets are on the floor. */
export function againPiecesOf<P extends AgainPage>(pages: readonly P[], cards: readonly SheetCard[]): { readonly salesOrderLineId: string; readonly label: string; readonly pages: readonly P[]; readonly baskets: number }[] {
  const out: { salesOrderLineId: string; label: string; pages: P[]; baskets: number }[] = []
  for (const page of pages) {
    const piece = out.find((entry) => entry.salesOrderLineId === page.salesOrderLineId)
    if (piece) piece.pages.push(page)
    else out.push({ salesOrderLineId: page.salesOrderLineId, label: page.label, pages: [page], baskets: cards.filter((card) => card.salesOrderLineId === page.salesOrderLineId).length })
  }
  return out
}

/**
 * owb-ss4b: the pages offered, with the page "Place the scan code" asks for added when the preview did not count it (the server sends no
 * page count: page 1 of each piece is offered; a placed page 2 of the same file joins after its piece's pages).
 */
export function againPagesWith(pages: readonly AgainPage[], pieces: readonly AgainPiece[], only: { readonly salesOrderLineId: string; readonly page: number; readonly kind?: StartPageKind } | null): AgainPage[] {
  // a measurement page is offered by againPagesOf when the preview sends it; only a design page the preview did not count is added here
  if (!only || only.kind === 'MEASUREMENTS' || pages.some((page) => page.key === askedKeyOf(only))) return [...pages]
  const piece = pieces.find((entry) => entry.salesOrderLineId === only.salesOrderLineId && entry.fileId)
  if (!piece || only.page < 1) return [...pages]
  const added: AgainPage = { key: pageKey(only.salesOrderLineId, only.page), salesOrderLineId: only.salesOrderLineId, label: piece.label, page: only.page, kind: 'DESIGN', fileId: piece.fileId!, contentType: piece.contentType ?? null, codeNumber: piece.codeNumber ?? '' }
  const last = pages.map((page) => page.salesOrderLineId).lastIndexOf(only.salesOrderLineId)
  return last < 0 ? [...pages, added] : [...pages.slice(0, last + 1), added, ...pages.slice(last + 1)]
}

/**
 * owb-ss4b: from "Place the scan code" → "Print this page again…": only that page is ticked, no card (design plan § 5zj B "From
 * 'Place the scan code': only that page"). A page the window does not offer: nothing ticked.
 */
export function againFormOnlyOf(pages: readonly AgainPage[], only: { readonly salesOrderLineId: string; readonly page: number; readonly kind?: StartPageKind }): AgainForm {
  const key = askedKeyOf(only)
  return { pages: new Set(pages.some((page) => page.key === key) ? [key] : []), cards: new Set(), reason: null, note: '' }
}

/** A tick on one page or one card. */
export function toggledIn(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

/** Why "Print again" waits (null: it may go): the right, a tick, the reason, the words of a small change. */
export function againHeldOf(input: { readonly may: boolean; readonly form: AgainForm; readonly busy: boolean }): Said | null {
  if (!input.may) return { key: 'held.noRight' }
  const { form } = input
  if (form.pages.size + form.cards.size === 0) return { key: 'again.held.tick' }
  if (!form.reason) return { key: 'again.held.why' }
  if (form.reason === 'SMALL_CHANGE') {
    const words = form.note.trim()
    if (words.length === 0) return { key: 'again.held.note' }
    if (words.length > NOTE_MAX) return { key: 'again.held.noteLong', params: { max: NOTE_MAX } }
  }
  if (input.busy) return { key: 'held.busy' }
  return null
}

/** The body: the reason, the words (only on a small change), the ticked pages and cards in the window's order. */
export function againBodyOf(form: AgainForm, pages: readonly AgainPage[], cards: readonly SheetCard[]): AgainBody | null {
  if (!form.reason) return null
  return {
    reason: form.reason,
    ...(form.reason === 'SMALL_CHANGE' ? { note: form.note.trim().slice(0, NOTE_MAX) } : {}),
    pages: pages.filter((page) => form.pages.has(page.key)).map((page) => ({ salesOrderLineId: page.salesOrderLineId, page: page.page, ...(page.kind === 'MEASUREMENTS' ? { kind: 'MEASUREMENTS' as const } : {}) })),
    cards: cards.filter((card) => form.cards.has(card.bundleId)).map((card) => ({ bundleId: card.bundleId })),
  }
}

/** The reasons in the window's order, each with its word key. */
export const AGAIN_REASON_KEYS: readonly { readonly reason: AgainReason; readonly key: string }[] = AGAIN_REASONS.map((reason) => ({ reason, key: `again.reason.${reason}` }))

// ---- owr-s2-30 (M-118; prototype reprint.js rpMay, app.js:229 rpNoWord "You print again after the work started") ----------------------
/**
 * The order statuses where Print again… is offered once the order was printed (the design's `production` and `ready` lives).
 * owr-s2-reprint (the lead's door fault 2026-12-02, SO-2026-0004; the Owner's end list 22, M-118): + CONFIRMED — a printed order stays
 * CONFIRMED until the floor starts, and the design prints again "after the work started" because ITS Print and start starts the work in
 * the same press (prototype reprint.js:15 rpMay, app.js:229 rpNoWord): here the first print is that moment, whatever the floor did.
 */
export const PRINT_AGAIN_STATUSES = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const
/**
 * Whether the order page draws "Print again…": for who prints (production.print.start), on an order not shipped in full, closed or
 * cancelled, and only once the order WAS printed (printedOnceOf) — the server refuses Print again before the first print
 * (production/prints/again.ts NOT_PRINTED).
 */
export function printAgainShownOf(order: { readonly status: string; readonly printedAt?: string | null }, printStart: boolean): boolean {
  return printStart && (PRINT_AGAIN_STATUSES as readonly string[]).includes(order.status) && printedOnceOf(order)
}

/**
 * owr-s2-30 → owr-s2-39a → owr-s2-reprint — ONE fact: the order was printed once, i.e. its FIRST print exists (the order read's
 * `chain.printedAt`, the same row the print window's PRINTED and Print again's NOT_PRINTED read; the order stays CONFIRMED until the floor
 * starts). Work orders are NO proof: the planner's Make work orders makes them before any print (owr-s2-39a read them, and then hid
 * "Print and start the work…", the only door to the first print). Print again… needs it (above); the band's main act "Print and start
 * the work…" is offered only while it is NOT so (record/band/model.ts orderActOf); the Printed step chip reads it. Never a second rule.
 */
export const printedOnceOf = (order: { readonly printedAt?: string | null }): boolean => !!order.printedAt
