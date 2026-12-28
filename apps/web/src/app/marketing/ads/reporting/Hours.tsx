'use client'

/** Reporting › By hour: how today goes beside the same weekday, and which hour of the week sells. One market of Amazon at a time: only Amazon sends hours. */
import { useMemo } from 'react'
import { Clock, Info } from 'lucide-react'
import type { AdsHoursAnswer } from '@nexus/shared/ads-insight'
import { BarList } from '@/design-system/charts/bar-list'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Heatmap, Listbox } from '@/design-system/components'
import { Tiles } from '../_parts/money/Tiles'
import { useCardList } from '@/design-system/grid/card-list'
import type { SectionSpec } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import type { AddressChange } from '../_today/useAddress'
import { count, dayWords, money, percent } from '../campaigns/_manager/format'
import { useRead, type Read } from '../campaigns/_manager/read'
import { changePct } from './address'
import { Blocks } from './Blocks'
import { delta, Graph } from './Graph'
import { bestAndWorst, clock, DAY_NAME, DAYS, daysMap, hourRows, lastWeekday, mapOf, metricOf, todayOf, type HourMetric } from './hourWords'
import { NEEDS_MONEY } from '../_shared/whole'

const BLOCKS: readonly SectionSpec[] = [
  { id: 'stats', label: 'Today', locked: true, defaultWidth: 'full' }, { id: 'map', label: 'The week', defaultWidth: 'full' }, { id: 'share', label: 'Views by market', defaultWidth: 'half', defaultHidden: true }, { id: 'days', label: 'Days in each cell', defaultWidth: 'full', defaultHidden: true },
  { id: 'line', label: 'Today and last week', defaultWidth: 'half' }, { id: 'camps', label: 'Spending today', defaultWidth: 'half' }, { id: 'pace', label: 'Pace', defaultWidth: 'half', defaultHidden: true }, { id: 'full', label: 'How full the data is', defaultWidth: 'half', defaultHidden: true },
]
const LABEL: Readonly<Record<HourMetric, string>> = { orders: 'Orders', spend: 'Spend', clicks: 'Clicks', sold: 'Clicks that buy' }
const HOUR = Array.from({ length: 24 }, (_, h) => clock(h)), SEQ = ['seq-5', 'seq-4', 'seq-3', 'seq-2', 'seq-1'] as const
interface Runs { rows: Array<{ campaignId: string; days: number; of: number; minute: number | null; emptySince: string | null; guessed: boolean }> }
const round1 = (v: number) => (v < 10 && !Number.isInteger(v) ? v.toFixed(1) : count(Math.round(v)))
export const HEAT_DAYS = 60

