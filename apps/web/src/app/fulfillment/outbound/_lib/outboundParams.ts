/**
 * Outbound addresses, as pure functions (plan U2, P3 §1 and §2a). No React, no Next: the tests import it in Node.
 *
 *   parseShipQueueParams(search)      the Ship queue's state from its address (tab, urgency, channel, q, sort, page,
 *                                     pageSize, drawer)
 *   serializeShipQueueParams(state)   back to a query string; defaults are left out, so a plain visit stays `/fulfillment/outbound`
 *   legacyRootRedirect(search)        where an old root-page address goes now (`?tab=shipments`, `?tab=pending`), or null
 *   rememberedViewUnderAddress(v, s)  the remembered view with what the address names put over it (the address wins)
 *
 * The root page redirects the old query addresses itself (a `next.config` rule that matches on the query would loop:
 * Next carries the old query along). `?drawer=<orderId>` keeps opening the order drawer on both pages until U3 swaps it
 * for the order modal (`?order=`).
 */

import { OUTBOUND_ROOT } from '../_shell/outbound-nav'

export const OUTBOUND_SHIPMENTS = `${OUTBOUND_ROOT}/shipments`

export const SHIP_QUEUE_TABS = ['ready', 'waiting', 'held', 'snoozed'] as const
export type ShipQueueTab = (typeof SHIP_QUEUE_TABS)[number]

/** The ship-by buckets of the API (`pendingOrdersWhere`), in the order the page shows them. */
export const URGENCIES = ['overdue', 'today', 'tomorrow', 'this-week', 'later', 'unknown'] as const
export type Urgency = (typeof URGENCIES)[number]

export const SHIP_QUEUE_SORTS = ['ship-by-asc', 'value-desc', 'age-desc'] as const
export type ShipQueueSort = (typeof SHIP_QUEUE_SORTS)[number]

export const SHIP_QUEUE_PAGE_SIZES = [50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50

export interface ShipQueueParams {
  tab: ShipQueueTab
  urgency: Urgency[]
  /** Channel codes as the API knows them (AMAZON, EBAY, …). */
  channel: string[]
  q: string
  sort: ShipQueueSort
  page: number
  pageSize: number
  /** The legacy order drawer (`?drawer=<orderId>`), until U3. */
  drawer: string | null
}

export const DEFAULT_SHIP_QUEUE_PARAMS: ShipQueueParams = {
  tab: 'ready', urgency: [], channel: [], q: '', sort: 'ship-by-asc', page: 1, pageSize: DEFAULT_PAGE_SIZE, drawer: null,
}

type SearchInput = string | URLSearchParams | Record<string, string | string[] | undefined>

/** Any address form → URLSearchParams (a Next `searchParams` object keeps the first value of a repeated key). */
export function toSearchParams(input: SearchInput): URLSearchParams {
  if (input instanceof URLSearchParams) return new URLSearchParams(input)
  if (typeof input === 'string') return new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) {
    const first = Array.isArray(value) ? value[0] : value
    if (typeof first === 'string') out.set(key, first)
  }
  return out
}

/** A tab from the address; the API's aliases too. Anything else → ready (the default). */
export function parseTab(value: string | null | undefined): ShipQueueTab {
  const v = (value ?? '').trim().toLowerCase()
  if (v === 'waiting' || v === 'waitingstock' || v === 'waiting-stock') return 'waiting'
  if (v === 'held' || v === 'hold' || v === 'onhold' || v === 'on-hold') return 'held'
  if (v === 'snoozed') return 'snoozed'
  return 'ready'
}

/** One urgency token in either spelling (`THIS_WEEK`, `this-week`, `thisWeek`), or null. `ALL` is no filter. */
export function parseUrgency(value: string): Urgency | null {
  const v = value.trim().toLowerCase().replace(/[_\s]/g, '-')
  if (v === 'thisweek') return 'this-week'
  return (URGENCIES as readonly string[]).includes(v) ? (v as Urgency) : null
}

