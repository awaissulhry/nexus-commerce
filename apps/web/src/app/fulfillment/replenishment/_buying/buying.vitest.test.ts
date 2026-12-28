/** Buying — the sums, words and files of the Order window. All names are invented. */
import { describe, expect, it } from 'vitest'
import { amount, answerLines, currencyName, dueLine, inEuroWords, invoiceWords, longDay, madeWords, mailLines, openBoxes, relativeDay, sideBySide, toEuro } from './buyingWords'
import { blockOf, linesOfSheet, needsYes, placeBody, rateWords, whyNot as whyNotAt, type OrderBlock } from './orderModel'
import { footSplit } from './FootActions'
import { readCsv } from './sheetFile'
import { addPieces, isShort, piecesToMinimum, putInto, roundUp, rowDays, rowTotal, sizeGroups, sizesUnderMinimum, splitBySold, totalOf, typeCost, typeSizeCost, typeTotal } from './sizeModel'
import { typedCents } from '@/lib/typed-money'
import type { OrderRow, Plan, PlanBlock, SizeCell, SizeRow } from './types'

const cell = (label: string, over: Partial<SizeCell> = {}): SizeCell => ({ productId: `p-${label}`, sku: `T-${label}`, label, quantity: 0, unitCostCents: 1000, sold: 0, here: 0, way: 0, ...over })
const row = (cells: SizeCell[], over: Partial<SizeRow> = {}): SizeRow => ({ key: 'r1', name: 'Test jacket', colour: 'Black', sku: 'T', photoUrl: null, unitCostCents: 1000, cells, ...over })
const NOW = new Date('2027-01-07T08:00:00Z')
const whyNot = (blocks: readonly OrderBlock[], action: 'send' | 'draft') => whyNotAt(blocks, action, NOW)

describe('the size table', () => {
  it('a total is split by what sold, in whole pieces that add up', () => {
    expect(splitBySold(100, [7, 24, 29, 18, 9, 3])).toEqual([8, 27, 32, 20, 10, 3])
    for (const n of [1, 7, 33, 100, 999]) expect(splitBySold(n, [7, 24, 29, 18, 9, 3]).reduce((a, b) => a + b, 0)).toBe(n)
    expect(splitBySold(10, [0, 0, 0])).toEqual([4, 3, 3]) // nothing sold: evenly
    expect(typeTotal(row([cell('S', { sold: 1 }), cell('M', { sold: 3 })]), 8).cells.map((c) => c.quantity)).toEqual([2, 6])
  })
  it('🔴 an amount that is hidden stays hidden, a price nobody knows is not 0', () => {
    expect(rowTotal(row([cell('S', { quantity: 2 })]))).toBe(2000)
    expect(rowTotal(row([cell('S', { quantity: 2, unitCostCents: undefined })], { unitCostCents: undefined }))).toBeUndefined()
    expect(rowTotal(row([cell('S', { quantity: 2, unitCostCents: null })], { unitCostCents: null }))).toBeNull()
    expect(rowTotal(row([cell('S', { quantity: 0, unitCostCents: null }), cell('M', { quantity: 1 })], { unitCostCents: null, costPerSize: true }))).toBe(1000)
    expect(totalOf([row([cell('S', { quantity: 1 })]), row([cell('S', { quantity: 1, unitCostCents: undefined })], { unitCostCents: undefined })])).toBeUndefined()
    expect([amount(undefined), amount(null), amount(0)]).toEqual(['Hidden', 'Not known', '€0.00'])
  })
  it('one price for all sizes, or one size apart', () => {
    const r = typeCost(row([cell('S', { quantity: 1 }), cell('M', { quantity: 1 })]), 500)
    expect(rowTotal(r)).toBe(1000)
    expect(rowTotal(typeSizeCost(r, 1, 900))).toBe(1400)
  })
  it('under 30 days after this order is short; no sales says nothing', () => {
    expect(isShort(cell('XXL', { sold: 16, here: 15 }))).toBe(true)
    expect(isShort(cell('XXL', { sold: 16, here: 15, quantity: 2 }))).toBe(false)
    expect(isShort(cell('S', { sold: 0 }))).toBe(false)
    expect(rowDays(row([cell('S', { sold: 30, here: 10, way: 5, toFba: 5, quantity: 10 })]))).toBe(30)
  })
  it('"Add 4 pieces" to reach the minimum: to the two sizes that sell best', () => {
    const r = row([cell('S', { sold: 3, quantity: 5 }), cell('M', { sold: 9, quantity: 10 }), cell('L', { sold: 14, quantity: 15 })], { unitCostCents: 1850 })
    expect(piecesToMinimum([r], 90_000)).toEqual({ gapCents: 34_500, pieces: 19 })
    expect(piecesToMinimum([r], 10_000)).toBeNull()
    expect(addPieces(r, 5).cells.map((c) => c.quantity)).toEqual([5, 12, 18])
  })
  it('a size under what the supplier makes at once: said, and rounded up in whole packs; 0 stays 0', () => {
    const rows = [row([cell('S', { quantity: 3, minimum: 20, casePack: 12 }), cell('M', { quantity: 0, minimum: 20 }), cell('L', { quantity: 25, minimum: 20 }), cell('XL', { quantity: 3 })])]
    expect(sizesUnderMinimum(rows)).toBe(1)
    expect(roundUp(rows)[0].cells.map((c) => c.quantity)).toEqual([24, 0, 25, 3])
    expect(sizesUnderMinimum(roundUp(rows))).toBe(0)
  })
  it('the same sizes stand under one head; lines from a file go into the table', () => {
    const a = row([cell('S'), cell('M')]); const b = row([cell('48')], { key: 'r2' }); const c = row([cell('S'), cell('M')], { key: 'r3' })
    expect(sizeGroups([a, b, c]).map((g) => [g.labels, g.rows.map((r) => r.at)])).toEqual([[['S', 'M'], [0, 2]], [['48'], [1]]])
    const next = putInto([a], [row([cell('M', { quantity: 8 })]), row([cell('48', { quantity: 1 })], { key: 'r2' })])
    expect(next.map((r) => r.cells.map((x) => x.quantity))).toEqual([[0, 8], [1]])
  })
})

