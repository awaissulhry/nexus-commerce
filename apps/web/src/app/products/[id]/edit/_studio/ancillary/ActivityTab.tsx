'use client'

/**
 * Activity, in two views: this product's publishes, and everything else that was changed here. The audit log keeps its
 * own permission: this page shows the product's event log only.
 */
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { FileUp, History, Image as ImageIcon, Pencil } from 'lucide-react'

import type { HistoryRun, HistoryTotals } from '@nexus/shared/publication-history'
import type { StudioPublishScope, StudioRetrySelection } from '@nexus/shared/studio-publication'
import { fillResultSentence } from '@nexus/shared/publish-actions'
import { Button, SegmentedControl, Skeleton, TooltipPortalProvider } from '@/design-system/primitives'

import { Banner, Card, EmptyState, useToast } from '@/design-system/components'
import { formatDate } from '@/design-system/lib/format'
import { PublishRuns } from '@/app/products/_publication/history/PublishRuns'
import { PublishHistoryHost, type PublishHistoryHostValue } from '@/app/products/_publication/history/PublishRunDrawer'
import { historyRequest, parseHistoryDeepLink, requestSheetLanding, sheetFieldHints, sheetRowIdOf, type RunUndo } from '@/app/products/_publication/history/runActions'
import { useStudioProduct, useStudioRecord, useStudioScope } from '../contracts'
import { StudioPublishDialog } from '../StudioPublishDialog'
import { retryPublishScope, undoPublishScope } from '../listingScope'
import { readPublishActions, writePublishActions } from '../sheet/publishActionsApi'
import { useWorkspaceRead } from '../useWorkspaceRead'
import { byDay, groupEvents, readValue, shortValues, type EventGroup, type EventKind, type ProductEvent } from './activity/readEvents'
import styles from './analytics.module.css'

const KIND_ICON: Record<EventKind, typeof Pencil> = { images: ImageIcon, import: FileUp, edit: Pencil, other: History }
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

interface ActivityPage { events: ProductEvent[]; nextCursor: string | null; coverageNote: string }

/** The page of both views: its title, the choice of the view on the right, and its own scroll. */
function ActivityPageFrame({ viewSwitch, children }: { viewSwitch: ReactNode; children: ReactNode }) {
  return (
    <TooltipPortalProvider>
      <div className={styles.page} data-scrolls-with-head="">
        <header className={styles.head}>
          <h2 className={styles.title}>Activity</h2>
          <span className={styles.spacer} />
          {viewSwitch}
        </header>
        {children}
      </div>
    </TooltipPortalProvider>
  )
}

/** One act: when, what, the new value, on which product, by whom. Long values open under the row. */
function ActivityRow({ group }: { group: EventGroup }) {
  const [open, setOpen] = useState(false)
  const { reading, skus, events } = group
  const Icon = KIND_ICON[reading.kind]
  const short = shortValues(reading.fields)
  const products = skus.length > 1 ? `${skus.length} products` : skus[0] ?? null
  // The same thing several times on one product ("Photo added", six times) states its number.
  const times = group.grouped && skus.length <= 1 ? `${events.length} times` : null
  return (
    <li className={styles.eventRow}>
      <time className={styles.eventWhen} dateTime={group.at}>{timeOf(group.at)}</time>
      <Icon size={16} className={styles.eventIcon} aria-hidden />
      <div className={styles.eventMain}>
        <p className={styles.eventTitle}>
          <strong>{reading.title}</strong>
          {short && <span>{short}</span>}
          {reading.fields && !short && <Button size="sm" variant="link" inline aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? 'Hide the new values' : 'Show the new values'}</Button>}
        </p>
        <p className={styles.eventDetail}>{[products, reading.detail, times, reading.actor].filter(Boolean).join(' · ')}</p>
        {open && reading.fields && (
          <dl className={styles.delta}>
            {reading.fields.map((f) => <div key={f.field}><dt>{f.label}</dt><dd>{readValue(f.value)}</dd></div>)}
          </dl>
        )}
      </div>
    </li>
  )
}

