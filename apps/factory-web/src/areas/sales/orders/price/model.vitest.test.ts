import { describe, expect, it } from 'vitest'
import { PRICES_WRITE_WORDS } from '@nexus/factory-domain/pricing/write-words'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { PriceLine, PriceView } from './api'
import { askStartsOn, bodyOf, fieldOf, fieldProblem, heldOf, keepable, lineTotal, mayAgree, overMost, priceStays, problemOf, setsPrices, sumOf } from './model'
import { PRICE_NS, priceWordsFor } from './words'

const line = (over: Partial<PriceLine> = {}): PriceLine => ({ lineId: 'l-1', version: 2, what: 'Seed Jacket', material: 'Seed Leather', pieces: 3, price: null, bySize: null, open: true, listed: null, agreed: false, keepable: true, styleId: 's-1', materialValueId: 'm-1', ...over })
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
  invoiceWaits: null,
  agreedElsewhere: null,
  ...over,
})

describe('"Set the price" of one order', () => {
  it('is for who takes orders and sees prices, both', () => {
    expect(setsPrices(['orders.manage', 'money.price'])).toBe(true)
    expect(setsPrices(['orders.manage'])).toBe(false)
    expect(setsPrices(['money.price', 'orders.view'])).toBe(false)
  })

  it('a price that is more than a price can be is said at its field, before the press', () => {
    const typedOf = (text: string) => ({ 'l-1': text })
    for (const [text, most] of [['999.999,99', false], ['1.000.000', true], ['1,234,567.50', true], ['480', false], ['ten', false]] as const) expect(overMost(line(), typedOf(text)), text).toBe(most)
    expect(heldOf(view(), typedOf('1,234,567.50'), true, false)).toEqual({ key: 'held.most' })
    expect(heldOf(view(), typedOf('999999.99'), true, false)).toBeNull()
    for (const locale of ['en', 'it'] as const) expect(priceWordsFor(locale)('held.most')).toMatch(/999[.,]999[.,]99/)
  })

  it('what is no price is said at its field too, with the reason the button gives; an empty field and a price say nothing', () => {
    const typedOf = (text: string) => ({ 'l-1': text })
    for (const [text, said] of [['12a', 'held.wrong'], ['ten', 'held.wrong'], ['1,234,567.50', 'held.most'], ['', null], ['  ', null], ['480', null], ['0', null]] as const) expect(fieldProblem(line(), typedOf(text)), text).toBe(said)
    expect(heldOf(view(), typedOf('12a'), true, false)).toEqual({ key: 'held.wrong' })
    for (const locale of ['en', 'it'] as const) expect(priceWordsFor(locale)('held.wrong')).not.toBe('held.wrong')
  })

  it('never shows the words of a program: a refusal of the shape says what a price is', () => {
    const said = (message: string) => problemOf(new ApiError('invalid', 400, 'validation_failed', message, null, [{ path: 'body/lines/0/price', message }]), 'en')
    for (const raw of ['Invalid string: must match pattern /^\\d{1,6}(\\.\\d{1,6})?$/', 'Too big: expected number to be <=999999', 'Invalid input: expected string, received number', 'Expected a decimal string']) expect(said(raw), raw).toEqual({ key: 'problem.shape' })
    expect(said('The order is closed.').key).not.toBe('problem.shape')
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
    // Our second person said no to it: the same price is not asked, another one is, and without the tick nothing is held back.
    const refused = view({ lines: [line({ price: '620.0000' })], state: { state: 'SET', missing: 0, who: [], mine: true, at: null, second: 'NO' } })
    expect([heldOf(refused, {}, true, false)?.key, heldOf(refused, { 'l-1': '600' }, true, false), heldOf(refused, { 'l-1': '600' }, false, false)]).toEqual(['held.saidNo', null, null])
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

  it('counts each size at its own price until another price is typed, as the invoice does', () => {
    const sized = view({ lines: [line({ price: '100', bySize: [{ size: 'M', pieces: 2, price: '100' }, { size: 'XL', pieces: 1, price: '120' }] })] })
    expect(sumOf(sized, {})).toBe(320)
    expect(sumOf(sized, { 'l-1': '110' })).toBe(330)
  })

  it('asks why before a price of 0 goes', () => {
    const now = view({ lines: [line()] })
    expect(heldOf(now, { 'l-1': '0' }, false, false)?.key).toBe('held.free')
    expect(heldOf(now, { 'l-1': '0' }, false, false, 'a gift')).toBeNull()
    expect(bodyOf(now, { 'l-1': '0' }, false, ' a gift ').freeReason).toBe('a gift')
    expect(bodyOf(now, { 'l-1': '9' }, false, 'a gift').freeReason).toBeUndefined()
  })

  it('"they said yes elsewhere" is offered while the invoice waits for the customer, for the prices that stand', () => {
    const priced = { lines: [line({ price: '620' })] }
    expect(mayAgree(view(priced), {})).toBe(false)
    expect(mayAgree(view({ ...priced, invoiceWaits: 'TOO_HIGH' }), {})).toBe(true)
    expect(mayAgree(view({ ...priced, invoiceWaits: 'TOO_HIGH' }), { 'l-1': '620,00' })).toBe(true)
    expect(mayAgree(view({ ...priced, invoiceWaits: 'TOO_HIGH' }), { 'l-1': '590' })).toBe(false)
    expect(mayAgree(view({ invoiceWaits: 'TO_FOLLOW' }), {})).toBe(false)
  })

  it('says the server’s own reason, and "changed" only when somebody changed it', () => {
    const refused = (message: string, path = '') => new ApiError('conflict', 409, 'conflict', message, null, path ? [{ path, message }] : [])
    expect(problemOf(refused('x', 'version'), 'en')).toEqual({ key: 'problem.changed' })
    expect(problemOf(refused(PRICES_WRITE_WORDS.frozenLine.en), 'en')).toEqual({ words: PRICES_WRITE_WORDS.frozenLine.en })
    expect(problemOf(refused(PRICES_WRITE_WORDS.frozenLine.en), 'it')).toEqual({ words: PRICES_WRITE_WORDS.frozenLine.it })
    expect(problemOf(new Error('x'), 'en')).toEqual({ key: 'problem.failed' })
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
