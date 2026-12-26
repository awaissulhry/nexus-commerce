'use client'

/** The ads of one campaign day by day: sales as bars, the ads cost as a line. It is read when its window opens. */
import dynamic from 'next/dynamic'
import type { AdsOneCampaign } from '@nexus/shared/ads-one'
import { Skeleton } from '@/design-system/primitives'
import { dayWords, money, ymd } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { seesCost } from '../campaigns/_manager/overview'
import { NEEDS_MONEY } from '../_shared/whole'

const Graph = dynamic(() => import('@/design-system/components/PerformanceGraph').then((m) => m.PerformanceGraph), { ssr: false, loading: () => <Skeleton height={200} /> })
const DAY = 86_400_000

export function DaysGraph({ campaign, days = 30, until, height = 200 }: { campaign: string | null; days?: number; /** An ISO day; none: today. */ until?: string; height?: number }) {
  const end = until ? new Date(Math.min(Date.now(), Date.parse(until))) : new Date(), from = new Date(end.getTime() - (days - 1) * DAY)
  const read = useRead<AdsOneCampaign>(campaign ? `/advertising/one/campaign/${encodeURIComponent(campaign)}?from=${ymd(from)}&to=${ymd(end)}` : null), all = read.data?.summary.days ?? null
  if (!campaign) return null
  if (read.error) return <p className="ads-sub">The days of this campaign could not be read. {read.error}</p>
  if (!all) return <Skeleton height={height} />
  if (!all.every((d) => seesCost(d.numbers))) return <p className="ads-sub">{NEEDS_MONEY}.</p>
  const currency = all.flatMap((d) => d.numbers.cost ?? [])[0]?.currency ?? 'EUR', data = all.map((d) => ({ day: dayWords(d.date), sales: (d.sales.find((s) => s.currency === currency)?.salesCents ?? 0) / 100, cost: (d.numbers.cost?.find((c) => c.currency === currency)?.spendCents ?? 0) / 100 }))
  const say = (v: number) => money(Math.round(v * 100), currency)
  return (
    <figure className="ads-t-graph">
      <figcaption className="ads-sub">The whole campaign, day by day</figcaption>
      <Graph data={data} xKey="day" height={height} left={{ key: 'sales', label: 'Sales', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: say }} right={{ key: 'cost', label: 'Ads cost', color: 'var(--nds-viz-cat-3)', axis: 'right', format: say }} />
    </figure>
  )
}