/** Everything that was changed here beside the publishes. Mounted once per place: another market starts a new list. */
function AllActivity({ viewSwitch }: { viewSwitch: ReactNode }) {
  const [events, setEvents] = useState<ProductEvent[]>([])
  const [cursor, setCursor] = useState<string>()
  const [nonce, setNonce] = useState(0)
  const [last, setLast] = useState<ActivityPage | null>(null)
  const read = useWorkspaceRead<ActivityPage>('activity', cursor ? new URLSearchParams({ cursor }).toString() : '', nonce)
  useEffect(() => {
    if (!read.data) return
    const page = read.data
    setLast(page)
    setEvents(previous => cursor ? [...previous, ...page.events.filter(event => !previous.some(old => old.id === event.id))] : page.events)
  }, [read.data, cursor])

  const days = useMemo(() => byDay(groupEvents(events), formatDate), [events])
  const retry = <Button size="sm" onClick={() => setNonce(n => n + 1)}>Try again</Button>

  return (
    <ActivityPageFrame viewSwitch={viewSwitch}>
      {read.error && !last && <Banner tone="danger" title="The activity could not be read" action={retry}>{read.error}</Banner>}
      {!last && !read.error && (
        <Card padded><div className={styles.skeleton} role="status" aria-label="Reading the activity">{[70, 55, 65, 50].map((width, i) => <Skeleton key={i} height={16} width={`${width}%`} />)}</div></Card>
      )}
      {last && events.length === 0 && <Card padded><EmptyState icon={<History size={22} aria-hidden />} title="Nothing was changed here yet" description={last.coverageNote} /></Card>}
      {days.map(({ day, groups }) => (
        <Card key={day} header={day} headingLevel={3}>
          <ul className={styles.events}>{groups.map(group => <ActivityRow key={group.id} group={group} />)}</ul>
        </Card>
      ))}
      {read.error && last && <Banner tone="danger" title="Earlier activity could not be read" action={retry}>{read.error}</Banner>}
      {last?.nextCursor && !read.error && <div><Button aria-busy={read.loading || undefined} heldReason={read.loading ? 'Reading the earlier activity.' : null} onClick={() => setCursor(last.nextCursor!)}><SteadyWords now={read.loading ? 'Reading…' : 'Show earlier activity'} all={['Reading…', 'Show earlier activity']} /></Button></div>}
      {last && events.length > 0 && <p className={styles.note}>{last.coverageNote}</p>}
    </ActivityPageFrame>
  )
}

type ActivityView = 'publishes' | 'all'

