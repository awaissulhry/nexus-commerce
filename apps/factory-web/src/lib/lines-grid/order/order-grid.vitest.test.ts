import { describe, expect, it } from 'vitest'
import { orderCountsOf, orderGridLinesOf, type LineStatus, type OrderAskIn, type OrderLineIn } from './model'

const words = (en: string) => ({ en, it: en })
const facts = { product: { id: 'st-1', name: 'Race suit No. 27', code: 'RS27', own: true }, words: null, kind: null, kindName: null, picture: null, colour: { id: 'c-red', name: 'Red' }, colourText: null, material: 'Kangaroo', madeToMeasure: false, person: null, note: 'Logo back', shipTo: null, shipToAddressId: null, filesCount: 1 }
const line = (over: Partial<OrderLineIn> = {}): OrderLineIn => ({ ...facts, id: 'L1', seq: 1, sizes: [{ size: '48', pieces: 2 }], pieces: 2, sizeText: null, status: undefined, takenOut: false, ...over })
const ask = (over: Partial<OrderAskIn> = {}): OrderAskIn => ({ ...facts, id: 'A1', version: 3, status: 'ASKED', said: words('New, waits for the factory'), size: 'XS', pieces: 5, lineId: null, againOfId: null, canAskAgain: false, refuseReason: null, createdAt: '2026-12-17T10:00:00Z', missing: [], ...over })
const nothing = { cancel: false, sizes: [], colourway: null, note: null, materialText: null, shipTo: null }
const waits = (asked: Partial<NonNullable<LineStatus['asked']>>, code: LineStatus['code'] = 'CHANGE_ASKED'): LineStatus => ({ code, words: words('Change asked, waits for the factory'), request: { id: 'R1', kind: 'CHANGE', status: 'OPEN', version: 1 }, reason: null, asked: { ...nothing, ...asked } })
const rowsOf = (lines: OrderLineIn[], asks: OrderAskIn[] = []) => orderGridLinesOf({ lines, asks }).rows

