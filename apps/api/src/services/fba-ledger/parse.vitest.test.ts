/** Amazon's inventory ledger and its list of ages, read from text. Values are made up (public repo). */
import { describe, expect, it } from 'vitest'
import { parseAged, parseLedger } from './parse.js'

const COLS = ['Date', 'FNSKU', 'ASIN', 'MSKU', 'Title', 'Disposition', 'Starting Warehouse Balance', 'In Transit Between Warehouses', 'Receipts', 'Customer Shipments', 'Customer Returns', 'Vendor Returns', 'Warehouse Transfer In/Out', 'Found', 'Lost', 'Damaged', 'Disposed', 'Other Events', 'Ending Warehouse Balance', 'Unknown Events', 'Location']
const q = (cells: Array<string | number>) => cells.map((c) => `"${c}"`).join('\t')
/** day, sku, condition, start, transit, receipts, shipped, found, lost, damaged, end, unknown, centre */
const line = (day: string, sku: string, cond: string, n: { start?: number; transit?: number; in?: number; out?: number; found?: number; lost?: number; damaged?: number; end?: number; unknown?: number }, centre = 'MXP5') =>
  q([day, `X${sku}`, `B${sku}`, sku, 'A bag', cond, n.start ?? 0, n.transit ?? 0, n.in ?? 0, n.out ?? 0, 0, 0, 0, n.found ?? 0, n.lost ?? 0, n.damaged ?? 0, 0, 0, n.end ?? 0, n.unknown ?? 0, centre])
const file = (...rows: string[]) => [q(COLS), ...rows].join('\r\n')
const WINDOW = { from: '2026-11-01', to: '2026-12-27' }

describe("Amazon's ledger", () => {
  it('sums a month per SKU, condition and centre; the balances are of the first and the last day, also when the lines stand mixed', () => {
    const rows = parseLedger(file(
      line('12/03/2026', 'A', 'SELLABLE', { start: 9, out: -1, end: 8 }),
      line('12/01/2026', 'A', 'SELLABLE', { start: 10, out: -1, end: 9 }),
      line('12/04/2026', 'A', 'SELLABLE', { start: 8, lost: -2, damaged: -1, end: 5, transit: 1 }),
      line('12/04/2026', 'A', 'WAREHOUSE_DAMAGED', { damaged: 1, end: 1 }),
      line('11/30/2026', 'A', 'SELLABLE', { start: 11, found: 1, end: 10 }),
      line('12/04/2026', 'A', 'SELLABLE', { start: 3, end: 3 }, 'FRA7'),
    ), WINDOW)
    const of = (month: string, cond: string, centre: string) => rows.find((r) => r.month === month && r.disposition === cond && r.centre === centre)
    expect(rows).toHaveLength(4)
    expect(of('2026-12', 'SELLABLE', 'MXP5')).toMatchObject({ sku: 'A', fnsku: 'XA', asin: 'BA', startBalance: 10, endBalance: 5, inTransit: 1, customerShipments: -2, lost: -2, damaged: -1, throughDay: '2026-12-04' })
    expect(of('2026-12', 'WAREHOUSE_DAMAGED', 'MXP5')).toMatchObject({ damaged: 1, endBalance: 1 })
    expect(of('2026-11', 'SELLABLE', 'MXP5')).toMatchObject({ found: 1, endBalance: 10 })
    expect(of('2026-12', 'SELLABLE', 'FRA7')).toMatchObject({ endBalance: 3 })
  })

  it('reads the day in the way that falls into the days asked for', () => {
    // 05/12/2026 is 5 December when the file has 27/12/2026 in it, and 12 May never is: it was not asked for.
    const dayFirst = parseLedger(file(line('11/12/2026', 'A', 'SELLABLE', { end: 1 }), line('27/12/2026', 'A', 'SELLABLE', { end: 2 })), WINDOW)
    expect(dayFirst).toMatchObject([{ month: '2026-12', endBalance: 2, throughDay: '2026-12-27' }])
    expect(parseLedger(file(line('11/12/2026', 'A', 'SELLABLE', { end: 1 })), WINDOW)).toMatchObject([{ month: '2026-11', throughDay: '2026-11-12' }])
    expect(parseLedger(file(line('2026-12-02', 'A', 'SELLABLE', { end: 1 })), WINDOW)).toMatchObject([{ throughDay: '2026-12-02' }])
    expect(parseLedger(file(line('10/01/2026', 'A', 'SELLABLE', { end: 1 })), WINDOW)).toEqual([])
  })

  it('an empty file is empty; a file with other columns is refused with what is missing', () => {
    expect(parseLedger('', WINDOW)).toEqual([])
    expect(parseLedger(q(COLS), WINDOW)).toEqual([])
    expect(() => parseLedger('Datum\tSKU\r\n1\t2', WINDOW)).toThrow(/missing: date, msku/)
  })
})

describe('how long pieces lie at Amazon', () => {
  const HEAD = ['snapshot-date', 'sku', 'asin', 'condition', 'inv-age-0-to-90-days', 'inv-age-91-to-180-days', 'inv-age-181-to-270-days', 'inv-age-271-to-365-days']
  it('one row per SKU, conditions summed; both ways in which Amazon names what is over a year', () => {
    expect(parseAged([[...HEAD, 'inv-age-365-plus-days'].join('\t'), '2026-12-27\tA\tBA\tNew\t1\t2\t3\t4\t5', '2026-12-27\tA\tBA\tUsed\t0\t0\t1\t0\t0'].join('\n')))
      .toEqual([{ sku: 'A', asin: 'BA', days0to90: 1, days91to180: 2, days181to270: 4, days271to365: 4, days365plus: 5 }])
    expect(parseAged([[...HEAD, 'inv-age-366-to-455-days', 'inv-age-456-plus-days'].join('\t'), '2026-12-27\tA\tBA\tNew\t0\t0\t0\t0\t2\t3'].join('\n'))).toMatchObject([{ days365plus: 5 }])
  })
  it('refuses a list without a band: a piece would be missing in silence', () => {
    expect(() => parseAged([HEAD.join('\t'), '2026-12-27\tA\tBA\tNew\t0\t0\t0\t0'].join('\n'))).toThrow(/missing: inv-age-366-to-455-days/)
  })
})