/** The view in the URL (`?view=`), written with every other key kept; leaving Publishes drops the open run. */
function writeView(view: ActivityView) {
  const url = new URL(window.location.href)
  url.searchParams.set('view', view)
  if (view === 'all') { url.searchParams.delete('run'); url.searchParams.delete('sku') }
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/**
 * Activity, in two views (sheet publish parity, step 4): this product's publish history, and everything else that
 * happened to it. Publishes is the default when the product has any. Deep link:
 * `?tab=activity&view=publishes&run=<id>[&sku=<sku>]` — the list opens the run, the drawer expands the SKU.
 */
export function ActivityTab() {
  const product = useStudioProduct()
  const scope = useStudioScope()
  const record = useStudioRecord()
  const [link] = useState(() => (typeof window === 'undefined' ? { view: null, run: null, sku: null } : parseHistoryDeepLink(window.location.search)))
  const [view, setView] = useState<ActivityView | null>(link.view)
  /** How many publishes this product's family has — the server's exact count. null = not read (or the read failed). */
  const [count, setCount] = useState<number | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    historyRequest<HistoryTotals>(`/api/products/${encodeURIComponent(product.id)}/publications/counts`, { signal: controller.signal })
      .then(totals => {
        setCount(totals.total)
        setView(current => current ?? (totals.total > 0 ? 'publishes' : 'all'))
      })
      .catch(() => { if (!controller.signal.aborted) setView(current => current ?? 'all') })
    return () => controller.abort()
  }, [product.id])

  const choose = useCallback((next: string) => {
    const value: ActivityView = next === 'all' ? 'all' : 'publishes'
    setView(value)
    writeView(value)
  }, [])

  /*
   * "Show in sheet" lands on a row only on the destination the studio is showing now: the studio's market and
   * account writers each rebuild the scope keys from the CURRENT scope, so switching channel, market and account in
   * one step would undo itself. Same pattern as the Errors & Sync tab: one tab write plus the record. It lands on the
   * FIELD the channel named (build shape v2): the request (`requestSheetLanding`) carries the channel's field names, and
   * the sheet — the only one that knows its columns — maps them to a column and lands there with `landOnCell`.
   */
  /* "Publish failed products again…": a NEW review of the failed publish's destination with its failed fields ticked —
   * the studio's own Publish dialog, never a replay of the stored request. */
  const [retry, setRetry] = useState<StudioRetrySelection | null>(null)
  /* Undo of a selling change (D-M2 A): Status back to Active is set, then Publish opens on that destination. */
  const [undoReview, setUndoReview] = useState<StudioPublishScope | null>(null)
  const { toast } = useToast()
  const undoSelling = useCallback(async (undo: RunUndo) => {
    const { run } = undo
    if (!run.accountId) throw new Error('This publish did not record its account. Set Status to Active in the sheet and publish.')
    const destination = { channel: run.channel, marketplace: run.marketplace, accountId: run.accountId, aliasKey: run.aliasKey }
    // Compare-and-set: each row as it is stored now. A value someone set since is theirs: the write keeps it and says so.
    const stored = await readPublishActions(product.id, destination)
    const setAt = new Map(stored.rows.map(row => [row.listingId, row.status.setAt]))
    const listingIds = undo.listingIds.filter(id => setAt.has(id))
    if (!listingIds.length) throw new Error('These listings are no longer on this destination. Nothing was changed.')
    const result = await writePublishActions(product.id, { column: 'status', target: 'active' },
      { listingIds, expected: Object.fromEntries(listingIds.map(id => [id, setAt.get(id) ?? null])) })
    toast(`${fillResultSentence('Active', result)} Nothing is sent until you publish.`, result.applied.length ? 'success' : 'warning')
    // Aliases (Owner 2026-10-05): Publish opens on the run's own listing — an alias by its alias id, the main listing by none.
    if (result.applied.length) setUndoReview(undoPublishScope({ channel: run.channel, marketplace: run.marketplace, accountId: run.accountId, aliasKey: run.aliasKey }))
  }, [product.id, toast])
  const host = useMemo<PublishHistoryHostValue>(() => ({
    focusSku: link.sku,
    publishAgain: selection => setRetry(selection),
    undoSelling,
    canShowInSheet: (run: HistoryRun) => run.channel === scope.scope && run.marketplace === scope.market
      && (!run.accountId || !scope.accountId || run.accountId === scope.accountId),
    showInSheet: (run, item) => {
      const rowId = sheetRowIdOf(run, item)
      if (rowId) requestSheetLanding({ rowId, fieldNames: sheetFieldHints(item), channel: run.channel, marketplace: run.marketplace })
      scope.setTab('sheet')
      if (rowId) record.open(rowId)
    },
  }), [link.sku, scope, record, undoSelling])

  const publishesLabel = count != null ? `Publishes (${count.toLocaleString('en-GB')})` : 'Publishes'
  const viewSwitch = (
    <SegmentedControl
      ariaLabel="Activity view"
      size="sm"
      value={view ?? 'publishes'}
      onChange={choose}
      options={[{ value: 'publishes', label: publishesLabel }, { value: 'all', label: 'All changes' }]}
    />
  )

  if (view === 'all') return <AllActivity key={JSON.stringify([product.id, scope.scope, scope.market, scope.accountId, scope.listingId])} viewSwitch={viewSwitch} />
  return (
    <ActivityPageFrame viewSwitch={viewSwitch}>
      {view === null
        ? <Card padded><div className={styles.skeleton} role="status" aria-label="Reading this product's publishes">{[70, 55, 65, 50].map((width, i) => <Skeleton key={i} height={16} width={`${width}%`} />)}</div></Card>
        : (
          <PublishHistoryHost value={host}>
            <PublishRuns scope="product" productId={product.id} />
          </PublishHistoryHost>
        )}
      {undoReview && <StudioPublishDialog onClose={() => setUndoReview(null)} initialDestination={undoReview} />}
      {/* The failed publication's own listing: an alias by its alias id (`destination.aliasKey`), the main listing by none. */}
      {retry && <StudioPublishDialog onClose={() => setRetry(null)}
        initialDestination={retryPublishScope(retry.destination)}
        initialSelection={{ productIds: retry.productIds, fieldIds: retry.fieldIds }} />}
    </ActivityPageFrame>
  )
}
