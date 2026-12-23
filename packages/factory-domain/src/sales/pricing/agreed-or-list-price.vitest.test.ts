import { describe, expect, it } from 'vitest'
import { priceFrom } from '../pricelists/pricelists'
import {
  agreedFactOf,
  agreedOrListPrice,
  agreedPriceOf,
  countingFactsOf,
  pick,
  piecesByKey,
  priceKeyOf,
  stepOf,
  UNIT_PRICE_SOURCES,
  yearFor,
  yearOfDay,
  type AgreedOrListPriceAsk,
  type AgreedPriceFact,
  type AgreedStepFact,
} from './agreed-or-list-price'

/**
 * owr-b-2 step 2.4 wrote the stub; owr-s4-1 step 1.1 the body: the agreed price first (R19 a: product + leather, the step of all
 * pieces of that key in one order, the day's year else the latest earlier one), the factory's offer (source OFFER), today's list
 * chain as the fallback, else null. What stays true from the stub is pinned here too: with no agreed or offered price, the answer IS
 * today's list price — one price source, never a second. Every name and price is made up. Written, not run (Owner rule).
 */

const chain = [
  { listId: 'P1', versionId: 'p1v1', entries: [{ styleId: 'JKT', colourwayId: null, unitPrice: '420.000000' }, { styleId: 'JKT', colourwayId: 'RED', unitPrice: '430.000000' }] },
  { listId: 'BASE', versionId: 'b1', entries: [{ styleId: 'JKT', colourwayId: null, unitPrice: '450' }, { styleId: 'JKT2', colourwayId: null, unitPrice: '410' }] },
]
const ask = (styleId: string, colourwayId: string, more: Partial<AgreedOrListPriceAsk> = {}): AgreedOrListPriceAsk => ({
  partyId: 'party-rossi-moto-club',
  styleId,
  colourwayId,
  materialValueId: null,
  orderQuantity: 12,
  day: '2027-03-01',
  ...more,
})

// The customer's 2027 grid: 1-50 · 51-100 · 101+ ; JKT in cowhide 400 / 380 (agreed) / 360 (an offer); JKT in kangaroo 520 at 1-50
// only; JKT2 in cowhide 300 at 1-50. 2026: JKT2 in kangaroo 333 (no 2027 row for that key).
const COW = 'leather-cowhide'
const ROO = 'leather-kangaroo'
const fact = (styleId: string, materialValueId: string, year: number, fromQuantity: number, unitPrice: string, state: 'OFFER' | 'AGREED' = 'AGREED'): AgreedPriceFact => ({ styleId, materialValueId, year, fromQuantity, unitPrice, state })
const agreed: AgreedPriceFact[] = [
  fact('JKT', COW, 2027, 1, '400.000000'),
  fact('JKT', COW, 2027, 51, '380.000000'),
  fact('JKT', COW, 2027, 101, '360.000000', 'OFFER'),
  fact('JKT', ROO, 2027, 1, '520.000000'),
  fact('JKT2', COW, 2027, 1, '300.000000'),
  fact('JKT2', ROO, 2026, 1, '333.000000'),
  fact('JKT2', ROO, 2026, 51, '322.000000'),
]
const steps: AgreedStepFact[] = [
  { year: 2027, fromQuantity: 1 },
  { year: 2027, fromQuantity: 51 },
  { year: 2027, fromQuantity: 101 },
  { year: 2026, fromQuantity: 1 },
  { year: 2026, fromQuantity: 51 },
]
const sources = { listChain: chain, agreed, steps }

