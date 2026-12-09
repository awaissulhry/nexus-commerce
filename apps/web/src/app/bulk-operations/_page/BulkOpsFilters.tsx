'use client'

/**
 * Bulk operations › Edit in bulk — above the sheet (plan §3.3–§3.5, board "Edit in bulk"): the four tiles (DS
 * MetricStrip, each a filter), the banner that says the true reach of a change (only when more families match than the
 * page holds), the filter bar (DS FilterBar, inline) and the "Filters on" chips (DS TokenChip, each ✕ takes one value
 * off; Clear all). Every count is the server's.
 *
 * Brand, Product type and Listed on options come from `GET /api/products/facets` (the products list's own read). Stock is
 * the products list's own rule (low = 1–5 units). The base price range is written to the address once typing stops.
 *
 * PAGE-3, a channel view: the tiles are Listed here · Not listed here (filters) · Waiting for Publish · Blocked (counts);
 * "Listing here" replaces "Listed on", and the Shared product's own filters (Missing required, the tiles' No base price)
 * are not offered there (the read takes them on the Shared product only). "Price follows base" is held until its read.
 */
import { useEffect, useRef, useState } from 'react'
import { Banner, MetricStrip, type Metric } from '@/design-system/components'
import { FilterBar, type FilterBarOption, type FilterDimension } from '@/design-system/patterns'
import { Button, Skeleton, TokenChip } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { productTypeLabel } from '@/app/products/[id]/edit/_studio/sheet/useSheetColumns'
import { priceBound, withFilters, withoutFilters, PRODUCT_STATUSES, STOCK_LEVELS, type BulkOpsQuery, type ProductStatusFilter, type StockLevel } from './bulkOpsQuery'
import { STATUS_WORDS } from '../_sheet/catalogueSheetModel'
import { LISTED_WORDS, STOCK_WORDS, channelTiles, coordinateLabel, fieldFilterCount, filterChips, reachBanner, sharedTiles } from './bulkOpsFiltersModel'
import type { CatalogueTotals } from '../_sheet/catalogueRead'
import styles from './bulkOps.module.css'

interface Facet { value: string; count: number }
interface MarketFacet { value: string; channel: string }
type Facets = { status: 'loading' } | { status: 'error' } | { status: 'ready'; brands: Facet[]; productTypes: Facet[]; statuses: Facet[]; marketplaces: MarketFacet[] }

/** The products list's facets (brands, product types, statuses with their family counts). */
function useFacets(): Facets {
  const [state, setState] = useState<Facets>({ status: 'loading' })
  useEffect(() => {
    const abort = new AbortController()
    fetch(`${getBackendUrl()}/api/products/facets`, { credentials: 'include', signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const body = await res.json() as Partial<Record<'brands' | 'productTypes' | 'statuses', Facet[]> & { marketplaces: MarketFacet[] }>
        setState({ status: 'ready', brands: body.brands ?? [], productTypes: body.productTypes ?? [], statuses: body.statuses ?? [], marketplaces: body.marketplaces ?? [] })
      })
      .catch(() => { if (!abort.signal.aborted) setState({ status: 'error' }) })
    return () => abort.abort()
  }, [])
  return state
}

const options = (facets: readonly Facet[], label: (value: string) => string = (value) => value): FilterBarOption[] =>
  facets.map((facet) => ({ value: facet.value, label: label(facet.value), count: facet.count }))

/** "eBay · IT" for every channel × market a listing lives on, once each. */
function listedOnOptions(markets: readonly MarketFacet[]): FilterBarOption[] {
  const seen = new Set<string>()
  return markets.flatMap((m) => {
    const value = `${m.channel.toUpperCase()}:${m.value.toUpperCase()}`
    if (seen.has(value)) return []
    seen.add(value)
    return [{ value, label: coordinateLabel(value) }]
  })
}

/** Why a list cannot be picked from yet (held, never disabled). */
const listHeld = (facets: Facets, what: string): string | null =>
  facets.status === 'loading' ? `Reading the ${what}…` : facets.status === 'error' ? `The ${what} could not be read. Reload the page to try again.` : null

export interface BulkOpsFiltersProps {
  query: BulkOpsQuery
  onQuery: (next: BulkOpsQuery) => void
  read: { loading: boolean; failed: boolean; totals: CatalogueTotals | null; familiesOnPage: number }
}

/** "Price follows base" on a channel view: held until the read can filter by it. */
const PRICE_FOLLOWS_LATER = 'Filtering by this comes in the next step.'

/** How long the base price range waits after the last key before it reads again. */
const RANGE_WAIT_MS = 600

const boundText = (n: number | null) => (n === null ? '' : String(n))

/**
 * The base price range as typed, written to the address once typing stops — and only a range that holds: each bound a
 * price of 0 or more, the lower not above the higher. The fields follow the address when it changes elsewhere (a chip ✕,
 * Clear).
 */
function usePriceRange(query: BulkOpsQuery, onQuery: (next: BulkOpsQuery) => void) {
  const [text, setText] = useState({ min: boundText(query.priceMin), max: boundText(query.priceMax) })
  useEffect(() => { setText({ min: boundText(query.priceMin), max: boundText(query.priceMax) }) }, [query.priceMin, query.priceMax])
  const live = useRef({ query, onQuery })
  live.current = { query, onQuery }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const onChange = (min: string, max: string) => {
    setText({ min, max })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const lo = priceBound(min), hi = priceBound(max)
      if ((min.trim() && lo === null) || (max.trim() && hi === null) || (lo !== null && hi !== null && lo > hi)) return
      const { query: now, onQuery: write } = live.current
      if (lo !== now.priceMin || hi !== now.priceMax) write(withFilters(now, { priceMin: lo, priceMax: hi }))
    }, RANGE_WAIT_MS)
  }
  return { ...text, onChange }
}

