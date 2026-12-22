import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CUTOFF_STATUSES } from '@nexus/factory-domain/sales/change-requests/rules'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { UNTIL, type CutoffsRead, type InvoicesRead } from './api'
import { InvoiceToleranceView } from './InvoiceTolerance'
import { countChanged, cutoffsDraft, cutoffsOf, cutoffsProblems, invoicesChanged, invoicesDraft, invoicesProblems, plainNumber } from './model'
import { OrderCutoffsView } from './OrderCutoffs'
import type { OwnCard } from './use-own-card'

/** The two small cards of the list of rules: a customer cancels or changes an order, a supplier's invoice asks more. */

const CUTOFFS: CutoffsRead = { source: 'NONE', inForce: { cancelCutoffStatus: null, cancelCutoffDays: null, changeCutoffStatus: 'IN_PRODUCTION', cancelFeePct: '12.5000' }, row: null }
const INVOICES: InvoicesRead = { company: { version: 3 }, effective: { quantityTolerancePct: '0.0000', priceTolerancePct: '2.5000', differenceToleranceAmount: 150 }, mayManage: true }
const card = <Read, Draft extends object>(read: Read, draft: Draft, over: Partial<OwnCard<Read, Draft>> = {}): OwnCard<Read, Draft> => ({ read, draft, failed: false, count: 0, busy: false, saved: false, problem: null, set: () => undefined, discard: () => undefined, save: () => undefined, ...over })

describe('a customer cancels or changes an order', () => {
  it('reads what holds, sends all four answers, an empty field as "no limit" or "nothing"', () => {
    expect([...UNTIL]).toEqual([...CUTOFF_STATUSES])
    const draft = cutoffsDraft(CUTOFFS)
    expect(draft).toEqual({ cancel: '', days: '', change: 'IN_PRODUCTION', fee: '12.5' })
    expect(cutoffsOf({ ...draft, cancel: 'CONFIRMED', days: ' 7 ', fee: '10,5' })).toEqual({ cancelCutoffStatus: 'CONFIRMED', cancelCutoffDays: 7, changeCutoffStatus: 'IN_PRODUCTION', cancelFeePct: '10.5' })
    expect(cutoffsOf({ ...draft, fee: '' }).cancelFeePct).toBeNull()
    expect(cutoffsProblems(draft)).toEqual({})
    expect(cutoffsProblems({ ...draft, days: '0', fee: '101' })).toEqual({ days: 'own.wrong.days', fee: 'own.wrong.percent' })
    expect(countChanged(draft, { ...draft, days: '7' })).toBe(1)
  })
})

describe('a supplier’s invoice asks more than the order', () => {
  it('sends only what changed, the sum in the smallest coin; a sum they may not see is not there', () => {
    const draft = invoicesDraft(INVOICES, 2)
    expect(draft).toEqual({ quantity: '0', price: '2.5', amount: '1.50' })
    expect(invoicesChanged(draft, { ...draft, quantity: '3', amount: '2,05' }, 2)).toEqual({ quantityTolerancePct: '3', differenceToleranceAmount: 205 })
    expect(invoicesDraft(INVOICES, 0).amount).toBe('150')
    const blind = invoicesDraft({ ...INVOICES, effective: { quantityTolerancePct: '1', priceTolerancePct: '1' } }, 2)
    expect(blind.amount).toBeNull()
    expect(invoicesChanged(blind, { ...blind, price: '2' }, 2)).toEqual({ priceTolerancePct: '2' })
    expect(invoicesProblems({ quantity: '', price: '100.5', amount: '-1' }, 2)).toEqual({ quantity: 'own.wrong.percent', price: 'own.wrong.percent', amount: 'own.wrong.amount' })
    expect([plainNumber(null), plainNumber('15.0000'), plainNumber('a')]).toEqual(['', '15', 'a'])
  })
})

describe('the cards in both languages', () => {
  it.each(LOCALES.map((locale) => [locale]))('%s: every word is there; who may only read gets no field to type in and no Save', (locale) => {
    const draw = (node: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words', 'rules-list', 'find']) }, node))
    const cutoffs = draw(createElement(OrderCutoffsView, { card: card(CUTOFFS, cutoffsDraft(CUTOFFS), { count: 1 }), may: true }))
    const invoices = draw(createElement(InvoiceToleranceView, { card: card(INVOICES, invoicesDraft(INVOICES, 2), { saved: true }), currency: 'EUR' }))
    for (const html of [cutoffs, invoices]) expect(html).not.toMatch(/>(?:own|setting|is|none|refused)\.[a-zA-Z.]+</)
    expect(cutoffs).toContain('nds-actionbar')
    // The company follows the group until now: before the save the card says what the save does besides.
    const leaves = CATALOGUE[locale]['rules-list']!['own.cutoffs.leaves']!
    expect(cutoffs).toContain(leaves)
    expect(draw(createElement(OrderCutoffsView, { card: card(CUTOFFS, cutoffsDraft(CUTOFFS)), may: true }))).not.toContain(leaves)
    expect(draw(createElement(OrderCutoffsView, { card: card({ ...CUTOFFS, source: 'COMPANY' as const, row: { version: 2 } }, cutoffsDraft(CUTOFFS), { count: 1 }), may: true }))).not.toContain(leaves)
    expect(invoices).toContain('value="1.50"')
    const read = draw(createElement(InvoiceToleranceView, { card: card({ ...INVOICES, mayManage: false }, invoicesDraft(INVOICES, 2)), currency: 'EUR' }))
    expect(read.match(/readonly/gi)?.length).toBe(3)
    expect(read).not.toContain('nds-actionbar')
  })
})
