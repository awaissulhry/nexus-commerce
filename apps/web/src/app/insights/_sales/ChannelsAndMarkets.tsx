'use client'

/** Sales of each channel in each market. A pair without a sale is a dash. */
import { SummaryTable } from '@/design-system/components'
import type { SalesAnswer } from '../_lib/answers'
import { euros0, px, roomFor } from '../_lib/words'
import { ChannelName } from '../_parts/parts'
import f from '../_parts/insights.module.css'

const MOST = 5
/** Beside the names, in the box: on a desk and on a phone. */
const ROOM = 384, ROOM_PHONE = 200

export function ChannelsAndMarkets({ rows, narrow }: { rows: SalesAnswer['channels']; narrow: boolean }) {
  if (!rows.length) return <p className={f.quiet}>No sale in these days.</p>
  const sum = (test: (r: (typeof rows)[number]) => boolean) => rows.filter(test).reduce((n, r) => n + r.sales, 0)
  const order = (of: (r: (typeof rows)[number]) => string) => [...new Set(rows.map(of))].map((key) => ({ key, sales: sum((r) => of(r) === key) })).sort((a, b) => b.sales - a.sales).map((x) => x.key)
  const markets = order((r) => r.market), channels = order((r) => r.channel)
  // As many markets as have room beside each other, each as wide as its own sum; the rest stands together under "Others". No sum is cut.
  type Of = (r: (typeof rows)[number]) => boolean
  const wide = (of: Of) => roomFor([euros0(sum(of))], narrow ? 50 : 64, 12)
  const columnsOf = (many: number): { head: string; of: Of }[] => {
    const shown = markets.slice(0, many)
    return [...shown.map((m) => ({ head: m, of: ((r) => r.market === m) as Of })), ...(many < markets.length ? [{ head: 'Others', of: ((r) => !shown.includes(r.market)) as Of }] : [])]
  }
  const all = wide(() => true)
  let cols = columnsOf(markets.length > MOST ? MOST - 1 : markets.length)
  for (let many = cols.length - 1; many > 0 && cols.reduce((n, c) => n + wide(c.of), all) > (narrow ? ROOM_PHONE : ROOM); many--) cols = columnsOf(many)
  // A country whose name would break in two stands with its two letters, and then all of them do.
  const nameOf = (m: string) => rows.find((r) => r.market === m)?.marketName ?? m
  const letters = narrow || cols.some((c) => c.head !== 'UK' && nameOf(c.head).length * 7.2 + 12 > wide(c.of))
  const head = (m: string) => (letters || m === 'UK' ? m : nameOf(m))
  const n = (cents: number) => <span className={f.num}>{cents === 0 ? '—' : euros0(cents)}</span>
  return (
    <SummaryTable label="Sales by channel and market" columns={['Channel', ...cols.map((c) => head(c.head)), 'All']} align={['left', ...cols.map(() => 'right' as const), 'right']} widths={[undefined, ...cols.map((c) => px(wide(c.of))), px(all)]}
      rows={[
        ...channels.map((c) => ({ id: c, cells: [<ChannelName key="c" channel={c} name={rows.find((r) => r.channel === c)!.channelName} />, ...cols.map((m) => n(sum((r) => r.channel === c && m.of(r)))), <b key="t">{n(sum((r) => r.channel === c))}</b>] })),
        { id: 'all', tone: 'total' as const, cells: ['All', ...cols.map((m) => n(sum(m.of))), n(sum(() => true))] },
      ]} />
  )
}
