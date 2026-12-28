import { describe, expect, it } from 'vitest'
import { NOT_AN_AMOUNT } from '@/lib/typed-money'
import { tiersOf } from '../_sales/buyMore'
import type { PriceCell, PriceRow, PriceSize } from './answers'
import { cellOf, enterDoes, limitIn, newPrice, openEdits, pastOf, rowsOf, withEdit, withEdits, withLimits } from './model'
import { amountProblem, lessWords, minus, momentWords, money, pct, placeLines, typedCents, typedNumber } from './words'

const cell = (over: Partial<PriceCell> = {}): PriceCell => ({ listingId: 'l', v: 1, priceCents: 16990, why: 'MASTER', normalCents: 16990, whyNormal: 'MASTER', follows: true, keepCents: 3820, margin: 27.4, parts: 0, floorCents: 13640, floorHow: 'COSTS', ceilingCents: null, ...over })
const size = (name: string, cells: Record<string, PriceCell>, over: Partial<PriceSize> = {}): PriceSize => ({ productId: `p-${name}`, sku: `SKU-${name}`, size: name, sold: 1, costCents: 6100, masterCents: 16990, floorCents: null, ceilingCents: null, minMargin: 15, marginTyped: false, cells, ...over })
const IT = 'AMAZON:IT'

describe('one cell', () => {
  it('🔴 a product says how many of its sizes lost; a size says the price that wins', () => {
    const lost = cell({ buyBox: 'LOST', needs: ['LOST'], sellerCents: 16540, winCents: 16490 })
    const sizes = [size('S', { [IT]: cell({ buyBox: 'WON' }) }), size('M', { [IT]: lost }), size('L', { [IT]: lost })]
    expect(cellOf(sizes, IT, true, true)).toMatchObject({ priceCents: 16990, why: 'Master', margin: 27.4, tone: 'danger', end: { does: 'show', words: '2 lost' } })
    expect(cellOf([sizes[1]], IT, false, true).end).toMatchObject({ does: 'type', words: 'Lost · 164.90', cents: 16490 })
    expect(cellOf([sizes[0]], IT, false, true)).toMatchObject({ tone: undefined, quiet: true, end: { words: 'Won' } })
  })
  it('a lost Buy Box that the price cannot win back gives no price to type', () => {
    expect(cellOf([size('S', { [IT]: cell({ buyBox: 'LOST', needs: ['LOST'], winCents: null }) })], IT, false, true).end).toMatchObject({ does: 'why', words: 'Lost' })
  })
  it('no cost: "Margin not known", never 0; who may not see money reads the reason', () => {
    const sizes = [size('S', { [IT]: cell({ margin: null, keepCents: null }) })]
    expect(cellOf(sizes, IT, false, true)).toMatchObject({ margin: null, why: 'Margin not known' })
    expect(cellOf(sizes, IT, false, false)).toMatchObject({ margin: null, why: 'Master' })
    expect(cellOf([...sizes, size('M', { [IT]: cell() })], IT, true, true)).toMatchObject({ margin: 27.4, why: 'Master' })
  })
  it('under, low, sale, another price on the channel, not sold here, not on sale', () => {
    const one = (c: PriceCell) => cellOf([size('S', { [IT]: c })], IT, false, true)
    expect(one(cell({ margin: 11, needs: ['UNDER'] }))).toMatchObject({ tone: 'danger', marginTone: 'bad', end: { words: 'under', tone: 'bad' } })
    expect(one(cell({ margin: 18, needs: ['LOW'], why: 'SALE', sale: { priceCents: 1, from: null, until: '2027-01-31', name: null, saleId: null } }))).toMatchObject({ tone: 'warning', why: 'Sale 31 Jan', end: { words: 'low' } })
    expect(one(cell({ needs: ['SALE_HIGH'], why: 'SALE', normalCents: 7000 }))).toMatchObject({ tone: 'warning', end: { does: 'why', words: 'sale too high' } })
    expect(one(cell({ needs: ['WRONG'], liveCents: 15990 })).end).toMatchObject({ does: 'send', words: 'Shows 159.90' })
    expect(cellOf([size('S', {})], IT, false, true).priceCents).toBeNull()
    expect(one(cell({ off: 'PAUSED', needs: ['LOST'] }))).toMatchObject({ why: 'Paused', tone: undefined, end: null })
  })
  it('🔴 a typed price shows at once: the reason, the margin, "Sending…", and the Buy Box only stays lost when it is too high', () => {
    const parts = { vatPercent: 22, feeShare: 0.15, feeCents: 0, shippingCents: 900, returnsShare: 0.03, costCents: 6100, how: { fee: 'LIST', vat: 'KNOWN' } } as const
    const lost = cell({ buyBox: 'LOST', needs: ['LOST'], winCents: 16490 })
    const typed = (priceCents: number) => cellOf([size('S', { [IT]: withEdit(lost, { priceCents, at: 0 }, parts) })], IT, false, true)
    expect(typed(16490)).toMatchObject({ priceCents: 16490, why: 'Own', tone: undefined, end: { words: 'Sending…' } })
    expect(withEdit(lost, { priceCents: 16490, at: 0 }, parts).needs).toBeUndefined()
    expect(withEdit(lost, { priceCents: 16900, at: 0 }, parts).needs).toEqual(['LOST'])
    // A normal price that falls under the sale that runs says so at once.
    const inSale = cell({ why: 'SALE', priceCents: 14000, sale: { priceCents: 14000, from: null, until: null, name: null, saleId: null } })
    expect([withEdit(inSale, { priceCents: 14000, at: 0 }, parts).needs, withEdit(inSale, { priceCents: 14100, at: 0 }, parts).needs]).toEqual([['SALE_HIGH'], undefined])
    // In a sale the buyer keeps paying the sale price.
    expect(withEdit(cell({ why: 'SALE', priceCents: 14000 }), { priceCents: 16490, at: 0 }, parts)).toMatchObject({ priceCents: 14000, normalCents: 16490 })
  })
})

