import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import { DEMO_CODE, DEMO_DESIGN_PAGE, DEMO_SIZES_PAGE } from '../demo-pages'
import { cardSheetsOf, sheetPagesOf, sheetTitleOf } from './model'
import type { PrintSheetAnswer } from '../api'
import { PrintSheetView, type PrintSheetViewModel } from './view/PrintSheetView'

/**
 * owb-ss4 step 4.2 — the print sheet in the design index (`/design/SCR-owb-print-sheet`): a first print (one design page and its
 * measurement page — owb-ss-f1d —, 10 cards on two
 * A4 sheets) and a print again ("Print 2 · date" on the page and the card), with made-up drawings for the page, the pictures and the codes
 * (the index reads no file; owb-ss-lm2d). Made-up
 * data only (example numbers, the customer CODE only).
 */

const ANSWER: PrintSheetAnswer = {
  printId: 'print-1',
  kind: 'FIRST',
  printedAt: '2026-11-28T09:00:00.000Z',
  order: { number: 'SO-2026-0101', customerCode: 'C-ALPHA', dueDate: '2026-12-15' },
  pages: [
    { kind: 'DESIGN', salesOrderLineId: 'line-1', label: 'Race suit', styleCode: 'DEMO-SUIT-01', fileId: 'file-1', page: 1, contentType: 'application/pdf', qr: 'WO-2026-0041', workOrderNumber: 'WO-2026-0041', placement: null, printNo: 1 },
    // owb-ss-f1d (fix list 1): the line's measurement page, right after its design page.
    { kind: 'MEASUREMENTS', salesOrderLineId: 'line-1', label: 'Race suit', styleCode: 'DEMO-SUIT-01', fileId: 'file-2', page: 1, contentType: 'application/pdf', qr: 'WO-2026-0041', workOrderNumber: 'WO-2026-0041', placement: null, printNo: 1 },
  ],
  cards: Array.from({ length: 10 }, (_, index) => ({
    bundleId: `bn-${index + 1}`,
    code: `BN-0000${index + 1}`,
    basketNo: `B-04${String(index + 1).padStart(2, '0')}`,
    pieces: 1,
    styleCode: 'DEMO-SUIT-01',
    label: 'Race suit',
    pictureFileId: null,
    pictureContentType: null,
    customerCode: 'C-ALPHA',
    dueDate: '2026-12-15',
    printNo: 1,
    steps: [
      { departmentNumber: 1, shortName: 'Pattern', name: 'Pattern making', nameUr: 'پیٹرن', nameIt: null, tone: 'purple', icon: 'ruler' },
      { departmentNumber: 2, shortName: 'Cutting', name: 'Cutting', nameUr: 'کٹنگ', nameIt: null, tone: 'emerald', icon: 'scissors' },
      { departmentNumber: 4, shortName: 'Stitching', name: 'Stitching', nameUr: 'سلائی', nameIt: null, tone: 'orange', icon: 'shirt' },
      { departmentNumber: 6, shortName: 'Packing', name: 'Packing', nameUr: 'پیکنگ', nameIt: null, tone: 'cyan', icon: 'package' },
    ],
  })),
}
const viewOf = (answer: PrintSheetAnswer): PrintSheetViewModel => ({
  state: 'ready',
  problem: null,
  title: sheetTitleOf(answer),
  customerCode: answer.order.customerCode,
  pages: sheetPagesOf(answer).map((page) => ({ ...page, src: page.measurements ? DEMO_SIZES_PAGE : DEMO_DESIGN_PAGE, pageMm: page.measurements ? { widthMm: 210, heightMm: 297 } : { widthMm: 297, heightMm: 210 }, failed: false, qrSrc: DEMO_CODE })),
  cardSheets: cardSheetsOf(answer).map((sheet) => sheet.map((card) => ({ ...card, pictureSrc: DEMO_DESIGN_PAGE, qrSrc: DEMO_CODE }))),
  drawing: false,
})
const AGAIN: PrintSheetAnswer = { ...ANSWER, kind: 'AGAIN', printId: 'print-2', pages: ANSWER.pages.filter((page) => page.kind === 'DESIGN').map((page) => ({ ...page, printNo: 2 })), cards: ANSWER.cards.slice(0, 1).map((card) => ({ ...card, printNo: 2 })) }
const STEP = (departmentNumber: number, shortName: string, name: string, nameIt: string, tone: string, icon: string) => ({ departmentNumber, shortName, name, nameUr: null, nameIt, tone, icon })
const ITALIAN: PrintSheetAnswer = {
  ...ANSWER,
  pages: [],
  cards: ANSWER.cards.slice(0, 2).map((card) => ({
    ...card,
    steps: [
      STEP(1, 'Pattern', 'Pattern', 'Cartamodello', 'blue', 'ruler'),
      STEP(2, 'Cutting', 'Cutting', 'Taglio', 'orange', 'scissors'),
      STEP(8, 'Molding', 'Injection molding', 'Stampaggio a iniezione', 'brown', 'droplet'),
      STEP(3, 'Patch & print', 'Patchwork & printing', 'Patchwork e stampa', 'pink', 'layers'),
      STEP(4, 'Stitching', 'Stitching', 'Cucitura', 'cyan', 'shirt'),
      STEP(5, 'Quality', 'Quality check', 'Controllo qualità', 'purple', 'shield-check'),
      STEP(6, 'Packing', 'Packing', 'Imballaggio', 'yellow', 'package'),
    ],
  })),
}

export const designScreen = defineDesignScreen<PrintSheetViewModel>({
  screen: 'SCR-owb-print-sheet',
  title: 'The print sheet — design pages with the code, basket cards 2 × 4 (owb-ss4)',
  view: PrintSheetView,
  cases: [
    { id: 'first', label: 'The first print: the design page, its measurement page, 10 cards', model: viewOf(ANSWER), note: 'Cards 2 × 4 per A4; no customer name, no price.' },
    { id: 'again', label: 'Print again: "Print 2 · date"', model: viewOf(AGAIN) },
    { id: 'italian', label: 'A floor that reads Italian and no Urdu, seven steps', model: viewOf(ITALIAN) },
    { id: 'reading', label: 'Reading', model: { ...viewOf(ANSWER), state: 'reading', title: null, pages: [], cardSheets: [] } },
  ],
})
