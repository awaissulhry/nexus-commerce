/**
 * The filters of the Listings page for the shared filter bar (`_shared/filter-bar`), in three groups by what a person looks
 * for. The address owns every one of them (`readinessQuery.ts`); this file only gives them their words, lists and places.
 * A new filter is one more entry; another group is one more line in `LISTING_FILTER_GROUPS`.
 */
import type { BarFilter, FilterGroup } from '@/app/_shared/filter-bar'

import { listingColumnLabel } from './listingColumns'
import {
  CHANNEL_PROBLEM_OPTIONS, CHANNEL_STATE_OPTIONS, STOCK_OPTIONS, channelProblemOf, channelStatesOf, stockOf, withChannelProblem, withChannelStates, withStock,
} from './liveFilters'
import { channelLabel, storeOptions } from './marketChips'
import { withFilter, type ReadinessFilterKey, type ReadinessPageQuery } from './readinessQuery'
import { lockedKeys, type ReadinessLock } from './readinessScope'
import { readinessFilterOptions } from './readinessTiles'

type ListingFilterGroup = 'where' | 'product' | 'wrong'
export type ListingFilter = BarFilter<ListingFilterGroup>

export const LISTING_FILTER_GROUPS: readonly FilterGroup<ListingFilterGroup>[] = [
  { id: 'where', label: 'Where' },
  { id: 'product', label: 'Product' },
  { id: 'wrong', label: 'What is wrong' },
]

/** GET /api/catalog-transfer/readiness/options — the subset the filters read. */
export interface ReadinessOptions {
  families: Array<{ id: string; code?: string | null; label: string }>
  accounts: Array<{ id: string; channelType: string; marketplace?: string | null; accountLabel?: string | null; displayName: string }>
  /** `currency`: step 4 (a store page offers Price only when its markets share one); absent from an older API. */
  markets: Array<{ channel: string; code: string; name: string; currency?: string | null }>
}
export interface ListingFilterLists {
  /** Null while they are read. */
  options: ReadinessOptions | null
  languages: ReadonlyArray<{ value: string; label: string }>
  /** The answer carries what the channel shows. */
  live: boolean
}
type TypedRange = { min: string; max: string; onChange: (min: string, max: string) => void }

/** A pick the options do not list (still loading, or an older link) still shows. */
function withCurrent(options: Array<{ value: string; label: string }>, value: string): Array<{ value: string; label: string }> {
  return !value || options.some((o) => o.value === value) ? options : [...options, { value, label: value }]
}

/** The money of a price on this page: its market's, or the one its store's markets share; '' when they do not. */
export function moneyOf(markets: ReadinessOptions['markets'], lock: ReadinessLock | null): string {
  const here = markets.filter((m) => lock && m.channel === lock.channel && (!lock.marketplace || m.code === lock.marketplace))
  const money = new Set(here.map((m) => m.currency ?? '').filter(Boolean))
  return money.size === 1 ? [...money][0] : ''
}

export function listingBarFilters(
  query: ReadinessPageQuery,
  { options, languages, live }: ListingFilterLists,
  setQuery: (update: (query: ReadinessPageQuery) => ReadinessPageQuery) => void,
  typed: { price: TypedRange; qty: TypedRange },
): ListingFilter[] {
  const pick = (key: ReadinessFilterKey) => ({ key, kind: 'select' as const, value: query[key], onChange: (value: string) => setQuery((q) => withFilter(q, key, value)) })
  const list = (all: string, entries: ReadonlyArray<{ value: string; label: string }>, value: string) => withCurrent([{ value: '', label: all }, ...entries], value)
  const markets = options?.markets ?? []
  const channels = [...new Set(markets.map((m) => m.channel))]
  const currency = moneyOf(markets, query.lock)
  const marketOptions = [...new Map(markets.filter((m) => !query.channel || m.channel === query.channel).map((m) => [m.code, m])).values()]
  const accounts = (options?.accounts ?? []).filter((a) => !query.channel || a.channelType === query.channel)
  // A store page's store (and market) is the page itself, not a filter: those two are not offered.
  const locked: readonly string[] = lockedKeys(query.lock)
  const all: Array<ListingFilter | false> = [
    { group: 'where', label: 'Channel', ...pick('channel'), options: list('All channels', [{ value: 'SHARED', label: 'Shared product' }, ...channels.map((c) => ({ value: c, label: channelLabel(c) }))], query.channel) },
    { group: 'where', label: 'Market', ...pick('marketplace'), options: list('All markets', marketOptions.map((m) => ({ value: m.code, label: m.name })), query.marketplace) },
    { group: 'where', label: 'Store', ...pick('accountId'), options: list('All stores', storeOptions(accounts), query.accountId) },
    { group: 'where', label: 'Language', ...pick('language'), options: list('All languages', languages, query.language) },
    { group: 'product', label: 'Product family', ...pick('familyId'), options: list('All families', (options?.families ?? []).map((f) => ({ value: f.id, label: f.label })), query.familyId) },
    // What the channel shows: only when the answer carries it.
    live && { group: 'product', key: 'stock', label: 'Stock', kind: 'select', value: stockOf(query), onChange: (value) => setQuery((q) => withStock(q, value)), options: STOCK_OPTIONS.map((o) => ({ value: o.value, label: o.label })) },
    // Set in a column of a market page; here they are seen and taken off.
    !!(query.priceMin || query.priceMax) && { group: 'product', key: 'price', label: listingColumnLabel('price'), kind: 'range', ...(currency === 'EUR' ? { unit: '€' as const } : currency ? { format: (bound: string) => `${bound} ${currency}` } : {}), ...typed.price },
    !!(query.qtyMin || query.qtyMax) && { group: 'product', key: 'qty', label: listingColumnLabel('qty'), kind: 'range', ...typed.qty },
    !!query.channelId && { group: 'product', key: 'channelId', label: listingColumnLabel('channelId', query.lock?.channel), kind: 'select', value: query.channelId, onChange: (value) => setQuery((q) => ({ ...q, channelId: value, page: 1 })), options: withCurrent([], query.channelId) },
    // 2026-10-26 (one tile row): the readiness states the row has no tile for live here — the same `state` the tiles set.
    { group: 'wrong', key: 'state', label: 'Readiness', kind: 'select', value: query.state, onChange: (value) => setQuery((q) => ({ ...q, state: value as ReadinessPageQuery['state'], page: 1 })), options: readinessFilterOptions(query.state) },
    live && { group: 'wrong', key: 'live', label: 'Channel state', kind: 'multiselect', value: channelStatesOf(query), onChange: (values) => setQuery((q) => withChannelStates(q, values)), options: CHANNEL_STATE_OPTIONS.map((o) => ({ value: o.value, label: o.label })) },
    live && { group: 'wrong', key: 'flags', label: 'Channel problem', kind: 'select', value: channelProblemOf(query), onChange: (value) => setQuery((q) => withChannelProblem(q, value)), options: CHANNEL_PROBLEM_OPTIONS.map((o) => ({ value: o.value, label: o.label })) },
  ]
  return all.filter((filter): filter is ListingFilter => filter !== false && !locked.includes(filter.key))
}
