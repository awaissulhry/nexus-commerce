import { PRICED_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { addressBar, termOfAddress } from '../../../list-frame/filters/model' // N33
import { ADD_DRAFT_TERMS, addPieceHrefOf, isPriceTab, type ActMay, type HrefAct, type PriceTab } from '../../../lib/prices-sheet/model'
import type { PriceOrder } from '../../../lib/prices-sheet/schema'

/**
 * owr-s4-4 step 4.3 — Finance › Prices by customer's rules, pure. Who opens it is Agreed prices' rule (the price right = pricelists.view
 * AND the price grain; Sam of Sales and Dina get the shut page and no read; typing needs pricelists.manage): `officeDoorOf` in
 * ../agreed-prices/model. Here: the page's address (`?tab=&f=`), where each order opens, the note's door.
 */

export interface PricesAddress {
  readonly tab: PriceTab
  /** N33: the filter bar's term (PRICED_ORDER_FILTERS). */
  readonly f: string
}

export function pricesAddressOf(params: { get(name: string): string | null } | null): PricesAddress {
  const tab = params?.get('tab')
  return { tab: isPriceTab(tab) ? tab : 'all', f: termOfAddress(params) }
}

export function pricesQueryOf(address: PricesAddress): string {
  const query = new URLSearchParams()
  if (address.tab !== 'all') query.set('tab', address.tab)
  if (address.f) query.set('f', address.f)
  const qs = query.toString()
  return qs ? `?${qs}` : ''
}

/** The sheet order by order keeps its own address: `?view=orders` before the rest. */
export const byOrderQuery = (query: string): string => `?view=orders${query === '' ? '' : `&${query.slice(1)}`}`

/** N33: one price state picked in the bar IS its tab, and the other way round. */
export const PRICES_BAR = addressBar<typeof PRICED_ORDER_FILTERS, PricesAddress>(PRICED_ORDER_FILTERS, { views: { key: 'tab', field: 'price', states: { neq: 'neq', open: 'open', eq: 'eq' }, all: 'all', base: 'all' } })

/**
 * Where an order opens in the office (S2's office sheet `pageOf`): an order on its page; a draft or a sent order on today's office page of
 * a request, `/sales/orders/new?draft=<id>` (Sales › Incoming is the e-mail requests, not these). "Confirm" opens that page with
 * `confirm=1`, which opens its Confirm window (S2's L3).
 */
export function officeOrderHref(prefix: string, order: Pick<PriceOrder, 'kind' | 'id'>, act?: HrefAct): string {
  // owr-s4-21 / owr-s4-35 (full list row 1): the "+" opens "Add a line" once — an order's Lines tab (S2's `?tab=lines&add=1`), a draft or a
  // sent order's request page (S2's `?draft=<id>&add=1`).
  if (order.kind === 'ORDER') {
    const page = `${prefix}/sales/orders/${encodeURIComponent(order.id)}`
    // owr-s4-f2 (PRODUCTS row 15; P sheet.js:105): a piece's "Where it is" opens the order's Production tab.
    return act === 'add' ? addPieceHrefOf(page) : act === 'where' ? `${page}?tab=production` : page
  }
  return `${prefix}/sales/orders/new?draft=${encodeURIComponent(order.id)}${act === 'confirm' ? '&confirm=1' : act === 'add' ? `&${ADD_DRAFT_TERMS}` : ''}`
}

/**
 * The act column's rights in the office: Confirm with orders.manage (S2's office sheet `manage`); the customer's acts never. owr-s4-23: the
 * draft row's bin with the same orders.manage — S2's office sheet `may.deleteDraft` and today's office delete (officeDiscard) ask it.
 */
export const officeActsOf = (permissions: readonly string[]): ActMay => {
  const manage = permissions.includes('orders.manage')
  return { send: false, confirm: manage, withdraw: false, askCancel: false, deleteDraft: manage }
}

/** The ghost button "Agreed prices 2027" (owr-s4-3's page under the same company). */
export const AGREED_PATH = '/finance/agreed-prices'