describe('the rows', () => {
  const rows: PriceRow[] = [{ key: 'a', familyId: 'fa', name: 'Storm Jacket', colour: 'Nero', sku: 'RV-ST', photo: null, type: 'JACKET', brand: null, sold: 3, sizes: [size('S', { [IT]: cell({ needs: ['LOST'] }) }), size('M', { 'EBAY:IT': cell({ why: 'OWN' }) }, { costCents: null })] }]
  const columns = [{ key: IT, channel: 'AMAZON' }, { key: 'EBAY:IT', channel: 'EBAY' }] as never
  const f = { search: '', channels: [], types: [], why: [], need: null }
  const sizes = (over: object) => rowsOf({ rows, columns }, { ...f, ...over }).flatMap((r) => r.sizes.map((s) => s.size))
  it('search, chips and filters leave the sizes that fit', () => {
    expect(sizes({})).toEqual(['S', 'M'])
    expect(sizes({ search: 'storm m' })).toEqual(['M'])
    expect(sizes({ need: 'LOST' })).toEqual(['S'])
    expect(sizes({ need: 'NO_COST' })).toEqual(['M'])
    expect(sizes({ channels: ['EBAY'] })).toEqual(['M'])
    expect(sizes({ why: ['OWN'] })).toEqual(['M'])
    expect(sizes({ types: ['BOOTS'] })).toEqual([])
  })
})