const list = (value: string | null): string[] => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const positive = (value: string | null, fallback: number): number => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export function parseShipQueueParams(input: SearchInput): ShipQueueParams {
  const p = toSearchParams(input)
  const urgency = [...new Set(list(p.get('urgency')).map(parseUrgency).filter((u): u is Urgency => u !== null))]
    .sort((a, b) => URGENCIES.indexOf(a) - URGENCIES.indexOf(b))
  const channel = [...new Set(list(p.get('channel')).map((c) => c.toUpperCase()))].sort()
  const sort = (SHIP_QUEUE_SORTS as readonly string[]).includes(p.get('sort') ?? '') ? (p.get('sort') as ShipQueueSort) : 'ship-by-asc'
  const size = positive(p.get('pageSize'), DEFAULT_PAGE_SIZE)
  return {
    tab: parseTab(p.get('tab')),
    urgency,
    channel,
    q: (p.get('q') ?? '').trim(),
    sort,
    page: positive(p.get('page'), 1),
    pageSize: (SHIP_QUEUE_PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE,
    drawer: p.get('drawer') || null,
  }
}

/** The query string (with `?`, or '' for the defaults). Keys in a fixed order, so equal states give equal addresses. */
export function serializeShipQueueParams(state: ShipQueueParams): string {
  const p = new URLSearchParams()
  if (state.tab !== 'ready') p.set('tab', state.tab)
  if (state.urgency.length) p.set('urgency', state.urgency.join(','))
  if (state.channel.length) p.set('channel', state.channel.join(','))
  if (state.q) p.set('q', state.q)
  if (state.sort !== 'ship-by-asc') p.set('sort', state.sort)
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== DEFAULT_PAGE_SIZE) p.set('pageSize', String(state.pageSize))
  if (state.drawer) p.set('drawer', state.drawer)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** True when a filter narrows the tab (what the empty state and "Clear filters" go by). */
export function hasFilters(state: ShipQueueParams): boolean {
  return state.urgency.length > 0 || state.channel.length > 0 || state.q !== ''
}

/** The same state with every filter off (tab, sort and page size stay). */
export function clearFilters(state: ShipQueueParams): ShipQueueParams {
  return { ...state, urgency: [], channel: [], q: '', page: 1 }
}

/** The address keys a view (saved or remembered) carries; each is also the query key of the same name. */
export const VIEW_KEYS = ['tab', 'urgency', 'channel', 'q', 'sort', 'pageSize'] as const
type ViewKey = (typeof VIEW_KEYS)[number]

/**
 * The remembered view (the last-used state, restored once when the grid comes up) laid under the address: what the
 * address names wins, the remembered value fills the rest. A link to `?tab=held` opens On hold, not the tab used last;
 * a plain visit still reopens the remembered tab. A view the operator picks later is applied as it is.
 */
export function rememberedViewUnderAddress<T extends Partial<Pick<ShipQueueParams, ViewKey>>>(remembered: T, address: SearchInput): T {
  const p = toSearchParams(address)
  const named = parseShipQueueParams(p)
  const out: T = { ...remembered }
  for (const key of VIEW_KEYS) {
    if (p.has(key)) (out as Partial<Pick<ShipQueueParams, ViewKey>>)[key] = named[key] as never
  }
  return out
}

/**
 * Where an old root-page address goes now (workspace-free; the page adds the business), or null to stay.
 *   ?tab=shipments[&search=…][&deleted=true][&drawer=…]  → /fulfillment/outbound/shipments (its own page; the Ship
 *                                                          queue's filters stay behind)
 *   ?tab=pending[&…]                                      → the Ship queue without `tab` (Ready to ship is the default)
 */
export function legacyRootRedirect(input: SearchInput): string | null {
  const p = toSearchParams(input)
  const tab = (p.get('tab') ?? '').trim().toLowerCase()
  if (tab === 'shipments') {
    const keep = new URLSearchParams()
    for (const key of ['search', 'deleted', 'drawer']) {
      const value = p.get(key)
      if (value) keep.set(key, value)
    }
    const s = keep.toString()
    return s ? `${OUTBOUND_SHIPMENTS}?${s}` : OUTBOUND_SHIPMENTS
  }
  if (tab === 'pending') {
    p.delete('tab')
    const s = p.toString()
    return s ? `${OUTBOUND_ROOT}?${s}` : OUTBOUND_ROOT
  }
  return null
}