describe('the rows of a confirmed order (PR 4)', () => {
  it('one row is one product in one size: a line with several sizes has a row per size, a row keeps its key when another size comes', () => {
    const rows = rowsOf([line({ id: 'L2', seq: 2, sizes: [{ size: '48', pieces: 1 }, { size: '50', pieces: 3 }], pieces: 4 }), line()])
    expect(rows.map((row) => [row.id, row.seq, row.size, row.pieces, row.lineSize, row.rowsOfLine, row.state])).toEqual([
      ['L1~48', 1, '48', 2, null, 1, 'CONFIRMED'],
      ['L2~48', 2, '48', 1, '48', 2, 'CONFIRMED'],
      ['L2~50', 2, '50', 3, '50', 2, 'CONFIRMED'],
    ])
  })
  it('pieces whose sizes come later are a row without a size; a made-to-measure unit is one row', () => {
    expect(rowsOf([line({ pieces: 6 })]).map((row) => [row.id, row.size, row.pieces])).toEqual([['L1~48', '48', 2], ['L1', null, 4]])
    expect(rowsOf([line({ madeToMeasure: true, sizes: [{ size: null, pieces: 1 }], pieces: 1 })]).map((row) => [row.id, row.size, row.pieces, row.madeToMeasure])).toEqual([['L1', null, 1, true]])
  })

  it('a change that waits stands beside what the line says now, on the row it is about only', () => {
    const rows = rowsOf([line({ sizes: [{ size: '48', pieces: 2 }, { size: '50', pieces: 3 }], pieces: 5, status: waits({ sizes: [{ size: '50', now: 3, asked: 5 }] }) })])
    expect(rows.map((row) => [row.size, row.pieces, row.asked, row.state, row.request?.id ?? null])).toEqual([['48', 2, {}, 'CONFIRMED', null], ['50', 3, { pieces: 5 }, 'CHANGE', 'R1']])
  })
  it('a change of the line as a whole (colour, note, material, address) is on every row of it', () => {
    const to = { line1: 'Via Roma 12', postalCode: '20121', city: 'Milano', country: 'IT' }
    const rows = rowsOf([line({ sizes: [{ size: '48', pieces: 2 }, { size: '50', pieces: 3 }], pieces: 5, status: waits({ colourway: { id: 'c-navy', code: 'NVY', name: 'Navy' }, note: { asked: '' }, materialText: 'Cordura', shipTo: { asked: to, addressId: null } }) })])
    expect(rows.map((row) => row.state)).toEqual(['CHANGE', 'CHANGE'])
    for (const row of rows) expect(row.asked).toEqual({ colour: 'Navy', note: '', material: 'Cordura', deliver: to })
    expect(rowsOf([line({ shipTo: to, status: waits({ shipTo: { asked: null, addressId: null } }) })])[0]!.asked).toEqual({ deliver: null })
  })
  it('a size asked to change is one row ("48 ⧗ 50"); a size more is a row of its own, with no pieces on the order yet', () => {
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 0 }, { size: '50', now: 0, asked: 2 }] }) })]).map((row) => [row.id, row.size, row.pieces, row.asked])).toEqual([['L1~48', '48', 2, { size: '50' }]])
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 0 }, { size: '50', now: 0, asked: 3 }] }) })])[0]!.asked).toEqual({ size: '50', pieces: 3 })
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '52', now: 0, asked: 1 }] }) })]).map((row) => [row.size, row.pieces, row.asked, row.state])).toEqual([['48', 2, {}, 'CONFIRMED'], ['52', null, { pieces: 1 }, 'CHANGE']])
  })
  it('a line asked to be cancelled asks all its pieces away; a counter-offer waits for the customer', () => {
    expect(rowsOf([line({ status: waits({ cancel: true }) })])[0]).toMatchObject({ state: 'CHANGE', pieces: 2, asked: { pieces: 0 } })
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 4 }] }, 'COUNTER_OFFER') })])[0]!.state).toBe('COUNTER')
  })
  it('a refused change leaves the line on the order: it is not a refused line, and it says why', () => {
    const status: LineStatus = { code: 'REFUSED', words: words('Change refused'), request: { id: 'R1', kind: 'CHANGE', status: 'REFUSED', version: 2 }, reason: 'It is cut already.', asked: null }
    expect(rowsOf([line({ status })])[0]).toMatchObject({ state: 'CHANGE_REFUSED', reason: 'It is cut already.', pieces: 2, asked: {} })
  })

  it('the new lines asked come after the order’s, the first asked first; a confirmed one is its order line, never both', () => {
    const read = { lines: [line()], asks: [ask({ id: 'A2', createdAt: '2026-12-17T11:00:00Z', status: 'REFUSED', refuseReason: 'XS is not made.', canAskAgain: true }), ask(), ask({ id: 'A3', status: 'CONFIRMED', lineId: 'L1' })] }
    const { rows, out } = orderGridLinesOf(read)
    expect(rows.map((row) => [row.id, row.state, row.lineId, row.reason])).toEqual([['L1~48', 'CONFIRMED', 'L1', null], ['A1', 'NEW', null, null], ['A2', 'REFUSED', null, 'XS is not made.']])
    expect(out).toEqual([])
    // Read a moment before its line: the ask stays on the page, never a gap.
    expect(orderGridLinesOf({ lines: [], asks: [ask({ status: 'CONFIRMED', lineId: 'L1' })] }).rows.map((row) => [row.id, row.state])).toEqual([['A1', 'CONFIRMED']])
  })
  it('nothing is deleted: lines taken out, asks taken back and refused ones asked again are in the fold, each with its way back', () => {
    const { rows, out } = orderGridLinesOf({
      lines: [line({ takenOut: true }), line({ id: 'L2', seq: 2, status: { code: 'TAKEN_OUT', words: words('Taken out'), request: null, reason: null, asked: null } })],
      asks: [ask({ status: 'WITHDRAWN', canAskAgain: true }), ask({ id: 'A2', status: 'REFUSED' }), ask({ id: 'A3', againOfId: 'A2' }), ask({ id: 'A4', status: 'WITHDRAWN' })],
    })
    expect(rows.map((row) => row.id)).toEqual(['A3'])
    expect(out.map((entry) => [entry.row.id, entry.row.state, entry.back])).toEqual([['L1~48', 'TAKEN_OUT', 'REOPEN'], ['L2~48', 'TAKEN_OUT', 'REOPEN'], ['A1', 'TAKEN_BACK', 'ASK_AGAIN'], ['A2', 'REFUSED', null], ['A4', 'TAKEN_BACK', null]])
  })

  it('the counts are the order’s own: what is asked counts as a line that waits, a line taken out nowhere', () => {
    const rows = rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 9 }, { size: '52', now: 0, asked: 1 }] }) }), line({ id: 'L2', seq: 2, takenOut: true })], [ask(), ask({ id: 'A2', status: 'REFUSED' })])
    expect(orderCountsOf(rows)).toEqual({ confirmed: 1, pieces: 2, waiting: 1 })
  })
  it('an address this reader is not told is never read as "as the order"', () => {
    expect(rowsOf([line({ shipTo: undefined })])[0]!.shipTo).toBeUndefined()
  })
})
