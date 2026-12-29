import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../../lib/i18n/messages'
import { sendItems, type SendWays } from '../send-model'
import { addedIn, fitsAt, kindsFor, nothingToChoose, placedOnQuote, withoutEmail } from './model'

const quote = (bill: string | null, ship: string | null, contactId: string | null = null) => ({ contactId, current: { billToAddressId: bill, shipToAddressId: ship } })
const person = (id: string, email: string | null, status = 'ACTIVE') => ({ id, name: id, email, roles: [], status })
const ALL = ['REGISTERED', 'BILL_TO', 'SHIP_TO']
const address = (id: string, status = 'ACTIVE', kinds = ALL) => ({ id, kinds, name: null, line1: 'Via Prova 1', postalCode: '20100', city: 'Milano', province: 'MI', country: 'IT', isDefaultBillTo: false, isDefaultShipTo: false, status })

describe('what a quote waits for is added where it is missed', () => {
  it('one address answers both fields while the other has none, and never moves one that was chosen', () => {
    expect(placedOnQuote('ship', 'a', quote(null, null), ALL)).toEqual({ billToAddressId: 'a', shipToAddressId: 'a' })
    expect(placedOnQuote('bill', 'a', quote(null, null), ALL)).toEqual({ billToAddressId: 'a', shipToAddressId: 'a' })
    expect(placedOnQuote('ship', 'a', quote('old', null), ALL)).toEqual({ shipToAddressId: 'a' })
    // "New address…" pressed at the invoice field of a quote that has both: only that one changes.
    expect(placedOnQuote('bill', 'a', quote('old', 'old'), ALL)).toEqual({ billToAddressId: 'a' })
  })

  it('an address goes only where it is made for: the quote would refuse one of the two and lose both', () => {
    expect(placedOnQuote('ship', 'a', quote(null, null), ['SHIP_TO'])).toEqual({ shipToAddressId: 'a' })
    expect(placedOnQuote('bill', 'a', quote(null, null), ['REGISTERED'])).toEqual({ billToAddressId: 'a' })
    // Somebody took the tick away that the field asks for: it stands on the customer, and the quote stays as it is.
    expect(placedOnQuote('ship', 'a', quote('old', null), ['BILL_TO'])).toEqual({})
    expect([fitsAt('bill', ['SHIP_TO']), fitsAt('ship', ['BILL_TO'])]).toEqual([false, false])
    // Only a delivery address there: for the invoice there is nothing to choose from.
    expect(nothingToChoose('bill', { addresses: [address('a', 'ACTIVE', ['SHIP_TO'])], contacts: [] })).toBe(true)
  })

  it('an e-mail is asked of the person the quote goes to; a new person goes on the quote', () => {
    expect(withoutEmail([person('p', null), person('q', 'q@example.com')], 'p')?.id).toBe('p')
    expect(withoutEmail([person('p', null)], null)?.id).toBe('p')
    // Two people without one: nobody is guessed. The chosen one has an e-mail: a new person is meant.
    expect(withoutEmail([person('p', null), person('q', null)], null)).toBeNull()
    expect(withoutEmail([person('p', 'p@example.com')], 'p')).toBeNull()
    expect(withoutEmail([person('p', null, 'ARCHIVED')], 'p')).toBeNull()
    expect(placedOnQuote('contact', 'p', quote(null, null))).toEqual({ contactId: 'p' })
    expect(placedOnQuote('contact', 'p', quote(null, null, 'p'))).toEqual({})
  })

  it('knows when there is nothing to choose, what a first address is for, and which row is new', () => {
    expect(nothingToChoose('bill', null)).toBe(false)
    expect(nothingToChoose('bill', { addresses: [address('a', 'ARCHIVED')], contacts: [] })).toBe(true)
    expect(nothingToChoose('ship', { addresses: [address('a')], contacts: [] })).toBe(false)
    expect(nothingToChoose('contact', { addresses: [], contacts: [person('p', null)] })).toBe(true)
    expect(nothingToChoose('contact', { addresses: [], contacts: [person('p', 'p@example.com')] })).toBe(false)
    expect(kindsFor('bill', true)).toEqual(['REGISTERED', 'BILL_TO', 'SHIP_TO'])
    expect([kindsFor('bill', false), kindsFor('ship', false)]).toEqual([['BILL_TO'], ['SHIP_TO']])
    expect(addedIn([{ id: 'a' }], [{ id: 'b' }, { id: 'a' }])?.id).toBe('b')
    expect(addedIn([{ id: 'a' }], [{ id: 'a' }])).toBeNull()
  })

  it('the check of the send opens the window where there is nothing to choose, else leads to the field; company and tax data have their page', () => {
    const opened: string[] = []
    const stop = (code: string) => ({ code, severity: 'BLOCKS' as const, path: '', message: '', lineId: null, size: null })
    const ways = (can: boolean): SendWays => ({ add: (at) => (can ? () => opened.push(at) : null), companyHref: '/c', customerHref: '/p' })
    const items = (can: boolean) =>
      sendItems({ checks: ['NO_BILL_TO', 'NO_SHIP_TO', 'NO_CONTACT_EMAIL', 'COMPANY_LEGAL', 'SDI_IDENTITY'].map(stop) }, (key) => key, (tab) => `/q?tab=${tab}`, undefined, undefined, ways(can)).slice(0, 5)
    for (const item of items(true)) if (item.fix && 'onFix' in item.fix) item.fix.onFix()
    expect(opened).toEqual(['bill', 'ship', 'contact'])
    expect(items(true).slice(3).map((item) => item.fix)).toEqual([{ label: 'check.fix', href: '/c' }, { label: 'check.fix', href: '/p' }])
    expect(items(false).slice(0, 3).map((item) => item.fix)).toEqual(Array(3).fill({ label: 'check.fix', href: '/q?tab=terms' }))
  })

  it('has its words in both languages, and counts what is missing', () => {
    for (const locale of LOCALES.filter((one) => one !== 'ur')) {
      const all = messagesFor(locale, ['sales', 'send'])
      const sales = createTranslator(locale, all.sales!)
      const send = createTranslator(locale, all.send!)
      for (const key of ['address', 'person', 'email', 'saveFirst', 'failed']) expect(sales(`missing.${key}`), `${locale} ${key}`).not.toBe(`missing.${key}`)
      expect(send('checks.first', { count: 4 })).toContain('4')
      expect(send('checks.first', { count: 1 })).not.toContain('checks.first')
    }
  })
})
