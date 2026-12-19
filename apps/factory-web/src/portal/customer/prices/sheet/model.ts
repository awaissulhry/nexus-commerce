import { PORTAL_PRICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { addressBar, termOfAddress } from '../../../../list-frame/filters/model' // N33 F1
import { ADD_DRAFT_TERMS, isPriceTab, type ActMay, type HrefAct, type PriceTab } from '../../../../lib/prices-sheet/model'
import type { PriceOrder } from '../../../../lib/prices-sheet/schema'

/**
 * owr-s4-4 step 4.2 — Orders › Prices' rules, pure. Who opens it is the agreed prices page's rule (portal.salesOrders.view AND a role that
 * sees prices; unknown until My access is read: wait, read nothing) — `portalDoorOf` in ../agreed/model. Here: who takes the factory price
 * (the answer right, lead 68 answer 1: portal.salesOrders.ask + the price grain), where each order opens, the address's tab and filter bar.
 */

/** The page's address (`?tab=&f=`): a link, Back and a reload keep both. */
export interface PricesAddress {
  readonly tab: PriceTab
  /** N33 F1: the filter bar's term (PORTAL_PRICES_FILTERS). */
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

/** N33 F1: one price state picked in the bar IS its tab, and the other way round (the office's Prices by customer does the same). */
export const PORTAL_PRICES_BAR = addressBar<typeof PORTAL_PRICES_FILTERS, PricesAddress>(PORTAL_PRICES_FILTERS, { views: { key: 'tab', field: 'price', states: { neq: 'neq', open: 'open', eq: 'eq' }, all: 'all', base: 'all' } })

/** "Take the factory price" (the bulk and the window): the answer right; the price grain is the page's own gate. */
export const mayTakeOf = (permissions: readonly string[]): boolean => permissions.includes('portal.salesOrders.ask')

/**
 * Where an order opens, and where its acts live (S2's orders sheet doors): a draft or a sent order on its request page (`/orders/requests/<id>`:
 * "Send…" and Withdraw are its band's acts), an order on its own page (`/orders/<id>`: "Ask the factory to cancel this order" lives there).
 */
export function portalOrderHref(prefix: string, order: Pick<PriceOrder, 'kind' | 'id'>, act?: HrefAct): string {
  // owr-s4-35 (full list row 1): a DRAFT's "+" opens its own draft page with the product picker once (S2's `?draft=<id>&add=1`).
  if (act === 'add' && order.kind === 'DRAFT') return `${prefix}/orders/new?draft=${encodeURIComponent(order.id)}&${ADD_DRAFT_TERMS}`
  // owr-s4-f2 (PRODUCTS row 15; P sheet.js:105): `where` — a piece's "Where it is" — opens the order page (its overview), as Open.
  return order.kind === 'ORDER' ? `${prefix}/orders/${encodeURIComponent(order.id)}` : `${prefix}/orders/requests/${encodeURIComponent(order.id)}`
}

/**
 * The act column's rights (S2's portal Orders: `portal.orderRequests.manage` sends and withdraws, never in a preview; asking is the answer
 * right). owr-s4-23: the draft row's bin — the right S2's drafts bar checks before its bin (OrdersPage `mayDraft`:
 * `portal.orderDrafts.edit`, never in a preview); the server still says who discards one (who may order, or the one who started it).
 */
export function portalActsOf(permissions: readonly string[], preview: boolean): ActMay {
  const order = permissions.includes('portal.orderRequests.manage') && !preview
  const keepsDrafts = permissions.includes('portal.orderDrafts.edit') && !preview
  // owr-s4-35: the DRAFT row's "+" — a draft keeper, never in a preview (S2's portal add=1 door's rule).
  return { send: order, confirm: false, withdraw: order, askCancel: permissions.includes('portal.salesOrders.ask') && !preview, deleteDraft: keepsDrafts, addToDraft: keepsDrafts }
}

/** The ghost button "Agreed prices 2027" (owr-s4-3's page in the same portal). */
export const AGREED_PATH = '/agreed-prices'
