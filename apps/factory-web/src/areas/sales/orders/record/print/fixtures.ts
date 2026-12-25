import type { Department } from '../../../../../lib/department/model'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import type { PrintPreview } from './api'
import { NO_ANSWERS, startHeldOf, type StartAnswers } from './asks'
import { startPiecesOf } from './model'
import { DEMO_DESIGN_PAGE as DESIGN, DEMO_GARMENT as GARMENT, DEMO_SIZES_PAGE as SIZES } from './demo-pages'
import { PrintStartView, type PrintStartViewModel, type StartPieceView } from './view/PrintStartView'

/**
 * owb-ss4 step 4.1, owb-ss-lm2a (look match) — the window "Print and start the work" in the design index (`/design/SCR-owb-print-start`):
 * ready (two pieces, a design page placed by a person, a measurement page, the sample card), the design still waits for the customer, a
 * material warning that asks for a reason, refused (the deposit), the switch off at this site, nothing to print, printed already, reading. The pages are
 * made-up drawings (the index reads no file). Made-up data only (example numbers, style codes, the customer CODE).
 */

const PREVIEW: PrintPreview = {
  orderId: 'so-1',
  version: 7,
  state: 'READY',
  printedAt: null,
  basketsAtPrint: true,
  workOrders: [
    { workOrderId: null, number: null, styleCode: 'DEMO-SUIT-01', pieces: 12, status: null },
    { workOrderId: 'wo-2', number: 'WO-2026-0042', styleCode: 'DEMO-GLV-02', pieces: 4, status: 'DRAFT' },
  ],
  problems: [],
  refused: false,
  needsMaterialReason: false,
  overrideCodes: [],
  baskets: { count: 13, lines: [{ salesOrderLineId: 'line-1', label: 'Race suit', baskets: 12 }, { salesOrderLineId: 'line-2', label: 'Gloves', baskets: 1 }] },
  pages: [
    // owr-s3-25 (25A, 26A): the race suit's work order is still to make (the design's form of the number); the gloves' is made (its number).
    { salesOrderLineId: 'line-1', seq: 1, label: 'Race suit', fileId: 'file-1', pageCount: null, placed: true, contentType: 'application/pdf', measurement: { fileId: 'file-1m', contentType: 'application/pdf' }, workOrderNumber: null, codeNumber: 'SO-2026-0101-1', picture: { fileId: 'pic-1', contentType: 'image/png' } },
    { salesOrderLineId: 'line-2', seq: 2, label: 'Gloves', fileId: 'file-2', pageCount: null, placed: false, contentType: 'image/png', measurement: null, workOrderNumber: 'WO-2026-0042', codeNumber: 'WO-2026-0042', picture: null },
  ],
  placed: { done: 1, of: 2 },
  floorFiles: [
    { fileId: 'file-1', name: 'race-suit.pdf', of: 'LINE', lineIds: ['line-1'], stays: null },
    { fileId: 'file-2', name: 'gloves with prices.png', of: 'LINE', lineIds: ['line-2'], stays: 'PRICES' },
  ],
  drawing: null,
  drawingPages: false,
  cameWith: { files: [], more: 0 },
  designWaits: false,
  designBefore: false,
  printedAgain: [],
  card: { customerCode: 'C-ALPHA', dueDate: '2026-12-15', floorLanguages: ['it', 'en', 'ur'] },
}
const PIECES: StartPieceView[] = startPiecesOf(PREVIEW.pages).map((piece) => ({
  ...piece,
  pictureDrawn: piece.picture ? { src: GARMENT } : null,
  pages: piece.pages.map((page) => ({
    ...page,
    drawn: page.kind === 'MEASUREMENTS' ? { src: SIZES, widthMm: 210, heightMm: 297 } : { src: DESIGN, widthMm: 297, heightMm: 210 },
    drawFailed: false,
    saved: page.fileId === 'file-1' ? { xMm: 255, yMm: 28, sizeMm: 30, placedBy: { name: 'Dina Designer' } } : null,
  })),
}))
const STEPS: Department[] = [
  { no: 1, tone: 'blue', icon: 'ruler', name: 'Pattern making', shortName: 'Pattern', nameUr: 'پیٹرن' },
  { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', nameUr: 'کٹنگ' },
  { no: 3, tone: 'pink', icon: 'layers', name: 'Patch and print', shortName: 'Patch & print', nameUr: 'پیچ ورک اور پرنٹنگ' },
  { no: 4, tone: 'cyan', icon: 'shirt', name: 'Stitching', shortName: 'Stitching', nameUr: 'سلائی' },
  { no: 5, tone: 'purple', icon: 'shield-check', name: 'Quality', shortName: 'Quality', nameUr: 'کوالٹی چیک' },
  { no: 6, tone: 'yellow', icon: 'package', name: 'Packing', shortName: 'Packing', nameUr: 'پیکنگ' },
]
const model = (preview: PrintPreview, answers: StartAnswers = NO_ANSWERS, over: Partial<PrintStartViewModel> = {}): PrintStartViewModel => ({
  open: true,
  state: 'ready',
  readProblem: null,
  orderNumber: 'SO-2026-0101',
  preview,
  answers,
  materials: null,
  prefix: '/w/DEMO',
  held: startHeldOf({ may: true, preview, answers, busy: false }),
  busy: false,
  writeProblem: null,
  pieces: PIECES,
  sampleSteps: STEPS,
  mayPlace: true,
  ...over,
})
const MATERIAL = { code: 'MATERIAL', class: 'WARN' as const, workOrderNumber: 'WO-2026-0042', words: 'Not enough leather in stock for WO-2026-0042.' }
const LATER = { code: 'SIZES_TO_FOLLOW', class: 'WARN' as const, workOrderNumber: null, words: '', params: { line: 1, count: 2 } }
const DRAFT = { code: 'REVISION_DRAFT', class: 'WARN' as const, workOrderNumber: null, product: { id: 'st-1', code: 'DEMO-SUIT-01' }, words: '' }
const GATE = { code: 'CERTIFICATE', class: 'LAW' as const, workOrderNumber: null, product: { id: 'st-1', code: 'DEMO-SUIT-01' }, words: '' }
const NOT_SAID = { code: 'PROTECTION_NOT_SAID', class: 'LAW' as const, workOrderNumber: null, product: { id: 'st-1', code: 'DEMO-TEE-01' }, words: '', said: { en: 'Nobody said yet if T-shirt Demo protects the rider.', it: 'Nessuno ha ancora detto se T-shirt Demo protegge chi lo indossa.' } }
const SHORT: NonNullable<PrintStartViewModel['materials']> = {
  orderId: 'so-1',
  planned: true,
  notCounted: [{ id: '00000000-0000-4000-8000-00000000c0de', name: 'Demo sewing thread' }],
  leathers: [],
  missing: [
    { itemId: 'i-1', itemColourId: 'c-1', name: 'Seed cowhide', colour: 'Black', uom: 'M2', needed: '9.0000', there: '5.5000', missing: '3.5000', toOrder: '0.0000', comesOn: '2026-12-28', counted: true, lines: [1, 2], waits: '0.0000', waitsIn: [] },
    { itemId: 'i-2', itemColourId: null, name: 'Seed zip', colour: null, uom: 'PCS', needed: '12.0000', there: '0.0000', missing: '12.0000', toOrder: '12.0000', comesOn: null, counted: false, lines: [1], waits: '0.0000', waitsIn: [] },
  ],
}
/** All of the leather lies here and waits for its check: Quality solves it. */
export const WAITS: NonNullable<PrintStartViewModel['materials']> = {
  ...SHORT,
  notCounted: [],
  missing: [{ ...SHORT.missing[0]!, there: '0.0000', missing: '9.0000', comesOn: null, waits: '9.0000', waitsIn: ['lot-1'] }],
}
const CREDIT = { code: 'CREDIT_HOLD', class: 'MONEY' as const, workOrderNumber: null, words: 'The customer is on credit hold.' } // owr-s2-f15dep: MONEY = the credit hold only

const DRAWING = { files: [{ fileId: '00000000-0000-4000-8000-0000000000d1', name: 'demo-suit-and-jacket-2.pdf', contentType: 'application/pdf' }], printedAt: null }
const NOT_PRINTED = { code: 'DRAWING_NOT_PRINTED', class: 'WARN' as const, workOrderNumber: null, words: 'The approved drawing is of the whole order: it does not print by itself.' }

/** Each product against the approved drawing, with what the print asks about it. */
const withPages = (at: readonly ['NOW' | 'BEFORE', 'NOW' | null]): PrintStartViewModel => {
  const ask = (code: string, en: string, it: string) => ({ code, class: 'WARN' as const, workOrderNumber: null, words: en, said: { en, it } })
  const problems = [
    ...(at[0] === 'BEFORE' ? [ask('PAGE_BEFORE', 'What prints is from before the customer’s last yes: line 1 · Race suit.', 'Quello che si stampa è di prima dell’ultimo sì del cliente: riga 1 · Race suit.')] : []),
    ...(at[1] === null ? [ask('NO_PAGE', 'No page of the approved drawing prints for line 2 · Gloves.', 'Nessuna pagina del disegno approvato si stampa per riga 2 · Gloves.')] : []),
  ]
  const preview: PrintPreview = { ...PREVIEW, drawingPages: true, problems, overrideCodes: problems.map((problem) => problem.code) }
  return model(preview, NO_ANSWERS, { pieces: PIECES.map((piece, index) => ({ ...piece, at: at[index]!, pages: at[index] === null ? piece.pages.filter((page) => page.kind !== 'DESIGN') : piece.pages })) })
}

export const designScreen = defineDesignScreen<PrintStartViewModel>({
  screen: 'SCR-owb-print-start',
  title: 'Print and start the work — the pages of each piece with their code, the sample basket card, the problems in words (owb-ss4, owb-ss-lm2a)',
  view: PrintStartView,
  cases: [
    { id: 'ready', label: 'Ready: two pieces, one page placed by a person', model: model(PREVIEW), note: 'A tap on a design page opens Place the scan code at that piece.' },
    { id: 'design-before', label: 'The yes was for the picture before', model: model({ ...PREVIEW, designBefore: true }), note: 'A warning: it never stops the print.' },
    { id: 'design-waits', label: 'The design waits for the customer', model: model({ ...PREVIEW, designWaits: true }), note: 'A warning: it never stops the print.' },
    { id: 'drawing', label: 'The approved drawing is of the whole order: it prints with one press', model: model({ ...PREVIEW, drawing: DRAWING, problems: [NOT_PRINTED], overrideCodes: ['DRAWING_NOT_PRINTED'] }), note: 'The press prints the approved file itself, or the tick starts without it.' },
    { id: 'drawing-printed', label: 'The approved drawing was printed', model: model({ ...PREVIEW, drawing: { ...DRAWING, printedAt: '2026-12-22T09:40:00.000Z' } }), note: 'Nothing asks any more; it can print again.' },
    { id: 'pages', label: 'Each product has its page of the approved drawing: seen once, nothing is asked', model: withPages(['NOW', 'NOW']), note: 'The pictures stand open; "Choose the pages…" stays until the print.' },
    { id: 'pages-asked', label: 'One product has an older page, one has none: asked by name', model: withPages(['BEFORE', null]), note: 'The door to choose, or the tick.' },
    { id: 'only-team', label: 'No team yet: it goes to the site\'s only team', model: model({ ...PREVIEW, onlyTeam: { id: 'team-1', name: 'Team Noor' } }), note: 'Said before the press; one press leaves the order without a team.' },
    { id: 'divided', label: 'A prepared work order makes another order too', model: model({ ...PREVIEW, dividedFrom: ['WO-2026-00012'] }) },
    { id: 'only-team-left', label: 'The person left it without a team', model: model({ ...PREVIEW, onlyTeam: { id: 'team-1', name: 'Team Noor' } }, NO_ANSWERS, { leaveNoTeam: true }) },
    { id: 'warn', label: 'A material is missing: by name, one tick', model: model({ ...PREVIEW, problems: [MATERIAL], needsMaterialReason: true }, NO_ANSWERS, { materials: SHORT }), note: 'The act waits for the tick.' },
    { id: 'waits', label: 'A material is here and waits for its check: Quality solves it', model: model({ ...PREVIEW, problems: [MATERIAL], needsMaterialReason: true }, NO_ANSWERS, { materials: WAITS, doors: { lots: true, inspections: true } }), note: 'The act waits for the tick.' },
    { id: 'left-out', label: 'A piece does not start; the product is not finished', model: model({ ...PREVIEW, problems: [LATER, DRAFT, GATE], refused: true }), note: 'In red, before the press; each with who solves it.' },
    { id: 'not-said', label: 'Nobody said yet if a product protects its rider', model: model({ ...PREVIEW, problems: [NOT_SAID], refused: true }), note: 'Two answers in the line (the page draws them); after one press the check is read again.' },
    { id: 'two-not-said', label: 'Two products nobody spoke about: one line for each, each with its own answer', model: model({ ...PREVIEW, problems: [{ ...NOT_SAID, product: { ...NOT_SAID.product, name: 'T-shirt Demo' } }, { ...NOT_SAID, product: { id: 'st-2', code: 'DEMO-HOOD-01', name: 'Hoodie Demo' }, said: { en: 'Nobody said yet if Hoodie Demo protects the rider.', it: 'Nessuno ha ancora detto se Hoodie Demo protegge chi lo indossa.' } }], refused: true }) },
    { id: 'refused', label: 'Refused: must be fixed first', model: model({ ...PREVIEW, problems: [CREDIT, MATERIAL], refused: true }), note: 'Must be fixed first · Warnings, in words.' },
    { id: 'at-cutting', label: 'Basket cards print at cutting on this site', model: model({ ...PREVIEW, basketsAtPrint: false, baskets: { count: 0, lines: [] } }) },
    // owr-s3-23 (look S2 round 7, P-7): work released before and never printed — no page, no basket to make.
    { id: 'no-cards', label: 'Nothing to print: 0 pages and 0 basket cards', model: model({ ...PREVIEW, pages: [], placed: { done: 0, of: 0 }, baskets: { count: 0, lines: [] } }, NO_ANSWERS, { pieces: [], sampleSteps: [] }), note: 'The sentence says 0 basket cards, so no sample card is drawn.' },
    { id: 'printed', label: 'Printed already', model: model({ ...PREVIEW, state: 'PRINTED', printedAt: '2026-11-27T09:00:00.000Z' }) },
    { id: 'reading', label: 'Reading', model: { ...model(PREVIEW), state: 'reading', preview: null, pieces: [] } },
  ],
})
