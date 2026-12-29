import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { orderVatWords } from '@nexus/factory-domain/invoicing/order-vat'
import { LOCALES } from '../../../lib/i18n/locales'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { OrderVat } from './api'
import { asksReason, checkSaid, reasonHeld, vatProblem } from './model'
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
    expect(vatProblem(new Error('x'), 'check', 'it').key).toBe('problem.failed')
  })
  it('a month that is closed asks why; what is missing is said as it is; only an answer without a reason says that it changed', () => {
    const refused = (...issues: object[]) => new ApiError('conflict', 409, 'conflict', 'words of the server', null, issues as never)
    const soft = vatProblem(refused({ path: 'period/SOFT_LOCKED', message: 'x' }, { path: 'issueDate', message: 'y' }), 'invoice', 'it')
    expect([soft.key, asksReason(soft)]).toEqual(['problem.closed', true])
    const hard = vatProblem(refused({ path: 'issueDate', message: 'Closed for good.' }), 'invoice', 'it')
    expect([hard.key, asksReason(hard)]).toEqual(['problem.closedForGood', false])
    expect(vatProblem(refused({ path: 'company', message: 'No number.', words: { en: 'No number.', it: 'Manca il numero.' } }), 'invoice', 'it')).toEqual({ tone: 'danger', key: 'problem.why', params: { why: 'Manca il numero.' } })
    expect(vatProblem(refused(), 'invoice', 'it').key).toBe('problem.changed')
    expect([reasonHeld(null), reasonHeld(' a '), reasonHeld('perché')]).toEqual([false, true, false])
  })
})
