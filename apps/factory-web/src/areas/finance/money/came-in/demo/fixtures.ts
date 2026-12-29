import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import { WithMessages } from '../../../../../record-panels/i18n'
import { COMPANY, inShell, OPEN_ITEMS, PARTIES, PAYMENT_ROWS, PREFIX, TODAY } from '../../../_demo/fixtures'
import { list as paymentsCase } from '../../../payments/list/fixtures'
import { PaymentsListView } from '../../../payments/list/view/PaymentsListView'
import { NUMBERS } from '../../../invoices/desk/demo/fixtures'
import type { AheadOrder } from '../../../_shared/api'
import { MoneyTopView } from '../../top/MoneyTopView'
import { CameInWindow, type CameInModel } from '../view/CameInWindow'
import { TakeBackWindow } from '../view/TakeBackWindow'

/** "Money came in" and "Take it back" over the list of payments. Every name, number and amount is made up. */
const WHO = { id: PARTIES[0].id, name: PARTIES[0].name, companyId: COMPANY }
const base = (over: Partial<CameInModel> = {}, draft: Partial<CameInModel['draft']> = {}): CameInModel => ({
  draft: { customer: WHO, amount: '2000,00', day: TODAY, way: 'BANK_TRANSFER', words: '', typed: null, ...draft },
  today: TODAY,
  first: null,
  customers: { q: '', found: null, problem: null },
  items: { value: OPEN_ITEMS, problem: null },
  price: true,
  busy: false,
  problem: null,
  asks: { same: false, lock: false },
  lockReason: '',
  mayTakeBack: true,
  ...over,
})
/** Orders nobody asked a deposit for. */
const ORDERS: AheadOrder[] = [['0112', 'PO 4711'], ['0118', null]].map(([number, reference], at) => ({ id: `0c0c0c0c-0000-4000-8000-00000000000${at}`, number: `SO-DEMO-${number}`, reference: reference ?? null, currency: 'EUR', upTo: 960_000, ownInvoice: 'BY_ITSELF' as const }))
type Case = { readonly window: 'in'; readonly model: CameInModel } | { readonly window: 'back'; readonly lock: boolean; readonly problem: string | null } | { readonly window: null }

export const PAGE_TOP = (tab: 'in' | 'bank' | 'pay') => createElement(WithMessages, { namespaces: ['finance-money', 'finance-desk', 'finance'], children: createElement(MoneyTopView, { prefix: PREFIX, tab, numbers: NUMBERS, tabs: { in: true, bank: true, pay: true } }) })

function CameInDesign({ model }: { model: Case }) {
  const page = paymentsCase('finance')
  if (page.kind !== 'list') return null
  const row = PAYMENT_ROWS[0]!
  const window =
    model.window === 'in'
      ? createElement(CameInWindow, { model: model.model })
      : model.window === 'back'
        ? createElement(TakeBackWindow, { kind: 'customer', title: `€ 2,000.00 · ${row.partyName}`, what: ['FT-2026-00031', 'Demo'], lock: model.lock, busy: false, problem: model.problem })
        : null
  return inShell('/finance/payments', createElement(PaymentsListView, { model: page.list, top: PAGE_TOP('in'), windows: window ? createElement(WithMessages, { namespaces: ['finance-money', 'finance'], children: window }) : null }))
}

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-082B',
  title: 'Money that came in: one window, one press; a payment taken back whole',
  view: CameInDesign,
  cases: [
    { id: 'page', label: 'Finance · Came in: how the money stands, the three lists, what is shown', model: { window: null } },
    { id: 'in', label: 'Finance · The app places it, the one due first', model: { window: 'in', model: base() } },
    { id: 'in-kept', label: 'Finance · The bank kept 5 euros: close the invoice', model: { window: 'in', model: base({ items: { value: [{ ...OPEN_ITEMS[0]!, openAmount: 100_500 }], problem: null, within: 500 } }, { kept: true, amount: '1000,00' }) } },
    { id: 'in-which', label: 'Finance · Two papers ask exactly this amount: which one', model: { window: 'in', model: base({ items: { value: [OPEN_ITEMS[0]!, { ...OPEN_ITEMS[1]!, openAmount: 100_000 }, { ...OPEN_ITEMS[2]!, openAmount: 100_000 }], problem: null } }) } },
    { id: 'in-who', label: 'Finance · Who paid', model: { window: 'in', model: base({ items: { value: null, problem: null }, customers: { q: '', found: PARTIES.map((party) => ({ id: party.id, name: party.name, companyId: COMPANY, sub: party.code })), problem: null } }, { customer: null, amount: '' }) } },
    { id: 'in-own', label: 'Finance · A person places it', model: { window: 'in', model: base({}, { typed: { [OPEN_ITEMS[0]!.id]: '500,00' } }) } },
    { id: 'in-cash', label: 'Finance · Cash, with money left over', model: { window: 'in', model: base({}, { way: 'CASH', amount: '99000,00' }) } },
    { id: 'in-same', label: 'Finance · Is this other money?', model: { window: 'in', model: base({ asks: { same: true, lock: false } }) } },
    { id: 'in-lock', label: 'Finance · The month is closed: why it goes in anyway', model: { window: 'in', model: base({ asks: { same: false, lock: true } }) } },
    { id: 'in-nothing', label: 'Finance · Nothing to pay: the money waits', model: { window: 'in', model: base({ items: { value: [], problem: null } }) } },
    { id: 'in-ahead-ask', label: 'Finance · Nothing to pay: is it paid ahead for an order?', model: { window: 'in', model: base({ items: { value: [], problem: null, orders: ORDERS } }) } },
    { id: 'in-ahead', label: 'Finance · Paid ahead for an order: it becomes its deposit', model: { window: 'in', model: base({ items: { value: OPEN_ITEMS, problem: null, orders: ORDERS } }, { words: 'Acconto ordine SO-DEMO-0112' }) } },
    { id: 'in-ahead-rest', label: 'Finance · A paper, and the rest paid ahead for an order', model: { window: 'in', model: base({ items: { value: OPEN_ITEMS.slice(0, 1), problem: null, orders: ORDERS } }, { amount: '4000,00', order: { id: ORDERS[1]!.id, first: false } }) } },
    { id: 'in-who-order', label: 'Finance · Who paid: found by the number of an order', model: { window: 'in', model: base({ items: { value: null, problem: null }, customers: { q: '0112', found: [{ ...WHO, sub: '', order: { id: ORDERS[0]!.id, number: ORDERS[0]!.number, reference: ORDERS[0]!.reference } }], problem: null } }, { customer: null, amount: '' }) } },
    { id: 'back', label: 'Finance · Take it back: what it does, why', model: { window: 'back', lock: false, problem: null } },
    { id: 'back-lock', label: 'Finance · Take it back in a closed month', model: { window: 'back', lock: true, problem: null } },
  ],
})
