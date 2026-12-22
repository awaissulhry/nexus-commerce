import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { PriceLine, PriceView } from './api'
import { askStartsOn, bodyOf, fieldOf, heldOf, keepable, lineTotal, priceStays, setsPrices, sumOf } from './model'
import { PRICE_NS, priceWordsFor } from './words'

const line = (over: Partial<PriceLine> = {}): PriceLine => ({ lineId: 'l-1', version: 2, what: 'Seed Jacket', material: 'Seed Leather', pieces: 3, price: null, listed: null, agreed: false, keepable: true, styleId: 's-1', materialValueId: 'm-1', ...over })
const view = (over: Partial<PriceView> = {}): PriceView => ({
  kind: 'REQUEST',
  recordId: 'r-1',
  number: 'SEED-SO-1',
  subject: 'Seed jackets',
  companyId: 'c-1',
  partyId: 'p-1',
  customer: 'Seed Racing',
  currency: 'EUR',
  lines: [line(), line({ lineId: 'l-2', what: 'Seed Gloves', pieces: 10, price: '58.5000', keepable: false })],
  state: { state: 'MISSING', missing: 1, who: ['Seed Owner'], mine: true, at: null },
  heard: true,
  open: true,
  ...over,
})

describe('"Set the price" of one order', () => {
  it('is for who takes orders and sees prices, both', () => {
    expect(setsPrices(['orders.manage', 'money.price'])).toBe(true)
    expect(setsPrices(['orders.manage'])).toBe(false)
    expect(setsPrices(['money.price', 'orders.view'])).toBe(false)
  })

  it('keeps the prices there are, adds up what is typed, and has no sum while one is missing', () => {
    const now = view()
    expect(fieldOf(now.lines[0]!, {})).toBe('')
    expect(fieldOf(now.lines[1]!, {})).toBe('58.50')
    expect(sumOf(now, {})).toBeNull()
    expect(lineTotal(now.lines[0]!, { 'l-1': '620,50' })).toBe(1861.5)
    expect(sumOf(now, { 'l-1': '620,50' })).toBe(2446.5)
  })

  it('says why the press waits, and goes when every line has a price', () => {
    const now = view()
    expect(heldOf(null, {}, true, false)?.key).toBe('held.reading')
    expect(heldOf(now, {}, true, false)).toEqual({ key: 'held.missing', count: 1 })
    expect(heldOf(now, { 'l-1': 'six' }, true, false)?.key).toBe('held.wrong')
    expect(heldOf(view({ open: false }), { 'l-1': '620' }, true, false)?.key).toBe('held.closed')
    expect(heldOf(now, { 'l-1': '620' }, true, false)).toBeNull()
    expect(bodyOf(now, { 'l-1': '620' }, true)).toEqual({ lines: [{ lineId: 'l-1', version: 2, price: '620' }, { lineId: 'l-2', version: 2, price: '58.5000' }], ask: true })
  })

  it('with every price there and nothing typed: it may still ask the customer, and never saves nothing', () => {
    const priced = view({ lines: [line({ price: '620.0000' })], state: { state: 'SET', missing: 0, who: [], mine: true, at: null } })
    expect(heldOf(priced, {}, true, false)).toBeNull()
    expect(heldOf(priced, {}, false, false)?.key).toBe('held.same')
    expect(heldOf(priced, { 'l-1': '620,00' }, false, false)?.key).toBe('held.same')
    expect(heldOf(priced, { 'l-1': '600' }, false, false)).toBeNull()
  })

  it('asks the customer by itself, except when nobody there reads prices or the prices are theirs already', () => {
    expect(askStartsOn(view())).toBe(true)
    expect(askStartsOn(view({ heard: false }))).toBe(false)
    expect(askStartsOn(view({ state: { state: 'AGREED', missing: 0, who: [], mine: true, at: null } }))).toBe(false)
  })

  it('offers to keep only a new price of a known product and material', () => {
    const now = view()
    expect(keepable(now, { 'l-1': '620', 'l-2': '60' })).toEqual([{ lineId: 'l-1', price: '620' }])
    expect(keepable(now, {})).toEqual([])
  })

  it('says before the press that a price given on a confirmed order stays', () => {
    expect(priceStays(view())).toBe(false)
    expect(priceStays(view({ kind: 'ORDER' }))).toBe(true)
    expect(priceStays(view({ kind: 'ORDER', lines: [line({ price: '620' })] }))).toBe(false)
  })

  it('has every word it says, in both languages', () => {
    const keysOf = (node: unknown, at = ''): string[] => (typeof node === 'object' && node !== null ? Object.entries(node).flatMap(([key, value]) => keysOf(value, at ? `${at}.${key}` : key)) : [at])
    expect(keysOf(CATALOGUE.it[PRICE_NS])).toEqual(keysOf(CATALOGUE.en[PRICE_NS]))
    for (const locale of LOCALES) {
      const p = priceWordsFor(locale)
      for (const key of ['held.missing', 'keep.words', 'card.sub']) for (const count of [1, 3]) expect(p(key, { count, customer: 'Seed Racing', number: 'SEED-SO-1' }), `${locale} ${key}`).not.toMatch(/[{}]|held\.|keep\.|card\./)
    }
  })
})
