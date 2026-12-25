'use client'

/** Sales of each channel in each market. A pair without a sale is a dash. */
import { SummaryTable } from '@/design-system/components'
import type { SalesAnswer } from '../_lib/answers'
import { marketColumns } from '../_lib/marketColumns'
import { euros0, px } from '../_lib/words'
import { ChannelName } from '../_parts/parts'
import f from '../_parts/insights.module.css'

export function ChannelsAndMarkets({ rows, narrow }: { rows: SalesAnswer['channels']; narrow: boolean }) {
  if (!rows.length) return <p className={f.quiet}>No sale in these days.</p>
  const sum = (test: (r: (typeof rows)[number]) => boolean) => rows.filter(test).reduce((n, r) => n + r.sales, 0)
  const order = (of: (r: (typeof rows)[number]) => string) => [...new Set(rows.map(of))].map((key) => ({ key, sales: sum((r) => of(r) === key) })).sort((a, b) => b.sales - a.sales).map((x) => x.key)
  const channels = order((r) => r.channel)
  const { cols, all } = marketColumns(rows, narrow)
  const n = (cents: number) => <span className={f.num}>{cents === 0 ? '—' : euros0(cents)}</span>
  return (
    <SummaryTable label="Sales by channel and market" columns={['Channel', ...cols.map((c) => c.head), cols.length ? 'All' : 'All markets']} align={['left', ...cols.map(() => 'right' as const), 'right']} widths={[undefined, ...cols.map((c) => px(c.wide)), px(cols.length ? all : Math.max(all, 96))]}
      rows={[
        ...channels.map((c) => ({ id: c, cells: [<ChannelName key="c" channel={c} name={rows.find((r) => r.channel === c)!.channelName} />, ...cols.map((m) => n(sum((r) => r.channel === c && m.of(r)))), <b key="t">{n(sum((r) => r.channel === c))}</b>] })),
        { id: 'all', tone: 'total' as const, cells: ['All', ...cols.map((m) => n(sum(m.of))), n(sum(() => true))] },
      ]} />
  )
}
