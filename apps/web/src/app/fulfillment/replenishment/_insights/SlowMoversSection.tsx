'use client'

/**
 * Replenishment › Insights › Slow movers (ISR v2 RE-8, lead ruling option a): the old SlowMoversCard's list, its markdown
 * suggestion, and a link to the one place that writes off (Stock › Insights › Slow movers, D3 A).
 *
 *   Read     GET …/slow-movers?bucket=…&limit=50 — Dormant (>180 d) · Slow (>90 d) · OK · All
 *   List     SKU (+ name) · ABC · Stock · Capital · Last move · Status · Suggest markdown / Write off… (link)
 *   Markdown a confirm, then sendCommand with one Idempotency-Key per press (commandKeyFor); one press at a time per row;
 *            a toast with the answer or the server's words. Held without "Run replenishment".
 *   States   loading · "No slow movers in this bucket" · read failed + Try again
 */
import { useCallback, useState } from 'react'
import { Card, EmptyState, Modal, useToast } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Pill, SegmentedControl, Select, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { ReadError } from '../../_ui/ReadError'
import { stockHref } from '../../stock/_lib/stockRoutes'
import { readFailedWords } from '../_plan/planWords'
import s from '../_health/health.module.css'
import {
  BUCKET_WORDS, ROW_BUCKET_TONE, SLOW_BUCKETS, markdownConfirm, markdownRequest, markdownToast, slowMoversFrom,
  slowMoversUrl, slowRowWords, slowSummaryWords, writeOffHref,
  type SlowBucket, type SlowMoverRow,
} from './slowMoversModel'

const SLOW_NOTE = 'Suggest markdown sends a note: no price changes. Write off opens the product in Stock.'
const STOCK_SLOW_HREF = stockHref('insights', { view: 'slow-movers' })

function serverWords(body: unknown, status: number): string {
  const e = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  return typeof e === 'string' && e.trim() ? e.trim() : `Nexus answered ${status}.`
}

export interface SlowMoversSectionProps {
  enabled: boolean
  narrow: boolean
  /** Why the suggestion is held (no "Run replenishment"), or null. */
  heldReason: string | null
}

export function SlowMoversSection({ enabled, narrow, heldReason }: SlowMoversSectionProps) {
  const { toast } = useToast()
  const [bucket, setBucket] = useState<SlowBucket>('DORMANT')
  const [acting, setActing] = useState<ReadonlySet<string>>(new Set())
  const [confirm, setConfirm] = useState<SlowMoverRow | null>(null)
  const read = usePolledList<unknown>({ url: enabled ? slowMoversUrl(bucket) : null, intervalMs: 600_000 })
  const answer = slowMoversFrom(read.data)

  const act = useCallback(async (row: SlowMoverRow) => {
    if (heldReason || acting.has(row.id)) return
    setActing(prev => new Set(prev).add(row.id))
    const req = markdownRequest(row.id)
    try {
      const res = await sendCommand(commandKeyFor(req.keyName), `${getBackendUrl()}${req.path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body), cache: 'no-store',
      })
      if (res.conflict) { toast(markdownToast(row.sku, false, commandConflictMessage(res.conflict, 'send')), 'danger'); return }
      if (!res.response.ok) { toast(markdownToast(row.sku, false, serverWords(res.body, res.response.status)), 'danger'); return }
      toast(markdownToast(row.sku, true), 'success')
    } catch {
      toast(markdownToast(row.sku, false, 'Nexus did not answer. Press again: the same request never runs twice.'), 'danger')
    } finally {
      setActing(prev => { const next = new Set(prev); next.delete(row.id); return next })
    }
  }, [heldReason, acting, toast])

  const columns: Column<SlowMoverRow>[] = [
    {
      key: 'sku', label: 'SKU', render: r => (
        <span className={s.cellStack}>
          <Link href={`/products/${r.id}/edit`}>{r.sku}</Link>
          {r.name && <span className={s.cellSub}>{r.name}</span>}
        </span>
      ),
    },
    { key: 'abc', label: 'ABC', render: r => slowRowWords(r).abc },
    { key: 'stock', label: 'Stock', numeric: true, render: r => slowRowWords(r).stock },
    { key: 'capital', label: 'Capital', numeric: true, render: r => <strong>{slowRowWords(r).capital}</strong> },
    { key: 'last', label: 'Last move', numeric: true, render: r => slowRowWords(r).lastMove },
    { key: 'status', label: 'Status', render: r => <Pill tone={ROW_BUCKET_TONE[r.bucket]}>{slowRowWords(r).bucket}</Pill> },
    {
      key: 'act', label: '', render: r => {
        const held = acting.has(r.id) ? 'Sending…' : heldReason
        const writeOff = writeOffHref(r)
        return (
          <span className={s.row}>
            <Button size="sm" touch={narrow} heldReason={held} onClick={() => setConfirm(r)}>Suggest markdown</Button>
            {writeOff && <Button size="sm" variant="ghost" touch={narrow} asChild><Link href={writeOff} aria-label={`Write off ${r.sku} in Stock`}>Write off…</Link></Button>}
          </span>
        )
      },
    },
  ]

  const body = !answer && read.error
    ? <ReadError thing="the slow movers" error={readFailedWords(read.error)} shown={false} onRetry={() => read.refetch()} reading={read.loading} />
    : !answer
      ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the slow movers">{[0, 1, 2].map(i => <Skeleton key={i} height={24} />)}</div>
      : answer.rows.length === 0
        ? <EmptyState title="No slow movers in this bucket" description="Pick another bucket to see more." />
        : <DataGrid<SlowMoverRow> ariaLabel="Slow movers" size="sm" columns={columns} rows={answer.rows} rowKey={r => r.id} />

  const words = confirm ? markdownConfirm(confirm.sku) : null

  return (
    <Card
      padded
      header="Slow movers"
      description={answer ? slowSummaryWords(answer) : 'Stock that has not moved, by the capital tied up'}
      // Four words side by side are wider than a phone: there it is a select.
      headerAction={narrow ? (
        <Select touch aria-label="Bucket" value={bucket} onChange={e => setBucket(e.target.value as SlowBucket)}>
          {SLOW_BUCKETS.map(b => <option key={b} value={b}>{BUCKET_WORDS[b]}</option>)}
        </Select>
      ) : (
        <SegmentedControl
          ariaLabel="Bucket"
          size="sm"
          value={bucket}
          onChange={v => setBucket(v as SlowBucket)}
          options={SLOW_BUCKETS.map(b => ({ value: b, label: BUCKET_WORDS[b] }))}
        />
      )}
    >
      <div className={s.cardBody}>
        <p className={s.muted}>
          {SLOW_NOTE} <Link href={STOCK_SLOW_HREF}>Open Stock › Insights › Slow movers</Link>
        </p>
        {body}
      </div>
      {confirm && words && (
        <Modal
          open
          size="sm"
          onClose={() => setConfirm(null)}
          title={words.title}
          subtitle={words.text}
          footer={(
            <>
              <Button onClick={() => setConfirm(null)}>Cancel</Button>
              <Button
                variant="primary"
                heldReason={heldReason}
                onClick={() => { const c = confirm; setConfirm(null); void act(c) }}
              >
                {words.button}
              </Button>
            </>
          )}
        />
      )}
    </Card>
  )
}
