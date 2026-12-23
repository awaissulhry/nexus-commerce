import { describe, expect, it } from 'vitest'
import type { Order } from '../../api'
import type { PrintPreview } from '../print/api'
import { problemPhraseOf } from '../print/model'
import { nextKeyOf } from '../view/overview/FlowParts'
import { openPointsOf } from '../overview/model'
import { pWaitsOf } from '../overview/waits'
import { missingRowsOf, printIsNext, saysWhatIsMissing, type BeforePrint } from './model'

const problem = (code: string, cls: 'LAW' | 'WARN' | 'STRUCTURE', params?: Record<string, string | number>): PrintPreview['problems'][number] => ({ code, class: cls, workOrderNumber: null, words: code, ...(params ? { params } : {}) })
const line = (seq: number, priceToFollow: boolean, closedShort = false) => ({ seq, priceToFollow, closedShort }) as unknown as Order['lines'][number]

describe('what an order lacks before the print', () => {
  it('says first what stops the print, each with the people whose job it is, and the same thing once', () => {
    const rows = missingRowsOf({ state: 'READY', problems: [problem('MATERIAL', 'WARN'), problem('CERTIFICATE', 'LAW'), problem('MATERIAL', 'WARN')] }, [])
    expect(rows.map((row) => [row.code, row.solver, row.stops, row.count])).toEqual([['CERTIFICATE', 'COMPLIANCE', true, 1], ['MATERIAL', 'WAREHOUSE', false, 2]])
  })
  it('keeps a problem with its own line as its own row', () => {
    expect(missingRowsOf({ state: 'READY', problems: [problem('SIZES_TO_FOLLOW', 'WARN', { line: 1, count: 2 }), problem('SIZES_TO_FOLLOW', 'WARN', { line: 2, count: 1 })] }, [])).toHaveLength(2)
  })
  it('the same thing of several products is one row that names them all', () => {
    const of = (id: string) => ({ ...problem('CERTIFICATE', 'LAW'), product: { id, code: id } })
    const rows = missingRowsOf({ state: 'READY', problems: [of('st-1'), of('st-2'), of('st-1')] }, [])
    expect(rows.map((row) => [row.code, row.products.map((product) => product.code)])).toEqual([['CERTIFICATE', ['st-1', 'st-2']]])
  })
  it('a product without sizes of its own: its certificate needs the sizes first, and that is said', () => {
    const of = (id: string, params?: Record<string, number>) => ({ ...problem('CERTIFICATE', 'LAW', params), product: { id, code: id } })
    const rows = missingRowsOf({ state: 'READY', problems: [of('st-1', { noSizes: 1 }), of('st-2', { noSizes: 1 }), of('st-3')] }, [])
    expect(rows.map((row) => [problemPhraseOf(row.problem!)?.key, row.products.length])).toEqual([['start.problem.CERTIFICATE_NO_SIZES', 2], ['start.problem.CERTIFICATE', 1]])
  })
  it('a made-to-measure piece asks for its measures on this order, never for a size of the product', () => {
    const [row] = missingRowsOf({ state: 'READY', problems: [problem('SIZE_RANGE', 'WARN', { line: 30, size: 'made to measure', range: '' })] }, [])
    expect(row).toMatchObject({ solver: 'OFFICE' })
    expect(problemPhraseOf(row!.problem!)?.key).toBe('start.problem.SIZE_MEASURED')
    expect(missingRowsOf({ state: 'READY', problems: [problem('SIZE_RANGE', 'WARN', { line: 30, size: '64', range: '50, 52' })] }, [])[0]).toMatchObject({ solver: 'PRODUCTS' })
  })
  it('names the lines whose price comes later, never as a stop, also when the print is not read', () => {
    expect(missingRowsOf(null, [line(1, false), line(2, true), line(3, true, true)])).toEqual([expect.objectContaining({ code: 'PRICE', solver: 'FINANCE', stops: false, names: ['2'], count: 1 })])
  })
  it('takes the names once a read brings them', () => {
    expect(missingRowsOf({ state: 'READY', problems: [problem('MATERIAL', 'WARN')] }, [], { materials: ['Seed leather', 'Seed lining'] })[0]?.names).toEqual(['Seed leather', 'Seed lining'])
  })
  it('says that there is no list of materials, never that nothing is missing', () => {
    expect(missingRowsOf({ state: 'READY', problems: [] }, [], { planned: false }).map((row) => row.code)).toEqual(['NO_MATERIAL_LIST'])
    expect(missingRowsOf({ state: 'READY', problems: [] }, [], { planned: true })).toEqual([])
    // A check that says some material is short says enough: one sentence, not two that disagree.
    expect(missingRowsOf({ state: 'READY', problems: [problem('MATERIAL', 'WARN')] }, [], { planned: false }).map((row) => row.code)).toEqual(['MATERIAL'])
  })
  it('is said only for a confirmed order that never printed', () => {
    expect(saysWhatIsMissing({ status: 'CONFIRMED', chain: { printedAt: null } } as unknown as Order)).toBe(true)
    expect(saysWhatIsMissing({ status: 'CONFIRMED', chain: { printedAt: '2026-01-01T00:00:00Z' } } as unknown as Order)).toBe(false)
    expect(saysWhatIsMissing({ status: 'IN_PRODUCTION', chain: { printedAt: null } } as unknown as Order)).toBe(false)
  })
})

