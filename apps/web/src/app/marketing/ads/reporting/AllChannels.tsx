'use client'

/** The reports Campaigns and Products over any choice of channels: one line for each campaign, or for each product and channel. Cost, orders, clicks and views add up; sales and ACoS stand for each channel. */
import { useMemo, useState } from 'react'
import type { AdsManagerAnswer, AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import { EmptyState, Listbox } from '@/design-system/components'
import { Tiles } from '../_parts/money/Tiles'
import type { ColDef } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Skeleton } from '@/design-system/primitives'
import { AdsLink, ChannelMark, type Where } from '../_frame'
import { Card } from '../_parts/Card'
import { ListCard, TOTALS_ID } from '../_parts/ListCard'
import { NotRead } from '../_parts/states'
import { count, money, percent } from '../campaigns/_manager/format'
import { metricsOf, perUnit, tilesOf } from '../campaigns/_manager/overview'
import { useRead, useSteadyQuery, useSummary } from '../campaigns/_manager/read'
import { COMPARES, lengthOf, yearBefore, type Compare, type Days } from './address'
import { delta, Graph } from './Graph'
import { changesOf, drawnRows, notCompared } from './businessSums'
import { useCampaigns } from './useCampaigns'

interface Line { id: string; name: string; under: string; channel: string; market: string | null; currency: string; spend?: number | null; sales?: number | null; orders: number | null; clicks: number | null; views: number | null; acos?: number | null; href: string | null }
const cell = 'nds-ag-cell', per = (a: number | null | undefined, b: number | null | undefined, x = 1) => (a == null || !b ? null : (a / b) * x)
const NO_SUM = <span className="ads-muted" title="Every channel counts a sale in its own way, and money of two currencies is never added">No sum</span>

