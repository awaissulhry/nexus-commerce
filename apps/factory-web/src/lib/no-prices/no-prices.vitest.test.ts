import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { writeProblem } from '../../areas/sales/quotes/problems'
import { writeProblemOf } from '../../areas/sales/orders/depth/model'
import { replyRefusal, sendReason } from '../../areas/_shared/record-thread/state'
import { ApiError } from '../api/errors'
import { letHref, type NoPrices, noPricesFor, offered, readersOf } from './model'
import { NoPricesStop } from './NoPrices'

const PAOLO = { contactId: 'c1', name: 'Paolo Esempio', email: 'paolo@example.com' }
const answer: NoPrices = { people: [PAOLO], loginsHref: '/w/SCA/sales/customers/p1?tab=people' }
const contact = (id: string, name: string, over: Partial<{ email: string | null; status: string }> = {}) => ({ id, name, email: `${name.toLowerCase()}@example.com`, status: 'ACTIVE', ...over })

describe('who sees no prices', () => {
  it('is found by the contact chosen or by an address that was typed, whatever its capitals', () => {
    expect(noPricesFor(answer, { contactId: 'c1' })).toBe(PAOLO)
    expect(noPricesFor(answer, { emails: ['anna@example.com', ' Paolo@Example.com '] })).toBe(PAOLO)
    expect(noPricesFor(answer, { contactId: 'c2', emails: ['anna@example.com', null, ''] })).toBeNull()
    expect(noPricesFor(null, { contactId: 'c1' })).toBeNull()
  })

  it('stands in the list, named, after the people who can have the paper; those are active and have an address', () => {
    const anna = { id: 'c2', name: 'Anna', email: 'anna@example.com' }
    expect(offered([anna], answer).map((entry) => [entry.reader.name, entry.held])).toEqual([['Anna', false], ['Paolo Esempio', true]])
    expect(readersOf([contact('c1', 'Paolo'), contact('c2', 'Anna'), contact('c3', 'Gone', { status: 'ARCHIVED' }), contact('c4', 'Mute', { email: null })], answer).map((reader) => reader.id)).toEqual(['c2'])
  })

  it('the way to their login is there for who may change it, and nobody else', () => {
    expect(letHref(answer, PAOLO)).toBe('/w/SCA/sales/customers/p1?tab=people&login=paolo%40example.com')
    expect(letHref({ ...answer, loginsHref: null }, PAOLO)).toBeNull()
  })

  it('says it in both languages, with the others as one press; nobody else: says where to add one', () => {
    const drawn = (locale: 'en' | 'it', others: { id: string; name: string; email: string }[] | undefined) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(NoPricesStop, { person: PAOLO, noPrices: answer, others })))
    const anna = [{ id: 'c2', name: 'Anna Demo', email: 'anna@example.com' }]
    expect(drawn('en', anna)).toMatch(/Paolo Esempio’s login shows no prices: this paper has prices\..*Choose another person:.*<button[^>]*>.*Anna Demo.*Let Paolo Esempio see prices…/s)
    expect(drawn('it', anna)).toMatch(/L’accesso di Paolo Esempio non mostra i prezzi.*Scegli un’altra persona:.*Anna Demo.*Fai vedere i prezzi a Paolo Esempio…/s)
    expect(drawn('en', [])).toContain('Nobody else of this customer gets this by mail.')
    expect(drawn('en', undefined)).not.toContain('Choose another person')
  })
})

describe('a refusal in the words of each window', () => {
  const refused = new ApiError('conflict', 409, 'conflict', 'The login shows no prices.', null, [{ path: 'refusal/NO_PRICES', message: 'Paolo Esempio' }] as never)
  it('says why, never "it changed meanwhile"', () => {
    expect(writeProblem(refused)).toEqual({ key: 'check.READS_NO_PRICES', reload: false })
    expect(writeProblemOf(refused)).toEqual({ key: 'problem.write.noPrices', reload: false })
    expect(replyRefusal(refused)).toBe('notice.noPrices')
    expect(sendReason(refused)).toBe('reason.noPrices')
  })
})
