'use client'

/**
 * ISR v2 ST-15 — Stock sync › Drift (`?tab=drift`, board S19b). Replaces the channel drift and pool drift pages and holds
 * "Your upload vs pool", every feature kept:
 *
 *   Drift views      Channel reports · Pool drift · Your upload vs pool (`&part=`): on a desktop the three sections stand
 *                    one under the other and a tab scrolls to its section; on a phone a tab shows its section only.
 *   Channel reports  the ChannelStockEvent rows: Status (Open = Pending + Review needed, Review needed, Pending,
 *                    Auto-applied, Applied, Ignored, All — `&dstatus=`), Channel, search SKU or product, Clear, Columns;
 *                    Product, Channel, Local, Reported, Drift ("over 5"), Status (+ resolution), Observed; Apply HELD
 *                    (Owner ruling O8) with the server's refusal on Amazon and eBay rows; Ignore… asks for a reason.
 *                    `&productId=` (ST-19, from the product page's drift chip) shows one product's reports, a removable chip.
 *   Pool drift       listings that publish more than their pool can back: filter by product, show healthy rows
 *                    (`&healthy=1`), "first N scanned" when the API stopped early, Fix in Matrix / on the eBay tab.
 *   Upload vs pool   the old card's read-backs (last 24 h), its footer words kept.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Columns3, ExternalLink, Search } from 'lucide-react'
import { Banner, EmptyState, Modal, Tabs } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridDensityToggle, GridSheetFooter, type ColDef, type GridDensityName, type KeyHint } from '@/design-system/grid'
import { FilterBar, GridToolbar, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill, Textarea, Toggle, TokenChip } from '@/design-system/primitives'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { stayAt } from '../../../_shared/stay-at/stayAt'
import { whenWords } from '../../_lib/whenWords'
import { rangeWords } from '../../_ui/AreaGridFooter'
import { ConflictBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import { Tip } from '../sync-control/SyncTip'
import { CONTROL_HELP, DENSITY_SIZE } from '../sync-control/sync-control-shared'
import { OLD_PAGES } from './syncApi'
import { channelEventsUrl, poolDriftUrl, postIgnoreReport, productEbayTab } from './syncPushApi'
import {
  APPLY_HELD, DRIFT_STATUS_WORDS, EVENT_TONE, PART_WORDS, bigDrift, filterEvents, filterPool, fixWords, ignoreSubtitle, isOpenEvent,
  poolWhere, poolWords, productChipWords, refusalWords, signed, sortEvents, truncatedWords, type ChannelEvent, type PoolDriftAnswer, type PoolDriftRow,
} from './syncDriftModel'
import { channelWord, type SyncOverview } from './syncModel'
import { AREA_PAGE_SIZES, DEFAULT_SYNC_PARAMS, DRIFT_PARTS, DRIFT_STATUSES, type DriftPart, type DriftStatus, type SyncParams } from './syncParams'
import s from './sync.module.css'

const EVENTS_INVALIDATE: InvalidationType[] = ['stock.adjusted', 'stock.transferred', 'inbound.received', 'inbound.discrepancy', 'product.updated']
const POOL_INVALIDATE: InvalidationType[] = ['stock.adjusted', 'stock.transferred', 'channel-pricing.updated', 'product.updated', 'inbound.received']
const KEY_HINTS: KeyHint[] = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'r', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Close' }]
const EVENT_KEY = (e: ChannelEvent) => e.id
const POOL_KEY = (r: PoolDriftRow) => `${r.productId}:${r.channel}:${r.marketplace}`
const EVENT_COLUMN_KEYS = ['product', 'channel', 'local', 'reported', 'drift', 'status', 'observed', 'act']

const eventName = (e: ChannelEvent) => [e.product?.name ?? e.sku, e.product?.variant].filter(Boolean).join(' · ')
const EVENT_CARD_COLUMNS: ColDef<ChannelEvent>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => (p.data ? eventName(p.data) : '') }, { colId: 'status', headerName: 'Status' },
  { colId: 'sku', headerName: 'SKU' }, { colId: 'numbers', headerName: 'Numbers' }, { colId: 'act', headerName: '' },
]

type Upload = NonNullable<SyncOverview['uploadVsPool']>[number]
const UPLOAD_KEY = (u: Upload) => u.id

export interface SyncDriftProps {
  state: SyncParams
  setState: (update: (q: SyncParams) => SyncParams, push?: boolean) => void
  overview: SyncOverview | null
  /** Listings whose live number differs from the intended one (from the sync rows), or null while read. */
  listingDrift: number | null
  /** Opens the Overview grid with Drift only. */
  showDriftRows: () => void
  heldReason: string | null
  refreshTick: number
  phone?: boolean
}

