/** The sums and places that the Insights pages work out themselves. */
import { describe, expect, it } from 'vitest'
import type { DayNote, DayPoint } from './answers'
import { START } from './choice'
import { amazonAgainWords, changeTone, chartPoints, ebayTakingsText, invoiceBuyerWords, lookTarget, matches, NO_CHANGE, outsideWords, placeNotes, ruleRows, soldShade, type WhatIfBase, whatIf } from './model'

const day = (d: string, part: DayPoint['part'], sales: number, profit: number | null = 0): DayPoint => ({ day: d, part, sales, orders: sales ? 1 : 0, pieces: 1, refunds: 0, profit })
const run = (n: number, part: DayPoint['part'], start: string, sales = 1_000) => Array.from({ length: n }, (_, i) => day(new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), part, sales))

describe('the bars', () => {
  it('one bar a day, the days before paler; the bars hold all the money', () => {
    const c = chartPoints([...run(2, 'BEFORE', '2026-11-01'), ...run(1, 'BETWEEN', '2026-11-03'), ...run(2, 'NOW', '2026-12-01')])
    expect(c.by).toBe('DAY')
    expect(c.points.map((p) => [p.day, p.now, p.before])).toEqual([['1 Nov', 0, 10], ['2 Nov', 0, 10], ['3 Nov', 0, 10], ['1 Dec', 10, 0], ['2 Dec', 10, 0]])
  })
  it('🔴 many days become weeks, and no cent is lost', () => {
    const c = chartPoints(run(120, 'NOW', '2026-08-01'))
    expect(c.by).toBe('WEEK')
    expect(c.points.length).toBeLessThan(20)
    expect(c.points.reduce((sum, p) => sum + p.now, 0)).toBe(1_200)
  })
  it('an empty time before is not drawn', () => {
    const c = chartPoints([...run(3, 'BEFORE', '2025-01-01', 0), ...run(3, 'NOW', '2026-01-01')])
    expect([c.points.length, c.first]).toEqual([3, '2026-01-01'])
  })
  it('a day whose profit nobody knows breaks the line, it is not 0', () => {
    expect(chartPoints([day('2026-12-01', 'NOW', 500, null)]).points[0].profit).toBeNull()
  })
})

describe('the notes above the bars', () => {
  const points = chartPoints(run(30, 'NOW', '2026-12-01')).points
  const note = (d: string, text: string, kind: DayNote['kind'] = 'SOLD_OUT'): DayNote => ({ id: d + text, day: d, text, kind, by: null })
  it('🔴 two notes never lie on each other, and the note of a person keeps its words', () => {
    const placed = placeNotes([note('2026-12-10', 'Size M sold out: jacket'), note('2026-12-11', 'Size L sold out: jacket'), note('2026-12-12', 'Size S sold out: jacket'), note('2026-12-10', 'Price changed', 'PERSON')], points, 'DAY', 500)
    expect(placed.find((n) => n.kind === 'PERSON')!.lane).not.toBeNull()
    const step = 500 / points.length
    const box = placed.filter((n) => n.lane !== null).map((n) => { const at = (n.index + 0.5) * step, long = (n.words.length + 7) * 6.1; return { lane: n.lane, from: n.side === 'start' ? at : at - long, to: n.side === 'start' ? at + long : at } })
    for (const a of box) for (const b of box) if (a !== b && a.lane === b.lane) expect(a.to <= b.from || b.to <= a.from).toBe(true)
  })
  it('leaves out a note of another time and cuts long words', () => {
    const [one, ...rest] = placeNotes([note('2026-10-01', 'Old'), note('2026-12-05', 'A very long note that no chart could ever hold in one line')], points, 'DAY', 900)
    expect([rest.length, one.words.length <= 30, one.words.endsWith('…')]).toEqual([0, true, true])
  })
})

describe('what if', () => {
  const base: WhatIfBase = { pieces: 10, sales: 100_000, refunds: 5_000, fees: 15_000, shipping: 6_000, returnLabels: 0, ads: 4_000, goods: 40_000, notCounted: 2_000, notCountedSales: 10_000, notCountedPieces: 0, profit: 28_000, margin: 31.1 }
  it('🔴 with nothing changed it says the profit that the page says', () => {
    expect(whatIf(base, NO_CHANGE)).toEqual({ profit: base.profit, margin: 31.1, perPiece: 2_800 })
    // The labels of returns are in it too.
    expect(whatIf({ ...base, returnLabels: 1_300, profit: 26_700 }, NO_CHANGE)!.profit).toBe(26_700)
  })
  it('a higher price raises the fees too; fewer pieces need fewer labels and goods', () => {
    // (100,000 − 5,000 − 15,000 − 2,000) × 1.1 − 6,000 − 4,000 − 40,000
    expect(whatIf(base, { ...NO_CHANGE, price: 10 })!.profit).toBe(35_800)
    expect(whatIf(base, { ...NO_CHANGE, pieces: -50 })!.profit).toBe(39_000 - 3_000 - 4_000 - 20_000)
    expect(whatIf(base, { ...NO_CHANGE, ads: -100 })!.profit).toBe(32_000)
    expect(whatIf(base, { ...NO_CHANGE, cost: 10 })!.profit).toBe(24_000)
  })
  it('says nothing when the profit is not known', () => {
    expect(whatIf({ ...base, profit: null }, NO_CHANGE)).toBeNull()
    // 🔴 3 of the 10 pieces have no cost and no part in this profit: one of the others brings 40.00, not 28.00.
    expect(whatIf({ ...base, notCountedPieces: 3 }, NO_CHANGE)!.perPiece).toBe(4_000)
  })
})

