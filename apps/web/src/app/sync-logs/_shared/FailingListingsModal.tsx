'use client'

/**
 * The listings of one cell of the health grid that need attention: what is wrong with each, a link to its product, and
 * "Send again" for the ones on the screen or the ones ticked.
 *
 * Send again asks once: the server says first what goes (`dryRun`), the window shows it, one press sends, and the answer
 * is shown row by row. The rules of what may go live on the server (services/sync-logs/listing-send-again.service.ts).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Send } from 'lucide-react'
import { Button, Checkbox, FilterChip, Pill, Skeleton, Tag, type Tone } from '@/design-system/primitives'
import { Banner, EmptyState, KeyValue, Modal } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import { getBackendUrl } from '@/lib/backend-url'
import { askTitle, chosenIds, FIRST_PAGE, LAST_PAGE, leftOut, placeWord, plural, resultTitle, resultWords, sendButton, shownWords, type SendAgainAnswer } from './sendAgainModel'
import css from './failingListings.module.css'

type Bucket = 'red' | 'amber' | 'gray' | 'dlq'

interface FailingRow {
  channelListingId: string
  listingStatus: string
  syncStatus: string | null
  syncRetryCount: number | null
  isDlq: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
  externalListingId: string | null
  titleOverride: string | null
  productId: string
  productSku: string
  productName: string | null
  parentProductId: string | null
}

interface Props {
  open: boolean
  onClose: () => void
  channel: string
  marketplace: string
  /** The chips that are on when the window opens. Default: failed. */
  initialBuckets?: Bucket[]
}

const DEFAULT_BUCKETS: Bucket[] = ['red']
const CHIPS: Array<{ bucket: Bucket; label: string }> = [
  { bucket: 'red', label: 'Failed or ended' },
  { bucket: 'amber', label: 'Draft or waiting' },
  { bucket: 'gray', label: 'Inactive' },
  { bucket: 'dlq', label: 'Given up' },
]

