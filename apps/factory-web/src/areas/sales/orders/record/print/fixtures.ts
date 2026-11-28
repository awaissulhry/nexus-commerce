import type { Department } from '../../../../../lib/department/model'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import type { PrintPreview } from './api'
import { startHeldOf, startPiecesOf } from './model'
import { PrintStartView, type PrintStartViewModel, type StartPieceView } from './view/PrintStartView'

/**
 * owb-ss4 step 4.1, owb-ss-lm2a (look match) — the window "Print and start the work" in the design index (`/design/SCR-owb-print-start`):
 * ready (two pieces, a design page placed by a person, a measurement page, the sample card), the design still waits for the customer, a
 * material warning that asks for a reason, refused (the deposit), the switch off at this site, printed already, reading. The pages are
 * made-up drawings (the index reads no file). Made-up data only (example numbers, style codes, the customer CODE).
 */

const svg = (body: string, w: number, h: number) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'><rect width='${w}' height='${h}' fill='white'/>${body}</svg>`)}`
const suit = (x: number) => `<path d='M${x} 60 l18 -14 h24 l18 14 l10 70 h-16 l-6 -44 v84 h-18 l-3 -60 l-3 60 h-18 v-84 l-6 44 h-16 z' fill='#2b2f36'/><path d='M${x + 18} 46 h24 l-12 40 z' fill='#d0d4da'/>`
const DESIGN = svg(`<text x='10' y='16' font-size='8' font-family='sans-serif' font-weight='700'>C-ALPHA</text><text x='50' y='16' font-size='6' font-family='sans-serif'>Race suits 2027 · Race suit 1</text><line x1='8' y1='22' x2='289' y2='22' stroke='#2b2f36'/>${suit(60)}${suit(180)}<text x='85' y='200' font-size='6' font-family='sans-serif'>FRONT</text><text x='207' y='200' font-size='6' font-family='sans-serif'>BACK</text>`, 297, 210)
const SIZES = svg(`<text x='10' y='16' font-size='8' font-family='sans-serif' font-weight='700'>C-ALPHA</text><text x='60' y='16' font-size='6' font-family='sans-serif'>Measurements · Race suit 1</text><line x1='8' y1='22' x2='202' y2='22' stroke='#2b2f36'/>${['Chest 104', 'Waist 88', 'Hips 100', 'Inside leg 82', 'Arm 64', 'Height 178'].map((row, index) => `<text x='14' y='${40 + index * 12}' font-size='6' font-family='sans-serif'>${row} cm</text><line x1='12' y1='${43 + index * 12}' x2='198' y2='${43 + index * 12}' stroke='#d0d4da'/>`).join('')}`, 210, 297)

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
  baskets: { count: 13, lines: [{ salesOrderLineId: 'line-1', label: 'Race suit', baskets: 12 }, { salesOrderLineId: 'line-2', label: 'Gloves', baskets: 1 }] },
  pages: [
    { salesOrderLineId: 'line-1', label: 'Race suit', fileId: 'file-1', pageCount: null, placed: true, contentType: 'application/pdf', measurement: { fileId: 'file-1m', contentType: 'application/pdf' } },
    { salesOrderLineId: 'line-2', label: 'Gloves', fileId: 'file-2', pageCount: null, placed: false, contentType: 'image/png', measurement: null },
  ],
  placed: { done: 1, of: 2 },
  designWaits: false,
  card: { customerCode: 'C-ALPHA', dueDate: '2026-12-15' },
}
const PIECES: StartPieceView[] = startPiecesOf(PREVIEW.pages).map((piece) => ({
  ...piece,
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
const DEPOSIT = { code: 'DEPOSIT', class: 'MONEY' as const, workOrderNumber: null, words: 'The deposit of this order is not paid yet.' }

export const designScreen = defineDesignScreen<PrintStartViewModel>({
  screen: 'SCR-owb-print-start',
  title: 'Print and start the work — the pages of each piece with their code, the sample basket card, the problems in words (owb-ss4, owb-ss-lm2a)',
  view: PrintStartView,
  cases: [
    { id: 'ready', label: 'Ready: two pieces, one page placed by a person', model: model(PREVIEW), note: 'A tap on a design page opens Place the scan code at that piece.' },
    { id: 'design-waits', label: 'The design waits for the customer', model: model({ ...PREVIEW, designWaits: true }), note: 'A warning: it never stops the print.' },
    { id: 'warn', label: 'A material warning asks for a reason', model: model({ ...PREVIEW, problems: [MATERIAL], needsMaterialReason: true }), note: 'The act waits until 3 characters are typed.' },
    { id: 'refused', label: 'Refused: must be fixed first', model: model({ ...PREVIEW, problems: [DEPOSIT, MATERIAL], refused: true }), note: 'Must be fixed first · Warnings, in words.' },
    { id: 'at-cutting', label: 'Basket cards print at cutting on this site', model: model({ ...PREVIEW, basketsAtPrint: false, baskets: { count: 0, lines: [] } }) },
    { id: 'printed', label: 'Printed already', model: model({ ...PREVIEW, state: 'PRINTED', printedAt: '2026-11-27T09:00:00.000Z' }) },
    { id: 'reading', label: 'Reading', model: { ...model(PREVIEW), state: 'reading', preview: null, pieces: [] } },
  ],
})
