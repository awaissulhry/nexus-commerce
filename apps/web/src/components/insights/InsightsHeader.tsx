'use client'

/**
 * The head of "Buyers in numbers" and "Forecast": its name, one line of words, the period, channels and markets, and the buttons.
 * The band above holds the page's one title of the first order, so this one is of the second. The old choice "vs Prev · WoW · MoM ·
 * YoY" is gone (25 December 2026): no answer of the server ever used it.
 */
import { useCallback, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { Download, RefreshCw } from 'lucide-react'
import { DateField, MultiSelect } from '@/design-system/components'
import { Button, SegmentedControl } from '@/design-system/primitives'
import s from './insightsHeader.module.css'
import type {
  ChannelCode,
  CompareKey,
  InsightsFilterState,
  WindowKey,
} from './types'

const WINDOWS: { value: WindowKey; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'mtd', label: 'This month' },
  { value: 'qtd', label: 'This quarter' },
  { value: 'ytd', label: 'This year' },
  { value: 'custom', label: 'From … to' },
]
const CHANNEL_WORDS: Record<ChannelCode, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify' }
const MARKET_WORDS: Record<string, string> = { IT: 'Italy', DE: 'Germany', FR: 'France', ES: 'Spain', UK: 'United Kingdom', US: 'United States' }

const ALL_CHANNELS: ChannelCode[] = ['AMAZON', 'EBAY', 'SHOPIFY']

const PRIMARY_MARKETS = ['IT', 'DE', 'FR', 'ES', 'UK', 'US']

export function readFilterState(
  params: URLSearchParams,
): InsightsFilterState {
  const channels = (params.get('channels') ?? '')
    .split(',')
    .filter(Boolean)
    .filter((c): c is ChannelCode => ALL_CHANNELS.includes(c as ChannelCode))
  const markets = (params.get('markets') ?? '').split(',').filter(Boolean)
  const brands = (params.get('brands') ?? '').split(',').filter(Boolean)
  return {
    window: (params.get('window') as WindowKey) || '30d',
    from: params.get('from'),
    to: params.get('to'),
    compare: (params.get('compare') as CompareKey) || 'prev',
    channels,
    markets,
    brands,
  }
}

export function serializeFilterState(
  state: Partial<InsightsFilterState>,
  base: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams(base.toString())
  if (state.window) next.set('window', state.window)
  if (state.from) next.set('from', state.from)
  else if (state.from === null) next.delete('from')
  if (state.to) next.set('to', state.to)
  else if (state.to === null) next.delete('to')
  if (state.compare) next.set('compare', state.compare)
  if (state.channels) {
    if (state.channels.length === 0) next.delete('channels')
    else next.set('channels', state.channels.join(','))
  }
  if (state.markets) {
    if (state.markets.length === 0) next.delete('markets')
    else next.set('markets', state.markets.join(','))
  }
  if (state.brands) {
    if (state.brands.length === 0) next.delete('brands')
    else next.set('brands', state.brands.join(','))
  }
  return next
}

interface InsightsHeaderProps {
  title: string
  description?: string
  filterState: InsightsFilterState
  availableBrands?: string[]
  availableMarkets?: string[]
  refreshing?: boolean
  onRefresh?: () => void
  onExport?: () => void
  exportLabel?: string
  rightExtra?: ReactNode
  /** The page has no period: a forecast always begins today. */
  noPeriod?: boolean
}

export function InsightsHeader({
  title,
  description,
  filterState,
  availableBrands = [],
  availableMarkets = PRIMARY_MARKETS,
  refreshing = false,
  onRefresh,
  onExport,
  exportLabel = 'Export',
  rightExtra,
  noPeriod = false,
}: InsightsHeaderProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const update = useCallback(
    (patch: Partial<InsightsFilterState>) => {
      const base = new URLSearchParams(searchParams?.toString() ?? '')
      const next = serializeFilterState(patch, base)
      router.replace(`${pathname}?${next.toString()}`, { scroll: false })
    },
    [pathname, router, searchParams],
  )

  return (
    <header className={s.head}>
      <div className={s.words}>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      <div className={s.actions}>
        {!noPeriod && <SegmentedControl size="sm" wrap ariaLabel="Period" options={WINDOWS} value={filterState.window} onChange={(window) => update({ window: window as WindowKey })} />}
        {!noPeriod && filterState.window === 'custom' && (
          <span className={s.days}>
            <DateField size="sm" ariaLabel="From" value={filterState.from ?? ''} max={filterState.to ?? undefined} onChange={(from) => update({ from: from || null })} />
            <DateField size="sm" ariaLabel="To" value={filterState.to ?? ''} min={filterState.from ?? undefined} onChange={(to) => update({ to: to || null })} />
          </span>
        )}
        <MultiSelect size="sm" width="auto" ariaLabel="Channels" placeholder="All channels" options={ALL_CHANNELS.map((value) => ({ value, label: CHANNEL_WORDS[value] }))} value={filterState.channels} onChange={(channels) => update({ channels: channels as ChannelCode[] })} />
        <MultiSelect size="sm" width="auto" ariaLabel="Markets" placeholder="All markets" options={availableMarkets.map((value) => ({ value, label: MARKET_WORDS[value] ?? value }))} value={filterState.markets} onChange={(markets) => update({ markets })} />
        {availableBrands.length > 0 && <MultiSelect size="sm" width="auto" ariaLabel="Brands" placeholder="All brands" options={availableBrands.map((value) => ({ value, label: value }))} value={filterState.brands} onChange={(brands) => update({ brands })} />}
        {rightExtra}
        {onRefresh && <Button size="sm" heldReason={refreshing ? 'Reading…' : null} onClick={onRefresh}><RefreshCw size={13} aria-hidden /> Read again</Button>}
        {onExport && <Button size="sm" onClick={onExport}><Download size={13} aria-hidden /> {exportLabel}</Button>}
      </div>
    </header>
  )
}