describe('words', () => {
  it('currencies stand side by side and are never added', () => {
    expect(sideBySide([{ currency: 'USD', cents: 1_145_000 }, { currency: 'EUR', cents: 83_250 }, { currency: 'USD', cents: 553_800 }])).toBe('$16,988.00 + €832.50')
    expect(sideBySide([{ currency: 'USD', cents: undefined }, { currency: 'EUR', cents: 100 }])).toBe('Hidden')
    expect(toEuro(116, 'USD', [{ currency: 'USD', perEuro: 1.16 }])).toBe(100)
    expect([toEuro(100, 'CNY', []), toEuro(undefined, 'CNY', []), inEuroWords(null, 'CNY'), inEuroWords(987_100, 'USD')]).toEqual([null, undefined, '≈ € not known', '≈ €9,871'])
    expect(rateWords([{ currency: 'USD', perEuro: 1.16 }], '2027-01-06', ['USD', 'CNY'], NOW)).toBe('€1 = $1.16 · rate of 6 Jan · no rate for yuan')
    expect(openBoxes([{ currency: 'CNY', orders: 3, cents: 8_440_000, euroCents: null }])[0]).toMatchObject({ label: 'Open in yuan', hint: '3 orders · no rate for euro' })
    expect(currencyName('SGD')).toBe('SGD')
  })
  it('days are the days of the business', () => {
    expect([longDay('2027-01-11', NOW), relativeDay('2027-01-07T01:00:00Z', NOW), relativeDay('2027-01-06', NOW), relativeDay('2027-01-08', NOW), longDay(null)]).toEqual(['Mon 11 Jan', 'Today', 'Yesterday', 'Tomorrow', 'Not set'])
    expect(relativeDay('2027-01-06T23:30:00Z', NOW)).toBe('Today') // 00:30 in Rome
    expect(madeWords({ at: '2027-01-06T10:00:00Z', source: 'SUGGESTIONS', by: 'Test person' }, NOW)).toBe('Made by Test person from Suggestions, yesterday')
    expect(madeWords({ at: '2027-01-05T10:00:00Z', source: null, by: null }, NOW)).toBe('Made Tue 5 Jan')
  })
  it('mail, answer, day and invoice of a row', () => {
    const o = (over: Partial<OrderRow>) => ({ group: 'with-supplier', state: 'sent', deleted: null, sentAt: '2026-12-28T10:00:00Z', mail: { word: 'sent', at: null, to: null, reason: null, days: null }, answer: { word: 'none', at: null, by: null, date: null, reason: null }, due: { date: '2027-01-15', lateDays: 0, cameLateDays: null, cameAt: null }, received: 0, pieces: 60, ...over }) as OrderRow
    expect(mailLines(o({ mail: { word: 'not_opened', at: null, to: null, reason: null, days: 10 } }), NOW)).toEqual({ first: '28 Dec', second: 'Not opened · 10 days', tone: 'warning' })
    expect(mailLines(o({ sentAt: null, mail: { word: 'failed', at: '2027-01-05T09:00:00Z', to: null, reason: null, days: null } }), NOW)).toMatchObject({ first: 'Tried 5 Jan', second: 'Mail came back', tone: 'danger' })
    expect(answerLines(o({ answer: { word: 'other_date', at: '2026-12-21', by: null, date: '2027-01-26', reason: null } }), NOW)).toEqual({ first: 'Yes: 26 Jan', second: 'you asked for 15 Jan', tone: 'warning' })
    expect(answerLines(o({ state: 'confirmed' }), NOW)).toEqual({ first: 'Yes', second: 'set by hand', tone: 'success' })
    expect(dueLine(o({ due: { date: '2026-12-28', lateDays: 10, cameLateDays: null, cameAt: null } }))).toEqual({ late: 10, words: '10 days late' })
    expect(dueLine(o({ state: 'partly_received', received: 30 })).words).toBe('30 of 60 came')
    expect(invoiceWords({ state: 'differs', differenceCents: 12_000 }, 'USD')).toEqual({ words: 'Invoice +$120.00', tone: 'bad' })
    expect(invoiceWords({ state: 'differs' }, 'USD').words).toBe('Invoice differs')
  })
})