describe('typing', () => {
  const parts = [{ vatPercent: 22, feeShare: 0.15, feeCents: 0, shippingCents: 900, returnsShare: 0.03, costCents: 6100, how: { fee: 'LIST', vat: 'KNOWN' } }] as const
  const lost = cell({ buyBox: 'LOST', needs: ['LOST'], winCents: 16490 })
  it('🔴 Enter in a box where nobody typed sends nothing, also over sizes with different prices', () => {
    // The box of all sizes shows the most common price. It is OK to save it, but nobody asked for that.
    const mixed = newPrice([cell(), cell(), cell({ priceCents: 17990, normalCents: 17990 })], 16990, parts)
    expect(mixed.state).toBe('OK')
    expect([enterDoes(mixed.state, false, false), enterDoes(mixed.state, true, false)]).toEqual(['CLOSE', 'SAVE'])
    expect((['SAME', 'LOW', 'WALL', 'OVER', 'EMPTY'] as const).map((state) => enterDoes(state, false, true))).toEqual(['CLOSE', 'CLOSE', 'CLOSE', 'CLOSE', 'CLOSE'])
    // Typed: too low asks once, and the second Enter sends; a wall holds.
    expect([enterDoes('LOW', true, false), enterDoes('LOW', true, true), enterDoes('WALL', true, true), enterDoes('SAME', true, false)]).toEqual(['ASK', 'SAVE', 'STAY', 'CLOSE'])
  })
  it('says what the price leaves and what the Buy Box does', () => {
    expect(newPrice([lost], 15990, parts)).toMatchObject({ state: 'OK', box: 'LOST', boxNew: 'SHOULD_WIN', floorCents: 13640 })
    expect(newPrice([lost, cell()], 16900, parts)).toMatchObject({ boxNew: 'STILL_LOST' })
    expect(newPrice([lost], 15990, parts).keepNew!).toBeLessThan(newPrice([lost], 15990, parts).keepNow!)
  })
  it('🔴 a typed floor is a wall, a worked-out floor asks once, a ceiling holds, the same price does nothing', () => {
    expect(newPrice([cell({ floorHow: 'TYPED' })], 12000, parts)).toMatchObject({ state: 'WALL', useCents: 13640 })
    expect(newPrice([cell()], 12000, parts)).toMatchObject({ state: 'LOW', useCents: 13640 })
    expect(newPrice([cell({ ceilingCents: 19990 })], 20000, parts)).toMatchObject({ state: 'OVER', useCents: 19990 })
    expect(newPrice([cell()], 16990, parts).state).toBe('SAME')
    expect(newPrice([cell({ parts: null, floorCents: null, floorHow: null })], 5, parts)).toMatchObject({ state: 'OK', keepNew: null })
  })
  it('🔴 a price under all costs is asked about, also over a typed floor; the button says from where the costs are covered', () => {
    const low = cell({ floorHow: 'TYPED', floorCents: 5000 })
    const view = newPrice([low], 8000, parts)
    expect(view).toMatchObject({ state: 'LOW', noRate: false })
    expect(view.keepNew!).toBeLessThan(0)
    expect(newPrice([low], view.useCents!, parts)).toMatchObject({ state: 'OK' })
    expect(newPrice([low], view.useCents! - 10, parts).keepNew!).toBeLessThan(0)
    expect(newPrice([low], 4900, parts)).toMatchObject({ state: 'WALL', useCents: 5000 })
  })
  it('🔴 one size without a cost does not hide that the others lose money', () => {
    const all = [cell(), cell({ parts: null, floorCents: null, floorHow: null, margin: null, keepCents: null })]
    const view = newPrice(all, 6000, parts)
    expect(view).toMatchObject({ state: 'LOW', unknown: 1 })
    expect(view.keepNew!).toBeLessThan(0)
    expect(newPrice([all[1]], 6000, parts)).toMatchObject({ state: 'OK', unknown: 0, keepNew: null })
  })
  it('🔴 no rate for this money: asked once, with no price to use', () => {
    expect(newPrice([cell({ noRate: true, floorCents: null, floorHow: null })], 20000, parts)).toMatchObject({ state: 'LOW', noRate: true, useCents: null })
  })
  it('🔴 a floor in euro counts in pounds with the rate of the day; the smallest margin of a product stays the higher wall', () => {
    const uk = { rate: 0.8 }
    expect([limitIn(uk, 4999, 'floor'), limitIn(uk, 4999, 'ceiling'), limitIn({}, 4999, 'floor'), limitIn({ rate: null }, 4999, 'floor')]).toEqual([4000, 3999, 4999, null])
    const UK = 'AMAZON:UK', rows: PriceRow[] = [{ key: 'a', familyId: 'a', name: 'a', colour: null, sku: 'a', photo: null, type: null, brand: null, sold: 0, sizes: [size('S', { [IT]: cell({ floorHow: 'MARGIN', floorCents: 9000 }), [UK]: cell({ floorHow: 'COSTS', floorCents: 100 }) })] }]
    const shown = rowsOf({ rows, columns: [] }, { search: '', channels: [], types: [], why: [], need: null })
    const [row] = withLimits(shown, { 'p-S': { floor: 5000, at: 0 } }, [{ key: IT }, { key: UK, rate: 0.8 }] as never)
    expect([row.sizes[0].cells[IT].floorCents, row.sizes[0].cells[UK]]).toMatchObject([9000, { floorCents: 4000, floorHow: 'TYPED', limitsAsk: true }])
  })
  it('🔴 a floor or a ceiling typed in other money is one question, not a wall; the smallest margin stays a wall', () => {
    const uk = cell({ limitsAsk: true, floorHow: 'TYPED', floorCents: 12000, ceilingCents: 20000 })
    expect(newPrice([uk], 11900, parts)).toMatchObject({ state: 'LOW', limit: 'FLOOR', useCents: 12000, floorCents: 12000 })
    expect(newPrice([uk], 20100, parts)).toMatchObject({ state: 'LOW', limit: 'CEILING', useCents: 20000 })
    expect(newPrice([uk], 16000, parts)).toMatchObject({ state: 'OK', limit: null })
    // A typed floor over a typed smallest margin: a question down to the margin, a wall under it.
    expect([11900, 9900].map((cents) => newPrice([{ ...uk, marginCents: 10000 }], cents, parts))).toMatchObject([{ state: 'LOW', limit: 'FLOOR' }, { state: 'WALL', useCents: 10000 }])
    // Under the costs too: still one question, with the floor as the price to use.
    expect(newPrice([uk], 6000, parts)).toMatchObject({ state: 'LOW', limit: 'FLOOR', useCents: 12000 })
    expect(newPrice([cell({ limitsAsk: true, floorHow: 'MARGIN', floorCents: 12000 })], 11900, parts)).toMatchObject({ state: 'WALL', limit: null })
    expect(newPrice([cell({ floorHow: 'TYPED', floorCents: 12000, ceilingCents: 20000 })], 20100, parts)).toMatchObject({ state: 'OVER', limit: null })
  })
  it('an edit shows only in its row and ends when the server says the same', () => {
    const rows: PriceRow[] = ['a', 'b'].map((key) => ({ key, familyId: key, name: key, colour: null, sku: key, photo: null, type: null, brand: null, sold: 0, sizes: [size('S', { [IT]: cell({ listingId: key }) })] }))
    const shown = rowsOf({ rows, columns: [] }, { search: '', channels: [], types: [], why: [], need: null })
    const edited = withEdits(shown, { a: { priceCents: 15000, at: 0 } }, parts)
    expect(edited[1]).toBe(shown[1])
    expect(edited[0].under[0].size.cells[IT]).toMatchObject({ priceCents: 15000, why: 'OWN' })
    expect(openEdits({ a: { priceCents: 15000, at: 0 } }, rows, 10)).toHaveProperty('a')
    expect(openEdits({ a: { priceCents: 16990, at: 0 } }, rows, 10)).toEqual({})
    expect(openEdits({ a: { priceCents: 15000, at: 0 } }, rows, 61_000)).toEqual({})
  })
})

