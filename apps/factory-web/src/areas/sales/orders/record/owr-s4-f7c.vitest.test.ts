import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { OrderLine } from '../api'
import { promiseProblems } from '../model'
import { order } from '../_demo/fixtures'
import { EMPTY_DRAFT } from './lines-draft'
import { flowLineSubOf, flowSizesOf, type CardRow } from './lines-table'
import { ORDER_FLOW_NS } from './flow-words'
import { PROMISE_SAME_DAY } from './view/Dialogs'

/**
 * owr-s4-f7c (the lead's items after the last F9 / F7 walk, 2026-12-05; look/S4.md "Seen, not S4's rows") — the design face as P says it:
 *  1 a made-to-measure line's Sizes: "Made to measure", never "1 unit · base size 52" (P rec.js:372);
 *  2 a line whose sizes follow (ov2b): "Sizes come later", never "–"; the Line cell's second line "Mockup: <file>" / "No mockup yet"
 *    (P rec.js:371);
 *  3 the promise window with the same day closes, as P's promiseSet (no "It is the promise already");
 *  4 the Lines head has no "More ▾" for who changes lines: each of its acts has a door elsewhere (named in LinesHead); a reader on
 *    the read table keeps it (owr-s4-f7c-more: the planner's Make work orders…; owr-s4-f7c-more.vitest renders both sides).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const base = order().lines.find((line) => line.kind === 'SIZE_GRID')!
const rowOf = (over: Partial<OrderLine>): CardRow => ({ kind: 'line', key: base.id, line: { ...base, ...over }, removed: false, typeable: true })
const FILE = { fileId: 'f-1', name: 'Race-suits-2027-mockup-3.jpg', contentType: 'image/jpeg', sizeBytes: 1000 }

describe('1 + 2: the design face\'s Sizes cell (P rec.js:372)', () => {
  it('a made-to-measure unit says "Made to measure" — its base size is not the cell\'s words', () => {
    expect(flowSizesOf(rowOf({ kind: 'MADE_TO_MEASURE', baseSize: '52', quantity: 1, sizes: [] }), ['50', '52'], EMPTY_DRAFT)).toEqual({ kind: 'mtm' })
  })
  it('a line with its sizes says them; one with no size named while they follow says "Sizes come later"', () => {
    const sized = rowOf({ sizes: [{ ...base.sizes[0]!, size: '50', quantity: 2 }], quantity: 2 })
    expect(flowSizesOf(sized, ['50', '52'], EMPTY_DRAFT)).toEqual({ kind: 'sizes', words: '50 2' })
    expect(flowSizesOf(rowOf({ sizes: [{ ...base.sizes[0]!, size: null, quantity: 1 }], quantity: 1 }), ['50', '52'], EMPTY_DRAFT)).toEqual({ kind: 'later' })
  })
  it('SOME sizes named and the rest to follow keeps "50 2" (P has no design for it: named); a closed line waits for nothing', () => {
    expect(flowSizesOf(rowOf({ sizes: [{ ...base.sizes[0]!, size: '50', quantity: 2 }], quantity: 5 }), ['50'], EMPTY_DRAFT)).toEqual({ kind: 'sizes', words: '50 2' })
    const closed = rowOf({ sizes: [{ ...base.sizes[0]!, size: null, quantity: 1 }], closedShort: { quantity: 1, at: null, byId: null, reason: null, reasonCode: null } })
    expect(flowSizesOf(closed, ['50'], EMPTY_DRAFT)).toBeNull()
  })
  it('the cell draws those words: record.madeToMeasure, the sizes, owr.lines.sizesLater — no ruler, no base size on the design face', () => {
    const table = read('./view/lines/StyleTable.tsx')
    const cell = table.slice(table.indexOf('function SizesCell('), table.indexOf('// ---- end owr-s2-4 step 3', table.indexOf('function SizesCell(')))
    expect(cell).toContain("said?.kind === 'mtm' ? t('record.madeToMeasure') : said?.kind === 'sizes' ? said.words : said?.kind === 'later' ? f('owr.lines.sizesLater') : null")
    expect(cell).not.toMatch(/lines\.mtm\.unit|Ruler/)
  })
})

describe('2: the Line cell\'s second line on the design face (P rec.js:371)', () => {
  it('made to measure: its pieces · made to measure', () => {
    expect(flowLineSubOf(rowOf({ kind: 'MADE_TO_MEASURE', baseSize: '52', quantity: 1, sizes: [], artwork: [FILE] }), 1)).toEqual({ kind: 'mtm', count: 1 })
  })
  it('a line with a mockup: "Mockup: <its newest file>"; one the read says has none: "No mockup yet"', () => {
    expect(flowLineSubOf(rowOf({ artwork: [FILE, { ...FILE, fileId: 'f-0', name: 'older.pdf' }], hasMockup: true }), 3)).toEqual({ kind: 'mockup', name: 'Race-suits-2027-mockup-3.jpg' })
    expect(flowLineSubOf(rowOf({ artwork: [], hasMockup: false }), 3)).toEqual({ kind: 'noMockup' })
  })
  it('a read that does not say, a mockup the reader may not open, a new row: the pieces, as before', () => {
    expect(flowLineSubOf(rowOf({ artwork: [], hasMockup: undefined }), 3)).toEqual({ kind: 'pieces', count: 3 })
    expect(flowLineSubOf(rowOf({ artwork: [], hasMockup: true }), 3)).toEqual({ kind: 'pieces', count: 3 })
    const fresh: CardRow = { kind: 'new', key: 'n-1', row: { key: 'n-1', styleId: 's', colourwayId: 'c', colour: 'BLK · Black', style: { code: 'S', name: 'S' }, sizes: { '50': 2 }, price: '', description: '', note: '' } }
    expect(flowLineSubOf(fresh, 2)).toEqual({ kind: 'pieces', count: 2 })
  })
  it('the cell says them in the flow\'s words', () => {
    const table = read('./view/lines/StyleTable.tsx')
    expect(table).toContain("sub.kind === 'mockup' ? f('owr.lines.mockup', { name: sub.name }) : sub.kind === 'noMockup' ? f('owr.lines.noMockup')")
  })
  it('the words in en and it', () => {
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.lines.sizesLater']).toBe('Sizes come later')
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.lines.mockup']).toBe('Mockup: {name}')
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.lines.noMockup']).toBe('No mockup yet')
    expect(CATALOGUE.en.orders?.['record.madeToMeasure']).toBe('Made to measure')
    for (const locale of LOCALES) for (const key of ['owr.lines.sizesLater', 'owr.lines.mockup', 'owr.lines.noMockup']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

describe('3: the promise window with the same day closes, as P (rec.js promiseSet `to === o.promised`)', () => {
  it('the same day is promiseProblems\' "same" word', () => {
    expect(promiseProblems({ date: '2026-12-25', reasonCode: null, today: '2026-12-05', current: '2026-12-25', lineIds: [], allLines: true, pastWarns: true }).date).toBe(PROMISE_SAME_DAY)
  })
  it('the press closes the window before any other check; the date never says "It is the promise already" on the design face', () => {
    const dialogs = read('./view/Dialogs.tsx')
    const go = dialogs.slice(dialogs.indexOf('const flowGo = () => {'), dialogs.indexOf('const oddDay ='))
    expect(go.indexOf('if (sameDay && !problems.lines && !problems.reasonCode) return actions?.onDialog?.(null)')).toBeGreaterThan(-1)
    expect(go.indexOf('return actions?.onDialog?.(null)')).toBeLessThan(go.indexOf('if (firstProblem) return setTried(true)'))
    expect(dialogs).toContain('error={touched && problems.date && !sameDay /* owr-s4-f7c: P never says it */ ? t(problems.date) : undefined}')
  })
})

