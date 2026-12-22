import type { Department } from '../../../../../lib/department/model'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import type { PrintPreview } from './api'
import { startHeldOf, startPiecesOf } from './model'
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
    { salesOrderLineId: 'line-1', label: 'Race suit', fileId: 'file-1', pageCount: null, placed: true, contentType: 'application/pdf', measurement: { fileId: 'file-1m', contentType: 'application/pdf' }, workOrderNumber: null, codeNumber: 'SO-2026-0101-1', picture: { fileId: 'pic-1', contentType: 'image/png' } },
    { salesOrderLineId: 'line-2', label: 'Gloves', fileId: 'file-2', pageCount: null, placed: false, contentType: 'image/png', measurement: null, workOrderNumber: 'WO-2026-0042', codeNumber: 'WO-2026-0042', picture: null },
  ],
  placed: { done: 1, of: 2 },
  floorFiles: [
    { fileId: 'file-1', name: 'race-suit.pdf', of: 'LINE', lineIds: ['line-1'], stays: null },
    { fileId: 'file-2', name: 'gloves with prices.png', of: 'LINE', lineIds: ['line-2'], stays: 'PRICES' },
  ],
  designWaits: false,
  printedAgain: [],
  card: { customerCode: 'C-ALPHA', dueDate: '2026-12-15' },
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
const model = (preview: PrintPreview, reason = '', over: Partial<PrintStartViewModel> = {}): PrintStartViewModel => ({
  open: true,
  state: 'ready',
  readProblem: null,
  orderNumber: 'SO-2026-0101',
  preview,
  reason,
  held: startHeldOf({ may: true, preview, reason, busy: false }),
  busy: false,
  writeProblem: null,
  pieces: PIECES,
  sampleSteps: STEPS,
  mayPlace: true,
  ...over,
})
const MATERIAL = { code: 'MATERIAL', class: 'WARN' as const, workOrderNumber: 'WO-2026-0042', words: 'Not enough leather in stock for WO-2026-0042.' }
const CREDIT = { code: 'CREDIT_HOLD', class: 'MONEY' as const, workOrderNumber: null, words: 'The customer is on credit hold.' } // owr-s2-f15dep: MONEY = the credit hold only

export const designScreen = defineDesignScreen<PrintStartViewModel>({
  screen: 'SCR-owb-print-start',
  title: 'Print and start the work — the pages of each piece with their code, the sample basket card, the problems in words (owb-ss4, owb-ss-lm2a)',
  view: PrintStartView,
  cases: [
    { id: 'ready', label: 'Ready: two pieces, one page placed by a person', model: model(PREVIEW), note: 'A tap on a design page opens Place the scan code at that piece.' },
    { id: 'design-waits', label: 'The design waits for the customer', model: model({ ...PREVIEW, designWaits: true }), note: 'A warning: it never stops the print.' },
    { id: 'only-team', label: 'No team yet: it goes to the site\'s only team', model: model({ ...PREVIEW, onlyTeam: { id: 'team-1', name: 'Team Noor' } }), note: 'Said before the press; one press leaves the order without a team.' },
    { id: 'only-team-left', label: 'The person left it without a team', model: model({ ...PREVIEW, onlyTeam: { id: 'team-1', name: 'Team Noor' } }, '', { leaveNoTeam: true }) },
    { id: 'warn', label: 'A material warning asks for a reason', model: model({ ...PREVIEW, problems: [MATERIAL], needsMaterialReason: true }), note: 'The act waits until 3 characters are typed.' },
    { id: 'refused', label: 'Refused: must be fixed first', model: model({ ...PREVIEW, problems: [CREDIT, MATERIAL], refused: true }), note: 'Must be fixed first · Warnings, in words.' },
    { id: 'at-cutting', label: 'Basket cards print at cutting on this site', model: model({ ...PREVIEW, basketsAtPrint: false, baskets: { count: 0, lines: [] } }) },
    // owr-s3-23 (look S2 round 7, P-7): work released before and never printed — no page, no basket to make.
    { id: 'no-cards', label: 'Nothing to print: 0 pages and 0 basket cards', model: model({ ...PREVIEW, pages: [], placed: { done: 0, of: 0 }, baskets: { count: 0, lines: [] } }, '', { pieces: [], sampleSteps: [] }), note: 'The sentence says 0 basket cards, so no sample card is drawn.' },
    { id: 'printed', label: 'Printed already', model: model({ ...PREVIEW, state: 'PRINTED', printedAt: '2026-11-27T09:00:00.000Z' }) },
    { id: 'reading', label: 'Reading', model: { ...model(PREVIEW), state: 'reading', preview: null, pieces: [] } },
  ],
})