it('the price before: the normal price with the sales laid over it, equal steps are one', () => {
  const day = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString()
  const steps = pastOf([{ from: new Date(0).toISOString(), priceCents: 15990 }, { from: day(1), priceCents: 16990 }, { from: day(3), priceCents: 16990 }], [{ from: day(10), to: day(14), priceCents: 14390, name: 'Week' }], Date.parse(day(24)))
  expect(steps.map((x) => [x.cents, x.sale, (x.to - x.from) / 86_400_000])).toEqual([[15990, false, 30], [16990, false, 9], [14390, true, 4], [16990, false, 10]])
  expect(pastOf([], [], 0)).toEqual([])
})

describe('words', () => {
  it('🔴 every number field reads the same; what is no price says why', () => {
    expect(['1.234,56', '12,5', '', '0', '-5', '1.234'].map(typedNumber)).toEqual([1234.56, 12.5, null, 0, null, null])
    expect(['1.234,56', '', '0', '-5', '0,00', 'abc', '1.234'].map((t) => amountProblem(t))).toEqual([null, null, 'A price is more than 0.', 'A price is more than 0.', 'A price is more than 0.', NOT_AN_AMOUNT, '1.234 can be 1234 or 1,234. Type 1234 or 1,23.'])
    expect(tiersOf(['5', '']).problem).toBe('Type a percent for 3 pieces')
  })
  it('🔴 one minus, never two', () => {
    expect([pct(-4), minus(pct(-4)), minus('20 %'), minus(money(-300, 'EUR'))]).toEqual(['−4\u00a0%', '−4\u00a0%', '−20 %', '−€3.00'])
    expect([lessWords(18), lessWords(0.4), lessWords(0), lessWords(-4)]).toEqual(['−18\u00a0%', 'less than 1 %', 'less than 1 %', 'less than 1 %'])
  })
  it('🔴 a comma and a point are the same thing: no price ten or a hundred times too high', () => {
    expect(['159,90', '159.90', '1.159,90', '1,159.90', '159', '€ 159,9', '0', '', 'abc'].map(typedCents)).toEqual([15990, 15990, 115990, 115990, 15900, 15990, null, null, null])
    // It reads two ways: the box waits for a clear number, it does not guess.
    expect(typedCents('1.159')).toBeNull()
  })
  it('money, places, moments', () => {
    expect([money(16990, 'EUR'), money(14990, 'GBP'), money(-3306, 'EUR')]).toEqual(['€169.90', '£149.90', '−€33.06'])
    expect(placeLines(['Amazon IT', 'Amazon DE', 'eBay IT', 'Shopify'])).toEqual(['Amazon IT, DE', 'eBay IT', 'Shopify'])
    expect(momentWords('2027-01-07T07:40:00Z', Date.parse('2027-01-07T10:00:00Z'))).toBe('Today 08:40')
  })
})
