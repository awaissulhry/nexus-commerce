'use client'

/**
 * Needs attention, part 2 — the updates Nexus sends to a channel that did not arrive, grouped by cause: one incident that
 * repeated itself two hundred times is one line, with what to do, the rows it is about and "Send again".
 *
 * Two rules stay from the first version:
 *   - an empty list is the true answer and is said as such; no looser filter is reached for;
 *   - what this list cannot see is always written under it.
 *
 * "Send again" is the ONE question every page asks (`QueueRetryDialog`): the server counts what goes and what stays
 * behind (a newer value, too old, held) before anything is sent.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Send } from 'lucide-react'

import { Banner, Card, Disclosure, useToast } from '@/design-system/components'
import { Button, FilterChip, Pill, Skeleton } from '@/design-system/primitives'
import { formatDate } from '@/design-system/lib/format'
import { getBackendUrl } from '@/lib/backend-url'
import { QueueRetryDialog } from '@/app/_shared/queue-retry/QueueRetryDialog'

import { syncQueueSourceSchema } from '../presence/types'
import { channelLabel } from '../scopes'
import {
  causeWords, FILTER_WORDS, gateNote, groupByCause, jumpTargetOf, modeForChannel, sendableIds, summarise, updateWords,
  type PublishReadiness, type SyncCause, type SyncFilter, type SyncQueuePage, type SyncQueueRow,
} from './syncQueue'
import styles from './readiness.module.css'

export interface ErrorsSyncConsoleProps {
  productId: string
  /** `null` = every channel (the Shared product). */
  channel: string | null
  marketplace?: string
  accountId?: string
  listingId?: string
  /** Opens the row in the sheet; `rowId` null = the row is not known, the sheet opens. */
  onJumpToRow: (row: SyncQueueRow, rowId: string | null) => void
}

const FILTERS: Array<SyncFilter | 'all'> = ['dead', 'retrying', 'stuck', 'all']
/** The server's maximum for one page. The totals above the list are the server's own, over everything. */
const PAGE = 200
/** Rows drawn per cause; the number of the whole group is on its line. */
const ROWS_SHOWN = 25

const place = (r: SyncQueueRow) => `${channelLabel(r.targetChannel)}${r.marketplace && r.marketplace !== 'GLOBAL' ? ` · ${r.marketplace}` : ''}`

