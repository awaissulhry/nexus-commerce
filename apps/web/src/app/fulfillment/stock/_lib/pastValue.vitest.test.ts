import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { asOfFile as movementsFile, asOfRows } from '../_movements/movementsModel'
import { asOfFile as valuationFile, asOfLocationRows } from '../_valuation/valuationModel'
import { PastValueCell } from './PastValueCell'
import { pastValue, pastValueNote, pastValueWords, type PastCostOf } from './pastValue'

const day = (cents: number) => ({ unitCostCents: cents, how: 'DAY' as const })
const now = (cents: number) => ({ unitCostCents: cents, how: 'TODAY' as const })
const of = (...rows: Array<[number, PastCostOf]>) => pastValue(rows.map(([units, cost]) => ({ units, cost })))

describe('the value of a past day', () => {
  it('🔴 adds pieces × cost, and says for how many pieces it is today’s cost and how many have none', () => {
    const v = of([10, day(4000)], [3, now(2550)], [2, null])
    expect(v).toEqual({ cents: 47650, units: 15, atToday: 3, without: 2 })
    expect(pastValueWords(v)).toBe('€476.50')
    expect(pastValueNote(v, '30 Nov')).toBe('Value on 30 Nov: pieces × the cost of one piece on that day, without VAT. For 3 pieces of 15 nobody noted the cost of that day: they count at today’s cost. 2 pieces have no cost: counted, and not in the value.')
    expect(pastValueNote(of([10, day(4000)]), '30 Nov')).toMatch(/The cost of that day is known for every piece\.$/)
  })
  it('no cost at all is "Not known", never €0.00; an empty shelf is worth €0.00', () => {
    expect(pastValueWords(of([4, null]))).toBe('Not known')
    expect(pastValueNote(of([4, null]), '30 Nov')).toMatch(/^No cost is known/)
    expect(pastValueWords(of())).toBe('€0.00')
    expect(pastValueNote(of([0, day(4000)]), '30 Nov')).toBe('No piece was on a shelf at the end of 30 Nov.')
  })
  it('🔴 the cell: the value over the cost of one piece, and today’s cost says that it is today’s', () => {
    const cell = (units: number, cost: PastCostOf) => renderToStaticMarkup(createElement(PastValueCell, { units, cost })).replace(/<[^>]+>/g, '|')
    expect(cell(3, day(4000))).toContain('€120.00')
    expect(cell(3, day(4000))).toContain('€40.00 each')
    expect(cell(3, now(4000))).toContain('today’s €40.00')
    expect(cell(3, null)).toBe('|—|')
  })
  it('🔴 both files carry it: per product in Movements, per warehouse in Valuation; Amazon’s pieces have no value', () => {
    const item = { productId: 'p', sku: 'S', name: 'N', onHand: 5, exact: true, cost: day(4000), locations: [{ locationId: 'm', code: 'IT-MAIN', name: '', type: 'WAREHOUSE', onHand: 3 }, { locationId: 'a', code: 'AMZ', name: '', type: 'AMAZON_FBA', onHand: 9 }] }
    const [row] = asOfRows([item], null)
    const cells = (list: Array<{ header: string; value: (r: never) => string | number }>, r: unknown) => Object.fromEntries(list.map((c) => [c.header, c.value(r as never)]))
    expect(cells(movementsFile('2026-11-30', false, true), row)).toMatchObject({ 'Cost of one piece on 2026-11-30 (EUR)': '40.00', 'Cost of': 'that day', 'Value at the end of 2026-11-30 (EUR)': '200.00' })
    // A person who may not see costs gets no such column.
    expect(Object.keys(cells(movementsFile('2026-11-30', false), row)).join()).not.toMatch(/EUR/)
    expect(row.places.map((p) => p.cost)).toEqual([day(4000), day(4000)])
    const [main, amazon] = asOfLocationRows([item], null)
    expect(cells(valuationFile('2026-11-30'), main)['Value at the end of 2026-11-30 (EUR)']).toBe('120.00')
    expect(cells(valuationFile('2026-11-30'), amazon)['Value at the end of 2026-11-30 (EUR)']).toBe('')
  })
})