export function Hours({ q, put, read, market, markets, arrange }: { q: URLSearchParams; put: (change: AddressChange) => void; read: Read<AdsHoursAnswer>; market: string; markets: readonly string[]; arrange: boolean }) {
  const a = read.data, phone = useCardList(), runs = useRead<Runs>(a ? '/advertising/money-pages/runs-out?days=14' : null), m = metricOf(q.get('m'))
  const map = useMemo(() => (a ? mapOf(a.heat, m) : null), [a, m]), best = useMemo(() => (a ? bestAndWorst(a.heat) : null), [a])
  if (read.error && !a) return <NotRead what="The hours" onRetry={() => read.again()}>{read.error}</NotRead>
  if (!a || !map) return <div className="ads-col" role="status" aria-label="Reading the hours"><Skeleton height={104} /><Skeleton height={320} /></div>
  const t = todayOf(a), cur = a.currency, cash = (v: number) => money(Math.round(v), cur), last = lastWeekday(a), hidden = a.soFar.spendCents === undefined, cols = Array.from({ length: 24 }, (_, h) => (phone && h % 4 ? '' : String(h)))
  const say: Record<HourMetric, (v: number) => string> = { orders: (v) => `${round1(v)} orders a day`, spend: (v) => `${cash(v)} a day`, clicks: (v) => `${round1(v)} clicks a day`, sold: (v) => `${percent(v)} of clicks buy` }
  const pickMarket = markets.length > 1 ? <Listbox size="sm" width={140} ariaLabel="Market of the hours" value={market} onChange={(v) => put({ hm: v })} options={markets.map((x) => ({ value: x, label: marketName(x) }))} /> : null
  const views = a.markets.filter((x) => x.views > 0).sort((x, y) => y.views - x.views), all = views.reduce((n, x) => n + x.views, 0), clicks = views.reduce((n, x) => n + x.clicks, 0), hours = a.throughHour === null ? 0 : a.throughHour + 1, dry = new Map(runs.data?.rows.map((r) => [r.campaignId, r]) ?? [])
  const emptyAt = (id: string) => { const r = dry.get(id); return runs.error ? <span className="ads-muted">Not read</span> : r?.emptySince ? <Tag tone="danger">empty now</Tag> : r?.minute != null && r.minute < 1439 && r.days > r.of / 2 ? <Tag tone="warning">about {clock(Math.floor(r.minute / 60))}</Tag> : r?.minute != null && r.minute < 1439 ? `some days ${clock(Math.floor(r.minute / 60))}` : <span className="ads-muted">Not often</span> }
  return (
    <>
      {read.error && <NotRead what="The newest hours" onRetry={() => read.again()}>These are the ones from before. {read.error}</NotRead>}
      <Blocks tab="hours" specs={BLOCKS} arrange={arrange}>{{
        stats: t ? <Tiles metrics={[
          { label: `Spend until ${t.until}`, value: hidden ? 'Hidden' : money(t.spend, cur, true), hint: marketName(a.market), delta: delta(t.spendBy === null ? null : { by: t.spendBy, unit: '%' }, null) }, { label: 'Sales', value: t.sales === null ? 'Hidden' : money(t.sales, cur, true), hint: 'more can still come: a sale counts 7 days after a click', delta: delta(t.salesBy === null ? null : { by: t.salesBy, unit: '%' }, true) },
          { label: 'Orders', value: count(t.orders), hint: t.ordersBefore === null ? undefined : `${last} ${count(t.ordersBefore)}` }, { label: 'ACoS', value: hidden || t.sales === null ? 'Hidden' : t.acos === null ? 'No sale' : percent(t.acos), delta: delta(t.acosBy === null ? null : { by: t.acosBy, unit: 'pts' }, false) },
          { label: 'At this pace, today', value: hidden ? 'Hidden' : t.pace === null ? 'Not known' : `about ${money(t.pace, cur, true)}`, hint: hidden ? NEEDS_MONEY : t.wholeBefore === null ? 'the same weekday a week ago is not known' : `${last} ${money(t.wholeBefore, cur, true)}` },
        ]} /> : <Card title={`No hour of today came in yet for ${marketName(a.market)}`} right={pickMarket ?? undefined}><p className="ads-sub">Amazon sends each hour a while after it is over. The map of the week below is of the last {a.heatDays} days.</p></Card>,
        map: <Card title="Which hour sells" sub={`${a.heatDays} days, Rome time. The stronger the colour, the more. A cell with stripes has no data.`} right={<div className="ads-row">{pickMarket}<SegmentedControl size="sm" ariaLabel="Show" value={m} onChange={(v) => put({ m: v === 'orders' ? null : v })} options={(Object.keys(LABEL) as HourMetric[]).filter((k) => k !== 'spend' || !hidden).map((k) => ({ value: k, label: phone && k === 'sold' ? 'Buy' : LABEL[k] }))} /><Button size="sm" variant="primary" asChild><AdsLink href="/marketing/ads/rules-automation/dayparting/new"><Clock size={13} aria-hidden /> Make an hourly plan…</AdsLink></Button></div>}>
          <div className="ads-i-map"><Heatmap label="Which hour sells" rowLabels={[...DAYS]} colLabels={cols} colTitles={HOUR} data={map} format={say[m]} emptyLabel="Amazon sent nothing" /></div>
          {best ? <p className="ads-sub">Most orders: <b>{DAY_NAME[best.best.day]} {clock(best.best.from)} to {clock(best.best.to % 24)}</b>. Fewest: every day from {clock(best.weak.from)} to {clock(best.weak.to)}.</p> : <p className="ads-sub">Too few orders in these days to name a best hour.</p>}
          <p className="ads-i-note"><Info size={13} aria-hidden /><span>The hours are Rome time. The day of a budget at Amazon is not: it starts at {clock(a.budgetDayBegins)} in Rome{a.budgetDayBegins === 1 ? ', and at 02:00 in summer' : ', and at 01:00 in winter'}. So the time before belongs to the budget of the day before.</span></p></Card>,
        days: <Card title="Days in each cell" sub="How many days stand behind each hour. One day is only one day."><div className="ads-i-map"><Heatmap label="Days in each cell" rowLabels={[...DAYS]} colLabels={cols} colTitles={HOUR} data={daysMap(a.heat)} format={(v) => (v === 1 ? '1 day' : `${v} days`)} emptyLabel="Amazon sent nothing" /></div></Card>,
        share: <Card title="Where the views come from today" sub={`${count(all)} views, ${count(clicks)} clicks until ${t?.until ?? 'now'}`}>{all ? <StageBar label="Views today by market" segments={views.map((x, i) => ({ id: x.market, label: marketName(x.market), value: x.views, tone: SEQ[Math.min(i, SEQ.length - 1)]! }))} noun="views" /> : <p className="ads-sub">No view of today came in yet.</p>}</Card>,
        line: <Card title={`Today and ${last}`} sub="Spend in each hour">{hidden ? <p className="ads-sub">{NEEDS_MONEY}.</p> : <Graph data={hourRows(a)} xKey="hour" height={250} left={{ key: 'now', label: 'Today', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: (v: number) => cash(v * 100) }} right={{ key: 'last', label: last.replace(/^./, (x) => x.toUpperCase()), color: 'var(--nds-viz-neutral)', axis: 'left', format: (v: number) => cash(v * 100) }} />}</Card>,
        camps: <Card title="Spending today" sub={`${marketName(a.market)}, Amazon. “Empty at”: when the money of the day was gone in the last 14 days.`}>{!a.campaigns.length ? <p className="ads-sub">Nothing was spent today, as far as Amazon says.</p> : <Table label="Spending today" columns={['Campaign', 'Spend', 'Sales', 'Orders', 'ACoS', 'Budget', 'Empty at']} widths={['30%']} align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right']} rows={a.campaigns.slice(0, 6).map((c) => ({ id: c.id, cells: [<AdsLink key="a" className="ads-link" href={`/marketing/ads/campaigns/${encodeURIComponent(c.id)}`}>{c.name}</AdsLink>, c.spendCents === undefined ? 'Hidden' : cash(c.spendCents), c.salesCents === undefined ? 'Hidden' : money(c.salesCents, cur, true), count(c.orders), c.acosPct == null ? <span key="n" className="ads-muted">No sale</span> : percent(c.acosPct), c.budgetCents == null ? '–' : money(c.budgetCents, cur, true), <span key="e">{emptyAt(c.id)}</span>] }))} />}</Card>,
        pace: <Card title="Pace" sub={`Spend until ${t?.until ?? 'now'} against the last ${a.before.length} of this weekday`}>{hidden || !t ? <p className="ads-sub">{hidden ? `${NEEDS_MONEY}.` : 'No hour of today came in yet.'}</p> : <BarList label="Spend until the same hour" format={(v) => money(v, cur, true)} items={[{ id: 'now', label: 'Today', value: t.spend, tone: 'info' }, ...a.before.map((b) => { const by = changePct(t.spend, b.soFar.spendCents); return { id: b.day, label: dayWords(b.day), value: b.soFar.spendCents ?? null, ...(by === null ? {} : { sub: `today is ${Math.abs(by).toFixed(0)}% ${by >= 0 ? 'more' : 'less'}` }) } })]} />}</Card>,
        full: <Card title="How full the data is" sub="Hours that Amazon sent today"><BarList label="Hours of today" format={(v) => `${v} of ${hours}`} max={Math.max(1, hours)} items={a.markets.map((x) => ({ id: x.market, label: marketName(x.market), value: x.idle && !x.hours ? null : x.hours, valueText: x.idle && !x.hours ? 'no campaign is on' : x.hours ? undefined : `none, the last on ${x.lastDay ? dayWords(x.lastDay) : 'no day'}`, ...(!x.idle && x.hours < hours ? { tone: 'warning' as const } : {}) }))} /></Card>,
      }}</Blocks>
    </>
  )
}
