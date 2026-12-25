'use client'

/** Reporting › Business: what the ads cost, what the shops sold, what is left, and where the money goes. Every block is a person's own to show, move and widen. */
import dynamic from 'next/dynamic'
import type { ReactNode } from 'react'
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsPlacesAnswer, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import { BarList } from '@/design-system/charts/bar-list'
import { Waterfall } from '@/design-system/charts/waterfall'
import { EmptyState, Listbox, MetricStrip } from '@/design-system/components'
import type { SectionSpec } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, ChannelMark, type Where } from '../_frame'
import { ShareBar } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { listOf } from '../_today/values'
import type { AddressChange } from '../_today/useAddress'
import { weekWords } from '../changelog/log'
import { MoneyMap } from '../campaigns/_manager/MoneyMap'
import { change, count, dayWords, money, percent } from '../campaigns/_manager/format'
import { perUnit, type Metric } from '../campaigns/_manager/overview'
import type { Read } from '../campaigns/_manager/read'
import { useRead } from '../campaigns/_manager/read'
import { Blocks } from './Blocks'
import { cashOf, changesOf, daysOfGraph, kindRows, lineOf, linesOf, marketRows, notCompared, stepsLeft, FREE, type By } from './businessSums'
import { NexusDid } from './NexusDid'
import { businessOf, weeksOf, type Compare, type Days } from './address'
import { useCampaigns } from './useCampaigns'
import { Wasted } from './Wasted'

export const Graph = dynamic(() => import('@/design-system/components/PerformanceGraph').then((m) => m.PerformanceGraph), { ssr: false, loading: () => <Skeleton height={268} /> })
const BLOCKS: readonly SectionSpec[] = [
  { id: 'stats', label: 'The numbers', locked: true, defaultWidth: 'full' }, { id: 'places', label: 'Channels and markets', defaultWidth: 'full' }, { id: 'days', label: 'Day by day', defaultWidth: 'half' }, { id: 'left', label: 'What is left', defaultWidth: 'half' },
  { id: 'waste', label: 'Wasted money', defaultWidth: 'half' }, { id: 'nexus', label: 'What Nexus did', defaultWidth: 'full' }, { id: 'weeks', label: 'Week by week', defaultWidth: 'half' }, { id: 'markets', label: 'By market', defaultWidth: 'half' }, { id: 'mix', label: 'By kind of ad', defaultWidth: 'half' },
  { id: 'free', label: 'Sales without ads', defaultWidth: 'half', defaultHidden: true },
]
const TONES = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'neutral'] as const
/** A change as the foot of a tile. `up`: more is good, less is bad; null: neither. */
export const delta = (c: By | null, up: boolean | null) => (c ? { value: change(c.by, c.unit), tone: up === null || Math.abs(c.by) < 0.05 ? ('neutral' as const) : (c.by > 0) === up ? ('good' as const) : ('bad' as const) } : undefined)

