'use client'

/**
 * Bulk operations › Edit in bulk — above the sheet (plan §3.3–§3.5, board "Edit in bulk"): the four tiles (DS
 * MetricStrip, each a filter), the banner that says the true reach of a change (only when more families match than the
 * page holds), the filter bar (DS FilterBar, inline) and the "Filters on" chips (DS TokenChip, each ✕ takes one value
 * off; Clear all). Every count is the server's.
 *
 * Brand and Product type options come from `GET /api/products/facets` (the products list's own read). Listed on, Stock and
 * the base price range need a server filter the read does not have yet: Listed on and Stock are drawn held with their
 * reason; the range comes with them in the next step (a range field has no held state).
 */
import { useEffect, useState } from 'react'
import { Banner, MetricStrip, type Metric } from '@/design-system/components'
import { FilterBar, type FilterBarOption, type FilterDimension } from '@/design-system/patterns'
import { Button, Skeleton, TokenChip } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { productTypeLabel } from '@/app/products/[id]/edit/_studio/sheet/useSheetColumns'
import { withFilters, withoutFilters, PRODUCT_STATUSES, type BulkOpsQuery, type ProductStatusFilter } from './bulkOpsQuery'
import { STATUS_WORDS } from '../_sheet/catalogueSheetModel'
import { NEXT_STEP, fieldFilterCount, filterChips, reachBanner, sharedTiles, type SharedTotals } from './bulkOpsFiltersModel'
import styles from './bulkOps.module.css'

interface Facet { value: string; count: number }
type Facets = { status: 'loading' } | { status: 'error' } | { status: 'ready'; brands: Facet[]; productTypes: Facet[]; statuses: Facet[] }

/** The products list's facets (brands, product types, statuses with their family counts). */
function useFacets(): Facets {
  const [state, setState] = useState<Facets>({ status: 'loading' })
  useEffect(() => {
    const abort = new AbortController()
    fetch(`${getBackendUrl()}/api/products/facets`, { credentials: 'include', signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const body = await res.json() as Partial<Record<'brands' | 'productTypes' | 'statuses', Facet[]>>
        setState({ status: 'ready', brands: body.brands ?? [], productTypes: body.productTypes ?? [], statuses: body.statuses ?? [] })
      })
      .catch(() => { if (!abort.signal.aborted) setState({ status: 'error' }) })
    return () => abort.abort()
  }, [])
  return state
}

const options = (facets: readonly Facet[], label: (value: string) => string = (value) => value): FilterBarOption[] =>
  facets.map((facet) => ({ value: facet.value, label: label(facet.value), count: facet.count }))

/** Why a list cannot be picked from yet (held, never disabled). */
const listHeld = (facets: Facets, what: string): string | null =>
  facets.status === 'loading' ? `Reading the ${what}…` : facets.status === 'error' ? `The ${what} could not be read. Reload the page to try again.` : null

export interface BulkOpsFiltersProps {
  query: BulkOpsQuery
  onQuery: (next: BulkOpsQuery) => void
  read: { loading: boolean; failed: boolean; totals: SharedTotals | null; familiesOnPage: number }
}

export function BulkOpsFilters({ query, onQuery, read }: BulkOpsFiltersProps) {
  const facets = useFacets()
  const tiles = sharedTiles(query, read)
  const metrics: Metric[] = tiles.map((tile) => ({
    label: tile.label,
    value: tile.value ?? <Skeleton width={36} height={22} />,
    hint: tile.hint,
    accent: tile.accent,
    title: tile.title,
    active: tile.active,
    onClick: () => onQuery(withFilters(query, tile.next(query))),
  }))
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
    // ⛔ KEEP held until PAGE-2b adds the server filter (lead ruling 12-08).
    { key: 'listed', label: 'Listed on', kind: 'multiselect', options: [], value: [], heldReason: NEXT_STEP, onChange: () => undefined },
    { key: 'stock', label: 'Stock', kind: 'multiselect', options: [{ value: 'in', label: 'In stock' }, { value: 'low', label: 'Low' }, { value: 'out', label: 'Out' }], value: [], heldReason: NEXT_STEP, onChange: () => undefined },
    { key: 'missing', label: 'Missing required', kind: 'toggle', value: query.missing, onChange: (missing) => onQuery(withFilters(query, { missing })) },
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
