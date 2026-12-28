'use client'

/** Insights › Amazon reports: which reports of Amazon Nexus has, how fresh each one is, and its last pulls. New build of 25 December 2026; a failed read is told (before, the list was empty). */
import { useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Banner, EmptyState, Modal } from '@/design-system/components'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { marketName } from '../../settings/terminology/wordsModel'
import { query, send, useRead } from '../../channels/_lib/api'
import { agoWords, count, momentWords } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { oftenWords, pullState, reportName, type Feed, type Pull } from '../_lib/health'
import f from '../_parts/insights.module.css'
import c from '../_parts/reports.module.css'

const ago = (iso: string | null) => (iso ? agoWords(new Date(iso), new Date()) : '—'), whole = (iso: string | null) => (iso ? momentWords(new Date(iso), new Date()) : undefined)
const State = ({ status }: { status: string }) => { const s = pullState(status); return <Pill size="sm" dot tone={s.tone}>{s.label}</Pill> }
const FEEDS: PlainColumn<Feed>[] = [
  { id: 'name', head: 'Report', grow: 1.6, min: 210, phone: 'title', by: (r) => reportName(r.label), draw: (r) => <span className={c.two}><b>{reportName(r.label)}</b>{reportName(r.label) !== r.label && <small>{r.label}</small>}</span> },
  { id: 'state', head: 'State', width: 130, phone: 'aside', by: (r) => pullState(r.status).label, draw: (r) => <State status={r.status} /> },
  { id: 'fresh', head: 'Data up to', width: 140, by: (r) => r.freshAsOf, draw: (r) => <span title={whole(r.freshAsOf)}>{ago(r.freshAsOf)}</span> },
  { id: 'came', head: 'Last came', width: 140, by: (r) => r.lastPulledAt, draw: (r) => <span title={whole(r.lastPulledAt)}>{ago(r.lastPulledAt)}</span> },
  { id: 'rows', head: 'Lines', width: 100, number: true, by: (r) => r.rowCount, draw: (r) => (r.rowCount === null ? '—' : count(r.rowCount)) },
  { id: 'how', head: 'How often', grow: 1, min: 150, by: (r) => oftenWords(r.cadence), draw: (r) => oftenWords(r.cadence) },
]
const PULLS: PlainColumn<Pull>[] = [
  { id: 'when', head: 'When', width: 150, first: 'desc', by: (r) => r.completedAt ?? r.requestedAt, phone: 'title', draw: (r) => <span title={whole(r.completedAt ?? r.requestedAt)}>{ago(r.completedAt ?? r.requestedAt)}</span> },
  { id: 'state', head: 'State', width: 130, phone: 'aside', draw: (r) => <State status={r.status} /> },
  { id: 'market', head: 'Market', width: 150, draw: (r) => (r.marketplace ? marketName(r.marketplace) : 'The whole account') },
  { id: 'rows', head: 'Lines', width: 90, number: true, draw: (r) => (r.rowCount === null ? '—' : count(r.rowCount)) },
  { id: 'by', head: 'Asked by', width: 130, draw: (r) => (r.triggeredBy === 'cron' ? 'Its plan' : r.triggeredBy ?? '—') },
  { id: 'why', head: 'What it said', grow: 1, min: 160, draw: (r) => (r.errorMessage ? <span className={c.bad} title={r.errorMessage}>{r.errorMessage}</span> : '—') },
]

export function AmazonReports() {
  const read = useRead<{ reports: Feed[] }>('/amazon/reports', 60_000), { done, failed } = useUndo(false), [open, setOpen] = useState<Feed | null>(null), [busy, setBusy] = useState(false)
  const rows = read.data?.reports ?? null, here = useMemo(() => rows?.filter((r) => r.status === 'DONE').length ?? 0, [rows])
  const look = async () => { setBusy(true); const { error } = await send('POST', '/amazon/reports/backfill', {}); setBusy(false); void read.reload(); if (error) failed(error); else done('Nexus looked again at when each report came.') }
  return (
    <div className={f.page}>
      <div className={c.head}><h2>Amazon reports</h2><p>Which reports of Amazon Nexus has, and how fresh each one is. The reports about money come when Amazon makes them.</p>
        <Button size="sm" heldReason={busy ? 'It looks now…' : null} onClick={() => void look()}><RefreshCw size={13} aria-hidden /> Look again</Button></div>
      {read.error && rows && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error} You see what was read before.</Banner>}
      <PlainList label="Amazon reports" noun={['report', 'reports']} rows={read.error && !rows ? [] : rows} rowId={(r) => r.reportType} columns={FEEDS} onOpen={setOpen} opens="see its last pulls" tools={rows ? <span className={f.quiet}>{here} of {rows.length} came at least once</span> : undefined}
        empty={read.error ? <EmptyState title="The reports could not be read" description={read.error} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>} /> : <EmptyState title="No report yet" />} />
      <Pulls feed={open} onClose={() => setOpen(null)} />
    </div>
  )
}
function Pulls({ feed, onClose }: { feed: Feed | null; onClose: () => void }) {
  const read = useRead<{ runs: Pull[] }>(feed ? query('/amazon/reports/runs', { reportType: feed.reportType, limit: 10 }) : null)
  return (
    <Modal open={feed !== null} onClose={onClose} size="xl" title={feed ? reportName(feed.label) : ''} subtitle={feed ? <><span className={c.mono}>{feed.reportType}</span>{feed.source === 'REPORTS_API' ? ' · a report that Amazon makes' : ' · read directly from Amazon'}</> : undefined} footer={<Button onClick={onClose}>Close</Button>}>
      {read.error ? <Banner tone="danger" title="The pulls could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner>
        : !read.data ? <Skeleton height={160} /> : <PlainList label="The last pulls" noun={['pull', 'pulls']} rows={read.data.runs} rowId={(r) => r.id} columns={PULLS} oneLine empty={<EmptyState title="It never came yet" description="It comes with the next look at Amazon." />} />}
    </Modal>
  )
}
