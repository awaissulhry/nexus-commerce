'use client'

/**
 * Replenishment › Insights › Slow movers (ISR v2 RE-8, lead ruling option a): the old SlowMoversCard's list and its two
 * actions, kept here until they move (the list to Stock › Analytics, markdowns to Pricing).
 *
 *   Read     GET …/slow-movers?bucket=…&limit=50 — Dormant (>180 d) · Slow (>90 d) · OK · All
 *   List     SKU (+ name) · ABC · Stock · Capital · Last move · Status · Suggest markdown / Flag write-off
 *   Actions  a confirm, then sendCommand with one Idempotency-Key per press (commandKeyFor); one press at a time per row;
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
import { readFailedWords } from '../_plan/planWords'
import s from '../_health/health.module.css'
import {
  BUCKET_WORDS, ROW_BUCKET_TONE, SLOW_BUCKETS, slowActionConfirm, slowActionRequest, slowActionToast, slowMoversFrom,
  slowMoversUrl, slowRowWords, slowSummaryWords,
  type SlowAction, type SlowBucket, type SlowMoverRow,
} from './slowMoversModel'

export const SLOW_MOVES_LATER = 'Moves later: the slow-movers list to Stock › Analytics, markdowns to Pricing. Kept here until they do.'
const ANALYTICS_HREF = '/fulfillment/stock/valuation'

function serverWords(body: unknown, status: number): string {
  const e = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  return typeof e === 'string' && e.trim() ? e.trim() : `Nexus answered ${status}.`
}

export interface SlowMoversSectionProps {
  enabled: boolean
  narrow: boolean
  /** Why the two actions are held (no "Run replenishment"), or null. */
  heldReason: string | null
}

export function SlowMoversSection({ enabled, narrow, heldReason }: SlowMoversSectionProps) {
  const { toast } = useToast()
  const [bucket, setBucket] = useState<SlowBucket>('DORMANT')
  const [acting, setActing] = useState<ReadonlySet<string>>(new Set())
  const [confirm, setConfirm] = useState<{ action: SlowAction; row: SlowMoverRow } | null>(null)
  const read = usePolledList<unknown>({ url: enabled ? slowMoversUrl(bucket) : null, intervalMs: 600_000 })
  const answer = slowMoversFrom(read.data)

  const act = useCallback(async (action: SlowAction, row: SlowMoverRow) => {
    if (heldReason || acting.has(row.id)) return
    setActing(prev => new Set(prev).add(row.id))
    const req = slowActionRequest(action, row.id)
    try {
      const res = await sendCommand(commandKeyFor(req.keyName), `${getBackendUrl()}${req.path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body), cache: 'no-store',
      })
      if (res.conflict) { toast(slowActionToast(action, row.sku, false, commandConflictMessage(res.conflict, 'send')), 'danger'); return }
      if (!res.response.ok) { toast(slowActionToast(action, row.sku, false, serverWords(res.body, res.response.status)), 'danger'); return }
      toast(slowActionToast(action, row.sku, true), 'success')
    } catch {
      toast(slowActionToast(action, row.sku, false, 'Nexus did not answer. Press again: the same request never runs twice.'), 'danger')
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
        return (
          <span className={s.row}>
            <Button size="sm" touch={narrow} heldReason={held} onClick={() => setConfirm({ action: 'markdown', row: r })}>Suggest markdown</Button>
            <Button size="sm" variant="ghost" touch={narrow} heldReason={held} onClick={() => setConfirm({ action: 'write-off', row: r })}>Flag write-off</Button>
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

  const words = confirm ? slowActionConfirm(confirm.action, confirm.row.sku) : null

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
          {SLOW_MOVES_LATER} <Link href={ANALYTICS_HREF}>Open Stock › Analytics</Link>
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
                variant={confirm.action === 'write-off' ? 'danger' : 'primary'}
                heldReason={heldReason}
                onClick={() => { const c = confirm; setConfirm(null); void act(c.action, c.row) }}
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