export function BulkOpsFilters({ query, onQuery, read }: BulkOpsFiltersProps) {
  const facets = useFacets()
  const range = usePriceRange(query, onQuery)
  const channel = query.scope.kind === 'channel'
  const tiles = channel
    ? channelTiles(query, { ...read, totals: read.totals?.scope === 'channel' ? read.totals : null })
    : sharedTiles(query, { ...read, totals: read.totals?.scope === 'master' ? read.totals : null })
  const metrics: Metric[] = tiles.map((tile) => {
    const base = { label: tile.label, value: tile.value ?? <Skeleton width={36} height={22} />, hint: tile.hint, accent: tile.accent, title: tile.title }
    const next = tile.next
    // A tile whose filter comes later is a count, not a button.
    return next ? { ...base, active: tile.active, onClick: () => onQuery(withFilters(query, next(query))) } : base
  })
  const banner = read.failed || read.loading ? null : reachBanner(read.familiesOnPage, read.totals?.families ?? null)

  const ready = facets.status === 'ready' ? facets : null
  const statusCounts = new Map((ready?.statuses ?? []).map((s) => [s.value, s.count]))
  const dimensions: FilterDimension[] = [
    {
      key: 'brand', label: 'Brand', kind: 'multiselect', searchable: true,
      options: options(ready?.brands ?? []), value: query.brands, heldReason: listHeld(facets, 'brands'),
      onChange: (brands) => onQuery(withFilters(query, { brands })),
    },
    {
      key: 'type', label: 'Product type', kind: 'multiselect', searchable: true,
      options: options(ready?.productTypes ?? [], productTypeLabel), value: query.types, heldReason: listHeld(facets, 'product types'),
      onChange: (types) => onQuery(withFilters(query, { types })),
    },
    {
      key: 'status', label: 'Status', kind: 'listbox', placeholder: 'All',
      options: [{ value: '', label: 'All' }, ...PRODUCT_STATUSES.map((s) => ({ value: s, label: STATUS_WORDS[s], ...(statusCounts.has(s) ? { count: statusCounts.get(s)! } : {}) }))],
      value: query.status ?? '',
      onChange: (status) => onQuery(withFilters(query, { status: (status || null) as ProductStatusFilter | null })),
    },
    channel ? {
      key: 'listed-here', label: 'Listing here', kind: 'listbox', placeholder: 'Any',
      options: [{ value: '', label: 'Any' }, { value: 'yes', label: LISTED_WORDS.yes }, { value: 'no', label: LISTED_WORDS.no }],
      value: query.listed ?? '',
      onChange: (listed) => onQuery(withFilters(query, { listed: listed === 'yes' || listed === 'no' ? listed : null })),
    } : {
      key: 'listed', label: 'Listed on', kind: 'multiselect', searchable: true,
      // No count: the facet counts listings, not the families this page counts.
      options: listedOnOptions(ready?.marketplaces ?? []), value: query.listedOn, heldReason: listHeld(facets, 'channels and markets'),
      onChange: (listedOn) => onQuery(withFilters(query, { listedOn })),
    },
    {
      key: 'stock', label: 'Stock', kind: 'multiselect',
      options: STOCK_LEVELS.map((level) => ({ value: level, label: STOCK_WORDS[level] })), value: query.stock,
      onChange: (stock) => onQuery(withFilters(query, { stock: stock as StockLevel[] })),
    },
    ...(channel ? [] : [{ key: 'missing', label: 'Missing required', kind: 'toggle' as const, value: query.missing, onChange: (missing: boolean) => onQuery(withFilters(query, { missing })) }]),
    { key: 'price', label: 'Base price', kind: 'range', unit: '€', min: range.min, max: range.max, onChange: range.onChange },
    ...(channel ? [{
      key: 'follows', label: 'Price follows base', kind: 'multiselect' as const,
      options: [{ value: 'follows', label: 'Follows' }, { value: 'own', label: 'Own price' }], value: [], heldReason: PRICE_FOLLOWS_LATER,
      onChange: () => undefined,
    }] : []),
  ]

  const chips = filterChips(query, productTypeLabel)
  return (
    <div className={styles.above}>
      <MetricStrip metrics={metrics} />
      {banner && <Banner tone="info" title={banner.title}>{banner.description}</Banner>}
      <FilterBar layout="inline" dimensions={dimensions} activeCount={fieldFilterCount(query)} onClear={() => onQuery(withoutFilters(query))} />
      {chips.length > 0 && (
        <div role="group" aria-label="Filters on" className={styles.chips}>
          {chips.map((chip) => (
            <TokenChip key={chip.key} onRemove={() => onQuery(withFilters(query, chip.remove))} removeLabel={`Remove the filter ${chip.words}`}>{chip.words}</TokenChip>
          ))}
          <Button size="sm" variant="link" onClick={() => onQuery(withoutFilters(query))}>Clear all</Button>
        </div>
      )}
    </div>
  )
}
