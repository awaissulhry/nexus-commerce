'use client'

/**
 * Listings › Publish history, "Is publishing on?": the switches, what stopped after many errors, and how the last 30 days went. New build of
 * 25 December 2026; every number and table of the block before is here (24 hours and 7 days stand beside each other now).
 */
import { useMemo } from 'react'
import { accountDisplayName } from '@/design-system/lib'
import { Banner, EmptyState, SummaryTable } from '@/design-system/components'
import { DayBars } from '@/design-system/charts/day-bars'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { agoWords, count, momentWords } from '../../channels/_lib/words'
import { listingsSkuHref } from '../_readiness/readinessScope'
import { channelState, channelWord, endRows, modeWord, outcomeOf, placeWord, sentWords, switchWords, type EndRow, type Gate } from './gateModel'
import g from './gate.module.css'

type Failure = Gate['recentFailures'][number] & { id: string }
type Again = Gate['repeatAttempts'][number] & { id: string }
const sku = (text: string | null) => (text ? <Link className={g.sku} href={listingsSkuHref(null, text)} title={`Find ${text} in Listings`}>{text}</Link> : '—')
const Outcome = ({ outcome }: { outcome: string }) => { const o = outcomeOf(outcome); return <Pill size="sm" dot tone={o.tone}>{o.label}</Pill> }
const ENDS: PlainColumn<EndRow>[] = [
  { id: 'outcome', head: 'How it ended', grow: 1.3, min: 190, phone: 'title', by: (r) => outcomeOf(r.outcome).label, draw: (r) => <Outcome outcome={r.outcome} /> },
  { id: 'channel', head: 'Channel', width: 130, by: (r) => channelWord(r.channel), draw: (r) => channelWord(r.channel) },
  { id: 'mode', head: 'How', width: 120, by: (r) => modeWord(r.mode), draw: (r) => modeWord(r.mode) },
  { id: 'day', head: 'Last 24 hours', width: 160, number: true, by: (r) => r.day?.attempts ?? 0, draw: (r) => sentWords(r.day) },
  { id: 'week', head: 'Last 7 days', width: 160, number: true, by: (r) => r.week?.attempts ?? 0, draw: (r) => sentWords(r.week) },
]
const FAILURES: PlainColumn<Failure>[] = [
  { id: 'when', head: 'When', width: 130, first: 'desc', by: (r) => r.at, draw: (r) => <span title={momentWords(new Date(r.at), new Date())}>{agoWords(new Date(r.at), new Date())}</span> },
  { id: 'sku', head: 'SKU', grow: 0.9, min: 150, phone: 'title', by: (r) => r.sku, draw: (r) => sku(r.sku) },
  { id: 'where', head: 'Where', width: 170, by: (r) => placeWord(r.channel, r.marketplace), draw: (r) => <>{placeWord(r.channel, r.marketplace)}{r.mode !== 'live' && <span className={g.quiet}> · {modeWord(r.mode)}</span>}</> },
  { id: 'how', head: 'How it ended', width: 200, phone: 'aside', by: (r) => outcomeOf(r.outcome).label, draw: (r) => <Outcome outcome={r.outcome} /> },
  { id: 'why', head: 'What the channel said', grow: 1.6, min: 200, draw: (r) => (r.error_excerpt ? <span title={r.error_excerpt}>{r.error_excerpt}</span> : <span className={g.quiet}>Nothing</span>) },
]
const AGAIN: PlainColumn<Again>[] = [
  { id: 'sku', head: 'SKU', grow: 1, min: 170, phone: 'title', by: (r) => r.sku, draw: (r) => sku(r.sku) },
  { id: 'where', head: 'Where', width: 180, by: (r) => placeWord(r.channel, r.marketplace), draw: (r) => placeWord(r.channel, r.marketplace) },
  { id: 'all', head: 'Sent', width: 90, number: true, first: 'desc', by: (r) => r.attempts, draw: (r) => count(r.attempts) },
  { id: 'ok', head: 'Arrived', width: 90, number: true, by: (r) => r.succeeded, draw: (r) => count(r.succeeded) },
  { id: 'no', head: 'Not', width: 90, number: true, by: (r) => r.unhappy, draw: (r) => count(r.unhappy) },
]

