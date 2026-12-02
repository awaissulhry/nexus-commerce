import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import type { SheetCard } from '../api'
import { DEMO_DESIGN_PAGE } from '../demo-pages'
import { againFormOf, againHeldOf, againPagesOf, type AgainForm } from '../model'
import { PrintAgainView, type AgainPageView, type PrintAgainViewModel } from './PrintAgainView'

/**
 * owb-ss4 step 4.3, owb-ss-lm2b (look match) — the window "Print again" in the design index (`/design/SCR-owb-print-again`): all ticked
 * from the order (no reason yet), the floor said a page is lost ("Lost" already), a small change with its words, lost (one card), the
 * cards not known. The pages are made-up drawings (the index reads no file). Made-up data only (example numbers, the customer CODE).
 */

const card = (n: number, line: string, over: Partial<SheetCard> = {}): SheetCard => ({ bundleId: `bn-${n}`, code: `BN-0000${n}`, basketNo: `B-04${String(n).padStart(2, '0')}`, pieces: 1, styleCode: 'DEMO-SUIT-01', label: line === 'line-2' ? 'Gloves' : 'Race suit · No. 19', pictureFileId: null, customerCode: 'C-ALPHA', dueDate: '2026-12-15', printNo: 1, steps: [], salesOrderLineId: line, pageLost: false, ...over })
const PAGES: AgainPageView[] = againPagesOf([
  // owr-s3-6 (COVERAGE O3): the race suit has its measurement page too — a tile of its own (its code at the usual place, bottom right).
  { salesOrderLineId: 'line-1', label: 'Race suit', fileId: 'file-1', pageCount: 1, contentType: 'application/pdf', measurement: { fileId: 'file-1m', contentType: 'image/png' }, codeNumber: 'WO-2026-0041' },
  { salesOrderLineId: 'line-2', label: 'Gloves', fileId: 'file-2', pageCount: 1, contentType: 'image/png', codeNumber: 'WO-2026-0042' },
]).map((page, index) => ({ ...page, drawn: page.kind === 'MEASUREMENTS' ? { src: DEMO_DESIGN_PAGE, widthMm: 210, heightMm: 297 } : { src: DEMO_DESIGN_PAGE, widthMm: 297, heightMm: 210 }, drawFailed: false, saved: index === 0 ? { xMm: 255, yMm: 28, sizeMm: 30 } : null, printNo: index === 0 ? 2 : 1 }))
const CARDS = [card(1, 'line-1'), card(2, 'line-1'), card(3, 'line-1', { printNo: 2 }), card(4, 'line-1'), card(5, 'line-2')]
const BEFORE: PrintAgainViewModel['before'] = [{ at: '2026-11-27T09:00:00.000Z', by: 'Sam Sales', reason: 'LOST', note: null, pages: 1, cards: 1 }]
const model = (form: AgainForm, over: Partial<PrintAgainViewModel> = {}): PrintAgainViewModel => {
  const base: PrintAgainViewModel = { open: true, state: 'ready', readProblem: null, pages: PAGES, cards: CARDS, cardsMissing: false, form, held: null, busy: false, writeProblem: null, before: BEFORE, mayPlace: true, ...over }
  return { ...base, held: againHeldOf({ may: true, form: base.form, busy: false }) }
}
const ALL = againFormOf(PAGES, CARDS)
const LOST_CARDS = CARDS.map((entry) => (entry.bundleId === 'bn-3' ? { ...entry, pageLost: true } : entry))

export const designScreen = defineDesignScreen<PrintAgainViewModel>({
  screen: 'SCR-owb-print-again',
  title: 'Print again — the same codes, the pages drawn with their code, the basket cards, a reason in one tap (owb-ss4, owb-ss-lm2b)',
  view: PrintAgainView,
  cases: [
    { id: 'from-order', label: 'From the order: all ticked, no reason yet', model: model(ALL), note: 'The act waits: "Choose why" (also at the foot’s left).' },
    { id: 'page-lost', label: 'The floor said a page is lost: "Lost" already', model: model(againFormOf(PAGES, LOST_CARDS), { cards: LOST_CARDS }), note: 'The card says "page lost".' },
    { id: 'small-change', label: 'A small change, with its words', model: model({ ...ALL, reason: 'SMALL_CHANGE', note: 'The chest logo is 2 cm bigger' }), note: 'The baskets of these pieces show “The design changed” on the floor.' },
    { id: 'small-change-empty', label: 'A small change without words', model: model({ ...ALL, reason: 'SMALL_CHANGE', note: '' }) },
    { id: 'lost-one-card', label: 'Lost: one card', model: model({ ...ALL, pages: new Set(), cards: new Set(['bn-3']), reason: 'LOST' }) },
    { id: 'cards-missing', label: 'The cards could not be read', model: model({ ...ALL, cards: new Set() }, { cards: [], cardsMissing: true }) },
    { id: 'not-printed', label: 'Never printed (owr-s2-30, M-118): in production with no first print', model: model({ pages: new Set(), cards: new Set(), reason: null, note: '' }, { state: 'notPrinted', pages: [], cards: [] }), note: 'The design’s words: “You print again after the work started. Before that, print and start the work.” Close alone.' },
  ],
})