describe('one answer on the whole page: what is next, and what waits', () => {
  const before = (over: Partial<BeforePrint> = {}): BeforePrint => ({ rows: [], materials: null, checks: 'read', stops: 0, ...over })
  const stopped = before({ rows: missingRowsOf({ state: 'READY', problems: [problem('NOT_RELEASED', 'STRUCTURE'), problem('MATERIAL', 'WARN')] }, [line(1, true)]), stops: 1 })
  const print = (page: BeforePrint) => pWaitsOf({ status: 'CONFIRMED', printedAt: null, print: { stops: page.stops, next: printIsNext(page) } }, { production: true, money: true, shipments: true, holdWork: false, sendDesign: false, answerFloor: false, recordPayment: false, manage: true, print: true, printAgain: false, ship: false })[0]!
  it('the print is the next step only while nothing stops it; a thing that can wait does not stop it', () => {
    expect([printIsNext(before()), printIsNext(stopped), printIsNext(before({ checks: 'reading' })), printIsNext(before({ checks: 'failed' })), printIsNext(null)]).toEqual([true, false, false, true, true])
    expect(nextKeyOf('CONFIRMED', false, { printStops: 1 })).toBe('next.printStops')
    expect(nextKeyOf('CONFIRMED', false, { printReading: true })).toBe('next.printReading')
    expect(nextKeyOf('CONFIRMED', false, {})).toBe('next.CONFIRMED')
    // Printed, on hold, or a reader who does not print: their own words stay.
    expect(nextKeyOf('CONFIRMED', false, { printStops: 1, printed: true })).toBe('next.printed')
    expect(nextKeyOf('CONFIRMED', true, { printStops: 1 })).toBe('lm.next.salesPrints')
  })
  it('the waiting row of the print says that it waits, and is nobody’s turn while something stops it', () => {
    expect(print(stopped)).toMatchObject({ kind: 'NOT_PRINTED', mine: false, words: { phrase: { key: 'waits.row.printStops', params: { count: 1 } } } })
    expect(print(before())).toMatchObject({ mine: true, words: { phrase: { key: 'waits.row.notPrinted' } } })
  })
  it('"Open points" counts everything that is open here, each once', () => {
    const card = { todo: [{ kind: 'NOT_PRINTED' }], still: [], also: [{ kind: 'LINES_WAIT' }, { kind: 'DEPOSIT' }], onUs: [] }
    expect(openPointsOf(0, card, stopped)).toBe(2 + 3)
    expect(openPointsOf(0, card, before())).toBe(3)
    // A price that is missing is one point, also when a row of the list says it too.
    expect(openPointsOf(1, { ...card, onUs: [{ kind: 'NO_PRICE' }] }, stopped)).toBe(1 + 2 + 2)
    expect(openPointsOf(0, { todo: [], still: [], also: [] }, null)).toBe(0)
    expect(openPointsOf(null, null, null)).toBeNull()
  })
})
