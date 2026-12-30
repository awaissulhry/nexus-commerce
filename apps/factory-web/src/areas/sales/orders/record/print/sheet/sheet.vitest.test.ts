import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DepartmentAnswer } from '../../../../../../lib/department/model'
import type { PrintSheetAnswer, SheetCard } from '../api'
import { A4, CARD_MM, CARDS_PER_SHEET, cardSheetsOf, codeBoxOf, codePlaceOf, frameOf, isPdf, printMarkOf, qrTextsOf, sampleStepsOf, sheetPagesOf, sheetTitleOf, stepDepartmentOf } from './model'
import { paperScaleOf } from './paper-scale'

/**
 * owb-ss4 step 4.2 (design plan § 4.1, § 5f, § 5zj B; settles L6, L8) — the ONE print sheet, pure: the page list (the work order number
 * as QR, the code at its place or top right 20 mm, kept on the page and never under 20 mm), the card sheets of 2 × 4 (105 × 74.25 mm),
 * "Print N · date" only from 2, the steps as departments, the customer CODE only. Made-up data only.
 */

const card = (n: number, over: Partial<SheetCard> = {}): SheetCard => ({
  bundleId: `bn-${n}`,
  code: `BN-0000${n}`,
  basketNo: `B-04${String(n).padStart(2, '0')}`,
  pieces: 1,
  styleCode: 'DEMO-SUIT-01',
  label: 'Race suit',
  pictureFileId: 'pic-1',
  customerCode: 'C-ALPHA',
  dueDate: '2026-12-15',
  printNo: 1,
  steps: [{ departmentNumber: 1, shortName: 'Pattern', name: 'Pattern making', nameUr: 'پیٹرن', nameIt: null, tone: 'purple', icon: 'ruler' }],
  ...over,
})

const ANSWER: PrintSheetAnswer = {
  printId: 'print-2',
  kind: 'AGAIN',
  printedAt: '2026-11-28T09:00:00.000Z',
  order: { number: 'SO-2026-0101', customerCode: 'C-ALPHA', dueDate: '2026-12-15' },
  pages: [
    { salesOrderLineId: 'line-1', label: 'Race suit', styleCode: 'DEMO-SUIT-01', fileId: 'file-1', page: 1, contentType: 'application/pdf', qr: 'WO-2026-0041', workOrderNumber: 'WO-2026-0041', placement: null, printNo: 1 },
    { salesOrderLineId: 'line-1', label: 'Race suit', styleCode: 'DEMO-SUIT-01', fileId: 'file-1', page: 2, contentType: 'application/pdf; charset=binary', qr: 'WO-2026-0041', workOrderNumber: 'WO-2026-0041', placement: { xMm: 10, yMm: 250, sizeMm: 30 }, printNo: 2 },
    { salesOrderLineId: 'line-2', label: 'Gloves', styleCode: 'DEMO-GLV-02', fileId: 'file-2', page: 1, contentType: 'image/png', qr: 'WO-2026-0042', workOrderNumber: 'WO-2026-0042', placement: { xMm: 200, yMm: -5, sizeMm: 12 }, printNo: 3 },
  ],
  cards: Array.from({ length: 10 }, (_, index) => card(index + 1, index === 9 ? { printNo: 2 } : {})),
}

