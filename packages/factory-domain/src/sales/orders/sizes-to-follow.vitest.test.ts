import { describe, expect, it } from 'vitest'
import { planStopIssues } from '../../core/overrides'
import { printProblems } from '../../production/print-start/checks'
import { taxable } from '../../tax/vat-treatment'
import { acceptPlanOf, ACCEPT_WORDS, countedRow, countOfRow, type AcceptLineFacts } from '../portal-ordering/office'
import { planSplit, type SplitPlan } from '../orders-depth/rules'
import { priceVersion, type MoneyLine } from '../quotes/quotes'
import { orderProgress, releasedPiecesOf } from './orders'
import { NOBODY_PASSES, ORDER_PASSABLE, orderStopCheck } from './order-stops'
import { piecesToFollow, SIZES_TO_FOLLOW, SIZES_TO_FOLLOW_WORDS } from './sizes-to-follow'

// owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"). Every figure is made up.
const rules = { marginFloorPct: '20', discountLimitPct: '15' }
const net = (lines: MoneyLine[]) => priceVersion({ basis: 'NET', currency: 'EUR', treatment: taxable(22), lines, depositPct: null, rules })

describe('a line with its count and only the sizes known so far', () => {
  it('its pieces to follow are its count less its size rows; a fee or a made-to-measure unit has none', () => {
    expect(piecesToFollow({ kind: 'SIZE_GRID', quantity: 20, sizes: [{ quantity: 5 }] })).toBe(15)
    expect(piecesToFollow({ quantity: 6, sizes: [] })).toBe(6)
    expect(piecesToFollow({ quantity: 6, sizes: [], closed: {} }), 'closed: nobody waits for its sizes').toBe(0)
    expect(piecesToFollow({ kind: 'SIZE_GRID', quantity: 5, sizes: [{ quantity: 2 }, { quantity: 3 }] })).toBe(0)
    expect(piecesToFollow({ kind: 'FEE', quantity: 2, sizes: [] })).toBe(0)
    expect(piecesToFollow({ kind: 'MADE_TO_MEASURE', quantity: 1, sizes: [] })).toBe(0)
  })

  it('says it in P’s words: the Confirm "Line N: sizes come later", the print "Line N: N pieces still follow"', () => {
    expect(SIZES_TO_FOLLOW_WORDS.confirm([2])).toBe('Line 2: sizes come later.')
    expect(SIZES_TO_FOLLOW_WORDS.confirm([1, 3])).toBe('Lines 1, 3: sizes come later.')
    expect(SIZES_TO_FOLLOW_WORDS.print(20, 8)).toBe('Line 20: 8 pieces still follow.')
    expect(SIZES_TO_FOLLOW_WORDS.print(20, 1)).toBe('Line 20: 1 piece still follows.')
  })

  it('is the order’s own warning: orders.manage passes it with a reason, nobody else; the order command passes it', () => {
    expect(ORDER_PASSABLE.has(SIZES_TO_FOLLOW)).toBe(true)
    const words = SIZES_TO_FOLLOW_WORDS.confirm([1])
    expect(planStopIssues([orderStopCheck('SIZES_TO_FOLLOW', words, () => true)], null)).toEqual([{ path: 'override/SIZES_TO_FOLLOW', message: words }])
    expect(planStopIssues([orderStopCheck('SIZES_TO_FOLLOW', words, () => true)], { reason: 'The team sends sizes on Monday', codes: ['SIZES_TO_FOLLOW'] })).toEqual([])
    expect(planStopIssues([orderStopCheck('SIZES_TO_FOLLOW', words, NOBODY_PASSES)], { reason: 'An import has no person', codes: ['SIZES_TO_FOLLOW'] })).toEqual([{ path: 'check/SIZES_TO_FOLLOW', message: words }])
  })
})