type Step = { at: 'list' } | { at: 'ask'; ids: string[]; plan: SendAgainAnswer } | { at: 'done'; answer: SendAgainAnswer }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${getBackendUrl()}/api/sync-logs/${path}`, body === undefined
    ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = await response.json().catch(() => null) as (T & { error?: string }) | null
  if (!response.ok || !answer) throw new Error(answer?.error ?? `The server answered ${response.status}.`)
  return answer
}

export default function FailingListingsModal({ open, onClose, channel, marketplace, initialBuckets = DEFAULT_BUCKETS }: Props) {
  const [buckets, setBuckets] = useState<Bucket[]>(initialBuckets)
  const [limit, setLimit] = useState(FIRST_PAGE)
  const [rows, setRows] = useState<FailingRow[] | null>(null)
  const [count, setCount] = useState<number | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [step, setStep] = useState<Step>({ at: 'list' })
  const [busy, setBusy] = useState(false)
  const latest = useRef(0)

  const read = useCallback(async () => {
    const turn = ++latest.current
    if (buckets.length === 0) { setRows([]); setCount(0); setError(null); return }
    setReading(true)
    try {
      const query = new URLSearchParams({ channel, marketplace, buckets: buckets.join(','), limit: String(limit) })
      const answer = await call<{ rows: FailingRow[]; count?: number }>(`failing-listings?${query}`)
      if (turn !== latest.current) return
      setRows(answer.rows); setCount(answer.count ?? null); setError(null)
    } catch (e) {
      if (turn === latest.current) setError(e instanceof Error ? e.message : 'The listings could not be read.')
    } finally {
      if (turn === latest.current) setReading(false)
    }
  }, [channel, marketplace, buckets, limit])
  useEffect(() => { if (open) void read() }, [open, read])

  const shown = useMemo(() => (rows ?? []).map((row) => row.channelListingId), [rows])
  const chosen = chosenIds(shown, ticked)
  const tickedShown = shown.filter((id) => ticked.has(id)).length

  const toggle = (id: string) => setTicked((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next })
  const toggleAll = () => setTicked(tickedShown === shown.length ? new Set() : new Set(shown))
  const toggleBucket = (bucket: Bucket) => setBuckets((now) => now.includes(bucket) ? now.filter((b) => b !== bucket) : [...now, bucket])

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(null)
    try { await work() } catch (e) { setError(e instanceof Error ? e.message : 'It did not work.') } finally { setBusy(false) }
  }
  const ask = () => run(async () => {
    const plan = await call<SendAgainAnswer>('failing-listings/retry', { channelListingIds: chosen, dryRun: true })
    setStep({ at: 'ask', ids: chosen, plan })
  })
  const send = (ids: string[]) => run(async () => {
    const answer = await call<SendAgainAnswer>('failing-listings/retry', { channelListingIds: ids })
    setStep({ at: 'done', answer }); setTicked(new Set())
    void read()
  })
  const back = () => { setError(null); setStep({ at: 'list' }) }

  const place = placeWord(channel, marketplace)
  const problem = error && <Banner tone="danger" title="That did not work">{error}</Banner>

  if (step.at === 'ask') {
    const { totals } = step.plan
    const out = leftOut(step.plan)
    return (
      <Modal
        key="ask" open={open} onClose={back} size="md" sheet initialFocus="dialog" title={askTitle(step.plan)}
        subtitle={totals.listings > 0 ? `Buyers on ${place} see the stock and the prices in a few minutes.` : undefined}
        footer={<>
          <Button onClick={back}>{totals.listings > 0 ? 'Cancel' : 'Back to the list'}</Button>
          {totals.listings > 0 && <Button variant="primary" onClick={() => void send(step.ids)} disabled={busy} aria-busy={busy}><Send size={14} aria-hidden />{busy ? 'Sending' : sendButton(totals.listings)}</Button>}
        </>}
      >
        <div className={css.stack}>
          {problem}
          {totals.listings > 0 && <>
            <KeyValue columns={3} items={[
              { label: 'Stock', value: totals.stock ? plural(totals.stock, 'number') : 'None' },
              { label: 'Prices', value: totals.prices ? plural(totals.prices, 'price') : 'None' },
              { label: 'Goes to', value: place },
            ]} />
            <p>Nexus reads each stock number again before it sends. No old number goes out.</p>
            <p className={css.note}>Names, texts and photos do not go from here. Publish in the product sends them.</p>
          </>}
          {out.length > 0 && (
            <Banner tone="info" title={`${plural(totals.nothing, 'listing')} left out`}>
              {out.map((group) => <div key={group.reason}><b>{group.skus.slice(0, 3).join(', ')}{group.skus.length > 3 ? ` and ${group.skus.length - 3} more` : ''}:</b> {group.reason}</div>)}
            </Banner>
          )}
        </div>
      </Modal>
    )
  }

  if (step.at === 'done') {
    return (
      <Modal
        key="done" open={open} onClose={onClose} size="lg" sheet initialFocus="dialog" title={resultTitle(step.answer)}
        subtitle="What waits goes out by itself. If the channel refuses it, the listing comes back here with the reason."
        footer={<><Button onClick={back}>Back to the list</Button><Button variant="primary" onClick={onClose}>Close</Button></>}
      >
        <ul className={css.list}>
          {step.answer.lines.map((line) => {
            const words = resultWords(line)
            return (
              <li key={line.channelListingId} className={css.result}>
                <Tag tone={words.tone}>{words.tag}</Tag>
                <div className={css.rowText}><span className={css.title}><span className={css.name}>{line.name ?? line.sku}</span> <span className={css.meta}>{line.sku}</span></span><span className={css.meta}>{words.text}</span></div>
              </li>
            )
          })}
        </ul>
      </Modal>
    )
  }

  return (
    <Modal
      key="list" open={open} onClose={onClose} size="xl" sheet busy={reading} title={`${place}: listings that need you`}
      subtitle={rows === null ? 'Reading' : shownWords(rows.length, count)}
      subheader={<div className={css.chips} role="group" aria-label="Which listings">
        {CHIPS.map(({ bucket, label }) => <FilterChip key={bucket} size="md" pressed={buckets.includes(bucket)} onClick={() => toggleBucket(bucket)}>{label}</FilterChip>)}
      </div>}
      footer={<>
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" onClick={() => void ask()} disabled={busy} aria-busy={busy} heldReason={shown.length === 0 ? 'There is no listing to send.' : null}>
          <Send size={14} aria-hidden />{sendButton(chosen.length)}
        </Button>
      </>}
    >
      {problem}
      {rows === null && !error && <div className={css.loading} aria-hidden>{[0, 1, 2, 3].map((n) => <Skeleton key={n} height={34} />)}</div>}
      {rows?.length === 0 && !error && (
        <EmptyState title={buckets.length === 0 ? 'Pick what to see' : 'No listing here'} description={buckets.length === 0 ? 'Press one of the buttons above.' : 'Nothing on this market has this state now.'} />
      )}
      {!!rows?.length && <>
        <div className={css.head}>
          <Checkbox checked={tickedShown > 0 && tickedShown === shown.length} ref={(box) => { if (box) box.indeterminate = tickedShown > 0 && tickedShown < shown.length }} onChange={toggleAll} label={tickedShown > 0 ? `${tickedShown} ticked` : 'Tick all shown'} />
        </div>
        <ul className={css.list}>
          {rows.map((row) => <Row key={row.channelListingId} row={row} channel={channel} marketplace={marketplace} ticked={ticked.has(row.channelListingId)} onToggle={() => toggle(row.channelListingId)} />)}
        </ul>
        {count !== null && count > rows.length && limit < LAST_PAGE && (
          <div className={css.more}><Button size="sm" onClick={() => setLimit(LAST_PAGE)} disabled={reading}>{count > LAST_PAGE ? `Show the newest ${LAST_PAGE}` : `Show all ${count}`}</Button></div>
        )}
      </>}
    </Modal>
  )
}

const STATUS: Record<string, { tone: Tone; label: string }> = {
  ERROR: { tone: 'danger', label: 'Failed' }, FAILED: { tone: 'danger', label: 'Failed' }, ENDED: { tone: 'neutral', label: 'Ended' },
  DRAFT: { tone: 'neutral', label: 'Draft' }, PENDING: { tone: 'warning', label: 'Waiting' }, IN_SYNC: { tone: 'warning', label: 'Waiting' }, IDLE: { tone: 'warning', label: 'Waiting' },
  INACTIVE: { tone: 'neutral', label: 'Inactive' }, ACTIVE: { tone: 'success', label: 'Active' },
}

function Row({ row, channel, marketplace, ticked, onToggle }: { row: FailingRow; channel: string; marketplace: string; ticked: boolean; onToggle: () => void }) {
  const name = row.titleOverride ?? row.productName ?? row.productSku
  const status = STATUS[row.listingStatus] ?? { tone: 'neutral' as const, label: row.listingStatus }
  const href = `/products/${row.parentProductId ?? row.productId}/edit?tab=${encodeURIComponent(channel)}&marketplace=${encodeURIComponent(marketplace)}&variant=${encodeURIComponent(row.productId)}`
  return (
    <li className={css.row}>
      <Checkbox checked={ticked} onChange={onToggle} aria-label={`Tick ${row.productSku}`} />
      <div className={css.rowText}>
        <span className={css.title}><span className={css.name}>{name}</span><Pill tone={status.tone}>{status.label}</Pill>{row.isDlq && <Pill tone="danger">Given up after {row.syncRetryCount} tries</Pill>}</span>
        <span className={css.meta}>
          {[row.productSku, row.externalListingId, row.lastSyncedAt ? `Last sent ${new Date(row.lastSyncedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Never sent'].filter(Boolean).join(' · ')}
        </span>
        {row.lastSyncError && <span className={css.error}>{row.lastSyncError}</span>}
      </div>
      <Button asChild size="sm"><Link href={href}><ExternalLink size={13} aria-hidden />Open</Link></Button>
    </li>
  )
}