describe('the design pages', () => {
  it('one page each, in order, the work order number as QR; a PDF page is drawn by pdf.js, an image as it is', () => {
    const pages = sheetPagesOf(ANSWER)
    expect(pages.map((page) => [page.page, page.qr, page.pdf])).toEqual([[1, 'WO-2026-0041', true], [2, 'WO-2026-0041', true], [1, 'WO-2026-0042', false]])
    expect(isPdf('application/pdf')).toBe(true)
    expect(isPdf('image/jpeg')).toBe(false)
  })

  // owr-s3-24: the usual place is the design's (prototype core.js:403-405): 12.5 % of the width top right, a measurement page 17 % bottom right.
  it('the code: none placed → the design\'s usual place (top right, 12.5 % of the width); a placement is kept on the page and never under 20 mm', () => {
    expect(codePlaceOf(null)).toEqual({ xMm: 178.3, yMm: 40.1, sizeMm: 26.3 })
    expect(codePlaceOf({ xMm: 10, yMm: 250, sizeMm: 30 })).toEqual({ xMm: 10, yMm: 250, sizeMm: 30 })
    // owr-s3-6 (prototype core.js qrOf): a measurement page nobody placed carries its code bottom right, where no number stands
    // owr-s3-25 (25A): the box holds the code AND its number under it (1.17 × its width high), so its foot stays on the page
    expect(codePlaceOf(null, A4, 'MEASUREMENTS')).toEqual({ xMm: 168.8, yMm: 221.1, sizeMm: 35.7 })
    expect(codePlaceOf({ xMm: 10, yMm: 250, sizeMm: 30 }, A4, 'MEASUREMENTS')).toEqual({ xMm: 10, yMm: 250, sizeMm: 30 })
    expect(codePlaceOf({ xMm: 200, yMm: -5, sizeMm: 12 })).toEqual({ xMm: 190, yMm: 0, sizeMm: 20 })
    expect(codePlaceOf({ xMm: 0, yMm: 290, sizeMm: 40 })).toEqual({ xMm: 0, yMm: 250.2, sizeMm: 40 })
    // owb-ss4b: in the page's OWN millimetres — an A4 across (297 × 210): the usual place is at its own top right.
    expect(codePlaceOf(null, { widthMm: 297, heightMm: 210 })).toEqual({ xMm: 252.2, yMm: 28.4, sizeMm: 37.1 })
  })

  it('owb-ss4b: the design page keeps its shape on the paper, and the code sits in per cent of the page', () => {
    const whole = frameOf(A4)
    for (const [field, value] of [['left', 0], ['top', 0], ['width', 100], ['height', 100]] as const) expect(whole[field]).toBeCloseTo(value, 6)
    const across = frameOf({ widthMm: 297, heightMm: 210 })
    expect(across.width).toBe(100)
    expect(across.height).toBeCloseTo((210 * (210 / 297) / 297) * 100, 6)
    expect(across.top).toBeCloseTo((100 - across.height) / 2, 6)
    const narrow = frameOf({ widthMm: 100, heightMm: 297 })
    expect(narrow).toMatchObject({ top: 0, height: 100 })
    expect(narrow.width).toBeCloseTo((100 / 210) * 100, 6)
    const box = codeBoxOf({ xMm: 21, yMm: 29.7, sizeMm: 21 }, A4)
    expect(box.left).toBeCloseTo(10, 6)
    expect(box.top).toBeCloseTo(10, 6)
    expect(box.width).toBeCloseTo(10, 6)
    expect(box.height).toBeCloseTo(((21 * 1.17) / 297) * 100, 6) // owr-s3-25: the code and its number
  })

  it('owb-ss-f1d (fix list 1): the line\'s measurement page follows its design page — its own key (the same file and page are two pages), named a measurement page', () => {
    const design = ANSWER.pages[0]!
    const pages = sheetPagesOf({ ...ANSWER, pages: [{ ...design, kind: 'DESIGN' }, { ...design, kind: 'MEASUREMENTS', fileId: 'sheet-1', contentType: 'image/jpeg' }, { ...design, kind: 'MEASUREMENTS', fileId: 'file-1' }] })
    expect(pages.map((page) => [page.measurements, page.pdf, page.qr])).toEqual([[false, true, 'WO-2026-0041'], [true, false, 'WO-2026-0041'], [true, true, 'WO-2026-0041']])
    expect(new Set(pages.map((page) => page.key)).size).toBe(3)
    // A page of measures is the customer's own and begins at the top with its title: our words stand at its foot, never over it.
    const view = readFileSync(new URL('./view/PrintSheetView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('{page.measurements ? null : (\n        <span className="fw-psheet-head">')
    // A long foot is cut at its end: the work order's number stands first.
    expect(view).toContain("[page.workOrderNumber, page.styleCode, page.label, customerCode, t('sheet.measurementPage')].join(' · ')")
    // An answer without the kind (an older server) reads as design pages.
    expect(sheetPagesOf(ANSWER).every((page) => !page.measurements)).toBe(true)
  })

  it('"Print N · date" only from the second print on', () => {
    const marks = sheetPagesOf(ANSWER).map((page) => page.mark)
    expect(marks).toEqual([null, { printNo: 2, at: ANSWER.printedAt }, { printNo: 3, at: ANSWER.printedAt }])
    expect(printMarkOf(1, ANSWER.printedAt)).toBeNull()
  })
})

describe('the basket cards', () => {
  it('2 × 4 on an A4 sheet (105 × 74.25 mm each): 10 cards make two sheets of 8 and 2', () => {
    expect(CARDS_PER_SHEET).toBe(8)
    expect(CARD_MM).toEqual({ widthMm: 105, heightMm: 74.25 })
    const sheets = cardSheetsOf(ANSWER)
    expect(sheets.map((sheet) => sheet.length)).toEqual([8, 2])
    expect(sheets[1]![1]!.mark).toEqual({ printNo: 2, at: ANSWER.printedAt })
    expect(sheets[0]![0]!.mark).toBeNull()
  })

  it('the card: the BN code, the basket number, the customer CODE (never a name), the due date, the steps as departments with Urdu', () => {
    const first = cardSheetsOf(ANSWER)[0]![0]!
    expect(first).toMatchObject({ code: 'BN-00001', basketNo: 'B-0401', customerCode: 'C-ALPHA', dueDate: '2026-12-15' })
    expect(Object.keys(first)).not.toContain('customerName')
    expect(stepDepartmentOf(card(1).steps[0]!)).toEqual({ no: 1, tone: 'purple', icon: 'ruler', name: 'Pattern making', shortName: 'Pattern', nameUr: 'پیٹرن' })
    expect(stepDepartmentOf({ departmentNumber: 9, shortName: 'Pack', name: 'Packing', nameUr: null, nameIt: null, tone: 'not-a-tone', icon: '' })).toEqual({ no: 9, tone: 'slate', icon: '', name: 'Packing', shortName: 'Pack' })
  })

  it('a step under which Italian stands: the short Italian name of a department nobody renamed, else its own; Urdu goes first', () => {
    const step = { departmentNumber: 5, shortName: 'Quality', name: 'Quality check', nameUr: null, nameIt: 'Controllo qualità', tone: 'purple', icon: 'shield-check' }
    expect(stepDepartmentOf(step)).toMatchObject({ shortName: 'Quality', nameIt: 'Qualità' })
    expect(stepDepartmentOf({ ...step, name: 'Final look' })).toMatchObject({ nameIt: 'Controllo qualità' })
    expect(stepDepartmentOf({ ...step, nameUr: 'کوالٹی چیک' })).not.toHaveProperty('nameIt')
    // The same word is printed once, also when only the short Italian name is the same.
    expect(stepDepartmentOf({ ...step, departmentNumber: 7, shortName: 'Design', name: 'Product design', nameIt: 'Progettazione prodotto' })).not.toHaveProperty('nameIt')
    expect(stepDepartmentOf({ ...step, shortName: 'Qualità' })).not.toHaveProperty('nameIt')
  })

  it('the sample in the window speaks as the paper will: only a language that is on where it is sewn, and never the language of this page', () => {
    const rows: DepartmentAnswer[] = [
      { id: 'a', number: 2, name: 'Cutting', shortName: 'Cut', nameI18n: { it: 'Taglio', ur: 'کٹنگ' }, tone: 'orange', icon: 'scissors' },
      { id: 'b', number: 7, name: 'Product design', shortName: 'Design', nameI18n: { it: 'Progettazione prodotto' }, tone: 'indigo', icon: 'pencil' },
    ]
    const said = (languages: string[]) => sampleStepsOf([2, 7, 2, 99], rows, languages).map((step) => [step.shortName, step.nameUr ?? step.nameIt ?? null])
    expect(said(['it', 'en', 'ur'])).toEqual([['Cut', 'کٹنگ'], ['Design', null]])
    expect(said(['it', 'en'])).toEqual([['Cut', 'Taglio'], ['Design', null]])
    expect(said(['en'])).toEqual([['Cut', null], ['Design', null]])
    expect(said([])).toEqual([['Cut', null], ['Design', null]])
  })

  it('on a phone the whole sheet is drawn smaller, never a narrower sheet of the same words; on paper nothing is scaled', () => {
    expect([paperScaleOf(358), paperScaleOf(288), paperScaleOf(793.8), paperScaleOf(1400), paperScaleOf(0)]).toEqual([0.451, 0.362, 1, 1, 1])
    const css = readFileSync(new URL('./print-sheet.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media screen and \(max-width: 840px\) \{\s*\.fw-psheet-paper \{ max-width: none; zoom: var\(--fw-psheet-scale, 1\); \}/)
    expect(css.slice(css.indexOf('@media print {\n  /* Nothing'))).not.toContain('zoom')
    expect(css).not.toContain('aspect-ratio: 210 / 297')
  })

  it('owb-ss-f1d (fix list 2): a PDF picture is drawn from its first page; a picture, none, or an unknown type as it is', () => {
    const of = (over: Partial<SheetCard>) => cardSheetsOf({ ...ANSWER, cards: [card(1, over)] })[0]![0]!.picturePdf
    expect(of({ pictureContentType: 'application/pdf' })).toBe(true)
    expect(of({ pictureContentType: 'image/png' })).toBe(false)
    expect(of({ pictureContentType: null })).toBe(false)
    expect(of({ pictureFileId: null, pictureContentType: 'application/pdf' })).toBe(false)
  })

  it('every QR text once; the title says which print', () => {
    expect(qrTextsOf(ANSWER)).toHaveLength(2 + 10)
    expect(sheetTitleOf(ANSWER)).toEqual({ key: 'sheet.titleAgain', params: { number: 'SO-2026-0101' } })
    expect(sheetTitleOf({ ...ANSWER, kind: 'FIRST' }).key).toBe('sheet.titleFirst')
  })
})
