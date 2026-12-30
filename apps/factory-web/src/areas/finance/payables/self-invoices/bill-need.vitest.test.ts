import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { messagesFor } from '../../../../lib/i18n/messages'
import type { BillNeed } from './need-api'
import { BillNeedView } from './view/BillNeedView'

const NEED: NonNullable<BillNeed['need']> = { kind: 'TD18', eu: true, viaCustoms: false, stands: 'NONE', invoiceId: null, deadline: '2027-01-15', state: 'OPEN', daysLeft: 17 }
const ALL = { make: true, say: true }
const draw = (value: Partial<BillNeed>, locale: 'en' | 'it' = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['self-invoice-need', 'finance-invoices-depth', 'finance']) }, createElement(BillNeedView, { model: { value: { need: NEED, madeBy: null, customs: false, may: ALL, ...value }, prefix: '/w/PROVA', busy: false, problem: null } })))

describe('a bill from abroad and our own Italian document', () => {
  it('says it, by when, and gives both answers: we make it, or the accountant does', () => {
    const drawn = draw({})
    for (const words of ['by 15/01/2027', 'Make the document (TD18)', 'Our accountant makes them']) expect(drawn).toContain(words)
    for (const words of ['Fai il documento (TD18)', 'Le fa il commercialista']) expect(draw({}, 'it')).toContain(words)
    expect(draw({ need: { ...NEED, state: 'LATE' } })).toContain('should be at the tax office since')
  })
  it('goods and services on one bill: a person picks', () => {
    const drawn = draw({ need: { ...NEED, kind: null } })
    expect(drawn).toContain('It is for goods (TD18)')
    expect(drawn).toContain('It is for a service (TD17)')
    // From outside the EU: goods have the customs' own paper, and no document of ours.
    const far = draw({ need: { ...NEED, kind: null, eu: false, viaCustoms: true } })
    expect(far).toContain('It is for a service (TD17)')
    expect(far).not.toContain('TD18')
    expect(far).toContain('Goods that were in Italy already (TD19)')
    // San Marino has no customs.
    const near = draw({ need: { ...NEED, kind: null, eu: false, viaCustoms: false } })
    expect(near).toContain('It is for goods (TD19)')
    expect(near).not.toContain('customs')
    expect(far).toContain('The goods came through customs')
    expect(draw({ need: null, customs: true })).toContain('the customs bill is their document')
  })
  it('written, or not at the tax office: it opens the document, and nobody is asked who makes it', () => {
    const drawn = draw({ need: { ...NEED, stands: 'DRAFT', invoiceId: 'i1' } })
    expect(drawn).toContain('href="/w/PROVA/finance/invoices/i1"')
    expect(drawn).not.toContain('Our accountant makes them')
  })
  it('the accountant makes them: one quiet line, and the way back; needed no more: nothing; without the right: whom to ask', () => {
    const theirs = draw({ madeBy: 'ACCOUNTANT' })
    expect(theirs).toContain('The accountant makes the Italian document')
    expect(theirs).toContain('We make it ourselves')
    expect(theirs).not.toContain('Make the document')
    expect(draw({ need: null })).toBe('')
    const reader = draw({ may: { make: false, say: false } })
    expect(reader).not.toContain('<button')
    expect(reader).toContain('Who makes the invoices can do this')
  })
})
