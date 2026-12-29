'use client'

/** The log of one account: its last calls, changes and messages, and what happened to the connection itself (who, when). */
import { Banner, Timeline } from '@/design-system/components'
import { ChangeValue } from '@/design-system/grid'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { query, useRead } from '../_lib/api'
import { channelsHref } from '../_lib/channelsRoutes'
import type { ActivityPage, ConnectionLogRow, DeskAccount } from '../_lib/types'
import { changeLine, momentWords } from '../_lib/words'
import { toneOf } from '../_parts/stateTone'
import p from '../_problems/problems.module.css'
import s from './connection.module.css'

const TONE = { good: 'success', bad: 'danger', plain: 'neutral' } as const
export function LogPart({ account }: { account: DeskAccount }) {
  const rows = useRead<ActivityPage>(query('/channel-desk/activity', { account: account.id, hours: 24 * 7, pageSize: 25 }), 30_000)
  const log = useRead<{ rows: ConnectionLogRow[] }>(`/channel-desk/accounts/${account.id}/log`, 60_000)
  const now = new Date()
  return (
    <div className={s.grid}>
      <section className={`${s.card} ${s.wide}`} aria-label="Last calls, changes and messages">
        <header><h3>Last calls, changes and messages</h3><Link className={s.more} href={query(channelsHref('activity'), { account: account.id })}>All in Activity</Link></header>
        {rows.error && <Banner tone="danger" title="This could not be read" action={<Button size="sm" onClick={() => void rows.reload()}>Try again</Button>}>{rows.error}</Banner>}
        {rows.loading && !rows.error && <Skeleton height={300} />}
        {rows.data?.rows.length === 0 && <p className={s.quiet}>Nothing in the last 7 days.</p>}
        {rows.data?.rows.map((r) => (
          <div key={`${r.kind}${r.id}`} className={p.logRow}>
            <span className={p.muted}>{momentWords(new Date(r.at), now)}</span>
            <span className={p.rowName}><b>{r.title}</b><span className={p.muted}>{r.detail}</span></span>
            {r.what.change ? <ChangeValue changes={[changeLine({ label: r.what.change.kind === 'price' ? 'Price' : 'Stock', from: r.what.change.from, to: r.what.change.to, currency: r.what.change.currency })]} /> : <span className={p.quiet} title={r.what.words ?? undefined}>{r.what.words}</span>}
            <Pill tone={toneOf(r)} dot size="sm">{r.word}</Pill>
          </div>
        ))}
      </section>
      <section className={s.card} aria-label="The connection">
        <header><h3>The connection</h3></header>
        {log.error && <p className={s.quiet}>{log.error}</p>}
        {log.loading && !log.error && <Skeleton height={220} />}
        {log.data?.rows.length === 0 && <p className={s.quiet}>Nothing is written down yet. The next check of the sign-in is the first line.</p>}
        {!!log.data?.rows.length && <Timeline label="What happened to the connection" steps={log.data.rows.map((r) => ({ key: r.id, label: r.words, tone: TONE[r.tone], when: momentWords(new Date(r.at), now), detail: [`by ${r.who.name === 'You' ? 'you' : r.who.name}`, r.detail].filter(Boolean).join(' · ') }))} />}
      </section>
    </div>
  )
}