describe('the money: the count is priced at the line’s unit price (sales/quotes priceVersion, shared with quotes)', () => {
  it('prices the pieces without a size at the line’s price, beside its sizes’ own', () => {
    // 20 pieces, 5 of size 50 at its own 110.00, the other 15 at the line's 100.00: 550 + 1500 = 2050.00.
    const priced = net([{ seq: 10, unitPrice: '100', listUnitPrice: null, sizes: [{ size: '50', quantity: 5, unitPrice: '110' }], costAmount: null, quantity: 20 }])
    expect(priced.lines[0]).toMatchObject({ quantity: 20, netAmount: 205_000 })
    // Every size to follow: the count alone.
    expect(net([{ seq: 10, unitPrice: '100', listUnitPrice: null, sizes: [], costAmount: null, quantity: 6 }]).lines[0]).toMatchObject({ quantity: 6, netAmount: 60_000 })
  })

  it('keeps a quote’s money the same: its size lines send no count, a fee its own pieces', () => {
    const sized = net([{ seq: 10, unitPrice: '100', listUnitPrice: null, sizes: [{ size: '50', quantity: 2, unitPrice: null }, { size: '52', quantity: 3, unitPrice: null }], costAmount: null }])
    expect(sized.lines[0]).toMatchObject({ quantity: 5, netAmount: 50_000 })
    expect(net([{ seq: 20, unitPrice: '250', listUnitPrice: null, sizes: [], costAmount: null, quantity: 2 }]).lines[0]).toMatchObject({ quantity: 2, netAmount: 50_000 })
    expect(net([{ seq: 30, unitPrice: '250', listUnitPrice: null, sizes: [], costAmount: null, quantity: 0 }]).lines[0]).toMatchObject({ quantity: 0, netAmount: 0 })
    // A count at or under its sizes changes nothing.
    expect(net([{ seq: 10, unitPrice: '100', listUnitPrice: null, sizes: [{ size: '50', quantity: 5, unitPrice: null }], costAmount: null, quantity: 5 }]).lines[0]).toMatchObject({ quantity: 5, netAmount: 50_000 })
  })
})

describe('READY and SHIPPED count the count (sales/orders orderProgress)', () => {
  const line = { id: 'L1', seq: 10, quantity: 20, sizes: [{ size: '50', quantity: 5 }] }

  it('the pieces to follow are a row of size null, never released nor shipped: neither READY nor SHIPPED', () => {
    const progress = orderProgress({ lines: [line], inWorkOrders: [{ lineId: 'L1', size: '50', quantity: 5 }], released: [{ lineId: 'L1', size: '50', quantity: 5 }], shipped: [{ lineId: 'L1', size: '50', quantity: 5 }], invoiced: [] })
    expect(progress.rows.map((row) => [row.size, row.ordered, row.released, row.shipped, row.toShip])).toEqual([['50', 5, 5, 5, 0], [null, 15, 0, 0, 15]])
    expect(progress.lines[0]).toMatchObject({ ordered: 20, shipped: 5, toShip: 15 })
    expect([progress.released, progress.shipped]).toEqual([false, 'PARTLY'])
    expect(releasedPiecesOf([{ kind: 'SIZE_GRID', rows: progress.rows }])).toEqual({ released: 5, toRelease: 20 })
  })

  it('once the sizes come (the count is their sum) the line is as any', () => {
    const full = { ...line, sizes: [{ size: '50', quantity: 5 }, { size: '52', quantity: 15 }] }
    const done = orderProgress({ lines: [full], inWorkOrders: [], released: [{ lineId: 'L1', size: '50', quantity: 5 }, { lineId: 'L1', size: '52', quantity: 15 }], shipped: [{ lineId: 'L1', size: '50', quantity: 5 }, { lineId: 'L1', size: '52', quantity: 15 }], invoiced: [] })
    expect(done.rows.map((row) => row.size)).toEqual(['50', '52'])
    expect([done.released, done.shipped]).toEqual([true, 'ALL'])
  })

  it('a line closed short closes its pieces to follow too', () => {
    const closed = orderProgress({ lines: [line], inWorkOrders: [], released: [], shipped: [{ lineId: 'L1', size: '50', quantity: 5 }], invoiced: [], closedShort: new Set(['L1']) })
    expect(closed.rows.map((row) => [row.size, row.toShip, row.closedShort])).toEqual([['50', 0, 0], [null, 0, 15]])
    expect(closed.shipped).toBe('ALL')
  })
})