describe('4: the Lines head has no "More ▾" on the design face for who changes lines; each act keeps a door', () => {
  it('the answer line\'s More ▾ only for a reader on the read table (owr-s4-f7c-more, pin moved); the older face keeps its ⋯', () => {
    const head = read('./view/lines/LinesHead.tsx')
    const flowFace = head.slice(head.indexOf('if (model.flow) {'), head.indexOf('if (model.flow) {') + 2200)
    expect(flowFace).toContain("more={showMore && headMoreShown(reader) ? <Menu align=\"right\" label={<>{f('lm.band.more')} <ChevronDown size={14} aria-hidden /></>}")
    expect(head).toContain("{showMore && <Menu align=\"right\" label={<MoreHorizontal size={16} aria-hidden />}")
    expect(read('./view/lines/LinesLook.tsx')).toMatch(/\{more\}/)
  })
  it('the doors: Close lines… and Reopen… in the band\'s ⋯ (the Overview\'s More ▾) and each line\'s ⋯; Make work orders… in each line\'s ⋯ and the band\'s ⋯', () => {
    const view = read('./view/OrderRecordView.tsx')
    expect(view).toContain("{ id: 'closeLines', label: t('action.closeLines'), disabled: !!closeLinesWait")
    expect(view).toContain("[{ id: 'reopenLines', label: t('action.reopenLines'), disabled: !!reopenWait")
    expect(view).toContain("...(makeInMenu(order, linesNotInProduction(order)) ? [{ id: 'make', label: t('bandMenu.makeWorkOrders')")
    const menu = read('./view/LineMenu.tsx')
    expect(menu).toContain("return actions?.onDialog?.({ kind: 'closeLines', lineIds: move.lineIds })")
    expect(menu).toContain("return actions?.onDialog?.({ kind: 'reopenLines', lineIds: move.lineIds })")
    expect(menu).toContain('return actions?.makeWorkOrders?.onOpenLine?.(move.lineId)')
  })
})
