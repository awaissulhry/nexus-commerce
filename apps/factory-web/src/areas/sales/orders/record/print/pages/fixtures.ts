import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import type { DrawingPages } from '../api'
import { openingOf, pageKeyOf, pagesInARow, type PageChoice } from './model'
import { DrawingPagesView, type DrawingPagesViewModel } from './view/DrawingPagesView'

/** "Which page is which product?" on a made-up order: a race suit, a jacket and gloves (no real customer, name or drawing). */
const SHAPES = ['M30 20h40l10 30-10 6v64H52V80h-4v40H30V56l-10-6z', 'M28 24h44l16 34-12 6v44H24V64l-12-6z', 'M34 60V30h8v26-34h8v34-30h8v32-22h8v40l-8 24H40z']
const sheet = (page: number, colour: string): { src: string } => ({ src: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140"><rect width="100" height="140" fill="#fff"/><path d="${SHAPES[(page - 1) % 3]}" fill="${colour}"/><text x="6" y="134" font-size="8" fill="#555">Seed drawing ${page}</text></svg>`)}` })
const FILE = '00000000-0000-4000-8000-0000000000d1'
const OLD = '00000000-0000-4000-8000-0000000000d0'
/** It shows a page of the drawing before. */
const BEFORE = { has: { fileId: OLD, contentType: 'application/pdf', before: true } }
const drawnOf = (pages: number) => new Map(Array.from({ length: pages }, (_, index) => [pageKeyOf({ fileId: FILE, page: index + 1 }), sheet(index + 1, ['#b3261e', '#1a4fa0', '#1c1c1c'][index % 3]!)] as const))
const line = (seq: number, name: string, label: string, extra: Partial<DrawingPages['lines'][number]> = {}): DrawingPages['lines'][number] => ({ salesOrderLineId: `line-${seq}`, seq, label, name, who: null, code: label.split(' ')[0]!, own: false, which: false, page: null, has: null, ...extra })
const SUIT = line(10, 'Race suit', 'DEMO-SUIT-01 RED')
const JACKET = line(20, 'Jacket', 'DEMO-JKT-01 BLU')
const GLOVES = line(30, 'Gloves', 'DEMO-GLV-01 BLK')

export const pagesModel = (lines: DrawingPages['lines'], pages: number, extra: Partial<DrawingPagesViewModel> = {}, choice?: PageChoice): DrawingPagesViewModel => {
  const read: DrawingPages = { seen: 'seen-1', files: [{ fileId: FILE, name: 'demo-suit-and-jacket-2.pdf', contentType: 'application/pdf', locked: false, only: null, cameFor: [] }], lines }
  const counts = [{ fileId: FILE, pages }]
  return { open: true, state: 'ready', readProblem: null, read, pages: pagesInARow(read, counts, drawnOf(pages)), ...openingOf(read, counts), has: new Map([[OLD, sheet(3, '#777')]]), hints: new Map(), ...(choice ? { choice, filled: false } : {}), busy: false, problem: null, shut: new Set(), ...extra }
}
const OWN_FILE = '00000000-0000-4000-8000-0000000000d2'
/** Its own design has two pages; the jacket's own drawing, with one page, was approved apart. */
export function ownPages(): DrawingPagesViewModel {
  const suit = { ...SUIT, which: true }
  const read: DrawingPages = { seen: 'seen-1', files: [{ fileId: FILE, name: 'demo-suit.pdf', contentType: 'application/pdf', locked: false, only: ['line-10'], cameFor: [] }, { fileId: OWN_FILE, name: 'demo-jacket.pdf', contentType: 'application/pdf', locked: false, only: ['line-20'], cameFor: ['line-20'] }], lines: [suit, JACKET] }
  const counts = [{ fileId: FILE, pages: 2 }, { fileId: OWN_FILE, pages: 1 }]
  return { ...pagesModel([suit, JACKET], 2), read, pages: pagesInARow(read, counts, new Map([...drawnOf(2), [pageKeyOf({ fileId: OWN_FILE, page: 1 }), sheet(2, '#1a4fa0')]])), ...openingOf(read, counts) }
}
export const PAGE = (page: number) => ({ fileId: FILE, page })

export const designScreen = defineDesignScreen<DrawingPagesViewModel>({
  screen: 'SCR-which-page',
  title: 'Which page of the approved drawing is which product',
  view: DrawingPagesView,
  cases: [
    { id: 'filled', label: 'One product, one page: filled in', model: pagesModel([SUIT], 1), note: 'A person looks and saves: one press.' },
    { id: 'pick', label: 'Three products, three pages: a person presses each', model: pagesModel([SUIT, JACKET, GLOVES], 3, { hints: new Map([['line-20', { page: PAGE(3), name: 'Jacket' }]]) }), note: 'Nothing is chosen, however well the numbers fit: the pages can lie in another order. What a page says itself is a hint.' },
    { id: 'partly', label: 'Two of three are chosen', model: pagesModel([SUIT, JACKET, GLOVES], 3, {}, { 'line-10': PAGE(1), 'line-20': PAGE(1) }), note: 'Save waits. A page that is chosen for another product too says so.' },
    { id: 'all', label: 'All three are said, one has no page', model: pagesModel([SUIT, JACKET, GLOVES], 3, {}, { 'line-10': PAGE(1), 'line-20': PAGE(3), 'line-30': 'NONE' }) },
    { id: 'before', label: 'A new drawing of the gloves alone: the others keep their page', model: pagesModel([{ ...SUIT, ...BEFORE }, { ...JACKET, ...BEFORE }, { ...GLOVES, page: PAGE(1) }], 1, {}, { 'line-10': 'KEEP', 'line-30': PAGE(1) }) },
    { id: 'riders', label: 'Two lines of one product: the number, and whose they are', model: pagesModel([{ ...SUIT, who: 'Rider One' }, { ...SUIT, salesOrderLineId: 'line-20', seq: 20, who: 'Rider Two' }], 2, {}, { 'line-10': PAGE(1) }) },
    { id: 'by-hand', label: 'A design of its own from before the last change, or a file of the customer: it stays, or a page takes its place', model: pagesModel([{ ...SUIT, own: true, has: BEFORE.has }, JACKET], 2) },
    { id: 'said', label: 'Said before, and one product has a design of its own', model: pagesModel([{ ...SUIT, page: PAGE(1) }, { ...JACKET, own: true }], 2) },
    { id: 'which', label: 'Its own design has several pages; the other product has an approved drawing of its own', model: ownPages(), note: 'Each product shows only what is its own. The one page that came for the jacket is filled in.' },
    { id: 'locked', label: 'The PDF is locked', model: { ...pagesModel([SUIT, JACKET], 0), read: { seen: 'seen-1', files: [{ fileId: FILE, name: 'demo-suit-and-jacket-2.pdf', contentType: 'application/pdf', locked: true, only: null, cameFor: [] }], lines: [SUIT, JACKET] } } },
    { id: 'shut', label: 'The PDF needs a password to open', model: { ...pagesModel([SUIT, JACKET], 0), shut: new Set([FILE]), read: { seen: 'seen-1', files: [{ fileId: FILE, name: 'demo-suit-and-jacket-2.pdf', contentType: 'application/pdf', locked: true, only: null, cameFor: [] }], lines: [SUIT, JACKET] } } },
    { id: 'kept', label: 'The gloves have a new page, the suit keeps its page: opened again', model: pagesModel([{ ...SUIT, has: { ...BEFORE.has, before: false } }, { ...GLOVES, page: PAGE(1) }], 1) },
    { id: 'refused', label: 'Somebody was faster: said where the person looks', model: pagesModel([SUIT, JACKET], 2, { problem: { words: { en: 'Something changed since this window opened: look at it, then say it again.', it: 'Qualcosa è cambiato da quando si è aperta questa finestra: guardate, poi ditelo di nuovo.' }, detail: null } }) },
    { id: 'none', label: 'No approved drawing', model: { ...pagesModel([SUIT], 1), state: 'none', read: { seen: 'seen-1', files: [], lines: [] } } },
    { id: 'failed', label: 'Not for this person', model: { ...pagesModel([SUIT], 1), state: 'failed', read: null, readProblem: 'pages.notForYou' } },
  ],
})