describe('agreedOrListPrice — the one price function', () => {
  it('names its sources: agreed, offered, list', () => {
    expect(UNIT_PRICE_SOURCES).toEqual(['AGREED', 'OFFER', 'LIST'])
  })

  it('with no agreed price, answers today\'s list price — the colourway\'s own, else the style\'s, else the list it falls back to', () => {
    expect(agreedOrListPrice(ask('JKT', 'RED'), { listChain: chain, agreed: [] })).toEqual({ unitPrice: '430', source: 'LIST', list: { unitPrice: '430', listId: 'P1', versionId: 'p1v1', colourwayPrice: true, depth: 0 } })
    expect(agreedOrListPrice(ask('JKT', 'BLK'), { listChain: chain, agreed: [] })).toMatchObject({ unitPrice: '420', source: 'LIST', list: { colourwayPrice: false, depth: 0 } })
    expect(agreedOrListPrice(ask('JKT2', 'BLK'), { listChain: chain, agreed: [] })).toMatchObject({ unitPrice: '410', source: 'LIST', list: { listId: 'BASE', depth: 1 } })
  })

  it('is one price source: its LIST answer equals priceFrom for every style and colourway, whatever the leather, quantity or day', () => {
    const variants: readonly Partial<AgreedOrListPriceAsk>[] = [{}, { materialValueId: 'leather-cow-1-2mm' }, { orderQuantity: 1 }, { day: '2026-12-31' }]
    for (const [styleId, colourwayId] of [['JKT', 'RED'], ['JKT', 'BLK'], ['JKT2', 'BLK'], ['NONE', 'BLK']] as const) {
      for (const more of variants) {
        const answer = agreedOrListPrice(ask(styleId, colourwayId, more), { listChain: chain, agreed: [] })
        expect(answer?.list ?? null, `${styleId} ${colourwayId}`).toEqual(priceFrom(chain, styleId, colourwayId))
        expect(answer?.unitPrice ?? null).toBe(priceFrom(chain, styleId, colourwayId)?.unitPrice ?? null)
      }
    }
  })

  it('answers null when nothing prices it ("no agreed price yet": a price holder sets it)', () => {
    expect(agreedOrListPrice(ask('NONE', 'BLK'), { listChain: chain, agreed: [] })).toBeNull()
    expect(agreedOrListPrice(ask('JKT', 'RED'), { listChain: [], agreed: [] })).toBeNull()
    expect(agreedOrListPrice(ask('NONE', 'BLK', { materialValueId: COW }), sources)).toBeNull()
  })

  it('takes the agreed price before the list (and before the colourway\'s own list price)', () => {
    expect(agreedOrListPrice(ask('JKT', 'RED', { materialValueId: COW, orderQuantity: 12 }), sources)).toEqual({ unitPrice: '400', source: 'AGREED', list: null })
  })

  it('picks the step by the pieces: 50 → the first step, 51 → the second, the last step is open', () => {
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 50 }), sources)?.unitPrice).toBe('400')
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 51 }), sources)?.unitPrice).toBe('380')
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 100 }), sources)?.unitPrice).toBe('380')
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 5000 }), sources)).toMatchObject({ unitPrice: '360' })
  })

  it('an OFFER prices too and says so ("offered")', () => {
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 101 }), sources)).toEqual({ unitPrice: '360', source: 'OFFER', list: null })
  })

  it('another leather is priced apart; a step with no price for the key falls back to the list, never a lower step', () => {
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: ROO, orderQuantity: 12 }), sources)).toMatchObject({ unitPrice: '520', source: 'AGREED' })
    // Kangaroo has no 51-100 price: the list (420), not the 1-50 kangaroo price.
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: ROO, orderQuantity: 60 }), sources)).toMatchObject({ unitPrice: '420', source: 'LIST' })
    // No leather chosen: no agreed price (it is per leather), the list.
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: null, orderQuantity: 60 }), sources)).toMatchObject({ unitPrice: '420', source: 'LIST' })
  })

  it('without the steps, the year\'s steps are the ones its prices name (every product of that year)', () => {
    // Kangaroo 60 pieces: the 2027 prices name 1, 51 and 101 → step 51 → no kangaroo price there → the list.
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: ROO, orderQuantity: 60 }), { listChain: chain, agreed })).toMatchObject({ source: 'LIST' })
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 60 }), { listChain: chain, agreed })).toMatchObject({ unitPrice: '380', source: 'AGREED' })
  })

  it('reads the day\'s year; a key with no price that year takes the latest earlier year; a later year is never used', () => {
    // JKT2 kangaroo has 2026 prices only: they still count in 2027 (no cliff on 1 January).
    expect(agreedOrListPrice(ask('JKT2', 'BLK', { materialValueId: ROO, orderQuantity: 60 }), sources)).toMatchObject({ unitPrice: '322', source: 'AGREED' })
    // On a 2026 day, the 2027 cowhide prices are not used yet: the list.
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 12, day: '2026-12-31' }), sources)).toMatchObject({ unitPrice: '420', source: 'LIST' })
    // On a 2028 day, 2027 is the latest earlier year.
    expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 12, day: '2028-01-02' }), sources)).toMatchObject({ unitPrice: '400', source: 'AGREED' })
  })
})

