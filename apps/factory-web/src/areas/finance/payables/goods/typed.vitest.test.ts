import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { PriceFacts } from '../../../purchasing/buying/price-after/model'
import { DELIVERIES } from '../fixtures'
import { EMPTY_FOREIGN, foreignProblems, type ForeignDraft } from '../model'
import { ForeignDialog } from '../view/ForeignDialog'
import type { ForeignModel } from '../view/PayablesListView'
import { goodsLines, goodsNet, NO_GOODS, otherCurrency, pricesSaid, ticked } from './typed'

// A window draws itself over the page only in a browser: here its name, its body and its foot stand in the page.
vi.mock('../../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<object>()), Modal: ({ title, children, footer }: { title: string; children: unknown; footer: unknown }) => createElement('section', null, title, children as never, footer as never) }))

const VAT = { vatRatePct: '0', vatNature: 'N2.1' }
const [waiting, ordered] = DELIVERIES as [(typeof DELIVERIES)[number], (typeof DELIVERIES)[number]]

describe('an invoice typed in for goods that are here', () => {
  it('ticked: the price of the order stands there already, typed as an Italian types; taken off, what was typed goes with it', () => {
    const one = ticked(DELIVERIES, NO_GOODS, ordered.receipt.id, true)
    expect(one).toEqual({ on: ['gr-5'], amounts: { 'grl-3': '100,20' } })
    expect(ticked(DELIVERIES, NO_GOODS, ordered.receipt.id, false).amounts).toEqual({ 'grl-3': '100.20' })
    const both = ticked(DELIVERIES, one, waiting.receipt.id, true)
    expect(both.amounts).toEqual({ 'grl-3': '100,20', 'grl-1': '', 'grl-2': '' })
    expect(ticked(DELIVERIES, both, ordered.receipt.id, true)).toEqual({ on: ['gr-7'], amounts: { 'grl-1': '', 'grl-2': '' } })
  })

  it('its net is the sum of its goods, once every amount is there; its lines are the goods, on their order when they have one', () => {
    const picked = { on: ['gr-7', 'gr-5'], amounts: { 'grl-1': '1764,00', 'grl-2': '96,50', 'grl-3': '' } }
    expect(goodsNet(DELIVERIES, picked)).toBeNull()
    const whole = { ...picked, amounts: { ...picked.amounts, 'grl-3': '100,20' } }
    expect(goodsNet(DELIVERIES, whole)).toBe(196_070)
    expect(goodsNet(DELIVERIES, NO_GOODS)).toBeNull()
    expect(goodsLines(DELIVERIES, whole, 'EUR', VAT)).toEqual([
      { kind: 'GOODS', description: 'Nappa, made up, Black', itemCode: 'SEED-LEA-1', quantity: '420.0000', uom: 'FT2', unitPrice: '4.200000', netAmount: 176_400, ...VAT },
      { kind: 'GOODS', description: 'Zip, made up', itemCode: 'SEED-ZIP-1', quantity: '50.0000', uom: 'PCS', unitPrice: '1.930000', netAmount: 9_650, ...VAT },
      { kind: 'GOODS', description: 'Lining, made up, Grey', itemCode: 'SEED-LIN-1', quantity: '40.0000', uom: 'M', unitPrice: '2.505000', netAmount: 10_020, ...VAT, purchaseOrderLineId: 'pol-3' },
    ])
    expect([otherCurrency(DELIVERIES, whole, 'EUR'), otherCurrency(DELIVERIES, whole, 'USD')]).toEqual([null, 'EUR'])
  })

  it('writes the price of the goods only when the invoice says it for every one of them, in the same unit', () => {
    const picked = { on: ['gr-7'], amounts: { 'grl-1': '1764,00', 'grl-2': '96,50' } }
    const facts = (lines: readonly object[]) => ({ currency: 'EUR', lines }) as unknown as PriceFacts
    const [a, b] = [{ id: 'grl-1', quantity: '420.0000', uom: 'FT2' }, { id: 'grl-2', quantity: '50.0000', uom: 'PCS' }]
    expect(pricesSaid(facts([a, b]), waiting, picked)).toEqual([{ id: 'grl-1', unitPrice: '4.200000' }, { id: 'grl-2', unitPrice: '1.930000' }])
    expect(pricesSaid(facts([a, { id: 'other', quantity: '1', uom: 'PCS' }]), waiting, picked)).toBeNull()
    expect(pricesSaid(facts([{ ...a, uom: 'M2' }, b]), waiting, picked)).toBeNull()
  })

  it('with goods nobody is asked what it is for or its net again; an amount that is missing, or another currency, is', () => {
    const draft: ForeignDraft = { ...EMPTY_FOREIGN, partyId: 'p', country: 'DE', number: 'A-1', issueDate: '2026-10-29', fileName: 'a.pdf' }
    expect(foreignProblems(draft, '2026-10-30')).toEqual(['foreign.problem.description', 'foreign.problem.net'])
    expect(foreignProblems(draft, '2026-10-30', { net: 100, otherCurrency: null })).toEqual([])
    expect(foreignProblems(draft, '2026-10-30', { net: null, otherCurrency: 'USD' })).toEqual(['foreign.problem.goodsCurrency', 'foreign.problem.goods'])
  })
})

describe('the window', () => {
  const draw = (over: Partial<ForeignModel>, draft: Partial<ForeignDraft> = {}) => {
    const model: ForeignModel = { draft: { ...EMPTY_FOREIGN, partyId: 'p', country: 'DE', ...draft }, suppliers: [], problems: null, busy: false, deliveries: DELIVERIES, prices: true, ...over }
    const node = createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['finance-payables', 'buying-now', 'finance']) }, createElement(ForeignDialog, { model, prefix: '/w/SCA', today: '2026-10-30' })) as ReactElement
    return renderToString(node).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'")
  }
  it('asks "is it for these goods?", says what came and when, and what the press does with the price', () => {
    const closed = draw({})
    for (const text of ['È per questa merce?', 'SEED-GR-0007 · arrivata il', 'ordine SEED-PO-0003', 'Nappa, made up, Black, 420', 'Cosa fattura']) expect(closed, text).toContain(text)
    const open = draw({}, { goods: { on: ['gr-7'], amounts: { 'grl-1': '1764,00', 'grl-2': '96,50' } } })
    for (const text of ['Quanto costa Nappa, made up, Black nella fattura', '1860,50', 'Quello che costa va anche sulla merce.', 'La fattura trova la sua merce da sola.']) expect(open, text).toContain(text)
    expect(open).not.toContain('Cosa fattura')
    expect(draw({ prices: false }, { goods: { on: ['gr-7'], amounts: {} } })).toContain('Il prezzo sulla merce lo scrive poi chi compra.')
  })
  it('a credit note bills no goods; an Italian supplier has the door of the file', () => {
    expect(draw({}, { kind: 'CREDIT_NOTE' })).not.toContain('È per questa merce?')
    const italian = draw({}, { country: 'IT' })
    expect(italian).toContain('/w/SCA/finance/payables?file=1')
    expect(italian).not.toContain('È per questa merce?')
  })
})