describe('small things', () => {
  it('every line of "What to look at" has a door', () => {
    const now = { ...START, period: '7d' as const, market: 'IT' }
    // The days of now, the channel and market of the line.
    expect(lookTarget({ place: 'SALES', channel: 'EBAY' }, now)).toBe('/insights/sales?period=7d&channel=EBAY')
    expect(lookTarget({ place: 'SALES' }, START)).toBe('/insights/sales')
    expect(lookTarget({ place: 'PROFIT', show: 'NO_COST' }, now)).toBe('/insights/profit?show=nocost')
    expect(lookTarget({ place: 'SIZES', productId: 'p 1' }, now)).toBe('/insights/sales?show=back&size=p%201#sizes')
    expect(lookTarget({ place: 'PURCHASE_ORDER', id: 'po1' }, now)).toBe('/fulfillment/replenishment/purchase-orders?view=all&po=po1')
    expect(lookTarget({ place: 'REPLENISHMENT', sku: 'TEST-1' }, now)).toBe('/fulfillment/replenishment?sku=TEST-1')
  })
  it('a change is good or bad by what it counts', () => {
    expect([changeTone(5, 'up'), changeTone(5, 'down'), changeTone(0.01, 'up'), changeTone(null, 'up')]).toEqual(['positive', 'negative', 'neutral', 'neutral'])
  })
  it('one sold piece has a shade, none has none', () => {
    expect([soldShade(0, 50), soldShade(1, 50), soldShade(50, 50)]).toEqual([0, 1, 4])
  })
  it('finds a row by any of its words', () => {
    expect([matches('storm bk', 'Storm jacket', 'TEST-BK'), matches('storm wh', 'Storm jacket', null), matches('', 'x')]).toEqual([true, false, true])
  })
})

describe('the eBay sums to add by hand', () => {
  it('one line for a day and a rate, ready for a spreadsheet', () => {
    expect(ebayTakingsText([{ day: '2026-11-10', ebay: { orders: 2, byRate: [{ rate: 22, net: 8926, vat: 1964 }, { rate: 10, net: 10000, vat: 1000 }] } }]))
      .toBe('Day\teBay orders\tVAT %\tWithout VAT\tVAT\tWith VAT\n2026-11-10\t2\t22\t89.26\t19.64\t108.90\n2026-11-10\t2\t10\t100.00\t10.00\t110.00')
  })
})

describe('one order both ways, before the press', () => {
  const example = { id: 'o', number: 'TEST-1', channel: 'eBay', day: '2026-12-24', goods: 12000, paid: 11890, lines: [{ kind: 'ITEM' as const, name: 'TEST-SKU', pieces: 2, goods: 12000, paid: 11000 }, { kind: 'OTHER' as const, name: '', pieces: 1, goods: null, paid: 890 }] }
  it('🔴 turned on, the shipping comes onto the paper; turned off, it goes', () => {
    expect(ruleRows(example, false).map((r) => [r.name, r.today, r.then])).toEqual([['2 × TEST-SKU', 12000, 11000], ['Shipping and other amounts', null, 890], ['All', 12000, 11890]])
    expect(ruleRows(example, true).map((r) => [r.today, r.then])).toEqual([[11000, 12000], [890, null], [11890, 12000]])
  })
})

describe('what is not in the takings', () => {
  const orders = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), number: String(i), paid: 100, currency: 'EUR' }))
  it('🔴 is said with its number and its reason, added up over the days', () => {
    expect(outsideWords([{ outside: [{ why: 'ABROAD', orders: orders(2) }, { why: 'BIN', orders: orders(1) }] }, { outside: [{ why: 'ABROAD', orders: orders(3) }] }])).toBe('6 orders: 5 to another country, 1 in the recycle bin')
    expect(outsideWords([{ outside: [{ why: 'NO_COUNTRY', orders: orders(1) }] }])).toBe('1 order without a country')
    expect(outsideWords([{ outside: [] }])).toBeNull()
  })
  it('🔴 an invoice says who buys, and when the same sale can stand in the takings too', () => {
    expect(invoiceBuyerWords({ buyer: 'COMPANY', takings: null })).toBe('Company')
    expect(invoiceBuyerWords({ buyer: 'PRIVATE', takings: 'FILE' })).toBe('Private, in the takings too')
    expect(invoiceBuyerWords({ buyer: 'NOT_MARKED', takings: 'EBAY' })).toBe('Not marked, eBay: perhaps in the takings too')
  })
})

describe('the older days of Amazon are read again', () => {
  it('🔴 says what is not done yet, what it does to the profit, and that nobody has to do anything', () => {
    const state = { doneFrom: '2026-10-30', goal: '2026-07-02', nightsLeft: 4, lastStop: null }
    expect(amazonAgainWords(state)).toBe('It does so by itself, 30 days each night. Days before 30 Oct are not done yet: some refunds and fees can be missing there, so the profit can be too high. You have nothing to do. 4 more nights.')
    expect(amazonAgainWords(state, 'tax')).toContain('the VAT to pay can be too high. Download the files for the accountant when this is done.')
    expect(amazonAgainWords({ ...state, nightsLeft: 1, lastStop: 'TOO_OFTEN' })).toMatch(/One more night\. Last night Amazon said “too many calls”\. Nexus goes on tonight\.$/)
    expect(amazonAgainWords({ ...state, lastStop: 'NO_ANSWER' })).toMatch(/Nexus tries again tonight\.$/)
  })
})
