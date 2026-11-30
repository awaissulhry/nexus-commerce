import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compareLine, inTab, matchesSearch, orderTotals, priceKpis, tabCounts, unequalLines, type CompareLine } from './prices'

/**
 * owr-s4-2 step 2.3 — the Prices compare, pure (factory-domain pricing/prices; prototype core.js moneyOf, sheet.js PRICE_FILTERS and the
 * KPIs): one compare for both doors' reads and the ONE "not equal" count. Every sum in Decimal (0.10 + 0.20 = 0.30). Written, not run.
 */

const line = (pieces: number, own: string | null, factory: string | null): CompareLine => ({ pieces, own, factory })

describe('a line', () => {
  it('equal, not equal, or not priced yet (a price missing); diff = own − factory per piece; both line totals', () => {
    expect(compareLine(line(2, '100', '100.00'))).toEqual({ equal: 'EQUAL', diff: '0', ownTotal: '200', factoryTotal: '200' })
    expect(compareLine(line(3, '120', '100'))).toEqual({ equal: 'NOT_EQUAL', diff: '20', ownTotal: '360', factoryTotal: '300' })
    expect(compareLine(line(1, '90', '100'))).toMatchObject({ equal: 'NOT_EQUAL', diff: '-10' })
    expect(compareLine(line(4, null, '100'))).toEqual({ equal: null, diff: null, ownTotal: null, factoryTotal: '400' })
    expect(compareLine(line(4, '100', null))).toEqual({ equal: null, diff: null, ownTotal: '400', factoryTotal: null })
  })

  it('Decimal, never a float: 0.10 + 0.20 is 0.30, so a customer price of 0.30 equals a factory price of 0.1 + 0.2', () => {
    const sum = orderTotals([line(1, '0.10', null), line(1, '0.20', null)])
    expect(sum.own).toBe('0.3')
    expect(compareLine(line(1, '0.30', '0.3')).equal).toBe('EQUAL')
    expect(compareLine(line(3, '0.1', '0.2'))).toMatchObject({ equal: 'NOT_EQUAL', diff: '-0.1', ownTotal: '0.3', factoryTotal: '0.6' })
  })
})

describe('an order', () => {
  it('pieces, both totals (null when no line has that price), compared, unequal, open, diff = Σ (own − factory) × pieces', () => {
    const totals = orderTotals([line(2, '110', '100'), line(1, '50', '50'), line(5, null, '20'), line(3, '10', null)])
    expect(totals).toEqual({ pieces: 11, own: '300', factory: '350', compared: 2, unequal: 1, open: 2, diff: '20' })
    expect(orderTotals([line(1, null, null)])).toEqual({ pieces: 1, own: null, factory: null, compared: 0, unequal: 0, open: 1, diff: '0' })
  })

  it('the tabs: all · not equal · not priced yet · equal (compared, none unequal, none open)', () => {
    const neq = orderTotals([line(1, '2', '1')])
    const open = orderTotals([line(1, null, '1')])
    const eq = orderTotals([line(1, '1', '1')])
    const none = orderTotals([])
    expect([inTab(neq, 'neq'), inTab(neq, 'open'), inTab(neq, 'eq'), inTab(neq, 'all')]).toEqual([true, false, false, true])
    expect([inTab(open, 'neq'), inTab(open, 'open'), inTab(open, 'eq')]).toEqual([false, true, false])
    expect([inTab(eq, 'neq'), inTab(eq, 'open'), inTab(eq, 'eq')]).toEqual([false, false, true])
    expect(inTab(none, 'eq')).toBe(false)
    expect(tabCounts([neq, open, eq, none])).toEqual({ all: 4, neq: 1, open: 1, eq: 1 })
  })
})

describe('the sheet', () => {
  it('the KPIs: lines not equal, not priced yet, equal; the customer\'s own total and the official total (decimal strings)', () => {
    const orders = [orderTotals([line(2, '110', '100'), line(1, null, '5')]), orderTotals([line(1, '0.1', '0.1'), line(1, '0.2', '0.2')])]
    expect(priceKpis(orders)).toEqual({ notEqual: 1, notPriced: 1, equal: 2, ownTotal: '220.3', officialTotal: '205.3' })
    expect(priceKpis([])).toEqual({ notEqual: 0, notPriced: 0, equal: 0, ownTotal: '0', officialTotal: '0' })
  })

  it('the ONE red count is the lines not equal (the same compare)', () => {
    expect(unequalLines([line(1, '2', '1'), line(1, '1', '1'), line(1, null, '1'), line(1, '0.30', '0.3')])).toBe(1)
  })

  it('the search: number, subject, customer, product or material — case and accents aside', () => {
    expect(matchesSearch('', ['x'])).toBe(true)
    expect(matchesSearch(undefined, ['x'])).toBe(true)
    expect(matchesSearch('volta', ['SO-0001', 'Volta Riders'])).toBe(true)
    expect(matchesSearch('pelle', ['Giacca', 'Pellé'])).toBe(true)
    expect(matchesSearch('kangaroo', ['Race suit', null, 'Cowhide'])).toBe(false)
  })

  it('the money wall: no JavaScript number on money (no Number( / parseFloat)', () => {
    const source = readFileSync(fileURLToPath(new URL('./prices.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/parseFloat\(|Number\(/)
  })
})