describe('the office Confirm takes a counted row as an order line whose sizes follow (acceptPlanOf `sizesToFollow`)', () => {
  const row = (over: Partial<AcceptLineFacts> & Pick<AcceptLineFacts, 'id' | 'seq' | 'kind'>): AcceptLineFacts => ({ styleId: 'S', colourwayId: 'C', sizes: [], quantity: null, byPerson: false, peopleSizes: [], note: null, ownWords: null, colourText: null, ...over })
  const total = row({ id: 't', seq: 1, kind: 'DESCRIBED', quantity: 6 })
  const people = row({ id: 'p', seq: 2, kind: 'DESCRIBED', byPerson: true, peopleSizes: ['50', null, '50'] })
  const sheet = row({ id: 's', seq: 3, kind: 'DESCRIBED', byPerson: true, peopleSizes: [] })

  it('a row’s count: its people, else its total; none for people only in a sheet', () => {
    expect([countOfRow(total), countOfRow(people), countOfRow(sheet)]).toEqual([6, 3, null])
    expect([countedRow(total), countedRow(people), countedRow(sheet)]).toEqual([true, true, false])
    expect(countedRow({ ...total, styleId: null })).toBe(false)
  })

  it('held or refused as before without it; with it a line of the known sizes and its count', () => {
    expect(acceptPlanOf({ number: 'RQ-1', as: 'ORDER', lines: [total], map: [], prices: [] })).toMatchObject({ kind: 'HELD', words: ACCEPT_WORDS.unmapped([1]) })
    const plan = acceptPlanOf({ number: 'RQ-1', as: 'ORDER', lines: [total, people], map: [], prices: [{ lineId: 't', unitPrice: '90' }], sizesToFollow: true })
    expect(plan.kind).toBe('PLAN')
    if (plan.kind !== 'PLAN') return
    expect(plan.lines.map((line) => [line.requestSeq, line.sizes, line.pieces, line.unitPrice])).toEqual([
      [1, [], 6, '90'],
      [2, [{ size: '50', quantity: 2 }], 3, undefined],
    ])
  })

  it('a mapped row with no sizes typed: the same; several lines still name their sizes; people only in a sheet stay refused', () => {
    const into = [{ styleId: 'S2', colourwayId: 'C2' }]
    const mapped = acceptPlanOf({ number: 'RQ-1', as: 'ORDER', lines: [total, people], map: [{ lineId: 't', into }, { lineId: 'p', into }], prices: [], sizesToFollow: true })
    expect(mapped.kind === 'PLAN' ? mapped.lines.map((line) => [line.styleId, line.sizes.length, line.pieces]) : mapped).toEqual([['S2', 0, 6], ['S2', 1, 3]])
    expect(mapped.kind === 'PLAN' ? mapped.warnings : null).toEqual([])
    expect(acceptPlanOf({ number: 'RQ-1', as: 'ORDER', lines: [total], map: [{ lineId: 't', into: [...into, ...into] }], prices: [], sizesToFollow: true })).toMatchObject({ kind: 'INVALID', words: ACCEPT_WORDS.sizesOfEach(1) })
    expect(acceptPlanOf({ number: 'RQ-1', as: 'ORDER', lines: [sheet], map: [{ lineId: 's', into }], prices: [], sizesToFollow: true })).toMatchObject({ kind: 'INVALID', words: ACCEPT_WORDS.sizesInSheet(3) })
  })

  it('never a quote: a quote names its sizes', () => {
    expect(acceptPlanOf({ number: 'RQ-1', as: 'QUOTE', lines: [total], map: [{ lineId: 't', into: [{ styleId: 'S', colourwayId: 'C' }] }], prices: [], sizesToFollow: true })).toMatchObject({ kind: 'INVALID', words: ACCEPT_WORDS.sizesOfTotal(1, 6) })
  })
})

describe('Print and start: a line whose sizes follow prints its known sizes, the rest a warning (production/print-start checks)', () => {
  it('is a WARN that refuses nothing and asks no reason', () => {
    const answer = printProblems([], [{ code: 'SIZES_TO_FOLLOW', workOrderNumber: null, words: SIZES_TO_FOLLOW_WORDS.print(20, 8) }])
    expect(answer).toEqual({ problems: [{ code: 'SIZES_TO_FOLLOW', class: 'WARN', workOrderNumber: null, words: 'Line 20: 8 pieces still follow.' }], refused: false, needsMaterialReason: false, overrideCodes: [] })
  })
})

describe('a split moves sizes only: the pieces still to follow stay on the order split (orders-depth planSplit)', () => {
  const line = { id: 'L1', seq: 10, kind: 'SIZE_GRID', closedShort: false, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 1 }], hasDeliveries: false, hasOptions: false, toFollow: 7 }

  it('some sizes move: the line keeps the rest; every known size moves: it keeps no size row, never leaves, never moves whole', () => {
    const some = planSplit([line], [{ lines: [{ lineId: 'L1', sizes: [{ size: '50', quantity: 2 }] }] }]) as SplitPlan
    expect(some.parts[0]).toEqual([{ lineId: 'L1', seq: 10, whole: false, sizes: [{ size: '50', quantity: 2 }] }])
    expect([...some.remaining]).toEqual([['L1', [{ size: '52', quantity: 1 }]]])
    const all = planSplit([line], [{ lines: [{ lineId: 'L1' }] }]) as SplitPlan
    expect(all.parts[0]).toEqual([{ lineId: 'L1', seq: 10, whole: false, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 1 }] }])
    expect([...all.remaining]).toEqual([['L1', []]])
    expect(all.leaving).toEqual([])
    // Without pieces to follow the same move takes the line whole (as before).
    const plain = planSplit([{ ...line, toFollow: 0 }, { ...line, id: 'L2', seq: 20, toFollow: 0 }], [{ lines: [{ lineId: 'L1' }] }]) as SplitPlan
    expect([plain.parts[0]![0]!.whole, plain.leaving]).toEqual([true, ['L1']])
  })
})
