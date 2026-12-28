'use client'

/** Day by day: sales against cost, the cost of 100, clicks, views or profit; and a flag on each day somebody changed something. */
import { useMemo, type ReactNode } from 'react'
import { Flag, Zap } from 'lucide-react'
import type { AdsOverviewFlags, AdsOverviewProfit } from '@nexus/shared/ads-overview'
import { HoverCard, type ChartSeries } from '@/design-system/components'
import { Button, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { Card } from '../_parts/Card'
import { Graph } from '../_parts/money/Fit'
import { euro0, int, pct } from '../_parts/money/format'
import { NotRead } from '../_parts/states'
import { useRead } from '../rules-automation/dayparting/_data/api'
import { currencySymbol } from '../_shell/adsMarkets'
import { CHARTS, COST, colorOf, enough, mainCurrency, marksOf, partsOf, rowsOf, type Mark, type ChartView, type Row } from './_model/numbers'
import { seesSpend } from '../campaigns/_manager/overview'
import { NEEDS_MONEY } from '../_shared/whole'
import { asked, type PartProps } from './parts'

const HEIGHT = 262, PART = [1, 2, 4, 5, 6, 3].map((i) => `var(--nds-viz-cat-${i})`)
const ICON = { you: Flag, nexus: Zap }

export function DaysCard({ where, days, summary, go, view, onView }: PartProps & { view: ChartView; onView: (v: ChartView) => void }) {
  const s = summary.data, currency = s ? mainCurrency(s) : 'EUR', sell = s?.channels.filter((c) => c.sales.some((x) => x.currency === currency)) ?? [], profit = useRead<AdsOverviewProfit>(go && view === 'profit' ? `overview/profit?${asked(where, days)}` : null), shop = where.has('AMAZON') || where.has('EBAY'), rows = useMemo(() => (s ? rowsOf(s, currency, profit.data) : []), [s, currency, profit.data])
  const m = (v: number) => euro0(v * 100, currency), split = where.split !== 'none' && !!s && s.parts.length > 0, parts = s ? partsOf(s) : [], more = (s?.total.numbers.cost?.length ?? 0) > 1 || (s?.shop.sums.length ?? 0) > 1, first = sell[0], second = sell[1]
  const cost: ChartSeries = { key: 'spend', label: 'Ads cost', color: sell.length > 2 ? 'var(--nds-text-2)' : COST, axis: 'left', format: m }, orders: ChartSeries = { key: 'orders', label: 'Orders', color: 'var(--nds-viz-cat-5)', axis: 'right', format: int }
  // ── two lines for each view ──
  const sides = ((): [ChartSeries, ChartSeries] | null => {
    if (!s) return null
    if (view === 'money' && split) return [{ key: 'spend', label: 'Ads cost', color: COST, axis: 'left', format: m, stack: parts.map((p, i) => ({ key: `part_${p.key}`, label: p.label, color: where.split === 'channel' ? colorOf(p.key) : PART[i % PART.length]! })) }, orders]
    if (view === 'money') return sell.length ? [{ key: `sales_${first!.channel}`, label: 'Sales', color: colorOf(first!.channel), axis: 'left', format: m, stack: sell.map((c) => ({ key: `sales_${c.channel}`, label: `Sales, ${c.label} ads`, color: colorOf(c.channel) })) }, cost] : [{ ...cost, shape: 'bar' }, orders]
    if (view === 'share') { const share = (c: typeof sell[number]): ChartSeries => ({ key: `acos_${c.channel}`, label: c.label, color: colorOf(c.channel), axis: 'left', format: (v) => pct(v) }); return first ? [share(first), second ? share(second) : { ...cost, axis: 'right' }] : null }
    if (view === 'clicks') return [{ key: 'clicks', label: 'Clicks', color: 'var(--nds-viz-cat-6)', axis: 'left', shape: 'bar', format: int }, orders]
    if (view === 'views') return [{ key: 'views', label: 'Views', color: 'var(--nds-viz-cat-5)', axis: 'left', shape: 'bar', format: int }, { key: 'clicks', label: 'Clicks', color: 'var(--nds-viz-cat-6)', axis: 'right', format: int }]
    return [{ key: 'profit', label: 'Profit after ads', color: 'var(--nds-viz-good)', axis: 'left', shape: 'bar', format: m }, cost]
  })(), keys = sides ? [sides[0].stack?.map((p) => p.key) ?? [sides[0].key], [sides[1].key]].flat() : []
  const left = view === 'share' && sell.length > 2 ? ` You see ${sell[0]!.label} and ${sell[1]!.label}. The others: pick only them above.` : ''
  const sub = { money: split ? `Bars: ads cost, one colour for each ${where.split === 'channel' ? 'channel' : 'market'}. Line: orders.` : 'Bars: sales. Line: ads cost.', share: `How much of 100 of sales went to the ads (ACoS). Each channel on its own.${left}`, clicks: 'Clicks on your ads, and orders from them.', views: 'How often your ads were seen, and clicked.', profit: `What stays after product cost, fees, shipping and ads.${where.has('EBAY') && where.has('AMAZON') ? ' Only Amazon: the fees of eBay are not in Nexus for each sale.' : ''}` }[view]
  const known = profit.data?.knownPct, silent = view !== 'profit' ? null : profit.data && !profit.data.places.length ? 'No shop here tells its costs for each sale, so its profit is not known.' : known != null && known < 80 ? `Only ${pct(known)} of the sales have a known product cost. Enter the costs, then you see the profit.` : null

  // ── what was changed on these days ──
  const flags = useRead<AdsOverviewFlags>(go && shop ? `overview/flags?${asked(where, days)}` : null).data, marks = useMemo(() => marksOf(flags?.days ?? [], rows), [flags, rows])

  return (
    <Card title="Day by day" sub={<>{sub}{more && view !== 'clicks' && view !== 'views' ? ` In ${currency}: the other money is in the numbers above.` : ''}</>} right={<SegmentedControl size="sm" overflow="scroll" ariaLabel="Show" value={view} onChange={(v) => onView(v as ChartView)} options={CHARTS.map((c) => (c.value === 'share' ? { ...c, label: `Cost of 100 ${currencySymbol(currency)}` } : { ...c }))} />}>
      {!s ? summary.error ? <NotRead what="The days" onRetry={() => void summary.again()}>This does not mean that nothing was sold. Your ads go on as before.</NotRead> : <Skeleton width="100%" height={HEIGHT} />
        : view === 'profit' && !profit.data ? profit.error ? <NotRead what="The profit of the days" onRetry={() => void profit.again()}>The numbers above are fine.</NotRead> : <Skeleton width="100%" height={HEIGHT} />
        : silent ? <Empty>{silent}{known != null && known < 80 && <> <Button size="sm" variant="link" onClick={() => onView('money')}>Show the sales</Button></>}</Empty> : !sides || !enough(rows, keys) ? <Empty>{(view === 'money' || view === 'share') && s && !seesSpend(s) ? `${NEEDS_MONEY}. Clicks and views are here for you.` : view === 'share' && !first ? 'No sale from an ad in these days.' : 'Too few days are read for a chart. Pick more days above.'}</Empty>
        : <Marked marks={marks} days={rows.length}><Graph data={rows as Row[]} xKey="day" height={HEIGHT} left={sides[0]} right={sides[1]} /></Marked>}
    </Card>
  )
}
const Empty = ({ children }: { children: ReactNode }) => <div className="ads-o-nochart" style={{ minHeight: HEIGHT }}><p>{children}</p></div>
function Marked({ marks, days, children }: { marks: readonly Mark[]; days: number; children: ReactNode }) {
  if (!marks.length) return <>{children}</>
  return <div className="ads-t-marked"><div className="ads-t-marks" style={{ height: HEIGHT - 10 }}>{marks.map((m) => { const Icon = ICON[m.tone]; return <span key={m.i} className="ads-t-mark" data-tone={m.tone} style={{ left: `${((m.i + 0.5) / days) * 100}%` }}><HoverCard text={m.says} placement="below"><span className="fl"><Icon size={11} aria-hidden /></span></HoverCard></span> })}</div>{children}</div>
}