export function ErrorsSyncConsole({ productId, channel, marketplace, accountId, listingId, onJumpToRow }: ErrorsSyncConsoleProps) {
  const { toast } = useToast()
  const [filter, setFilter] = useState<SyncFilter | 'all'>('dead')
  const [nonce, setNonce] = useState(0)
  const [answer, setAnswer] = useState<{ key: string; page?: SyncQueuePage; error?: string } | null>(null)
  const [gate, setGate] = useState<{ read: boolean; mode: PublishReadiness | null }>({ read: false, mode: null })
  const [sending, setSending] = useState<SyncCause | null>(null)
  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const key = JSON.stringify([productId, channel, marketplace, accountId, listingId, filter, nonce])

  /* Whether sending is on at all, read from the server. If this read fails the list still works; it then says that it
     does not know, never that all is well. */
  useEffect(() => {
    const controller = new AbortController()
    fetch(`${getBackendUrl()}/api/listings/publish-readiness`, { cache: 'no-store', signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((mode) => setGate({ read: true, mode: (mode as PublishReadiness) ?? null }))
      .catch(() => { if (!controller.signal.aborted) setGate({ read: true, mode: null }) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ filter, limit: String(PAGE) })
    if (channel) params.set('channel', channel)
    if (marketplace) params.set('market', marketplace)
    if (accountId !== undefined) params.set('accountId', accountId)
    if (listingId !== undefined) params.set('listingId', listingId)
    fetch(`${getBackendUrl()}/api/products/${encodeURIComponent(productId)}/sync-queue?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!res.ok) throw new Error(body?.message || body?.error || `The server answered ${res.status}.`)
        if (body && Object.prototype.hasOwnProperty.call(body, 'sources')) body.sources = syncQueueSourceSchema.array().parse(body.sources)
        return body as SyncQueuePage
      })
      .then((page) => setAnswer({ key, page }))
      .catch((e: unknown) => { if (!controller.signal.aborted) setAnswer({ key, error: e instanceof Error ? e.message : String(e) }) })
    return () => controller.abort()
  }, [key, productId, channel, marketplace, accountId, listingId, filter])

  // The list on screen stays until the next one is here (a filter, "Send again"), and says that it is being read.
  const reading = answer?.key !== key
  const page = answer?.page ?? null
  const shownFilter = page?.scope.filter ?? filter
  const causes = useMemo(() => (page ? groupByCause(page.rows) : []), [page])
  const note = channel && gate.read ? gateNote(modeForChannel(gate.mode, channel), channelLabel(channel)) : null
  const off = !!channel && modeForChannel(gate.mode, channel) === 'gated'

  return (
    <Card header={channel ? `Updates to ${channelLabel(channel)}` : 'Updates to the channels'} headingLevel={3}
      description={page ? summarise(page.causes, page.causesTotal, shownFilter) : answer?.error ? 'Not known.' : 'Reading the updates…'}
      headerAction={<span className={styles.muted} role="status">{reading && page ? 'Reading…' : ''}</span>}>
      <div className={styles.stack} aria-busy={reading || undefined}>
        <div className={styles.filters} role="group" aria-label="Which updates">
          {FILTERS.map((id) => (
            <FilterChip key={id} size="md" pressed={id === filter} count={page ? page.counts[id].toLocaleString('en-GB') : undefined} onClick={() => setFilter(id)}>{FILTER_WORDS[id].label}</FilterChip>
          ))}
        </div>
        {note && <Banner tone="warning">{note}</Banner>}
        {answer?.error && !reading && <Banner tone="danger" title="The updates could not be read" action={<Button size="sm" onClick={reload}>Try again</Button>}>{answer.error}</Banner>}
        {!answer && <div className={styles.stack} role="status" aria-label="Reading the updates"><Skeleton height={16} width="70%" /><Skeleton height={16} width="85%" /></div>}
        {page && causes.length > 0 && (
          <ul className={styles.problems}>
            {causes.map((cause) => <Cause key={cause.cause} cause={cause} failing={shownFilter !== 'all'} held={off ? note : null} onSend={() => setSending(cause)} onJump={onJumpToRow} />)}
          </ul>
        )}
        {page && page.rows.length < page.causesTotal && (
          <p className={styles.muted}>These are the {page.rows.length.toLocaleString('en-GB')} newest of {page.causesTotal.toLocaleString('en-GB')}. Channels › Activity has them all.</p>
        )}
        {/* Always there, also when the list is empty: an empty list must not read as "all is well everywhere". */}
        {page?.scope.coverageNote && <p className={styles.muted}>{page.scope.coverageNote}{(page.sources ?? []).filter((s) => !s.queried).map((s) => ` ${s.sentence}`).join('')}</p>}
        {page && !page.sources && <p className={styles.muted}>Nexus did not say which lists it read. So this list can miss something.</p>}
      </div>
      {sending && <QueueRetryDialog request={{ ids: sendableIds(sending) }} scope={causeWords(sending).title} onClose={() => setSending(null)}
        onDone={(words) => { setSending(null); toast(words, 'success'); reload() }} />}
    </Card>
  )
}

function Cause({ cause, failing, held, onSend, onJump }: { cause: SyncCause; failing: boolean; held: string | null; onSend: () => void; onJump: ErrorsSyncConsoleProps['onJumpToRow'] }) {
  const first = cause.rows[0]
  const failed = cause.rows.some((r) => r.isDead || r.syncStatus === 'FAILED')
  const words = failed || failing ? causeWords(cause) : null
  const ids = sendableIds(cause)
  const count = cause.rows.length
  const kinds = [...new Set(cause.rows.map((r) => updateWords(r.syncType)))].join(', ')
  return (
    <li className={styles.problem}>
      <div className={styles.problemHead}>
        {words
          ? <Pill tone={words.tone}>{words.tone === 'danger' ? 'Needs you' : words.tone === 'warning' ? 'Send again' : 'Nothing to do'}</Pill>
          : <Pill tone={first.syncStatus === 'SUCCESS' ? 'success' : 'neutral'}>{first.syncStatus === 'SUCCESS' ? 'Arrived' : 'On its way'}</Pill>}
        <h4 className={styles.problemTitle}>{words?.title ?? (first.syncStatus === 'SUCCESS' ? 'These updates arrived' : 'These updates wait for their turn')}</h4>
        <span className={styles.muted}>{count.toLocaleString('en-GB')} {count === 1 ? 'update' : 'updates'} · {kinds} · since {formatDate(cause.since)}</span>
      </div>
      {words && <p className={styles.text}>{words.advice}</p>}
      {first.errorMessage && <p className={styles.message}>{first.errorMessage}</p>}
      {ids.length > 0 && <div className={styles.actions}>
        <Button size="sm" onClick={onSend} heldReason={held}><Send size={14} aria-hidden /> Send again…</Button>
      </div>}
      <Disclosure summary={count === 1 ? 'Show the product' : `Show the ${count.toLocaleString('en-GB')} updates`} open={count <= 3}>
        <ul className={styles.updates}>
          {cause.rows.slice(0, ROWS_SHOWN).map((r) => <Update key={r.id} row={r} said={first.errorMessage} onJump={onJump} />)}
        </ul>
        {count > ROWS_SHOWN && <p className={styles.muted}>and {(count - ROWS_SHOWN).toLocaleString('en-GB')} more with the same cause</p>}
      </Disclosure>
    </li>
  )
}

function Update({ row, said, onJump }: { row: SyncQueueRow; said: string | null; onJump: ErrorsSyncConsoleProps['onJumpToRow'] }) {
  const target = jumpTargetOf(row)
  return (
    <li className={styles.update}>
      <span className={styles.updateHead}>
        {row.productId
          ? <Button variant="link" size="sm" inline onClick={() => onJump(row, target)} title={target ? 'Open this row in the sheet' : 'Open the sheet: this update does not say its listing'}><span className={styles.sku}>{row.sku ?? 'Open the sheet'}</span></Button>
          : <span className={styles.sku}>{row.sku ?? 'No product'}</span>}
        <span className={styles.muted}>{updateWords(row.syncType)} · {place(row)} · {formatDate(row.createdAt)}{row.retryCount > 0 ? ` · tried ${row.retryCount} of ${row.maxRetries} times` : ''}</span>
      </span>
      {/* The message of the group stands above the list; a row says its own only when it differs. */}
      {row.errorMessage && row.errorMessage !== said && <p className={styles.message}>{row.errorMessage}</p>}
    </li>
  )
}
