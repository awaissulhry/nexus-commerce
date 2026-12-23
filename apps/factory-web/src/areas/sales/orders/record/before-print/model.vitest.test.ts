import { describe, expect, it } from 'vitest'
import type { Order } from '../../api'
import type { PrintPreview } from '../print/api'
import { problemPhraseOf } from '../print/model'
import { nextKeyOf } from '../view/overview/FlowParts'
import { openPointsOf, openShipmentOf, partlyGoneOf } from '../overview/model'
import { lineWhereOf } from '../overview/lines-progress'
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
    // Who does not hear of it is not told of a price that is missing.
    expect(missingRowsOf(null, [line(2, true)], { hearsWaits: false })).toEqual([])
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
    // So are the sizes that come later: the lines that wait say them.
    const sizes: BeforePrint = { ...before(), rows: missingRowsOf({ state: 'READY', problems: [problem('SIZES_TO_FOLLOW', 'STRUCTURE')] }, []) }
    expect([openPointsOf(0, card, sizes), openPointsOf(0, { ...card, also: [] }, sizes)]).toEqual([3, 1])
    expect(openPointsOf(0, { todo: [], still: [], also: [] }, null)).toBe(0)
    expect(openPointsOf(null, null, null)).toBeNull()
  })
})

describe('the check of the print could not be read', () => {
  it('the next step says so, never "print" as if nothing were missing', () => {
    expect(nextKeyOf('CONFIRMED', false, { printUnread: true })).toBe('next.printUnread')
    expect(nextKeyOf('CONFIRMED', false, { printStops: 1, printUnread: true })).toBe('next.printStops')
    expect(nextKeyOf('CONFIRMED', false, {})).toBe('next.CONFIRMED')
  })
})

describe('some pieces left, others are still here', () => {
  it('says how many of each, and the next step is that of the ones that are here', () => {
    const progress = (shipped: number, released: number, closedShort = 0) => ({ ordered: 7, shipped, released, closedShort })
    expect([partlyGoneOf(progress(2, 2)), partlyGoneOf(progress(2, 4)), partlyGoneOf(progress(2, 2, 5)), partlyGoneOf(progress(7, 7))]).toEqual([{ left: 2, still: 5, here: 'MAKING' }, { left: 2, still: 5, here: 'READY' }, null, null])
    expect(nextKeyOf('SHIPPED', false, { here: 'MAKING' })).toBe('next.IN_PRODUCTION')
    expect(nextKeyOf('SHIPPED', false, { here: 'MAKING', release: true })).toBe('next.release')
    expect(nextKeyOf('SHIPPED', false, { here: 'READY', toWarehouse: true })).toBe('next.READY_TO_SHIP')
    expect(nextKeyOf('SHIPPED', false, { here: 'READY', shipment: { number: 'SH-2', packed: true } })).toBe('next.shipmentPacked')
    expect(nextKeyOf('SHIPPED', false, {})).toBe('next.SHIPPED')
  })
})

describe('the next step after the work: Quality, then the shipment that is there', () => {
  it('every basket past its last department waits for Quality; the pieces it has not released are not ready to ship', () => {
    expect(nextKeyOf('IN_PRODUCTION', false, { release: true })).toBe('next.release')
    expect(nextKeyOf('IN_PRODUCTION', false, {})).toBe('next.IN_PRODUCTION')
    const progress = (released: number) => ({ progress: { ordered: 2, inWorkOrders: 2, made: 2, released, shipped: 0, invoiced: 0, closedShort: 0 } }) as unknown as Parameters<typeof lineWhereOf>[0]
    const past = [{ card: { progress: { done: 4 } }, dept: null }] as unknown as Parameters<typeof lineWhereOf>[1]
    expect([lineWhereOf(progress(0), past), lineWhereOf(progress(1), past), lineWhereOf(progress(2), past)]).toEqual([{ kind: 'release' }, { kind: 'release' }, { kind: 'ready' }])
  })
  it('the shipment is made and its box packed: nobody is asked to choose how it ships; a ready piece on no shipment still is', () => {
    const order = (readyNow: number, ...statuses: string[]) => ({ progress: { readyNow }, chain: { shipments: statuses.map((status, place) => ({ number: `SH-${place + 1}`, status })) } })
    expect(openShipmentOf(order(0, 'SHIPPED', 'PACKED'))).toEqual({ number: 'SH-2', packed: true })
    expect(openShipmentOf(order(0, 'DRAFT'))).toEqual({ number: 'SH-1', packed: false })
    expect([openShipmentOf(order(2, 'PACKED')), openShipmentOf(order(0, 'SHIPPED')), openShipmentOf(order(0))]).toEqual([null, null, null])
    expect(nextKeyOf('READY_TO_SHIP', false, { shipment: { number: 'SH-1', packed: false } })).toBe('next.shipmentDraft')
    expect(nextKeyOf('READY_TO_SHIP', false, { shipment: { number: 'SH-1', packed: true } })).toBe('next.shipmentPacked')
    expect(nextKeyOf('READY_TO_SHIP', false, {})).toBe('next.READY_TO_SHIP')
  })
})
