import { describe, expect, it } from 'vitest'
import {
  BOOK_AGREEMENT,
  agreementAcceptable,
  BOOK_AMOUNT_MAX,
  BOOK_WORDS,
  CHANGE_KEYS,
  addressLineOf,
  cellKey,
  isContactDetail,
  deliveryAddressOf,
  euroWords,
  initialsOfCustomer,
  matchesSearch,
  mayDeliverTo,
  moneyOf,
  paidTooMuchBy,
  paymentDayProblem,
  textOrNull,
} from './rules'

/** The rules of the brand's own book (owr-s3-1): money in minor units, days, addresses, search, the agreement placeholder. */
describe('brand book rules (owr-s3-1)', () => {
  it('moneyOf: sold, received, open, paid too much and the chip, as crm.js ccState', () => {
    expect(moneyOf([], [])).toEqual({ sold: 0, received: 0, open: 0, over: 0, state: 'NO_SALE' })
    expect(moneyOf([125_000, null], [])).toEqual({ sold: 125_000, received: 0, open: 125_000, over: 0, state: 'NOT_PAID' })
    expect(moneyOf([125_000], [50_000])).toEqual({ sold: 125_000, received: 50_000, open: 75_000, over: 0, state: 'PART_PAID' })
    expect(moneyOf([125_000], [125_000])).toMatchObject({ open: 0, over: 0, state: 'PAID' })
    // Round 36: an overpayment is said, never "remaining € 0".
    expect(moneyOf([100_000], [125_000])).toMatchObject({ open: 0, over: 25_000, state: 'PAID' })
    // A payment without a sale: no sale yet, all of it paid too much.
    expect(moneyOf([], [5_000])).toMatchObject({ state: 'NO_SALE', over: 5_000 })
  })

  it('paidTooMuchBy: what a new or changed payment leaves paid too much', () => {
    const money = moneyOf([100_000], [40_000])
    expect(paidTooMuchBy(money, 60_000)).toBe(0)
    expect(paidTooMuchBy(money, 70_000)).toBe(10_000)
    // Changing the 40 000 payment to 110 000: 10 000 too much (the old one does not count twice).
    expect(paidTooMuchBy(money, 110_000, 40_000)).toBe(10_000)
  })

  it('paymentDayProblem: today or before, never before 2000', () => {
    expect(paymentDayProblem('2026-11-30', '2026-11-30')).toBeNull()
    expect(paymentDayProblem('2026-12-01', '2026-11-30')).toBe('FUTURE')
    expect(paymentDayProblem('1999-12-31', '2026-11-30')).toBe('TOO_EARLY')
    expect(paymentDayProblem('2000-01-01', '2026-11-30')).toBeNull()
  })

  it('addresses: one line, the Delivery one first, a street and a city to deliver', () => {
    expect(addressLineOf({ lines: 'Via Example 1\nScala B', postcode: '20100', city: 'Milano', country: 'IT' })).toBe('Via Example 1, Scala B, 20100 Milano, IT')
    expect(addressLineOf({ lines: null, postcode: null, city: '  ', country: null })).toBe('')
    const a = { id: 'a', isDelivery: false, seq: 0 }
    const b = { id: 'b', isDelivery: true, seq: 1 }
    expect(deliveryAddressOf([a, b])?.id).toBe('b')
    expect(deliveryAddressOf([{ ...b, isDelivery: false }, a])?.id).toBe('a')
    expect(deliveryAddressOf([])).toBeNull()
    expect(mayDeliverTo({ lines: 'Via Example 1', city: 'Milano' })).toBe(true)
    expect(mayDeliverTo({ lines: 'Via Example 1', city: null })).toBe(false)
    expect(mayDeliverTo(null)).toBe(false)
  })

  it('matchesSearch: name, kind, contacts and places, ignoring case', () => {
    const customer = { name: 'Rossi Moto Club', kind: 'TEAM' as const, contacts: [{ name: 'Marco Example', email: 'marco@example.com', phone: '+39 333 1' }], addresses: [{ city: 'Bologna', country: 'IT' }] }
    expect(matchesSearch(customer, '')).toBe(true)
    expect(matchesSearch(customer, 'moto')).toBe(true)
    expect(matchesSearch(customer, 'team')).toBe(true)
    expect(matchesSearch(customer, '333 1')).toBe(true)
    expect(matchesSearch(customer, 'BOLOGNA')).toBe(true)
    expect(matchesSearch(customer, 'torino')).toBe(false)
  })

  it('small helpers: text, initials, keys, euro words', () => {
    expect(textOrNull('  a ')).toBe('a')
    expect(textOrNull('   ')).toBeNull()
    expect(textOrNull(undefined)).toBeNull()
    expect(initialsOfCustomer('Rossi Moto Club')).toBe('RM')
    expect(initialsOfCustomer('  ')).toBe('?')
    expect(cellKey('contact', 'phone')).toBe('contact.phone')
    // N22: the lines whose values a designer does not read.
    expect(['contact.phone', 'address.added', 'address.delivery', 'deliver.on'].every(isContactDetail)).toBe(true)
    expect(['customer.name', 'customer.note', 'link.added', 'order.linked', 'payment.full'].some(isContactDetail)).toBe(false)
    expect(CHANGE_KEYS.created).toBe('customer.new')
    expect(euroWords(125_050, 'it')).toBe('€ 1.250,50')
    expect(euroWords(125_050, 'en')).toBe('€ 1,250.50')
    expect(BOOK_AMOUNT_MAX).toBe(999_999_900)
  })

  it('owr-s3-1b: the placeholder is accepted only on a local (or test) server; the real text everywhere', () => {
    expect(agreementAcceptable({ final: false }, 'local')).toBe(true)
    expect(agreementAcceptable({ final: false }, 'test')).toBe(true)
    expect(agreementAcceptable({ final: false }, 'staging')).toBe(false)
    expect(agreementAcceptable({ final: false }, 'production')).toBe(false)
    expect(agreementAcceptable({ final: false }, null)).toBe(false)
    expect(agreementAcceptable({ final: true }, 'production')).toBe(true)
  })

  it('the agreement is a placeholder key, never legal words; every refusal has both languages', () => {
    expect(BOOK_AGREEMENT.final).toBe(false)
    expect(BOOK_AGREEMENT.textKey).toMatch(/placeholder/)
    expect(BOOK_AGREEMENT.textVersion).toMatch(/^[^\s]{1,40}$/)
    for (const [key, words] of Object.entries(BOOK_WORDS)) {
      const said = typeof words === 'function' ? (words as (n: never) => { it: string; en: string })(1 as never) : words
      expect(said.it, key).not.toBe('')
      expect(said.en, key).not.toBe('')
    }
    // History keys stay short (BrandCustomerChange.what: 1 to 200).
    for (const key of Object.values(CHANGE_KEYS)) expect(key.length).toBeLessThanOrEqual(200)
  })
})