describe('the parts', () => {
  it('piecesByKey sums the pieces of every line of one product + leather (R19 a); another leather is apart; no leather = its own key', () => {
    const pieces = piecesByKey([
      { styleId: 'JKT', materialValueId: COW, pieces: 48 },
      { styleId: 'JKT', materialValueId: COW, pieces: 12 },
      { styleId: 'JKT', materialValueId: ROO, pieces: 5 },
      { styleId: 'JKT', materialValueId: null, pieces: 7 },
      { styleId: 'JKT2', materialValueId: COW, pieces: 0 },
    ])
    expect(pieces.get(priceKeyOf('JKT', COW))).toBe(60)
    expect(pieces.get(priceKeyOf('JKT', ROO))).toBe(5)
    expect(pieces.get(priceKeyOf('JKT', null))).toBe(7)
    expect(pieces.get(priceKeyOf('JKT2', COW))).toBe(0)
    expect(priceKeyOf('JKT', null)).toBe('JKT|')
  })

  it('48 + 12 pieces of one key take the 51-100 price on BOTH lines', () => {
    const lines = [
      { styleId: 'JKT', materialValueId: COW, pieces: 48 },
      { styleId: 'JKT', materialValueId: COW, pieces: 12 },
    ]
    const pieces = piecesByKey(lines)
    for (const line of lines) {
      expect(agreedOrListPrice(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: pieces.get(priceKeyOf(line.styleId, line.materialValueId))! }), sources)?.unitPrice).toBe('380')
    }
  })

  it('stepOf: the last step reached; fewer pieces than the first step take the first; none without steps', () => {
    const three = [{ fromQuantity: 101 }, { fromQuantity: 1 }, { fromQuantity: 51 }]
    expect(stepOf(three, 50)?.fromQuantity).toBe(1)
    expect(stepOf(three, 51)?.fromQuantity).toBe(51)
    expect(stepOf(three, 101)?.fromQuantity).toBe(101)
    expect(stepOf(three, 0)?.fromQuantity).toBe(1)
    expect(stepOf([{ fromQuantity: 10 }], 3)?.fromQuantity).toBe(10)
    expect(stepOf([], 10)).toBeNull()
  })

  it('yearFor and yearOfDay', () => {
    expect(yearOfDay('2027-03-01')).toBe(2027)
    expect(yearFor([2025, 2026, 2028], 2027)).toBe(2026)
    expect(yearFor([2028], 2027)).toBeNull()
    expect(yearFor([], 2027)).toBeNull()
  })

  it('agreedPriceOf and pick: agreed first, the list after, else null', () => {
    expect(agreedPriceOf(ask('JKT', 'BLK', { materialValueId: COW }), agreed, steps)).toEqual({ unitPrice: '400', source: 'AGREED' })
    expect(agreedPriceOf(ask('JKT', 'BLK'), agreed, steps)).toBeNull()
    const list = priceFrom(chain, 'JKT', 'BLK')
    expect(pick({ unitPrice: '1', source: 'OFFER' }, list)).toEqual({ unitPrice: '1', source: 'OFFER', list: null })
    expect(pick(null, list)).toEqual({ unitPrice: '420', source: 'LIST', list })
    expect(pick(null, null)).toBeNull()
  })
})

describe('a new year: its price is an offer until the customer says yes', () => {
  const years = [
    fact('JKT', COW, 2025, 1, '90', 'AGREED'),
    fact('JKT', COW, 2026, 1, '100', 'AGREED'),
    fact('JKT', COW, 2026, 51, '95', 'AGREED'),
    fact('JKT', COW, 2027, 1, '130', 'OFFER'),
    fact('JKT', COW, 2027, 31, '120', 'OFFER'),
  ]
  const priced = (facts: readonly AgreedPriceFact[], orderQuantity: number, day = '2027-01-01') => agreedPriceOf(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity, day }), facts)

  it('on 31 December and on 1 January the same agreed price counts, at the step of its own year', () => {
    expect(priced(years, 12, '2026-12-31')).toEqual({ unitPrice: '100', source: 'AGREED' })
    expect(priced(years, 12)).toEqual({ unitPrice: '100', source: 'AGREED' })
    expect(priced(years, 40)).toEqual({ unitPrice: '100', source: 'AGREED' })
    expect(priced(years, 60)).toEqual({ unitPrice: '95', source: 'AGREED' })
    expect(agreedFactOf(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 60, day: '2027-01-01' }), years)).toMatchObject({ year: 2026, fromQuantity: 51 })
  })

  it('their yes makes the new one count; another offer in between changes nothing; an offer prices what was never agreed', () => {
    expect(priced(years.map((row) => (row.year === 2027 ? { ...row, state: 'AGREED' as const } : row)), 12)).toEqual({ unitPrice: '130', source: 'AGREED' })
    expect(priced(years.map((row) => (row.year === 2026 ? { ...row, state: 'OFFER' as const } : row)), 12)).toEqual({ unitPrice: '90', source: 'AGREED' })
    expect(priced(years.filter((row) => row.year === 2027), 12)).toEqual({ unitPrice: '130', source: 'OFFER' })
  })

  it('a range and a card read the same as a line: every quantity from which another price counts', () => {
    // (From 51 pieces the last year agreed 95; the new year's only offer stands from 31.)
    expect(countingFactsOf(years, '2027-01-01').map((row) => [row.fromQuantity, row.unitPrice, row.state])).toEqual([[1, '100', 'AGREED'], [31, '100', 'AGREED'], [51, '95', 'AGREED']])
  })

  it('the new year has a price for some quantities only: the others look back to the one agreed before, else the list', () => {
    const some = [fact('JKT', COW, 2026, 1, '100'), fact('JKT', COW, 2026, 51, '90'), fact('JKT', COW, 2027, 1, '130')]
    const steps = [{ year: 2026, fromQuantity: 1 }, { year: 2026, fromQuantity: 51 }, { year: 2027, fromQuantity: 1 }, { year: 2027, fromQuantity: 51 }]
    const at = (orderQuantity: number) => agreedFactOf(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity, day: '2027-01-02' }), some, steps)?.unitPrice ?? null
    expect([at(10), at(60)]).toEqual(['130', '90'])
    expect(countingFactsOf(some, '2027-01-02', steps).map((row) => [row.fromQuantity, row.unitPrice])).toEqual([[1, '130'], [51, '90']])
    expect(agreedFactOf(ask('JKT', 'BLK', { materialValueId: COW, orderQuantity: 60, day: '2027-01-02' }), some.filter((row) => row.year === 2027), steps)).toBeNull()
  })
})
