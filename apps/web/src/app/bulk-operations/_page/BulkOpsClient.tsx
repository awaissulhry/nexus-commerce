'use client'

/**
 * Bulk operations › Edit in bulk (plan §3): the page frame (crumbs, title, the server's counts, the heading button that
 * opens the area's pages), then the studio's own sheet for a page of families — `SheetSurface` fed by the catalogue
 * adapter. The page's state lives in its address (contract C5): a new page, search or filter is a new sheet, so the undo
 * history starts again, as in the studio.
 *
 * The Shared product's market (its prices) and language: the address's, else the market last used in the studio and the
 * business's source language — read from the same `GET /api/marketplaces/grouped` the studio reads.
 *
 * PAGE-3: the "Editing" bar picks the scope — the Shared product, or one channel × market × account at a time (its own
 * sheet, `useCatalogueChannelAdapter`). An old `?channel=amazon&marketplace=IT` link opens that channel view.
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
import { joinMarketplaceConnections } from '@/app/products/[id]/edit/_studio/studio-data'
import type { ChannelScopeChannel } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import { channelLabel } from '@nexus/shared/channel-label'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import { subtitleWords } from '../_sheet/catalogueSheetModel'
import { channelSubtitleWords } from '../_sheet/catalogueChannelColumns'
import { useCatalogueSheetAdapter, type CatalogueReadFacts, type CatalogueSheetAdapterProps } from '../_sheet/useCatalogueSheetAdapter'
import { useCatalogueChannelAdapter, type CatalogueChannelAdapterProps } from '../_sheet/useCatalogueChannelAdapter'
import { BulkOpsFilters } from './BulkOpsFilters'
import { BulkOpsScopeBar } from './BulkOpsScopeBar'
import { accountInUse, reconnectNote, scopeLocale, type ScopeWorld } from './bulkOpsScope'
import { bulkOpsSheetKey, filtersOn, parseBulkOpsQuery, serializeBulkOpsQuery, withFilters, withoutFilters, type BulkOpsQuery } from './bulkOpsQuery'
import styles from './bulkOps.module.css'

type Markets = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; markets: string[]; fallback: string | null; language: string | null; world: ScopeWorld }

function useMarkets(): Markets & { retry: () => void } {
  const [state, setState] = useState<Markets>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    setState({ status: 'loading' })
    const read = (path: string) => fetch(`${getBackendUrl()}${path}`, { credentials: 'include', cache: 'no-store', signal: abort.signal })
    // The markets, and the channels' accounts with their health (the studio's two reads, joined by its own rule).
    Promise.all([read('/api/marketplaces/grouped'), read('/api/connections?all=true').catch(() => null)])
      .then(async ([res, connections]) => {
        const body: unknown = await res.json().catch(() => null)
        if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? `The markets could not be read (HTTP ${res.status}).`)
        const language = primaryLanguageFrom(body)
        let marketplaces = flattenGrouped(body)
        try {
          if (connections?.ok) marketplaces = joinMarketplaceConnections(marketplaces, await connections.json())
        } catch { /* an unreadable account list is unknown: no account is held for it */ }
        const options = deriveScopeOptions(marketplaces, language)
        setState({ status: 'ready', markets: options.markets.map((m) => m.code), fallback: defaultMarket(options), language, world: { marketplaces, options, primaryLanguage: language } })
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

function CatalogueChannelSheet(props: CatalogueChannelAdapterProps) {
  return <SheetSurface {...useCatalogueChannelAdapter(props)} />
}

/** "eBay · IT" in a channel view's words. */
const coordinateWords = (channel: string, market: string) => `${channelLabel(channel)} · ${market}`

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
  const world = markets.status === 'ready' ? markets.world : null
  const market = query.market
    ?? (markets.status === 'ready' ? (remembered && markets.markets.includes(remembered) ? remembered : markets.fallback) : null)
  // The scope's language: the address's while the scope takes it, else the market's (Shared product: the source language).
  const locale = world ? scopeLocale(world, query) : null
  /* A channel view the business does not sell on (an old link, a market it left): said, never a sheet of another scope. */
  const channelScope = query.scope.kind === 'channel' ? query.scope : null
  const channelServes = !channelScope || !!world?.options.channels.find((c) => c.id === channelScope.channel)?.markets.includes(channelScope.market)
  const reconnect = world ? reconnectNote(world, query) : null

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

  const ready = !!market && !!locale && channelServes
  const subtitle = markets.status === 'error' && !ready ? 'The markets could not be read'
    : channelScope ? channelSubtitleWords({ ...(ready ? facts : { loading: true, failed: false }), scopeLabel: coordinateWords(channelScope.channel, channelScope.market), totals: ready && facts.totals?.scope === 'channel' ? facts.totals : null })
      : subtitleWords(ready ? facts : { loading: true, failed: false, totals: null })

  return (
    <ToastProvider>
      <StudioRecordProvider value={record}>
        <BulkOperationsFrame title="Bulk operations" subtitle={subtitle} kind="sheet">
          <div className={styles.page}>
            {world && <BulkOpsScopeBar world={world} query={query} onQuery={setQuery} />}
            {((!channelServes && world) || reconnect || (markets.status === 'error' && !ready)) && (
              <div className={styles.notes}>
                {!channelServes && world && channelScope && (
                  <Banner tone="warning" title={`${coordinateWords(channelScope.channel, channelScope.market)} is not a market this business sells on.`}>
                    Pick a channel and a market in Editing.
                  </Banner>
                )}
                {reconnect && <Banner tone="warning" title={reconnect} />}
                {markets.status === 'error' && !ready && (
                  <Banner tone="danger" title="The markets could not be read." action={<Button size="sm" onClick={markets.retry}>Try again</Button>}>
                    {markets.message} Nothing you saved is lost.
                  </Banner>
                )}
              </div>
            )}
            {ready && <BulkOpsFilters query={query} onQuery={setQuery} read={facts} />}
            {ready && channelScope && (
              <CatalogueChannelSheet
                key={bulkOpsSheetKey(query, market, locale)}
                channel={channelScope.channel as ChannelScopeChannel}
                market={channelScope.market}
                // The account in use, named on every read and save (a listing's own title is saved for one account).
                accountId={world ? accountInUse(world, channelScope.channel, channelScope.market, channelScope.accountId) : channelScope.accountId}
                locale={locale}
                page={query.page}
                limit={query.limit}
                search={query.q}
                status={query.status}
                productTypes={types}
                brands={brands}
                listed={query.listed}
                follows={query.follows}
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
            {ready && !channelScope && (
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
