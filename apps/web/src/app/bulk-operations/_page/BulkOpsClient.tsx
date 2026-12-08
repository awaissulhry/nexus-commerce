'use client'

/**
 * Bulk operations › Edit in bulk (plan §3): the page frame (crumbs, title, the server's counts, the heading button that
 * opens the area's pages), then the studio's own sheet for a page of families — `SheetSurface` fed by the catalogue
 * adapter. The page's state lives in its address (contract C5): a new page, search or filter is a new sheet, so the undo
 * history starts again, as in the studio.
 *
 * The Shared product's market (its prices) and language: the address's, else the market last used in the studio and the
 * business's source language — read from the same `GET /api/marketplaces/grouped` the studio reads.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { SheetSurface } from '@/design-system/grid'
import { Banner, ToastProvider } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { productStudioPath } from '@/lib/products/studio-path'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { StudioRecordProvider } from '@/app/products/[id]/edit/_studio/contracts'
import type { StudioRecordValue } from '@/app/products/[id]/edit/_studio/types'
import { readLastMarket } from '@/app/products/[id]/edit/_studio/lastMarket'
import { defaultMarket, deriveScopeOptions, flattenGrouped, primaryLanguageFrom } from '@/app/products/[id]/edit/_studio/scopes'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import { subtitleWords } from '../_sheet/catalogueSheetModel'
import { useCatalogueSheetAdapter, type CatalogueReadFacts, type CatalogueSheetAdapterProps } from '../_sheet/useCatalogueSheetAdapter'
import { BulkOpsFilters } from './BulkOpsFilters'
import { bulkOpsSheetKey, filtersOn, parseBulkOpsQuery, serializeBulkOpsQuery, withFilters, withoutFilters, type BulkOpsQuery } from './bulkOpsQuery'
import styles from './bulkOps.module.css'

/** A channel view in the address (an old link, or a later step): it comes with PAGE-3, so the page says so. */
const CHANNEL_VIEW_LATER = 'Channel views come in the next step. This sheet shows the shared product.'

type Markets = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; markets: string[]; fallback: string | null; language: string | null }

function useMarkets(): Markets & { retry: () => void } {
  const [state, setState] = useState<Markets>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    setState({ status: 'loading' })
    fetch(`${getBackendUrl()}/api/marketplaces/grouped`, { credentials: 'include', cache: 'no-store', signal: abort.signal })
      .then(async (res) => {
        const body: unknown = await res.json().catch(() => null)
        if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? `The markets could not be read (HTTP ${res.status}).`)
        const language = primaryLanguageFrom(body)
        const options = deriveScopeOptions(flattenGrouped(body), language)
        setState({ status: 'ready', markets: options.markets.map((m) => m.code), fallback: defaultMarket(options), language })
      })
      .catch((err: unknown) => { if (!abort.signal.aborted) setState({ status: 'error', message: err instanceof Error ? err.message : String(err) }) })
    return () => abort.abort()
  }, [nonce])
  return { ...state, retry: () => setNonce((n) => n + 1) }
}

/** No record drawer on this page: Enter on a product opens the product in the studio (plan §5, P1 §5). */
function useRecordOpensStudio(): StudioRecordValue {
  const router = useRouter()
  return useMemo<StudioRecordValue>(() => ({
    rowId: null,
    colKey: null,
    open: (rowId) => router.push(productStudioPath(rowId)),
    // Nothing is ever open here (`rowId` is always null), so there is nothing to close.
    close: () => undefined,
  }), [router])
}

function CatalogueSheet(props: CatalogueSheetAdapterProps) {
  return <SheetSurface {...useCatalogueSheetAdapter(props)} />
}

export function BulkOpsClient() {
  const params = useSearchParams()
  const query = useMemo(() => parseBulkOpsQuery(new URLSearchParams(params?.toString() ?? '')), [params])
  const setQuery = useCallback((next: BulkOpsQuery) => {
    const search = serializeBulkOpsQuery(next)
    // replaceState: no reload and no history entry per keystroke. Next keeps useSearchParams in step with a native
    // replaceState whose state is null (its own entries carry its router state, which it then reads as its own).
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}`)
  }, [])
  const markets = useMarkets()
  const record = useRecordOpensStudio()
  const [facts, setFacts] = useState<CatalogueReadFacts>({ loading: true, failed: false, totals: null, familiesOnPage: 0 })

  const remembered = typeof window === 'undefined' ? null : readLastMarket()
  const market = query.market
    ?? (markets.status === 'ready' ? (remembered && markets.markets.includes(remembered) ? remembered : markets.fallback) : null)
  const locale = query.locale ?? (markets.status === 'ready' ? markets.language : null)

  // The lists by their contents, so a re-parse of the same address does not make a new read.
  const typesKey = query.types.join(','), brandsKey = query.brands.join(','), listedKey = query.listedOn.join(','), stockKey = query.stock.join(',')
  const types = useMemo(() => (typesKey ? typesKey.split(',') : []), [typesKey])
  const brands = useMemo(() => (brandsKey ? brandsKey.split(',') : []), [brandsKey])
  const listedOn = useMemo(() => (listedKey ? listedKey.split(',') : []), [listedKey])
  const stock = useMemo(() => (stockKey ? stockKey.split(',') : []), [stockKey])
  const onSearch = useCallback((q: string) => setQuery(withFilters(query, { q })), [query, setQuery])
  const onClearFilters = useCallback(() => setQuery(withoutFilters(query, true)), [query, setQuery])
  const onPage = useCallback((page: number) => setQuery({ ...query, page }), [query, setQuery])
  const onPageSize = useCallback((limit: number) => setQuery({ ...query, limit, page: 1 }), [query, setQuery])

  const ready = !!market && !!locale
  const subtitle = markets.status === 'error' && !ready ? 'The markets could not be read' : subtitleWords(ready ? facts : { loading: true, failed: false, totals: null })

  return (
    <ToastProvider>
      <StudioRecordProvider value={record}>
        <BulkOperationsFrame title="Bulk operations" subtitle={subtitle} kind="sheet">
          <div className={styles.page}>
            {(query.scope.kind === 'channel' || (markets.status === 'error' && !ready)) && (
              <div className={styles.notes}>
                {query.scope.kind === 'channel' && <Banner tone="info" title={CHANNEL_VIEW_LATER} />}
                {markets.status === 'error' && !ready && (
                  <Banner tone="danger" title="The markets could not be read." action={<Button size="sm" onClick={markets.retry}>Try again</Button>}>
                    {markets.message} Nothing you saved is lost.
                  </Banner>
                )}
              </div>
            )}
            {ready && <BulkOpsFilters query={query} onQuery={setQuery} read={facts} />}
            {ready && (
              <CatalogueSheet
                key={bulkOpsSheetKey(query, market, locale)}
                market={market}
                locale={locale}
                page={query.page}
                limit={query.limit}
                search={query.q}
                status={query.status}
                productTypes={types}
                brands={brands}
                missing={query.missing}
                noBase={query.noBase}
                listedOn={listedOn}
                priceMin={query.priceMin}
                priceMax={query.priceMax}
                stock={stock}
                onSearch={onSearch}
                filtersOn={filtersOn(query)}
                onClearFilters={onClearFilters}
                onPage={onPage}
                onPageSize={onPageSize}
                onRead={setFacts}
              />
            )}
          </div>
        </BulkOperationsFrame>
      </StudioRecordProvider>
    </ToastProvider>
  )
}