export function AllChannels({ by, where, days, how, onHow }: { by: 'campaigns' | 'products'; where: Where; days: Days; how: Compare; onHow: (v: string) => void }) {
  const query = useSteadyQuery(where), s = useSummary(query, days, 'none', where.ready), year = useSummary(query, yearBefore(days), 'none', where.ready && how === 'year'), camps = useCampaigns(query, days, where.ready && by === 'campaigns'), prods = useRead<AdsManagerAnswer<AdsManagerProductLine>>(where.ready && by === 'products' ? `/advertising/manager/lines?${new URLSearchParams({ ...query, level: 'products', from: days.from, to: days.to, sort: 'spend', dir: 'desc', size: '200' })}` : null)
  const [pick, setPick] = useState<string[]>([]), [chs, setChs] = useState<string[]>([])
  const lines = useMemo((): Line[] | null => {
    if (by === 'campaigns') return camps.data?.lines.map((l) => ({ id: l.key, name: l.name, under: l.products.count > 1 ? `${l.products.count} products` : l.products.first[0]?.name ?? 'Product not known', channel: l.channel, market: l.market, currency: l.currency ?? 'EUR', spend: l.numbers.spendCents, sales: l.numbers.salesCents, orders: l.numbers.orders, clicks: l.numbers.clicks, views: l.numbers.views, acos: l.numbers.acos, href: l.channel === 'EBAY' ? `/marketing/ads/ebay/campaigns/${encodeURIComponent(l.id)}` : `/marketing/ads/campaigns/${encodeURIComponent(l.id)}` })) ?? null
    return prods.data?.lines.flatMap((p) => p.sales.map((x): Line => ({ id: `${p.key}|${x.channel}|${x.currency}`, name: p.name, under: p.sku, channel: x.channel, market: null, currency: x.currency, spend: x.spendCents, sales: x.salesCents, orders: null, clicks: null, views: null, acos: x.acos, href: `/marketing/ads/campaigns?level=campaigns&product=${encodeURIComponent(p.id)}` }))) ?? null
  }, [by, camps.data, prods.data])
  const failed = by === 'campaigns' ? camps.error : prods.error, again = () => { s.again(); year.again(); camps.again(); prods.again() }, noun = by, rows = useMemo(() => lines?.filter((l) => !chs.length || chs.includes(l.channel)) ?? null, [lines, chs])
  const cols = useMemo((): ColDef<Line>[] => {
    const num = (colId: string, headerName: string, width: number, get: (l: Line) => number | null | undefined, say: (v: number, l: Line) => string, o: { alone?: boolean; hide?: boolean; none?: string; tip?: string } = {}): ColDef<Line> => ({ colId, headerName, width, hide: o.hide, headerTooltip: o.tip, type: 'rightAligned', valueGetter: (p) => (p.data ? get(p.data) : null), cellRenderer: (p: { data: Line; value: number | null }) => (p.value == null ? (p.data.id === TOTALS_ID ? NO_SUM : <span className="ads-muted">{get(p.data) === undefined ? '–' : o.none ?? '–'}</span>) : say(p.value, p.data)) })
    return [
      { colId: 'name', headerName: by === 'campaigns' ? 'Campaign' : 'Product', flex: 1, minWidth: 250, valueGetter: (p) => p.data?.name, cellRenderer: (p: { data: Line }) => (p.data.id === TOTALS_ID ? <b>{p.data.name}</b> : <span className="ads-two-line"><AdsLink className="ads-link" href={p.data.href!}>{p.data.name}</AdsLink><em>{p.data.under}</em></span>) },
      { colId: 'channel', headerName: 'Channel', width: 116, cellClass: cell, valueGetter: (p) => (p.data?.channel ? channelLabel(p.data.channel) : ''), cellRenderer: (p: { data: Line }) => (p.data.channel ? <span className="ads-lv"><ChannelMark channel={p.data.channel} size={15} />{channelLabel(p.data.channel)}</span> : null) },
      ...(by === 'campaigns' ? [{ colId: 'market', headerName: 'Market', width: 116, cellClass: cell, valueGetter: (p) => (p.data?.market ? adsMarketName(p.data.market) : '') } satisfies ColDef<Line>, num('views', 'Views', 104, (l) => l.views, (v) => count(Math.round(v))), num('clicks', 'Clicks', 92, (l) => l.clicks, (v) => count(Math.round(v)))] : []),
      num('spend', 'Spend', 112, (l) => l.spend, (v, l) => money(v, l.currency)), num('sales', 'Sales', 118, (l) => l.sales, (v, l) => money(v, l.currency)), ...(by === 'campaigns' ? [num('orders', 'Orders', 92, (l) => l.orders, (v) => count(Math.round(v)))] : []),
      num('acos', 'ACoS', 92, (l) => l.acos, (v) => percent(v), { none: 'No sale' }), num('roas', 'ROAS', 92, (l) => per(l.sales, l.spend), (v) => v.toFixed(2), { tip: 'Sales for each 1 of ads' }),
      ...(by === 'campaigns' ? [num('ctr', 'Clicks of views', 142, (l) => per(l.clicks, l.views, 100), (v) => percent(v, 2), { hide: true }), num('cvr', 'Clicks that buy', 142, (l) => per(l.orders, l.clicks, 100), (v) => percent(v), { hide: true }), num('cpc', 'Price of a click', 142, (l) => per(l.spend, l.clicks), (v, l) => money(Math.round(v), l.currency), { hide: true }), num('cpa', 'Cost of one order', 146, (l) => per(l.spend, l.orders), (v, l) => money(Math.round(v), l.currency), { hide: true })] : []),
    ]
  }, [by])
  const totals = (shown: readonly Line[]): Line => {
    const curs = new Set(shown.map((l) => l.currency)), chans = new Set(shown.map((l) => l.channel)), add = (k: 'spend' | 'sales' | 'orders' | 'clicks' | 'views') => shown.reduce<number | null>((n, l) => (l[k] == null ? n : (n ?? 0) + l[k]!), null), spend = curs.size === 1 ? add('spend') : null, sales = curs.size === 1 && chans.size === 1 ? add('sales') : null
    return { id: TOTALS_ID, name: `All ${count(shown.length)} ${by === 'campaigns' ? 'campaigns' : 'lines'}`, under: '', channel: '', market: null, currency: [...curs][0] ?? 'EUR', spend, sales, orders: chans.size === 1 ? add('orders') : add('orders'), clicks: add('clicks'), views: add('views'), acos: per(sales === null ? null : spend, sales, 100), href: null }
  }
  const tiles = s.data ? tilesOf(s.data) : null, metrics = s.data ? metricsOf(s.data) : [], M = (k: string) => metrics.find((m) => m.key === k), can = tiles?.filter((t) => M(t.key)) ?? [], on = pick.filter((k) => can.some((t) => t.key === k)), two = (on.length ? on : can.slice(0, 2).map((t) => t.key)).slice(0, 2), l = M(two[0] ?? ''), r = M(two[1] ?? (two[0] === 'clicks' ? 'orders' : 'clicks')) ?? l, cur = s.data?.total.numbers.cost?.[0]?.currency ?? 'EUR'
  const d = s.data ? changesOf(s.data, how === 'year' ? year.data : null, how, cur) : null, lacks = s.data ? notCompared(year.data, s.data, how) : null, filters: FilterDimension[] = [{ key: 'ch', label: 'Channel', kind: 'multiselect', value: chs, onChange: setChs, options: [...new Set(lines?.map((x) => x.channel) ?? [])].map((c) => ({ value: c, label: channelLabel(c), count: lines!.filter((x) => x.channel === c).length })) }]
  return (
    <>
      <div className="ads-i-bar"><span className="ads-sub">{where.words}. By mail, links and versions are there for Amazon alone.</span><Button size="sm" onClick={() => where.set({ channels: ['amazon'], markets: null, places: null })}>Show Amazon</Button><span className="ads-grow" /><Listbox size="sm" width={226} ariaLabel="Compare with" value={how} onChange={onHow} options={COMPARES(lengthOf(days))} /><Button size="sm" onClick={again}>Read again</Button></div>
      {lacks && <p className="ads-small ads-sub">{lacks}</p>}
      {s.error && !s.data ? <NotRead what="The sums" onRetry={() => s.again()}>{s.error}</NotRead> : !tiles || !s.data ? <><Skeleton height={104} /><Skeleton height={300} /></> : <>
        <Tiles metrics={tiles.map((t) => { const c = how === 'before' ? t.change : how === 'year' && t.key === 'spend' ? (d?.spend ? { ...d.spend, good: null } : null) : how === 'year' && t.key === 'tacos' ? (d?.tacos ? { ...d.tacos, good: d.tacos.by <= 0 } : null) : null, base = { label: t.label, value: t.value, hint: t.hint, ...(c ? { delta: delta({ by: c.by, unit: c.unit }, c.good === null ? null : c.good === c.by > 0) } : {}), ...(t.values.length > 1 ? { trend: { values: t.values, label: `${t.label} each day` } } : {}) }; return M(t.key) ? { ...base, active: two.includes(t.key), title: 'Press to show it in the picture below', onClick: () => setPick(two.includes(t.key) ? (two.length > 1 ? two.filter((k) => k !== t.key) : two) : [two.at(-1)!, t.key]) } : base })} />
        {l && r && <Card title="Day by day" sub="Press a number above to show it."><Graph key={two.join()} data={drawnRows(s.data.days, l === r ? [l] : [l, r])} xKey="day" height={230} left={{ key: l.key, label: l.label, color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: (v: number) => l.show(v * perUnit(l.key)) }} right={{ key: r.key, label: r.label, color: 'var(--nds-viz-cat-2)', axis: 'right', format: (v: number) => r.show(v * perUnit(r.key)) }} /></Card>}</>}
      {failed && !lines ? <NotRead what={by === 'campaigns' ? 'The campaigns' : 'The products'} onRetry={again}>{failed}</NotRead> : <ListCard<Line> noun={noun} rows={rows} total={lines?.length ?? 0} cols={cols} kind="two-line" remember={`report-all-${by}`} searchWords={`Search in ${noun}`} searchIn={(x) => `${x.name} ${x.under}`} filters={filters} onClear={() => setChs([])} totals={totals} cardSub={(x) => x.under} nothing={<EmptyState title={lines?.length ? 'No line fits' : 'No ads in these days'} description={lines?.length ? 'Take the words or a filter away to see the others.' : 'Choose more days, or other places.'} />} />}
      {camps.data && camps.data.more > 0 && <p className="ads-small ads-sub">{count(camps.data.more)} campaigns with less money are not in the list.</p>}
    </>
  )
}