describe('the Order window', () => {
  const limit: Plan['limit'] = { always: false, euroCents: 800_000, askedPerson: 'Test person', mayApprove: false }
  const block = (over: Partial<PlanBlock> = {}): OrderBlock => blockOf({ key: 's1', order: null, supplier: { id: 's1', name: 'Test factory', country: null, contact: null, active: true, days: 30 }, currency: 'EUR', warehouseId: 'w', date: '2027-02-01', emailTo: 'a@factory.test', language: 'en', notes: null, shipToAddress: null, loose: [], rows: [row([cell('S'), cell('M', { quantity: 40 })])], waiting: [], suggestions: [], more: [], ...over })
  it('who must say yes: over the limit in euro, or nobody knows the rate', () => {
    expect(needsYes(block(), limit, [])).toBe(false)
    expect(needsYes(block({ rows: [row([cell('M', { quantity: 900 })])] }), limit, [])).toBe(true)
    expect(needsYes(block({ currency: 'CNY' }), limit, [])).toBe(true)
    // Who may approve waits too: the server asks for a second look, whoever pressed.
    expect(needsYes(block({ rows: [row([cell('M', { quantity: 900 })])] }), { ...limit, mayApprove: true }, [])).toBe(true)
  })
  it('why the button is grey', () => {
    expect(whyNot([], 'send')).toBe('Pick a supplier and a product first')
    expect(whyNot([block({ rows: [row([cell('S')])] })], 'send')).toBe('Type how many pieces first')
    expect(whyNot([block({ date: null })], 'send')).toBe('Set the day first')
    expect(whyNot([block({ date: null })], 'draft')).toBeNull()
    expect(whyNot([block({ emailTo: 'nope' })], 'send')).toMatch(/e-mail/)
    expect(whyNot([block({ emailTo: '' })], 'send')).toBeNull()
  })
  it('🔴 only sizes with pieces go out, and a price that is hidden is not sent as 0', () => {
    const body = placeBody([block({ rows: [row([cell('S'), cell('M', { quantity: 40, unitCostCents: undefined, note: 'x' })], { unitCostCents: undefined })] })], 'send', 'SUGGESTIONS')
    expect(body.blocks[0].lines).toEqual([{ productId: 'p-M', sku: 'T-M', quantity: 40, note: 'x' }])
    expect(placeBody([{ ...block(), place: { city: ' Verona ', addressLines: ['Via Test 1', ''] } }], 'draft', 'HAND').blocks[0].shipToAddress).toEqual({ city: 'Verona', addressLines: ['Via Test 1'] })
  })
  it('lines from a file: heads in any language, a title above, "1.200" pieces, a comma price', () => {
    const sheet = readCsv('Price list 2027;;\nCodice;Quantità;Prezzo\nT-S;1.200;"12,50"\nT-M;0;9\n;4;\nT-L;3;\n')
    expect(linesOfSheet(sheet, typedCents)).toEqual({ problem: null, notRead: [], lines: [{ sku: 'T-S', quantity: 1200, unitCostCents: 1250 }, { sku: 'T-L', quantity: 3 }] })
    expect(linesOfSheet(readCsv('a,b\n1,2'), typedCents).problem).toMatch(/SKU/)
    expect(readCsv('a,b\r\n"x, ""y""",2\r\n')).toEqual([['a', 'b'], ['x, "y"', '2']])
  })
})

describe('the foot of a window with many buttons', () => {
  it('🔴 more than fit: the first ones stay and the rest goes into "More" as a whole; on a phone all of them', () => {
    expect(footSplit(['link', 'pdf', 'print', 'trash'], 4)).toEqual({ shown: ['link', 'pdf', 'print', 'trash'], more: [] })
    expect(footSplit(['link', 'heard', 'here', 'pdf', 'print', 'cancel'], 4)).toEqual({ shown: ['link', 'heard', 'here'], more: ['pdf', 'print', 'cancel'] })
    expect(footSplit(['link', 'pdf'], 1)).toEqual({ shown: [], more: ['link', 'pdf'] })
    expect(footSplit(['link'], 1)).toEqual({ shown: ['link'], more: [] })
  })
})
