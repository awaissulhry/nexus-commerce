import { describe, expect, it } from 'vitest'
import { orderPriceFrom, priceOfColours, askSpeaksOf, lineSumOf, orderPriceStateOf, priceBackHeld, priceHoldOf, type GivenOnce, type PricedLine } from './rules'

const line = (price: string | null, agreed = false, lineId = 'line-1'): PricedLine => ({ lineId, price, agreed })
const shown = (...prices: string[]) => prices.map((price, index) => ({ lineId: `line-${index + 1}`, price }))

describe('where the price of an order stands', () => {
  it('one line without a price: it is missing, whatever was asked before', () => {
    expect(orderPriceStateOf([line('620'), line(null)], null)).toBe('MISSING')
    expect(orderPriceStateOf([line('620'), line(null)], { status: 'APPROVED', lines: shown('620') })).toBe('MISSING')
  })
  it('priced: agreed before, set by us, waiting for the customer, yes, too high', () => {
    expect(orderPriceStateOf([line('620', true)], null)).toBe('AGREED')
    expect(orderPriceStateOf([line('620', true), line('58')], null)).toBe('SET')
    const asked = (status: 'OPEN' | 'APPROVED' | 'REFUSED' | 'WITHDRAWN' | 'EXPIRED') => orderPriceStateOf([line('620.000000')], { status, lines: shown('620') })
    expect([asked('OPEN'), asked('APPROVED'), asked('REFUSED'), asked('WITHDRAWN'), asked('EXPIRED')]).toEqual(['WAITS', 'YES', 'TOO_HIGH', 'SET', 'SET'])
  })
  it('an answer counts only for the prices that were asked', () => {
    expect(orderPriceStateOf([line('600')], { status: 'REFUSED', lines: shown('620') })).toBe('SET')
    expect(orderPriceStateOf([line('700')], { status: 'APPROVED', lines: shown('620') })).toBe('SET')
    expect(askSpeaksOf([line('620'), line('58', false, 'line-2')], { lines: shown('620', '58') })).toBe(true)
  })
  it('line by line, never as a heap: one line typed at the price of another is a new price', () => {
    const asked = { status: 'APPROVED' as const, lines: shown('100', '400') }
    expect(orderPriceStateOf([line('100'), line('400', false, 'line-2')], asked)).toBe('YES')
    expect(orderPriceStateOf([line('400'), line('400', false, 'line-2')], asked)).toBe('SET')
    expect(orderPriceStateOf([line('400'), line('100', false, 'line-2')], asked)).toBe('SET')
    // A line that came later was never asked; one taken out since changes nothing for the others.
    expect(orderPriceStateOf([line('100'), line('400', false, 'line-2'), line('100', false, 'line-3')], asked)).toBe('SET')
    expect(orderPriceStateOf([line('100')], asked)).toBe('YES')
  })
  it('an order with no line to price is not missing one', () => {
    expect(orderPriceStateOf([], null)).toBe('SET')
  })
})

describe('may a line be invoiced, as far as its price goes', () => {
  const given = (price: string, said: GivenOnce['said'], before: string | null = null): GivenOnce => ({ before, price, said })
  it('a line nobody ever typed a price for goes, one with its price to come never', () => {
    expect(priceHoldOf(line('620'), [], null)).toBeNull()
    expect(priceHoldOf(line(null), [], { lineId: 'line-1', price: '620' })).toBe('TO_FOLLOW')
  })
  it('waits for the customer that said "too high", or nothing; its yes lets it go', () => {
    expect(priceHoldOf(line('620'), [given('620', 'NO')], null)).toBe('TOO_HIGH')
    expect(priceHoldOf(line('620'), [given('620', 'NO_ANSWER')], null)).toBe('NO_ANSWER')
    expect(priceHoldOf(line('620'), [given('620', 'YES')], null)).toBeNull()
  })
  it('after a no every next price waits for its yes, a lower one too; back at what the customer took before, it goes', () => {
    expect(priceHoldOf(line('619'), [given('619', 'NOT_ASKED', '620'), given('620', 'NO')], null)).toBe('TOO_HIGH')
    expect(priceHoldOf(line('590'), [given('590', 'NOT_ASKED', '620'), given('620', 'NO')], null)).toBe('TOO_HIGH')
    expect(priceHoldOf(line('590'), [given('590', 'YES', '620'), given('620', 'NO')], null)).toBeNull()
    expect(priceHoldOf(line('500'), [given('500', 'NOT_ASKED', '620'), given('620', 'NO', '500')], null)).toBeNull()
    expect(priceHoldOf(line('510'), [given('510', 'NOT_ASKED', '620'), given('620', 'NO', '500'), given('500', 'YES')], null)).toBe('TOO_HIGH')
    expect(priceHoldOf(line('610'), [given('610', 'NOT_ASKED', '620'), given('620', 'NO_ANSWER')], null)).toBeNull()
    expect(priceHoldOf(line('650'), [given('650', 'NOT_ASKED', '620'), given('620', 'NO')], null)).toBe('TOO_HIGH')
    expect(priceHoldOf(line('650'), [given('650', 'NOT_ASKED', '620'), given('620', 'NO_ANSWER')], null)).toBe('NO_ANSWER')
  })
  it('a price that went up with the tick off waits, against the last yes or the first price; down again it goes', () => {
    expect(priceHoldOf(line('120'), [given('120', 'NOT_ASKED', '100')], null)).toBe('WENT_UP')
    expect(priceHoldOf(line('110'), [given('110', 'NOT_ASKED', '120'), given('120', 'NOT_ASKED', '100')], null)).toBe('WENT_UP')
    expect(priceHoldOf(line('100'), [given('100', 'NOT_ASKED', '120'), given('120', 'NOT_ASKED', '100')], null)).toBeNull()
    expect(priceHoldOf(line('120'), [given('120', 'NOT_ASKED', '130'), given('130', 'YES', '100')], null)).toBeNull()
    // Typed at another door since its last yes: the yes was to less.
    expect(priceHoldOf(line('140'), [given('100', 'YES')], null)).toBe('WENT_UP')
    // The first price of a line that had none: the customer never read another one.
    expect(priceHoldOf(line('120'), [given('120', 'NOT_ASKED')], null)).toBeNull()
  })
  it('"they agreed elsewhere" speaks of the price it was written for, and of no other', () => {
    const agreed = { lineId: 'line-1', price: '620' }
    expect(priceHoldOf(line('620'), [given('620', 'NO')], agreed)).toBeNull()
    expect(priceHoldOf(line('650'), [given('650', 'NOT_ASKED', '620'), given('620', 'NO')], agreed)).toBe('TOO_HIGH')
    expect(orderPriceStateOf([line('620')], { status: 'REFUSED', lines: shown('620') }, [agreed])).toBe('YES')
  })
})