/** A report's product: photo, name (with its variant), SKU. No child rows here, so no slot. */
function ProductCell({ row, name, variant, image, sku, href }: { row: object; name: string | null; variant?: string | null; image?: string | null; sku: string | null; href: string | null }) {
  const words = [name ?? sku ?? 'Unknown product', variant].filter(Boolean).join(' · ')
  return (
    <RowIdentity row={row} image={image} sku={sku}
      title={href && name ? <Link href={href} className="nds-cell-title-link" title={words}>{words}</Link> : <span title={words}>{words}</span>} />
  )
}
const EventProduct = ({ e }: { e: ChannelEvent }) => (
  <ProductCell row={e} name={e.product?.name ?? null} variant={e.product?.variant} image={e.product?.imageUrl} sku={e.sku} href={e.product ? OLD_PAGES.productEditor(e.product.id) : null} />
)

export function SyncDrift({ state, setState, overview, listingDrift, showDriftRows, heldReason, refreshTick, phone }: SyncDriftProps) {
  const events = usePolledList<{ items?: ChannelEvent[] }>({ url: channelEventsUrl(state.driftStatus), intervalMs: 30_000, invalidationTypes: EVENTS_INVALIDATE })
  const pool = usePolledList<PoolDriftAnswer>({ url: poolDriftUrl(state.healthy), intervalMs: 60_000, invalidationTypes: POOL_INVALIDATE })
  useEffect(() => { if (refreshTick) { events.refetch(); pool.refetch() } }, [refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = useCallback((patch: Partial<SyncParams>) => setState((q) => ({ ...q, ...patch, page: 1 })), [setState])
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === state.q) return
    const t = window.setTimeout(() => set({ q: draft.trim() }), 250)
    return () => window.clearTimeout(t)
  }, [draft, state.q, set])

  // ── Channel reports ──
  const allEvents = useMemo(() => sortEvents(events.data?.items ?? []), [events.data])
  const eventChannels = useMemo(() => [...new Set(allEvents.map((e) => e.channel))].sort(), [allEvents])
  const shown = useMemo(() => filterEvents(allEvents, { channels: state.channels, q: state.q, productId: state.productId }), [allEvents, state.channels, state.q, state.productId])
  const pageEvents = useMemo(() => shown.slice((state.page - 1) * state.pageSize, state.page * state.pageSize), [shown, state.page, state.pageSize])
  const review = shown.filter((e) => e.status === 'REVIEW_NEEDED').length

  // ── Ignore… ──
  const [ignoring, setIgnoring] = useState<ChannelEvent | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const held = heldReason ?? (busy ? 'Working…' : null)
  const openIgnore = useCallback((e: ChannelEvent) => { setIgnoring(e); setReason('') }, [])
  const submitIgnore = useCallback(async () => {
    if (!ignoring || !reason.trim()) return
    setBusy(true)
    try {
      const a = await postIgnoreReport(ignoring.id, reason.trim())
      const words = typeof a.body?.error === 'string' ? a.body.error : `HTTP ${a.status}`
      if (a.status === 409) setConflict(words)
      else if (a.status < 200 || a.status >= 300) setNotice({ tone: 'danger', text: words })
      else { setNotice({ tone: 'info', text: `Event marked as ignored · ${ignoring.sku}.` }); setIgnoring(null) }
    } catch (e) {
      setNotice({ tone: 'danger', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
      events.refetch()
    }
  }, [ignoring, reason, events])

  // ── Keys: / search (r refresh and Esc are the page's and the dialogs') ──
  usePageKeys(phone ? null : KEY_HINTS)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ── Columns + density ──
  const [colsOpen, setColsOpen] = useState(false)
  const [density, setDensity] = useState<GridDensityName>('cozy')
  const [draftDensity, setDraftDensity] = useState<GridDensityName>('cozy')
  const [visible, setVisible] = useState<string[]>(EVENT_COLUMN_KEYS)

  const eventColumns = useMemo<Array<Column<ChannelEvent>>>(() => [
    { key: 'product', label: 'Product', width: 300, sticky: true, prefsLabel: 'Product', prefsLocked: true, render: (e) => <EventProduct e={e} /> },
    { key: 'channel', label: 'Channel', width: 110, prefsLabel: 'Channel', render: (e) => channelWord(e.channel) },
    { key: 'local', label: 'Local', width: 80, numeric: true, prefsLabel: 'Local', render: (e) => e.localQtyAtObservation },
    { key: 'reported', label: 'Reported', width: 90, numeric: true, prefsLabel: 'Reported', render: (e) => e.channelReportedQty },
    { key: 'drift', label: 'Drift', width: 110, numeric: true, prefsLabel: 'Drift',
      render: (e) => <span><b className={bigDrift(e.drift) ? s.drift : undefined}>{signed(e.drift)}</b>{bigDrift(e.drift) && <span className={s.sub}> over 5</span>}</span> },
    { key: 'status', label: 'Status', width: 250, prefsLabel: 'Status',
      render: (e) => (
        <span className={s.twoLine}>
          <span><Pill tone={EVENT_TONE[e.status]} dot>{DRIFT_STATUS_WORDS[e.status]}</Pill></span>
          {!e.product && <span className={s.warnText}><AlertTriangle size={11} aria-hidden /> Unmapped SKU</span>}
          {isOpenEvent(e) && refusalWords(e) && <span className={s.note}>{refusalWords(e)}</span>}
          {e.resolution && <span className={s.sub} title={e.resolution}>{e.resolution}</span>}
        </span>
      ) },
    { key: 'observed', label: 'Observed', width: 150, prefsLabel: 'Observed', render: (e) => <span className={s.small}>{whenWords(e.createdAt)}</span> },
    { key: 'act', label: '', align: 'right', width: 190, stickyRight: true, prefsLabel: 'Actions',
      render: (e) => {
        if (!isOpenEvent(e)) return null
        return (
          <span className={s.rowActions}>
            {!refusalWords(e) && <Button size="xs" heldReason={APPLY_HELD}>Apply · held</Button>}
            <Button size="xs" variant="quiet" heldReason={held} onClick={() => openIgnore(e)}>Ignore…</Button>
          </span>
        )
      } },
  ], [held, openIgnore])
  const shownColumns = useMemo(() => visible.map((k) => eventColumns.find((c) => c.key === k)!).filter(Boolean), [visible, eventColumns])

  const statusDim: FilterDimension = {
    key: 'dstatus', label: 'Status', kind: 'select',
    options: DRIFT_STATUSES.map((k) => ({ value: k, label: DRIFT_STATUS_WORDS[k] })),
    value: state.driftStatus, onChange: (v) => set({ driftStatus: v as DriftStatus }),
  }
  const channelDim: FilterDimension = {
    key: 'channel', label: 'Channel', kind: 'multiselect', allLabel: 'All channels',
    options: [...new Set([...eventChannels, ...state.channels])].map((c) => ({ value: c, label: channelWord(c) })),
    value: state.channels, onChange: (v) => set({ channels: v }),
  }
  const filtersOn = (state.driftStatus !== 'OPEN' ? 1 : 0) + state.channels.length + (state.q ? 1 : 0) + (state.productId ? 1 : 0)
  const clear = () => setState((q) => ({ ...q, q: '', channels: [], driftStatus: DEFAULT_SYNC_PARAMS.driftStatus, productId: '', page: 1 }))
  // `?productId=` (the product page's drift chip): one product's reports, removable.
  const productChip = state.productId && (
    <TokenChip onRemove={() => set({ productId: '' })} removeLabel="Show the reports of every product">
      {productChipWords(allEvents, state.productId)}
    </TokenChip>
  )

  const eventsRead = <ReadError thing="the channel reports" error={events.error} shown={!!events.data} at={events.lastFetchedAt} onRetry={events.refetch} reading={events.loading} />
  const eventsEmpty = events.error && !events.data ? eventsRead
    : !events.data ? <span className={s.muted}>Reading…</span>
    : allEvents.length === 0 && state.driftStatus === 'OPEN' ? <EmptyState title="No drift to triage" description="Channels and local stock are in sync, or all events have been resolved." />
    : <EmptyState title="No report matches these filters" description="Clear the filters to see every open report." action={<Button size="sm" onClick={clear}>Clear filters</Button>} />
  const total = events.data ? shown.length : null
  const countWords = `${DRIFT_STATUS_WORDS[state.driftStatus]} · ${total ?? '…'}${review && state.driftStatus !== 'REVIEW_NEEDED' ? ` · ${review} need review` : ''}`
  const searchBox = (
    <Input ref={searchRef} type="search" size="sm" touch={phone} className={phone ? s.phoneSearch : s.search} aria-label="Search SKU or product"
      placeholder="Search SKU or product" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
  )
  const channelSection = (
    <section id="drift-channel" className={s.driftSection} aria-label="Channel reports">
      <p className={s.muted}><b>Channel reports:</b> what a channel said its number is (channel drift). Apply stays held: no channel number changes Nexus stock from here; Amazon, eBay and unmapped rows also say why the server refuses it. Ignore with a reason closes a report.</p>
      <div className="nds-gridcard">
        <GridToolbar count={<span>{countWords}</span>} wrap
          right={<Button size="sm" onClick={() => { setDraftDensity(density); setColsOpen(true) }} title="Columns, order and density"><Columns3 size={13} aria-hidden /> Columns</Button>}>
          <span className={s.toolRow}>
            {searchBox}
            <FilterBar layout="chips" dimensions={[statusDim, channelDim]} onClear={clear} activeCount={filtersOn} />
            {productChip}
          </span>
        </GridToolbar>
        <DataGrid<ChannelEvent> size={DENSITY_SIZE[density]} headerMenus={false} columns={shownColumns} rows={events.error && !events.data ? [] : pageEvents}
          rowKey={EVENT_KEY} emptyState={eventsEmpty} rowClassName={(e) => (e.status === 'REVIEW_NEEDED' ? s.reviewRow : undefined)} />
        {events.data && (
          <GridSheetFooter
            count={`${rangeWords((state.page - 1) * state.pageSize, state.pageSize, total ?? 0)} ${state.driftStatus === 'OPEN' ? 'open' : 'reports'}`}
            hints={phone ? null : KEY_HINTS} touch={phone}
            pager={{
              page: state.page, pageCount: Math.max(1, Math.ceil((total ?? 0) / state.pageSize)), pageSize: state.pageSize, pageSizes: AREA_PAGE_SIZES,
              onPage: (page) => setState((q) => ({ ...q, page })), onPageSize: (size) => setState((q) => ({ ...q, pageSize: size, page: 1 })),
            }}
          />
        )}
      </div>
    </section>
  )

  // ── Pool drift ──
  const [poolText, setPoolText] = useState('')
  const poolRows = useMemo(() => filterPool(pool.data?.rows ?? [], poolText), [pool.data, poolText])
  const poolColumns = useMemo<Array<Column<PoolDriftRow>>>(() => [
    { key: 'product', label: 'Product', width: 300, sticky: true, render: (r) => <ProductCell row={r} name={r.name} variant={r.variant} image={r.imageUrl} sku={r.sku} href={OLD_PAGES.productEditor(r.productId)} /> },
    { key: 'where', label: 'Where', width: 120, render: (r) => poolWhere(r) },
    { key: 'publishes', label: 'Publishes', width: 90, numeric: true, render: (r) => r.publishedQty.toLocaleString() },
    { key: 'back', label: 'Pool can back', width: 200, numeric: true,
      render: (r) => <span className={s.twoLine}><span>{r.availableToPublish.toLocaleString()}</span><span className={s.sub}>{poolWords(r)}</span></span> },
    { key: 'over', label: 'Over', width: 70, numeric: true, render: (r) => (r.drift > 0 ? <b className={s.dangerText}>+{r.drift.toLocaleString()}</b> : <span className={s.goodText}>{r.drift.toLocaleString()}</span>) },
    { key: 'fix', label: '', align: 'right', width: 170, stickyRight: true, render: (r) => (
      <Button asChild size="xs" variant="link"><Link href={r.channel === 'EBAY' ? productEbayTab(r.productId) : OLD_PAGES.matrix(r.productId)}><ExternalLink size={12} aria-hidden /> {fixWords(r)}</Link></Button>
    ) },
  ], [])
  const poolRead = <ReadError thing="pool drift" error={pool.error} shown={!!pool.data} at={pool.lastFetchedAt} onRetry={pool.refetch} reading={pool.loading} />
  const poolSection = (
    <section id="drift-pool" className={s.card} aria-label="Pool drift">
      <div className={s.cardHead}>
        <span>
          <h2 className={s.cardTitle}>Pool drift · listings that publish more than their pool can back</h2>
          <p className={s.muted}>{pool.data ? `${pool.data.oversold} oversold` : 'Reading…'}</p>
        </span>
        <span className={s.toolRow}>
          <Input type="search" size="sm" touch={phone} className={phone ? s.phoneSearch : s.search} aria-label="Filter by product" placeholder="Filter by product"
            leadingIcon={<Search size={13} aria-hidden />} value={poolText} onChange={(e) => setPoolText(e.target.value)} />
          <label className={s.inlineEdit}><Toggle size="sm" checked={state.healthy} onChange={(v) => setState((q) => ({ ...q, healthy: v }))} aria-label="Show healthy rows" /> Show healthy rows</label>
        </span>
      </div>
      {pool.data?.truncated && <Banner tone="warning" title={truncatedWords(pool.data.scanned)} />}
      {pool.error && pool.data && poolRead}
      {pool.error && !pool.data ? poolRead
        : <DataGrid<PoolDriftRow> size="sm" headerMenus={false} columns={poolColumns} rows={poolRows} rowKey={POOL_KEY}
            emptyState={!pool.data ? <span className={s.muted}>Reading…</span> : poolText ? <EmptyState title="No listing matches this product" description="Clear the filter to see every listing." />
              : <EmptyState title="No oversold listings" description="Every active listing is within what its pool can fulfil." />} />}
      <p className={s.cardFoot}>Read only: fix the number in the Matrix or on the eBay tab. FBM pool = own warehouses' available; FBA pool = FBA sellable less the MCF holds in flight.</p>
    </section>
  )

  // ── Your upload vs pool (the old card's read: last 24 h) ──
  const [showAll, setShowAll] = useState(false)
  const uploads = overview?.uploadVsPool ?? []
  const uploadsShown = showAll ? uploads : uploads.slice(0, 5)
  const uploadColumns = useMemo<Array<Column<Upload>>>(() => [
    { key: 'product', label: 'Product', width: 300, sticky: true, render: (u) => <ProductCell row={u} name={u.name ?? null} variant={u.variant} image={u.imageUrl} sku={u.productSku ?? null} href={u.productId ? OLD_PAGES.productEditor(u.productId) : null} /> },
    { key: 'at', label: 'When', width: 150, render: (u) => <span className={s.small}>{whenWords(u.createdAt)}</span> },
    { key: 'channel', label: 'Where', width: 110, render: (u) => channelWord(u.channel) },
    { key: 'what', label: 'Difference', render: (u) => <span className={s.small}>{u.errorMessage}</span> },
  ], [])
  const uploadSection = (
    <section id="drift-upload" className={s.card} aria-label="Your upload vs pool (last 24h)">
      <h2 className={s.cardTitle}>Your upload vs pool · {uploads.length} in 24 h</h2>
      {uploads.length === 0
        ? <p className={s.muted}>No divergence detected — marketplace quantities match the pool everywhere the read-backs looked.</p>
        : <DataGrid<Upload> headerMenus={false} size="sm" columns={uploadColumns} rows={uploadsShown} rowKey={UPLOAD_KEY} />}
      {uploads.length > 5 && (
        <Tip help={showAll ? CONTROL_HELP.showFewerRows : CONTROL_HELP.showAllRows}>
          <Button size="xs" variant="link" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${uploads.length}`}</Button>
        </Tip>
      )}
      <p className={s.cardFoot}>
        Your own marketplace uploads never overwrite the pool — the sync restores pool truth and logs the difference here.
      </p>
    </section>
  )

  // ── The Drift views ──
  const counts: Record<DriftPart, number | undefined> = {
    channel: events.data ? shown.length : undefined,
    pool: pool.data ? pool.data.oversold : undefined,
    upload: overview ? uploads.length : undefined,
  }
  // `&part=pool|upload` on load (the old /pool-drift address lands with part=pool): a desktop scrolls to that section
  // once, after its first read; a phone shows only that section anyway.
  const scrolledOnLoad = useRef(false)
  // The lists above the part load after the jump: it stays at the part until they stand.
  const leave = useRef(() => {})
  useEffect(() => () => leave.current(), [])
  const goTo = (part: string, smooth: boolean) => { const el = document.getElementById(`drift-${part}`); leave.current(); if (el) leave.current = stayAt(el, { smooth }) }
  const partReady = state.part === 'pool' ? !!pool.data || !!pool.error : state.part === 'upload' ? !!overview : true
  useEffect(() => {
    if (scrolledOnLoad.current || !partReady) return
    scrolledOnLoad.current = true
    if (phone || state.part === 'channel') return
    goTo(state.part, false)
  }, [partReady, phone, state.part])
  const pickPart = (id: string) => {
    setState((q) => ({ ...q, part: id as DriftPart }))
    if (!phone) goTo(id, true)
  }
  const views = (
    <Tabs ariaLabel="Drift views" touch={phone} overflow={phone ? 'scroll' : undefined}
      tabs={DRIFT_PARTS.map((p) => ({ id: p, label: PART_WORDS[p], count: counts[p] }))} active={state.part} onChange={pickPart} />
  )
  const listingLine = listingDrift != null && (
    <p className={s.muted}>
      {listingDrift} {listingDrift === 1 ? 'listing shows' : 'listings show'} a live number apart from the intended one.{' '}
      <Button size="xs" variant="link" inline onClick={showDriftRows}>Show them in the grid <ArrowRight size={12} aria-hidden /></Button>
    </p>
  )
  const banners = <>
    {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); events.refetch() }} reading={events.loading} />}
    {notice && <Banner tone={notice.tone} title={notice.text} onDismiss={() => setNotice(null)} />}
    {events.error && events.data && eventsRead}
  </>
  const dialogs = <>
    {ignoring && (
      <Modal open onClose={() => { if (!busy) setIgnoring(null) }} size="sm" title="Ignore this report?" subtitle={ignoreSubtitle(ignoring)}
        footer={<>
          <Button onClick={() => setIgnoring(null)} disabled={busy}>Cancel</Button>
          <Button variant="primary" heldReason={!reason.trim() ? 'Write the reason first' : held} onClick={() => void submitIgnore()}>Ignore with this reason</Button>
        </>}>
        <div className={s.dialogBody}>
          <p className={s.muted}>Mark this drift as resolved without changing local stock. Use when the channel is wrong (e.g., known overselling we already handled).</p>
          <label className={s.fieldLabel}>Reason (required, kept in the audit)
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
              placeholder='Reason — e.g., "Already corrected via /fulfillment/stock manual adjustment"' />
          </label>
        </div>
      </Modal>
    )}
    <PreferencesModal open={colsOpen} onClose={() => setColsOpen(false)} title="Columns"
      allColumns={eventColumns.map((c) => ({ key: c.key, label: c.prefsLabel ?? c.key }))}
      defaultVisible={EVENT_COLUMN_KEYS} value={{ ...PREFERENCES_DEFAULTS, visibleColumns: visible }}
      pageSizeChoices={[]} sortFieldOptions={[]}
      workspaceSlot={<fieldset className="nds-prefs-set"><legend>Density</legend><GridDensityToggle value={draftDensity} onChange={setDraftDensity} /></fieldset>}
      onConfirm={(next) => { setVisible(next.visibleColumns.includes('product') ? next.visibleColumns : ['product', ...next.visibleColumns]); setDensity(draftDensity) }} />
  </>

  if (phone) {
    return (
      <div className={s.phoneStack}>
        {views}
        {banners}
        {state.part === 'channel' ? <>
          {searchBox}
          <GridCardList<ChannelEvent> touch label="Channel reports" rows={events.data ? pageEvents : null} rowId={EVENT_KEY} columns={EVENT_CARD_COLUMNS}
            photo={(e) => ({ src: e.product?.imageUrl ?? null })}
            tools={<span className={s.phoneTools}><FilterBar layout="chips" dimensions={[statusDim, channelDim]} onClear={clear} activeCount={filtersOn} />{productChip}</span>}
            state={events.error && !events.data ? eventsRead : events.data && pageEvents.length === 0 ? eventsEmpty : null}
            fields={{
              product: { role: 'title', draw: (e) => e.product ? <span className={s.cardName}><Link href={OLD_PAGES.productEditor(e.product.id)} className="nds-cell-title-link">{eventName(e)}</Link></span> : eventName(e) },
              status: { role: 'aside', draw: (e) => <Pill tone={EVENT_TONE[e.status]} dot>{DRIFT_STATUS_WORDS[e.status]}</Pill> },
              sku: { role: 'subtitle', draw: (e) => <><span className={s.mono}>{e.sku}</span>{!e.product && <span className={s.warnText}> Unmapped SKU</span>}</> },
              numbers: { role: 'subtitle', draw: (e) => <span className={s.small}>{channelWord(e.channel)} · local {e.localQtyAtObservation} · reported {e.channelReportedQty} · drift <b>{signed(e.drift)}</b> · {whenWords(e.createdAt)}</span> },
              act: { role: 'footer', draw: (e) => (isOpenEvent(e) ? (
                <span className={s.driftActions}>
                  {refusalWords(e) ? <span className={s.sub}>{refusalWords(e)}</span> : <Button touch heldReason={APPLY_HELD}>Apply · held</Button>}
                  <Button touch heldReason={held} onClick={() => openIgnore(e)}>Ignore…</Button>
                </span>
              ) : null) },
            }}
          />
          {events.data && <GridSheetFooter count={`${rangeWords((state.page - 1) * state.pageSize, state.pageSize, total ?? 0)} reports`} hints={null} touch
            pager={{ page: state.page, pageCount: Math.max(1, Math.ceil((total ?? 0) / state.pageSize)), pageSize: state.pageSize, pageSizes: AREA_PAGE_SIZES,
              onPage: (page) => setState((q) => ({ ...q, page })), onPageSize: (size) => setState((q) => ({ ...q, pageSize: size, page: 1 })) }} />}
          {listingLine}
        </> : state.part === 'pool' ? poolSection : uploadSection}
        {dialogs}
      </div>
    )
  }

  return (
    <div className={s.driftTab}>
      {views}
      {banners}
      {listingLine}
      {channelSection}
      {poolSection}
      {uploadSection}
      {dialogs}
    </div>
  )
}