export function Business({ q, put, where, query, days, how, read, other, places, arrange }: {
  q: URLSearchParams; put: (change: AddressChange) => void; where: Where; query: Record<string, string>; days: Days; how: Compare; read: Read<AdsPlacesSummary>; other: AdsPlacesSummary | null; places: Read<AdsPlacesAnswer>; arrange: boolean
}) {
  const s = read.data, products = useRead<{ lines: AdsManagerProductLine[] }>(s ? `/advertising/manager/lines?${new URLSearchParams({ ...query, level: 'products', from: days.from, to: days.to, sort: 'profit', dir: 'desc', size: '25' })}` : null), campaigns = useCampaigns(query, days, !!s)
  if (read.error && !s) return <NotRead what="The money numbers" onRetry={() => read.again()}>Your ads go on as before. {read.error}</NotRead>
  if (!s) return <div className="ads-col" role="status" aria-label="Reading the numbers"><Skeleton height={104} /><Skeleton height={300} /><Skeleton height={300} /></div>
  const b = businessOf(s), cur = b.currency, cash = cashOf(cur), d = changesOf(s, other, how, cur), n = s.window.days, one = s.channels.length === 1 ? s.channels[0]! : null, others = b.others.length ? ` Only what is paid in ${cur}: ${listOf(b.others)} stands apart.` : ''
  const noShop = [...new Set(s.shop.leftOut.filter((x) => x.why === 'no_own_shop').map((x) => channelLabel(x.place.split('-')[0]!.toUpperCase())))], months = (of: (x: AdsPlacesSummary['days'][number]) => number | null | undefined) => s.days.flatMap((x) => { const v = of(x); return v == null ? [] : [v / 100] })
  const lines = linesOf(s), l = lineOf(lines, q.get('line'), ['shop', 'spend']), r = lineOf(lines, q.get('line2'), ['tacos', 'orders', 'sales:']), graph = daysOfGraph(s, l, r), weeks = weeksOf(s.days, cur), last = weeks.slice(-8)
  const steps = stepsLeft(s.shop.profit.sums.find((x) => x.currency === cur), cur), known = s.shop.profit.sums.find((x) => x.currency === cur)?.costKnownPct, best = (products.data?.lines ?? []).flatMap((p) => { const x = p.profit.find((y) => y.currency === cur); return x?.profitAfterAdsCents != null ? [{ id: p.id, label: p.name, value: x.profitAfterAdsCents }] : [] }).filter((p) => p.value > 0).slice(0, 4)
  const rows = places.data ? marketRows(places.data.places, s) : null, kinds = campaigns.data ? kindRows(campaigns.data.lines, cur, channelLabel) : null, lacks = notCompared(other, s, how)
  const shopHint = noShop.length && b.shop !== null ? `without ${listOf(noShop)}` : undefined
  const options = lines.map((m) => ({ value: m.key, label: m.label }))
  return (
    <>
      {read.error && <NotRead what="The newest numbers" onRetry={() => read.again()}>These are the ones from before. {read.error}</NotRead>}
      {(others || lacks) && <p className="ads-small ads-sub">{[lacks, others.trim()].filter(Boolean).join(' ')}</p>}
      <Blocks tab="business" specs={BLOCKS} arrange={arrange}>{{
        stats: <MetricStrip metrics={[
          { label: 'All shop sales', value: b.shop === null ? 'Not known' : cash(b.shop), hint: b.shop === null ? (noShop.length ? 'these ads sell in your own shop' : 'the shop sales are not read') : shopHint ?? 'with and without ads', delta: delta(d.shop, true), trend: { values: months((x) => x.shop?.find((y) => y.currency === cur)?.grossRevenueCents), label: 'Shop sales each day' } },
          one ? { label: 'Sales from ads', value: b.sales === null ? 'Not known' : cash(b.sales), hint: `${one.label}, by its own rule`, delta: delta(d.sales, true), trend: { values: months((x) => x.sales.find((y) => y.currency === cur)?.salesCents), label: 'Sales from ads each day' } }
            : { label: 'Sales from ads', value: 'No sum', hint: b.byChannel.map((c) => `${c.label} ${cash(c.sales)}`).join(' · ') || 'none', title: 'Every channel counts a sale in its own way: added up, the number would be wrong' },
          { label: 'Ads cost', value: b.spend === null ? 'Not known' : cash(b.spend), hint: one || s.channels.length > 3 ? undefined : b.byChannel.map((c) => `${c.label} ${cash(c.spend)}`).join(' · '), delta: delta(d.spend, null), trend: { values: months((x) => x.numbers.cost.find((y) => y.currency === cur)?.spendCents), label: 'Ads cost each day' } },
          { label: 'Ads cost of all sales', value: percent(b.tacos, 1), hint: noShop.length ? `only ${listOf([...new Set(s.shop.places.map((p) => channelLabel(p.split('-')[0]!.toUpperCase())))])}` : undefined, delta: delta(d.tacos, false), title: 'TACoS: ads cost out of 100 € of all shop sales' },
          { label: 'Profit after ads', value: b.profit === null ? 'Not known' : cash(b.profit), hint: b.profit === null ? (known != null ? `the product cost is known for ${percent(known, 0)} of the sales only` : 'no product cost is known') : `VAT and returns are still in it${s.shop.profit.leftOut.length ? `, ${s.shop.profit.places.length} of ${s.choice.places.length} places` : ''}`, delta: delta(d.profit, true) },
        ]} />,
        places: <MoneyMap places={places.data} summary={s} error={places.error} />,
        days: <Card title="Day by day" sub={l.key === 'shop' && graph.parts.length ? `Bars: all shop sales, with and without ads. Line: ${r.label.toLowerCase()}.` : `${l.label}${l.key === r.key ? '' : ` and ${r.label.toLowerCase()}`}.`} right={<TwoLines l={l.key} r={r.key} options={options} put={put} />}><DayGraph l={l} r={r} graph={graph} cur={cur} /></Card>,
        left: <Card title="What is left for you" sub={`From all sales to your profit, ${n} days`}>
          {steps ? <Waterfall label="From sales to profit" format={cash} steps={steps} linkAs={AdsLink} />
            : <EmptyState size="sm" title="Nexus cannot say it" description={known != null ? `The product cost is known for ${percent(known, 0)} of the sales. From 80% on Nexus says your profit: with less it would be wrong.` : 'No product cost and no fees are known for these places.'} action={<Button size="sm" asChild><AdsLink href="/marketing/ads/campaigns?level=products">See the products</AdsLink></Button>} />}
          {steps && <p className="ads-small ads-sub">VAT and returns are not taken off yet.{s.shop.profit.leftOut.length ? ` Counted: ${listOf(s.shop.profit.places.map((p) => places.data?.places.find((x) => x.id === p)?.name ?? p).slice(0, 4))}${s.shop.profit.places.length > 4 ? ' and more' : ''}.` : ''}</p>}
          {(best.length > 0 || products.error) && <><h4 className="ads-h">Your best earners</h4>{products.error ? <p className="ads-sub">The products could not be read. {products.error}</p> : <BarList label="Profit after ads by product" format={cash} linkAs={AdsLink} items={best.map((p) => ({ ...p, tone: 'success' as const, href: `/marketing/ads/campaigns?level=campaigns&product=${encodeURIComponent(p.id)}` }))} />}</>}
        </Card>,
        waste: <Wasted where={where} />,
        nexus: <NexusDid amazon={where.has('amazon')} />,
        weeks: <Card title="Week by week" sub="From Monday to Sunday, as in the Monday letter" right={weeks.length > last.length ? <Tag>the last {last.length}</Tag> : undefined}><Table label="Weeks" columns={['Week', 'All sales', ...(one ? ['From ads'] : []), 'Ads cost', 'Of all sales']} widths={['36%']} align={[undefined, 'right', 'right', 'right', ...(one ? ['right' as const] : [])]} rows={[
          ...[...last].reverse().map((w) => ({ id: w.monday, cells: [<span key="b" className="ads-lv"><b>{weekWords(w.monday, w.sunday)}</b>{!w.whole && <Tag>not complete</Tag>}</span>, w.shop === null ? 'Not known' : cash(w.shop), ...(one ? [w.sales === null ? '–' : cash(w.sales)] : []), cash(w.spend), w.shop && w.whole ? percent((w.spend / w.shop) * 100) : '–'] })),
          { id: 'all', tone: 'total' as const, cells: [`${n} days`, b.shop === null ? 'Not known' : cash(b.shop), ...(one ? [b.sales === null ? '–' : cash(b.sales)] : []), b.spend === null ? '–' : cash(b.spend), percent(b.tacos)] },
        ]} /></Card>,
        markets: <Card title="By market" sub="Each channel counts a sale in its own way: Amazon 7 days, eBay 30 days.">
          {!rows ? (places.error ? <NotRead what="The markets" onRetry={() => places.again()}>{places.error}</NotRead> : <Skeleton height={220} />) : !rows.length ? <p className="ads-sub">No ads in these days.</p>
            : <Table label="By market" columns={['Market', 'Ads cost', 'From ads', 'All sales', 'Orders', 'ACoS', 'Cost of all']} widths={['21%']} align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right']} rows={rows.map((x) => ({ id: x.id, ...(x.total ? { tone: 'total' as const } : {}), cells: [<span key="m" className="ads-lv"><ChannelMark channel={x.channel} size={15} /><b>{x.name}</b></span>, money(x.spend, x.currency, true), money(x.sales, x.currency, true), money(x.shop, x.currency, true), count(x.orders === null ? null : Math.round(x.orders)), percent(x.acos), <b key="t">{percent(x.tacos)}</b>] }))} />}
          <p className="ads-small ads-sub">All sales = with and without ads. Cost of all = ads cost out of €100 of them (TACoS). A sum over all markets hides the one that moved.</p></Card>,
        mix: <Card title="Where the money goes" sub="By kind of ad">{!kinds ? (campaigns.error ? <NotRead what="The campaigns" onRetry={campaigns.again}>{campaigns.error}</NotRead> : <Skeleton height={220} />) : !kinds.length ? <p className="ads-sub">No ads in these days.</p> : <>
          <h4 className="ads-h">Ads cost</h4><BarList label="Ads cost by kind of ad" format={cash} items={kinds.map((k) => ({ id: k.id, label: k.label, sub: k.sub, value: k.spend }))} />
          <h4 className="ads-h">Sales from ads</h4><BarList label="Sales by kind of ad" format={cash} items={kinds.map((k) => ({ id: k.id, label: k.label, sub: channelLabel(k.channel), value: k.sales, tone: 'info' as const }))} /></>}</Card>,
        free: <Free s={s} weeks={last} cur={cur} />,
      }}</Blocks>
    </>
  )
}
export const TwoLines = ({ l, r, options, put }: { l: string; r: string; options: Array<{ value: string; label: string }>; put: (change: AddressChange) => void }) => <div className="ads-row tight"><Listbox size="sm" width={166} ariaLabel="Left number" value={l} onChange={(v) => put({ line: v })} options={options} /><span className="ads-muted">and</span><Listbox size="sm" width={166} ariaLabel="Right number" value={r} onChange={(v) => put({ line2: v })} options={options} /></div>

function DayGraph({ l, r, graph, cur }: { l: Metric; r: Metric; graph: ReturnType<typeof daysOfGraph>; cur: string }) {
  const say = (m: Metric) => (v: number) => m.show(v * perUnit(m.key)), bars = !/^(tacos|part|acos)/.test(l.key), same = l.key !== r.key && perUnit(l.key) === 100 && perUnit(r.key) === 100 && !l.key.startsWith('cpc')
  const stack = graph.parts.map((p, i) => ({ key: p.key, label: p.label, color: p.key === FREE ? 'var(--nds-viz-seq-2)' : `var(--nds-viz-${TONES[i % TONES.length]})` }))
  if (!graph.rows.some((x) => x[l.key] != null || x[r.key] != null)) return <EmptyState size="sm" title="No day of these was read" description="This does not mean that nothing was sold." />
  return <Graph key={`${l.key}${r.key}${stack.length}`} data={graph.rows} xKey="day" height={268}
    left={{ key: l.key, label: l.label, color: 'var(--nds-viz-cat-1)', axis: 'left', ...(bars ? { shape: 'bar' as const } : {}), format: say(l), ...(stack.length ? { stack } : {}) }}
    right={{ key: l.key === r.key ? `${r.key}` : r.key, label: r.label, color: stack.length > 1 && graph.parts[1]?.key !== FREE ? 'var(--nds-viz-neutral)' : 'var(--nds-viz-cat-2)', axis: same ? 'left' : 'right', format: say(r) }} />
}
/** Two reports are taken from each other here, so it is only made for one channel, and not for a week in which the ads claim more than the shop sold. */
function Free({ s, weeks, cur }: { s: AdsPlacesSummary; weeks: ReturnType<typeof weeksOf>; cur: string }): ReactNode {
  const one = s.channels.length === 1 && s.channels[0]!.hasOwnShop, cash = cashOf(cur), can = weeks.filter((w) => w.shop !== null && w.sales !== null), most = Math.max(1, ...can.map((w) => Math.max(w.shop!, w.sales!)))
  return (
    <Card title="Sales without ads" sub="All shop sales, split in what ads claim and the rest. One scale for all weeks.">
      {!one ? <EmptyState size="sm" title="Choose one channel in “Where”" description="Each channel counts a sale of an ad in its own way, so the rest can be said only for one of them." /> : !can.length ? <p className="ads-sub">The shop sales of these days are not known.</p>
        : <Table label="Sales without ads by week" columns={['Week', 'Ads claim, of all sales', 'Without ads', 'Part']} widths={['28%', '40%', '18%', '14%']} align={[undefined, undefined, 'right', 'right']} rows={[...can].reverse().map((w) => { const over = w.sales! > w.shop!; return { id: w.monday, cells: [<span key="b" className="ads-lv"><b>{weekWords(w.monday, w.sunday)}</b>{!w.whole && <Tag>not complete</Tag>}</span>, over ? <span key="s" className="ads-small ads-sub">Ads claim {cash(w.sales!)}: more than the shop sold ({cash(w.shop!)})</span> : <ShareBar key="s" v={w.sales!} max={most} mark={w.shop!} text={cash(w.shop!)} />, over ? '–' : cash(w.shop! - w.sales!), over || !w.shop ? '–' : percent(((w.shop - w.sales!) / w.shop) * 100, 0)] } })} />}
      <p className="ads-small ads-sub">Blue = from ads, the mark = all sales. The sale of an ad can come some days after its click, so a week is never exact.</p>
    </Card>
  )
}
export { dayWords }