describe('the sum the customer is asked', () => {
  it('counts each size at its own price, as the invoice does', () => {
    expect(lineSumOf({ price: '100', pieces: 3 })).toBe('300')
    expect(lineSumOf({ price: '100', pieces: 3, bySize: [{ size: 'M', pieces: 2, price: '100' }, { size: 'XL', pieces: 1, price: '120' }] })).toBe('320')
  })
})

describe('a price just given, taken back', () => {
  const facts = { answered: false, unchanged: true, confirmed: false, hadNone: true }
  it('until the customer answers or somebody types another; on a confirmed order only when there was one before', () => {
    expect(priceBackHeld(facts)).toBeNull()
    expect(priceBackHeld({ ...facts, confirmed: true, hadNone: false })).toBeNull()
    expect(priceBackHeld({ ...facts, answered: true })?.en).toContain('answered already')
    expect(priceBackHeld({ ...facts, unchanged: false })?.en).toContain('changed after')
    expect(priceBackHeld({ ...facts, confirmed: true })?.en).toContain('confirmed')
  })
})

describe('where a price comes from: one answer for every page', () => {
  const list = (price: string) => ({ price, from: 'LIST' as const })
  it('a line without its colour: one price for every colour is its price; two prices come with the colour; a colour without one leaves it open', () => {
    expect(priceOfColours([list('420'), list('420.00')])).toEqual({ price: '420', from: 'LIST' })
    expect(priceOfColours([list('420'), list('450')])).toEqual({ price: null, from: 'COLOUR' })
    // An offer the customer has not said yes to is no agreed price, also beside one that is.
    expect(priceOfColours([{ price: '420', from: 'AGREED' }, { price: '420', from: 'OFFER' }])).toEqual({ price: '420', from: 'OFFER' })
    expect(priceOfColours([list('420'), null])).toEqual({ price: null, from: 'NONE' })
    expect(priceOfColours([])).toEqual({ price: null, from: 'NONE' })
    expect(priceOfColours([{ price: '400', from: 'AGREED' }, { price: '400', from: 'AGREED' }])).toEqual({ price: '400', from: 'AGREED' })
  })
  it('a price that comes with the colour is nobody’s to set; one that nobody knows is', () => {
    expect(orderPriceStateOf([{ lineId: '1', price: null, agreed: false, from: 'COLOUR' }], null)).toBe('SET')
    expect(orderPriceStateOf([{ lineId: '1', price: null, agreed: false, from: 'COLOUR' }, { lineId: '2', price: null, agreed: false, from: 'NONE' }], null)).toBe('MISSING')
  })
  it('the order in one word', () => {
    expect([orderPriceFrom([]), orderPriceFrom([{ from: 'LIST' }, { from: 'LIST' }]), orderPriceFrom([{ from: 'LIST' }, { from: 'AGREED' }]), orderPriceFrom([{ from: 'LIST' }, { from: 'NONE' }])]).toEqual([null, 'LIST', 'MIXED', 'NONE'])
  })
})
