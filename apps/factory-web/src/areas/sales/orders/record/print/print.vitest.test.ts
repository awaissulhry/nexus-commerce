import { describe, expect, it } from 'vitest'
import type { PrintPreview, SheetCard } from './api'
import {
  againBodyOf,
  againCardsOf,
  againFormOf,
  againHeldOf,
  againPagesOf,
  againPiecesOf,
  A4_UPRIGHT,
  codeWordsOf,
  mayPrintOf,
  NOTE_MAX,
  pageKey,
  printSumOf,
  problemGroupsOf,
  startPiecesOf,
  teamsSaid, startStateOf,
  toggledIn,
  againFormOnlyOf,
  againPagesWith,
  measurementKey,
  sameThingOnce,
} from './model'
import { goodToKnowOf, NO_ANSWERS, notStartingOf, startAsksOf, startBodyOf, startHeldOf, type StartAnswers } from './asks'
import { regionOf } from './place/model'

/**
 * owb-ss4 steps 4.1 + 4.3 (design plan § 1 row 1, § 4.1, § 5f, § 5zj B; settles L1, L6, L7) — the two print windows, pure: refused /
 * warn / ready, the reason field only on the material warning, "0 of 3 placed — the code goes to the usual place" never a stop, the
 * cards or "at cutting on this site"; Print again's ticks, the reason in one tap, the words a small change needs, the body. Made-up data.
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
  drawing: null,
  cameWith: { files: [], more: 0 },
  drawingPages: false,
  baskets: { count: 13, lines: [{ salesOrderLineId: 'line-1', label: 'Race suit', baskets: 12 }, { salesOrderLineId: 'line-2', label: 'Gloves', baskets: 1 }] },
  pages: [
    { salesOrderLineId: 'line-1', label: 'Race suit', fileId: 'file-1', pageCount: 2, placed: true, contentType: 'application/pdf', measurement: { fileId: 'file-1m', contentType: 'image/png' } },
    { salesOrderLineId: 'line-2', label: 'Gloves', fileId: 'file-2', pageCount: null, placed: false, contentType: 'image/jpeg', measurement: null },
    { salesOrderLineId: 'line-3', label: 'Patch', fileId: null, pageCount: null, placed: false, contentType: null, measurement: null },
  ],
  placed: { done: 1, of: 3 },
  floorFiles: [],
  designWaits: false,
  designBefore: false,
  printedAgain: [],
  card: { customerCode: 'C-ALPHA', dueDate: '2026-12-15', floorLanguages: ['it', 'en'] },
}
const CREDIT = { code: 'CREDIT_HOLD', class: 'MONEY' as const, workOrderNumber: null, words: 'The customer is on credit hold.' } // owr-s2-f15dep: MONEY = the credit hold only
const MATERIAL = { code: 'MATERIAL', class: 'WARN' as const, workOrderNumber: 'WO-2026-0042', words: 'Not enough leather in stock.' }

describe('Print and start the work: refused / warn / ready', () => {
  const said = (ticks: StartAnswers['ticks'] = {}, words = ''): StartAnswers => ({ ticks, words })
  const may = (preview: PrintPreview | null, answers: StartAnswers = NO_ANSWERS, over: { may?: boolean; busy?: boolean } = {}) => startHeldOf({ may: true, busy: false, preview, answers, ...over })

  it('a refusal holds the act with the count of what must be fixed, and asks nothing', () => {
    const refused = { ...PREVIEW, problems: [CREDIT, MATERIAL], refused: true, needsMaterialReason: true }
    expect(startStateOf(refused)).toBe('refused')
    expect(problemGroupsOf(refused.problems)).toEqual({ mustFix: [CREDIT], warnings: [MATERIAL] })
    expect(may(refused)).toEqual({ key: 'held.refused', params: { count: 1 } })
    // Two products nobody spoke about: one row for each, for each has its own answer. Two products with the same gap: one row. The window and its button say one number.
    const notSaid = (name: string) => ({ ...CREDIT, code: 'PROTECTION_NOT_SAID', product: { id: name, code: name, name }, params: undefined, words: `Nobody said yet if ${name} protects the rider.`, said: { en: `Nobody said yet if ${name} protects the rider.`, it: `Nessuno ha ancora detto se ${name} protegge.` } }) as unknown as PrintPreview['problems'][number]
    const sameGap = (name: string) => ({ ...CREDIT, code: 'CREDIT_HOLD', product: { id: name, code: name, name } }) as unknown as PrintPreview['problems'][number]
    expect(sameThingOnce([notSaid('Hoodie'), notSaid('T-shirt')]).map((row) => row.about)).toEqual([['Hoodie'], ['T-shirt']])
    expect(sameThingOnce([sameGap('Hoodie'), sameGap('T-shirt')]).map((row) => row.about)).toEqual([['Hoodie', 'T-shirt']])
    expect(may({ ...refused, problems: [sameGap('Hoodie'), sameGap('T-shirt'), notSaid('Hoodie')] })).toEqual({ key: 'held.refused', params: { count: 2 } })
    expect(startAsksOf(refused)).toEqual([])
    expect(startBodyOf(refused, said({ MATERIAL: true }))).toEqual({ version: 7 })
  })

  it('a short material: one tick, "Start anyway", nothing typed', () => {
    const warn = { ...PREVIEW, problems: [MATERIAL], needsMaterialReason: true }
    expect(startStateOf(warn)).toBe('warn')
    expect(startAsksOf(warn)).toEqual([{ key: 'MATERIAL', codes: ['MATERIAL'], problems: [MATERIAL] }])
    expect(may(warn)).toEqual({ key: 'held.tick', params: { count: 1 } })
    expect(may(warn, said({ MATERIAL: true }))).toBeNull()
    expect(startBodyOf(warn, said({ MATERIAL: true }))).toEqual({ version: 7, override: { reason: '', codes: ['MATERIAL'], ticked: ['MATERIAL'] } })
  })

  it('many open points of one kind are one tick; the words are asked only for what somebody kept back', () => {
    const at = (code: string) => ({ code, class: 'WARN' as const, workOrderNumber: null, words: code })
    const warn = { ...PREVIEW, problems: ['REVISION_DRAFT', 'BOM_GAP', 'NO_STEPS', 'MEASUREMENTS', 'SIZE_RANGE', 'MATERIAL'].map(at), needsMaterialReason: true, overrideCodes: ['REVISION_DRAFT', 'BOM_GAP', 'SIZE_RANGE', 'MEASUREMENTS', 'NO_STEPS'] }
    expect(startAsksOf(warn).map((ask) => [ask.key, ask.codes.length])).toEqual([['MATERIAL', 1], ['SIZES', 2], ['PRODUCT', 3]])
    expect(may(warn, said({ MATERIAL: true, SIZES: true }))).toEqual({ key: 'held.tick', params: { count: 1 } })
    const all = said({ MATERIAL: true, SIZES: true, PRODUCT: true })
    expect(may(warn, all)).toBeNull()
    expect(startBodyOf(warn, all).override).toMatchObject({ reason: '', ticked: expect.arrayContaining(['NO_STEPS', 'MATERIAL', 'SIZE_RANGE']) })

    const kept = { ...warn, problems: [...warn.problems, at('RELEASE_SCOPE')], overrideCodes: [...warn.overrideCodes, 'RELEASE_SCOPE'] }
    expect(may(kept, all)).toEqual({ key: 'held.reason', params: { min: 3 } })
    const body = startBodyOf(kept, { ...all, words: ' Agreed with quality ' })
    expect(body.override).toMatchObject({ reason: 'Agreed with quality' })
    expect(body.override!.codes).toContain('RELEASE_SCOPE')
    expect(body.override!.ticked).not.toContain('RELEASE_SCOPE')
  })

  it('what does not start with this press is named: pieces with no size yet, a line that gets no basket; a line made before is not', () => {
    const page = (seq: number, label: string, workOrderNumber: string | null = null) => ({ ...PREVIEW.pages[0]!, salesOrderLineId: `l${seq}`, seq, label, workOrderNumber })
    const preview = {
      ...PREVIEW,
      basketsAtPrint: true,
      problems: [{ code: 'SIZES_TO_FOLLOW', class: 'WARN' as const, workOrderNumber: null, words: '', params: { line: 1, count: 2 } }],
      pages: [page(1, 'Suit'), page(2, 'Jacket'), page(3, 'Gloves'), page(4, 'Boots', 'WO-1')],
      baskets: { count: 5, lines: [{ salesOrderLineId: 'l2', label: 'Jacket', baskets: 5 }] },
    }
    expect(notStartingOf(preview)).toEqual([{ line: 1, label: 'Suit', count: 2, why: 'SIZE' }, { line: 3, label: 'Gloves', count: null, why: 'NOTHING' }])
    // The cards print at cutting: no basket is made of any line, and that is right.
    expect(notStartingOf({ ...preview, basketsAtPrint: false, baskets: { count: 0, lines: [] } }).map((entry) => entry.why)).toEqual(['SIZE'])
    expect(notStartingOf({ ...preview, state: 'PRINTED' })).toEqual([])
    // Said in red once: it is no "good to know" beside it.
    expect(goodToKnowOf(preview)).toEqual([])
  })

  it('says which team gets the work: one, several with the one in charge, or none yet', () => {
    const say = (key: string, params?: Record<string, string | number>) => `${key}${params ? ` ${Object.values(params).join('')}` : ''}`
    expect(teamsSaid([{ name: 'Team A', inCharge: true }], say)).toBe('start.teams.to Team A')
    expect(teamsSaid([{ name: 'Team B', inCharge: true }, { name: 'Team A', inCharge: false }], say)).toBe('start.teams.to start.teams.inCharge Team B, Team A')
    expect(teamsSaid([], say)).toBe('start.teams.none')
  })

  it('ready: nothing asked, the body is the version only; printed and not confirmed say why; the right first', () => {
    expect(startStateOf(PREVIEW)).toBe('ready')
    expect(startAsksOf(PREVIEW)).toEqual([])
    expect(may(PREVIEW)).toBeNull()
    expect(startBodyOf(PREVIEW, said({}, 'ignored'))).toEqual({ version: 7 })
    expect(may({ ...PREVIEW, state: 'PRINTED', printedAt: '2026-11-27T09:00:00.000Z' })).toEqual({ key: 'held.printed' })
    expect(may({ ...PREVIEW, state: 'NOT_CONFIRMED' })).toEqual({ key: 'held.notConfirmed' })
    expect(may(PREVIEW, NO_ANSWERS, { may: false })).toEqual({ key: 'held.noRight' })
    expect(may(null)).toEqual({ key: 'held.reading' })
    expect(may(PREVIEW, NO_ANSWERS, { busy: true })).toEqual({ key: 'held.busy' })
    expect(mayPrintOf(['orders.view', 'production.print.start'])).toBe(true)
    expect(mayPrintOf(['orders.view'])).toBe(false)
  })

  it('owb-ss-lm2a — the pieces: the design page, then the measurement page; owr-s3-fin2 (row 53): a line with no page is shown with none', () => {
    const pieces = startPiecesOf(PREVIEW.pages)
    expect(pieces.map((piece) => [piece.salesOrderLineId, piece.pages.map((page) => page.kind)])).toEqual([
      ['line-1', ['DESIGN', 'MEASUREMENTS']],
      ['line-2', ['DESIGN']],
      ['line-3', []],
    ])
    expect(pieces[0]!.pages[1]).toEqual({ key: 'line-1:MEASUREMENTS', salesOrderLineId: 'line-1', kind: 'MEASUREMENTS', fileId: 'file-1m', contentType: 'image/png' })
  })

  it('owb-ss-lm2a — "3 pages on 3 sheets and 13 basket cards print"; the cards null where the site prints them at cutting', () => {
    expect(printSumOf(PREVIEW)).toEqual({ pages: 3, sheets: 3, cards: 13 })
    expect(printSumOf({ ...PREVIEW, basketsAtPrint: false, baskets: { count: 0, lines: [] } })).toEqual({ pages: 3, sheets: 3, cards: null })
    expect(printSumOf({ ...PREVIEW, pages: [] })).toEqual({ pages: 0, sheets: 0, cards: 13 })
  })

  // owr-s3-24: the usual place is the design's ("code top right · 37 mm" across, 26 mm upright; prototype office.js:158, core.js:405 qrMM).
  it('owb-ss-lm2a — the code in words: the usual place is top right, 26 mm upright, 37 mm across; a saved place says where, how big and who placed it', () => {
    expect(codeWordsOf(null, A4_UPRIGHT)).toMatchObject({ region: 'TOP_RIGHT', mm: 26, by: null })
    expect(codeWordsOf(null, { widthMm: 297, heightMm: 210 })).toMatchObject({ region: 'TOP_RIGHT', mm: 37, by: null })
    const across = { widthMm: 297, heightMm: 210 }
    expect(codeWordsOf({ xMm: 10, yMm: 170, sizeMm: 30, placedBy: { name: 'Dina Designer' } }, across)).toMatchObject({ region: 'BOTTOM_LEFT', mm: 30, by: 'Dina Designer' })
    // A place saved on a bigger page is kept on this one (never off the page).
    expect(codeWordsOf({ xMm: 400, yMm: 400, sizeMm: 25 }, A4_UPRIGHT).place).toEqual({ xMm: 185, yMm: 267.8, sizeMm: 25 }) // owr-s3-25: its number under it stays on the page
    expect(regionOf({ xMm: 95, yMm: 138, sizeMm: 20 }, A4_UPRIGHT)).toBe('MIDDLE')
    expect(regionOf({ xMm: 95, yMm: 10, sizeMm: 20 }, A4_UPRIGHT)).toBe('TOP_MIDDLE')
    expect(regionOf({ xMm: 5, yMm: 138, sizeMm: 20 }, A4_UPRIGHT)).toBe('MIDDLE_LEFT')
  })
})

const card = (bundleId: string, over: Partial<SheetCard> = {}): SheetCard => ({ bundleId, code: `BN-${bundleId}`, basketNo: `B-${bundleId}`, pieces: 1, styleCode: 'DEMO-SUIT-01', label: 'Race suit', pictureFileId: null, customerCode: 'C-ALPHA', dueDate: null, printNo: 1, steps: [], ...over })

describe('Print again: ticks, one-tap reason, the words of a small change, the body', () => {
  const pages = againPagesOf(PREVIEW.pages)
  const cards = againCardsOf([card('1'), card('2', { shipped: true }), card('3', { printNo: 2 })])

  it('every page of each piece with a mockup, then its measurement page (owr-s3-6, COVERAGE O3); a shipped basket\'s card is not offered; from the order all are ticked', () => {
    expect(pages.map((page) => page.key)).toEqual([pageKey('line-1', 1), pageKey('line-1', 2), measurementKey('line-1'), pageKey('line-2', 1)])
    // owr-s3-25 (25A): a page carries the number under its code (none in this read: empty)
    expect(pages[2]).toEqual({ key: 'line-1:MEASUREMENTS', salesOrderLineId: 'line-1', label: 'Race suit', page: 1, kind: 'MEASUREMENTS', fileId: 'file-1m', contentType: 'image/png', codeNumber: '' })
    expect(cards.map((entry) => entry.bundleId)).toEqual(['1', '3'])
    const form = againFormOf(pages, cards)
    expect([...form.pages]).toEqual(['line-1:1', 'line-1:2', 'line-1:MEASUREMENTS', 'line-2:1'])
    expect([...form.cards]).toEqual(['1', '3'])
    expect(form.reason).toBeNull()
    expect([...toggledIn(form.cards, '1')]).toEqual(['3'])
  })

  it('waits: nothing ticked · no reason · a small change with no words or more than 140 · the right', () => {
    const form = againFormOf(pages, cards)
    expect(againHeldOf({ may: true, form: { ...form, pages: new Set(), cards: new Set() }, busy: false })).toEqual({ key: 'again.held.tick' })
    expect(againHeldOf({ may: true, form, busy: false })).toEqual({ key: 'again.held.why' })
    expect(againHeldOf({ may: true, form: { ...form, reason: 'SMALL_CHANGE', note: '  ' }, busy: false })).toEqual({ key: 'again.held.note' })
    expect(againHeldOf({ may: true, form: { ...form, reason: 'SMALL_CHANGE', note: 'x'.repeat(NOTE_MAX + 1) }, busy: false })).toEqual({ key: 'again.held.noteLong', params: { max: 140 } })
    expect(againHeldOf({ may: true, form: { ...form, reason: 'SMALL_CHANGE', note: 'The chest logo is 2 cm bigger' }, busy: false })).toBeNull()
    expect(againHeldOf({ may: true, form: { ...form, reason: 'LOST' }, busy: false })).toBeNull()
    expect(againHeldOf({ may: false, form: { ...form, reason: 'LOST' }, busy: false })).toEqual({ key: 'held.noRight' })
  })

  it('owb-ss-lm2b — the floor said a page is lost: the window opens on "Lost"; each piece counts its baskets on the floor', () => {
    const lost = [card('1', { salesOrderLineId: 'line-1' }), card('3', { salesOrderLineId: 'line-1', pageLost: true }), card('5', { salesOrderLineId: 'line-2' })]
    expect(againFormOf(pages, lost).reason).toBe('LOST')
    expect(againFormOf(pages, cards).reason).toBeNull()
    expect(againPiecesOf(pages, lost).map((piece) => [piece.salesOrderLineId, piece.pages.map((page) => page.key), piece.baskets])).toEqual([
      ['line-1', ['line-1:1', 'line-1:2', 'line-1:MEASUREMENTS'], 2],
      ['line-2', ['line-2:1'], 1],
    ])
    expect(pages[0]).toMatchObject({ fileId: 'file-1', contentType: 'application/pdf' })
  })

  it('the body: the reason, the words only on a small change, the ticked pages and cards in order', () => {
    const form = { ...againFormOf(pages, cards), pages: new Set(['line-1:2']), cards: new Set(['3']) }
    expect(againBodyOf({ ...form, reason: 'DAMAGED', note: 'not sent' }, pages, cards)).toEqual({ reason: 'DAMAGED', pages: [{ salesOrderLineId: 'line-1', page: 2 }], cards: [{ bundleId: '3' }] })
    expect(againBodyOf({ ...form, reason: 'SMALL_CHANGE', note: ' The chest logo is 2 cm bigger ' }, pages, cards)).toEqual({ reason: 'SMALL_CHANGE', note: 'The chest logo is 2 cm bigger', pages: [{ salesOrderLineId: 'line-1', page: 2 }], cards: [{ bundleId: '3' }] })
    expect(againBodyOf({ ...form, reason: null }, pages, cards)).toBeNull()
    // owr-s3-6: the measurement page prints with its kind (page 1); a design page names none
    expect(againBodyOf({ ...form, pages: new Set(['line-1:1', 'line-1:MEASUREMENTS']), reason: 'LOST' }, pages, cards)?.pages).toEqual([
      { salesOrderLineId: 'line-1', page: 1 },
      { salesOrderLineId: 'line-1', page: 1, kind: 'MEASUREMENTS' },
    ])
  })

  it('owr-s3-6: "Print this page again…" from the measurement page ticks only it; a code on a measurement page sits bottom right when nobody placed it', () => {
    const form = againFormOnlyOf(pages, { salesOrderLineId: 'line-1', page: 1, kind: 'MEASUREMENTS' })
    expect([...form.pages]).toEqual(['line-1:MEASUREMENTS'])
    expect(againPagesWith(pages, PREVIEW.pages, { salesOrderLineId: 'line-1', page: 1, kind: 'MEASUREMENTS' })).toEqual(pages)
    expect(codeWordsOf(null, A4_UPRIGHT, 'MEASUREMENTS')).toMatchObject({ region: 'BOTTOM_RIGHT', mm: 36, by: null })
    expect(codeWordsOf(null, A4_UPRIGHT)).toMatchObject({ region: 'TOP_RIGHT' })
  })
})
