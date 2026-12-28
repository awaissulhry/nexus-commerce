'use client'

/** The money of the month by channel. Each channel counts its sales in its own way, so there is no ACoS over all of them. */
import type { ReactNode } from 'react'
import { sideBySide } from '../../_parts/words'
import type { AdsMonthAnswer } from '@nexus/shared/ads-month'
import type { AdsManagerAnswer, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { ChannelMark, useWhere, type AdsPlace } from '../../_frame'
import { Table } from '../../_parts/money/Fit'
import { euro0, many, pct } from '../../_parts/money/format'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { BarNum } from '../_parts'
import { shopOf, sums, sumWords, type MonthLine } from '../_model/month'
import { BYS } from './MonthTab'

export function ChannelList({ m, lines, looks, onView }: { m: AdsMonthAnswer; lines: readonly MonthLine[]; looks: readonly AdsPlace[]; onView: (v: string) => void }) {
  const where = useWhere(), of = (ch: string) => lines.filter((l) => l.row.channel === ch), channels = [...new Set(lines.map((l) => l.row.channel))]
  const ebay = of('EBAY').map((l) => l.row.place).filter((id) => where.places.some((p) => p.id === id)), days = m.done ? { from: `${m.month}-01`, to: `${m.month}-${String(m.done).padStart(2, '0')}` } : null
  // eBay has two kinds of campaigns: one pays by the click and has a day budget, the other pays a part of a sale and has none.
  const two = useRead<AdsManagerAnswer<AdsManagerCampaignLine>>(ebay.length && days ? `manager/lines?${new URLSearchParams({ at: ebay.join(','), level: 'campaigns', ...days, size: '200', sets: 'settings', status: 'on,sleeping,paused' })}` : null)
  const kind = (pool: boolean) => { const all = (two.data?.lines ?? []).filter((l) => (l.settings?.budgetCents != null) === pool), money = (f: (l: AdsManagerCampaignLine) => number | null | undefined) => sumWords([...all.reduce((a, l) => { const v = f(l); return v == null || !l.currency ? a : a.set(l.currency, (a.get(l.currency) ?? 0) + v) }, new Map<string, number>())].map(([currency, cents]) => ({ currency, cents }))); return { n: all.length, spent: money((l) => l.numbers.spendCents), day: money((l) => (l.status === 'on' ? l.settings?.budgetCents : null)) } }
  const name = (ch: string, title: string, sub: string) => <span className="ads-m-rn" key="n"><ChannelMark channel={ch.toLowerCase()} size={18} /><span className="ads-two-line"><b>{title}</b><em>{sub}</em></span></span>, none = (words: string) => <span className="ads-muted" key={words}>{words}</span>
  const words = (ls: readonly MonthLine[], f: (l: MonthLine) => number | null | undefined) => sumWords(sums(ls, f))
  const used = (ls: readonly MonthLine[]): ReactNode => { const s = sums(ls, (l) => l.row.spendCents), c = sums(ls, (l) => l.cap), one = s.length === 1 && c.length === 1 && c[0]!.currency === s[0]!.currency, part = one ? (s[0]!.cents / c[0]!.cents) * 100 : null; return <BarNum key="b" value={s.length ? sumWords(s) : m.done ? 'Not read' : '–'} sub={part == null ? '' : pct(part)} part={part} mark={part == null ? null : (m.done / m.days) * 100} /> }
  const row = (ch: string) => { const ls = of(ch); return { id: ch, cells: [name(ch, ch === 'EBAY' ? 'eBay, all ads' : shopOf(ch), `${many(ls.length, 'market')}, ${many(ls.reduce((a, l) => a + l.row.campaigns, 0), 'campaign')}`), words(ls, (l) => l.cap), used(ls), words(ls, (l) => l.look.endsCents), words(ls, (l) => l.look.leftPerDayCents), ch === 'EBAY' ? 'Only Nexus stops, the ads go on' : 'Nexus: very low bids'] } }
  const pool = kind(true), rate = kind(false)
  return (
    <div className="ads-card"><div className="ads-row"><SegmentedControl size="sm" ariaLabel="View" options={BYS} value="channels" onChange={onView} overflow="scroll" /><span className="ads-grow" /><span className="ads-sub">Each channel counts its sales in its own way. So there is no ACoS over all channels here.</span></div>
      <Table label="Money by channel" density="roomy" stackOnPhone columns={['Channel', 'Limit', 'Spent', 'Ends at', 'Left a day', 'At the limit']} widths={['27%', '12%', '19%', '12%', '11%', '19%']} align={[undefined, 'right', undefined, 'right', 'right', 'left']} rows={[
        ...channels.map(row),
        ...(ebay.length && two.data ? [
          ...(pool.n ? [{ id: 'pool', cells: [name('EBAY', 'eBay keyword campaigns', `${many(pool.n, 'campaign')}, ${pool.day} a day together`), none('A day budget each'), pool.spent, '', '', 'eBay stops at the day budget'] }] : []),
          ...(rate.n ? [{ id: 'rate', cells: [name('EBAY', 'eBay General campaigns', `${many(rate.n, 'campaign')} with a rate`), none('No budget'), <span key="s">{rate.spent} <span className="ads-sub">only on a sale</span></span>, '', none('No limit'), 'Lower the rate on Rates and bids'] }] : []),
        ] : ebay.length && two.error ? [{ id: 'two', tone: 'muted' as const, cells: [<span key="e">The two kinds of eBay campaigns could not be read. <Button size="sm" variant="link" onClick={() => void two.again()}>Try again</Button></span>, '', '', '', '', ''] }] : []),
        ...(channels.length > 1 ? [{ id: 'sum', tone: 'total' as const, cells: ['Together', words(lines, (l) => l.cap), words(lines, (l) => l.row.spendCents), words(lines, (l) => l.look.endsCents), words(lines, (l) => l.look.leftPerDayCents), ''] }] : []),
        ...looks.map((p) => ({ id: p.id, cells: [name(p.channel, p.name, 'Only read'), none('Its own'), <span key="s">{sideBySide((p.numbers.cost ?? []).map((c) => euro0(c.spendCents, c.currency)))} <span className="ads-sub">in 30 days</span></span>, '', '', `${p.name} stops at its day budget`] })),
      ]} /></div>
  )
}