export function GateHealth() {
  // Every 30 seconds, and at once when a listing changed.
  const { data, error, lastFetchedAt, refetch } = usePolledList<Gate>({ url: '/api/listings/publish-status', intervalMs: 30_000, invalidationTypes: ['listing.updated', 'listing.created', 'wizard.submitted', 'bulk-job.completed'] })
  const gate = data as Gate | undefined
  const ends = useMemo(() => (gate ? endRows(gate.last24h, gate.last7d) : null), [gate]), failures = useMemo(() => gate?.recentFailures.map((r, i) => ({ ...r, id: `${r.at}:${i}` })) ?? null, [gate]), again = useMemo(() => gate?.repeatAttempts.map((r, i) => ({ ...r, id: String(i) })) ?? null, [gate])
  if (!gate) return error ? <EmptyState title="This could not be read" description={error} action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>} /> : <div className={g.stack}><Skeleton height={90} /><Skeleton height={180} /></div>
  const switches = [{ name: 'Amazon', ...switchWords(gate.env.AMAZON_PUBLISH_ENABLED, gate.env.AMAZON_PUBLISH_MODE) }, { name: 'eBay', ...switchWords(gate.env.EBAY_PUBLISH_ENABLED, gate.env.EBAY_PUBLISH_MODE) }]
  return (
    <div className={g.stack}>
      <div className={g.top}><span className={g.quiet}>The switches are set on the server. To change one, ask the person who runs Nexus.</span><LiveNote updatedAt={lastFetchedAt ? new Date(lastFetchedAt).getTime() : null} live={false} pollSeconds={30} failed={!!error} reading={false} onRefresh={() => void refetch()} /></div>
      <div className={g.cards}>{switches.map((one) => <section key={one.name} className={g.card} aria-label={one.name}><header><b>{one.name}</b><Pill size="sm" dot tone={one.tone}>{one.label}</Pill></header><p>{one.words}</p></section>)}
        {gate.rollup30d.map((r) => { const state = channelState(r), days = gate.dailyTrend?.[r.channel] ?? []; return (
          <section key={r.channel} className={g.card} aria-label={`${channelWord(r.channel)}, last 30 days`}>
            <header><b>{channelWord(r.channel)}, 30 days</b><Pill size="sm" dot tone={state.tone}>{state.words}</Pill></header>
            {days.length > 1 && <DayBars label={`${channelWord(r.channel)}: sent for each day`} height={44} start={days[0].day.slice(5)} end="Today" keys={[{ id: 'success', label: 'Arrived', tone: 'good' }, { id: 'failed', label: 'Not', tone: 'bad' }]} days={days.map((d) => ({ id: d.day, value: d.success + d.failed, parts: { success: d.success, failed: d.failed }, label: `${d.day}: ${d.success} arrived, ${d.failed} not${d.gated ? `, ${d.gated} not sent` : ''}` }))} />}
            <dl>{[['Sent', r.attempts], ['Arrived', r.succeeded], ['Refused', r.failed], ['No answer', r.timed_out], ['Too many at once', r.rate_limited], ['Stopped', r.circuit_open], ['Not sent', r.gated]].map(([label, n]) => <div key={label}><dt>{label}</dt><dd>{count(Number(n))}</dd></div>)}</dl>
          </section>
        ) })}</div>
      {gate.rollup30d.length === 0 && <p className={g.quiet}>Nothing was published in the last 30 days.</p>}
      {gate.trippedCircuits.length > 0 && <Banner tone="danger" title="Stopped for the moment: 3 errors or more in 5 minutes">
        <SummaryTable label="What is stopped" stackOnPhone columns={['Where', 'Account', 'Errors', 'The last one']} align={['left', 'left', 'right', 'left']} rows={gate.trippedCircuits.map((r, i) => ({ id: String(i), cells: [placeWord(r.channel, r.marketplace), accountDisplayName({ channel: r.channel, label: r.sellerName ?? '' }), count(r.recent_failures), agoWords(new Date(r.last_failure), new Date())] }))} />
      </Banner>}
      <h3>What went out</h3>
      <PlainList label="What went out" noun={['way', 'ways']} rows={ends} rowId={(r) => r.id} columns={ENDS} oneLine empty={<EmptyState title="Nothing went out in the last 7 days" />} />
      <h3>What did not arrive <small className={g.quiet}>the last 20 of 7 days</small></h3>
      <PlainList label="What did not arrive" noun={['error', 'errors']} rows={failures} rowId={(r) => r.id} columns={FAILURES} oneLine empty={<EmptyState title="Everything arrived" description="Or nothing was sent for real in the last 7 days." />} />
      <h3>Sent more than once <small className={g.quiet}>the top 10 of 7 days</small></h3>
      <PlainList label="Sent more than once" noun={['SKU', 'SKUs']} rows={again} rowId={(r) => r.id} columns={AGAIN} oneLine empty={<EmptyState title="No SKU was sent twice" />} />
      {gate.skuCoverage.length > 0 && <><h3>How many SKUs <small className={g.quiet}>last 30 days</small></h3>
        <SummaryTable label="How many SKUs" stackOnPhone columns={['Channel', 'How', 'SKUs', 'First', 'Last']} align={['left', 'left', 'right', 'left', 'left']} rows={gate.skuCoverage.map((r, i) => ({ id: String(i), cells: [channelWord(r.channel), modeWord(r.mode), count(r.distinct_skus), agoWords(new Date(r.first_seen), new Date()), agoWords(new Date(r.last_seen), new Date())] }))} /></>}
    </div>
  )
}
