import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { orderVatWords } from '@nexus/factory-domain/invoicing/order-vat'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { OrderVat } from './api'
import { checkSaid, vatProblem } from './model'
import { VatCheckView } from './view/VatCheckView'

const VAT: OrderVat = { order: { id: 'o', number: 'SO-1' }, companyId: 'c', party: { id: 'p', name: 'Demo GmbH' }, stand: 'NOT_CHECKED', words: orderVatWords('NOT_CHECKED', { party: 'Demo GmbH', number: 'DE1' }), zero: true, number: 'DE1', vies: { state: 'UNCHECKED', checkedAt: null, validUntil: null }, waiting: [{ depositRequestId: 'd', amount: 27000, currency: 'EUR' }], may: { check: true, invoice: true } }
const draw = (vat: OrderVat, said: ReturnType<typeof checkSaid> | null = null, locale: (typeof LOCALES)[number] = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['vat-check']) }, createElement(VatCheckView, { model: { vat, busy: null, said, customerHref: '/customer' } })))

describe('an order that says VAT 0 while nothing proves the number', () => {
  it('says why, how much waits, and both ways on; in both languages', () => {
    const page = draw(VAT)
    expect(page).toContain('The VAT number DE1 of Demo GmbH is not checked')
    expect(page).toMatch(/€.?270\.00/)
    expect(page).toContain('Check the number')
    expect(page).toContain('Invoice the deposit with 22 %')
    expect(draw(VAT, null, 'it')).toContain('non è controllata')
  })
  it('before anything is paid: only the check; who may do neither reads whom to ask and sees no dead button', () => {
    const before = draw({ ...VAT, waiting: [], may: { check: true, invoice: false } })
    expect(before).toContain('VAT 0 only when the number is checked')
    expect(before).not.toContain('Invoice the deposit')
    const reader = draw({ ...VAT, waiting: [{ depositRequestId: 'd', currency: 'EUR' }], may: { check: false, invoice: false } })
    expect(reader).toContain('Ask somebody')
    expect(reader).not.toMatch(/<button|270/)
  })
  it('a right order says nothing; after a press it says what happened', () => {
    const right = { ...VAT, stand: 'AGREES' as const, words: null, waiting: [], may: { check: false, invoice: false } }
    expect(draw(right)).toBe('')
    expect(draw(right, checkSaid('VALID', true))).toContain('comes off the invoice of the goods')
    expect([checkSaid('INVALID', true).tone, checkSaid('ERROR', false).key]).toEqual(['danger', 'said.noAnswer'])
    expect(vatProblem(new Error('x'), 'check').key).toBe('problem.failed')
  })
})
