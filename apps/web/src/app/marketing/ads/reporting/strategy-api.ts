/**
 * Amazon's numbers of the brand beside its category (`GET /advertising/reporting/brand`): one market and one category at a time. What is
 * ahead, behind or the same is said by the server, beside the numbers it read; the page only writes it in words (`brandWords.ts`).
 */
import { getBackendUrl } from '@/lib/backend-url'

export type Verdict = 'ahead' | 'behind' | 'level' | 'no-median' | 'no-value'

export interface BrandBenchmark {
  id: string
  label: string
  format: string
  help?: string
  value: number | null
  median: number | null
  top: number | null
  ratio: number | null
  verdict: Verdict
  distance: number | null
  discriminates: boolean
}

export interface BrandBand {
  id: string
  label: string
  lower: number | null
  upper: number | null
  medianLower: number | null
  medianUpper: number | null
  topLower: number | null
  topUpper: number | null
  discriminates: boolean
}

export interface BrandStage {
  id: 'awareness' | 'consideration' | 'purchase'
  label: string
  /** Amazon's own name for this stage's index — "Purchase" carries `salesIndex`. */
  indexLabel: string
  index: number | null
  metrics: BrandBenchmark[]
}

export interface BrandNode {
  name: string
  treeName: string | null
  depth: number
  weeks: number
  isRoot: boolean
  /** Its own newest week. */
  latest: { week: string; awareness: number | null; consideration: number | null; sales: number | null; brandCustomers: number | null }
}

export interface BrandMarketFreshness {
  marketplace: string
  lastWeek: string | null
  lagDays: number | null
  nodes: number
}

export interface BrandSeriesPoint {
  week: string
  awarenessIndex: number | null
  considerationIndex: number | null
  salesIndex: number | null
  brandCustomers: number | null
  addToCarts: number | null
  viewedDetailPageOnly: number | null
  brandCustomersMedian: number | null
  /** The part of these buyers who did not buy from the brand in 12 months, 0 to 1. */
  newToBrandRate: number | null
}

export interface BrandMarketRatio {
  marketplace: string
  node: string
  week: string | null
  indices: { awareness: number | null; consideration: number | null; sales: number | null }
  benchmarks: BrandBenchmark[]
}

export interface BrandStrategy {
  marketplace: string
  /** The one brand all numbers here are of, and all brands of this business. */
  brandName: string | null
  brands?: string[]
  node: BrandNode | null
  nodes: BrandNode[]
  week: string | null
  weeksHeld: number
  firstWeek: string | null
  lastWeek: string | null
  lagDays: number | null
  freshness: BrandMarketFreshness[]
  indices: { awareness: number | null; consideration: number | null; sales: number | null }
  stages: BrandStage[]
  benchmarks: BrandBenchmark[]
  bands: BrandBand[]
  series: BrandSeriesPoint[]
  byMarket: BrandMarketRatio[]
  levelBand: number
  caveats: string[]
  elapsedMs: number
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${getBackendUrl()}${path}`, {
    credentials: 'include',
    signal,
    // 🔴 The header's Refresh re-requests the same URL, and the route sets a 5-minute
    // private cache. Without this the button can hand back a five-minute-old answer and
    // look like it worked. Same fix the report runner needed.
    cache: 'no-store',
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `Request failed (${res.status})`)
  }
  return res.json() as Promise<T>
}

export function fetchBrandStrategy(
  opts: { marketplace: string; node?: string | null; weeks?: number; brand?: string | null },
  signal?: AbortSignal,
): Promise<BrandStrategy> {
  const qs = new URLSearchParams({ marketplace: opts.marketplace })
  if (opts.node) qs.set('node', opts.node)
  if (opts.weeks) qs.set('weeks', String(opts.weeks))
  if (opts.brand) qs.set('brand', opts.brand)
  return getJson<BrandStrategy>(`/api/advertising/reporting/brand?${qs}`, signal)
}
