'use client'

/**
 * ISR v2 ST-15 — Stock sync › Push health (`?tab=push`, board S19). Replaces the control tower (control-tower/*), every
 * feature kept:
 *
 *   Status strip   "Push status, every listing": a bar and one chip per status (Dead · Failed · Clamped · Pending · In
 *                  sync · Unknown) with count and share; a chip toggles that status in the filter (the old cards). The
 *                  counts follow the search and the Channel filter (the old cards ignored every filter).
 *   Live alerts    the six SSE sync alerts, newest first, at most five, each dismissible (ControlTowerBanner)
 *   Grid           one row per product, its variants under it (Expand all / Collapse all; a filter opens every one), tick → Push now,
 *                  one column per channel: a cell per market with status, number, when, "suppressed"; Preview (the
 *                  read-only delta), Push now (= Resync), Suppress / Activate (offerActive) — none on FBA cells.
 *                  Toolbar: search SKU, Status (several), Channel, Clear · Expand all, Collapse all, Dead letters (DLQ
 *                  badge → the outbound queue), Retry failed…, Columns (+ density). Footer: count, pager, keys.
 *   Push heal      the heal job's rules (ST-1 §2.2 "Push failures") and its last run
 *   Problems       Dead / Failed / Clamped per channel, from the rows the filters leave
 *
 * Every confirm keeps the old words. No FBA write: FBA cells offer nothing that writes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Columns3, Eye, Lock, MoreHorizontal, Pause, Play, RotateCcw, Search, Send } from 'lucide-react'
import { Banner, EmptyState, Menu, Modal, type MenuItemDef } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridDensityToggle, GridSheetFooter, type ColDef, type GridDensityName, type KeyHint } from '@/design-system/grid'
import { FilterBar, GridToolbar, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill } from '@/design-system/primitives'
import { useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { comingLater } from '../../_lib/heldWords'
import { whenWords } from '../../_lib/whenWords'
import { rangeWords } from '../../_ui/AreaGridFooter'
import { ConflictBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import { useChildRows } from '../../_ui/table/useChildRows'
import { DENSITY_SIZE } from '../sync-control/sync-control-shared'
import { OLD_PAGES } from './syncApi'
import {
  DEAD_LETTERS_URL, OUTBOUND_QUEUE_PAGE, SYNC_DIAGNOSTICS_URL, orderEventsUrl, patchOfferActive, postResync, postRetryFailed,
  readControlTower, readDelta, type WriteAnswer,
} from './syncPushApi'
import {
  ALERT_TYPES, PUSH_MAX, STATUS_TONE, STATUS_WORDS, addAlert, alertWords, cellKey, deltaLines, deltaSentence, fbaKeys, filterTower,
  isNeedsYou, pct, problemWords, problemsByChannel, pushTickWords, pushable, resyncManyWords, resyncWords, retryResultWords, retryWords, rowStatus,
  shownCells, statusChipWords, statusCounts, suppressWords, tickedPush, towerChannels, towerItems, whereWords, worstOf,
  type DeltaAnswer, type PushAlert, type TowerCell, type TowerItem, type TowerRow,
} from './syncPushModel'
import { channelWord, type Row } from './syncModel'
import { AREA_PAGE_SIZES, DEFAULT_SYNC_PARAMS, NEEDS_YOU, PUSH_STATUSES, type PushStatus, type SyncParams } from './syncParams'
import s from './sync.module.css'

const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'listing.updated', 'product.updated']
const KEY_HINTS: KeyHint[] = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'e', label: 'Expand all' }, { keyLabel: 'r', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Clear the ticks' }]
const HEAL_LATER = comingLater('the heal job\'s server switch and its queued / skipped counts are not read by any route yet')
const ITEM_KEY = (i: TowerItem) => i.key
const HAS_VARIANTS = (i: TowerItem) => i.kids.length > 0
const VARIANTS_OF = (i: TowerItem) => i.kids
const VARIANT_WORDS = (i: TowerItem) => `${i.kids.length} ${i.kids.length === 1 ? 'variant' : 'variants'}`
const NAME_OF = (i: TowerItem) => i.name
const NONE: ReadonlySet<string> = new Set()
const NOT_PUSHABLE = 'Nothing to push here: Amazon-managed (FBA), or not listed'
const FOOT = 'Push now = the Resync route the control tower used. Suppress / Activate turns the offer off or on (not a stock number) and is never offered on FBA cells. Counts follow the filters.'

export interface SyncPushProps {
  state: SyncParams
  setState: (update: (q: SyncParams) => SyncParams, push?: boolean) => void
  /** The sync rows (mode FBA marks the cells that offer nothing that writes). */
  rows: readonly Row[] | null
  /** Why writes are held now (permission, a write running) — null when they may run. */
  heldReason: string | null
  /** Grows each time the page's Refresh runs. */
  refreshTick: number
  phone?: boolean
}

/** Every control tower row: every 30 s, on focus and on stock / listing events; a stale answer dropped. */
function useTower(q: string, refreshTick: number) {
  const [data, setData] = useState<TowerRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [at, setAt] = useState<number | null>(null)
  const seq = useRef(0)
  const abort = useRef<AbortController | null>(null)
  const read = useCallback(async () => {
    const mine = ++seq.current
    abort.current?.abort()
    const ctl = new AbortController()
    abort.current = ctl
    setLoading(true)
    try {
      const page = await readControlTower(q, ctl.signal)
      if (mine !== seq.current) return
      setData(page.rows)
      setError(null)
      setAt(Date.now())
    } catch (e) {
      if (mine !== seq.current || ctl.signal.aborted) return
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [q])
  useInvalidationChannel(INVALIDATE, () => { void read() })
  useEffect(() => {
    void read()
    const t = window.setInterval(() => { if (!document.hidden) void read() }, 30_000)
    const onFocus = () => { if (!document.hidden) void read() }
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(t); window.removeEventListener('focus', onFocus); abort.current?.abort() }
  }, [read, refreshTick])
  return { data, error, loading, at, refresh: read }
}

/** The six live sync alerts (SSE, subscribe only), newest first, at most five. Off against a local API (dev gate). */
function useAlerts() {
  const [alerts, setAlerts] = useState<PushAlert[]>([])
  useEffect(() => {
    if (typeof window === 'undefined' || !streamsEnabled()) return
    let es: EventSource | null = null
    try { es = new EventSource(orderEventsUrl()) } catch { return }
    for (const type of ALERT_TYPES) {
      es.addEventListener(type, (e: MessageEvent) => {
        let data: Record<string, unknown> = {}
        try { data = JSON.parse(e.data) as Record<string, unknown> } catch { data = { raw: e.data } }
        const words = alertWords(type, data)
        if (!words) return
        setAlerts((list) => addAlert(list, { ...words, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now() }))
      })
    }
    es.onerror = () => { /* the alerts stop updating; the live note says the rest */ }
    return () => { try { es?.close() } catch { /* closed */ } }
  }, [])
  const dismiss = useCallback((id: string) => setAlerts((list) => list.filter((a) => a.id !== id)), [])
  return { alerts, dismiss }
}

type Ask =
  | { kind: 'resync'; cell: TowerCell; sku: string }
  | { kind: 'resyncMany'; listingIds: string[] }
  | { kind: 'suppress'; cell: TowerCell; row: TowerRow; activate: boolean }
  | { kind: 'retry'; channel: string | null; rows: number | null }

export function SyncPush({ state, setState, rows, heldReason, refreshTick, phone }: SyncPushProps) {
  const tower = useTower(state.q, refreshTick)
  const dead = usePolledList<{ stats?: { dead?: number; failed?: number; byChannel?: Record<string, { failed: number; dead: number }> } }>({ url: DEAD_LETTERS_URL, intervalMs: 60_000 })
  const diag = usePolledList<{ crons?: Array<{ name: string; lastRunAt: string | null; lastStatus: string | null }> }>({ url: SYNC_DIAGNOSTICS_URL, intervalMs: 120_000 })
  const { alerts, dismiss } = useAlerts()
  useEffect(() => { if (refreshTick) { dead.refetch(); diag.refetch() } }, [refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = useCallback((patch: Partial<SyncParams>) => setState((q) => ({ ...q, ...patch, page: 1 })), [setState])
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === state.q) return
    const t = window.setTimeout(() => set({ q: draft.trim() }), 250)
    return () => window.clearTimeout(t)
  }, [draft, state.q, set])

  // ── Derived ──
  const all = useMemo(() => tower.data ?? [], [tower.data])
  const fba = useMemo(() => fbaKeys(rows ?? []), [rows])
  const counts = useMemo(() => statusCounts(all, state.channels), [all, state.channels])
  const countTotal = PUSH_STATUSES.reduce((n, k) => n + counts[k], 0)
  const needYou = NEEDS_YOU.reduce((n, k) => n + counts[k], 0)
  const filtered = useMemo(() => filterTower(all, { channels: state.channels, statuses: state.pushStatus }), [all, state.channels, state.pushStatus])
  // One row per product, then paged: a page never cuts a family.
  const families = useMemo(() => towerItems(filtered, state.channels), [filtered, state.channels])
  const pageItems = useMemo(() => families.slice((state.page - 1) * state.pageSize, state.page * state.pageSize), [families, state.page, state.pageSize])
  const channelCols = useMemo(() => towerChannels(all, state.channels), [all, state.channels])
  const problems = useMemo(() => problemsByChannel(inChannelsOnly(filtered, state.channels), channelCols), [filtered, state.channels, channelCols])
  const filterOn = state.pushStatus.length > 0 || state.channels.length > 0 || !!state.q

  // Families: closed at the start, all open while a filter narrows the rows (the old page's rule). A chevron turns one the
  // other way; a new filter starts again.
  const allGroups = useMemo(() => pageItems.filter(HAS_VARIANTS).map(ITEM_KEY), [pageItems])
  const openAtStart = filterOn
  const filterKey = `${state.pushStatus.join(',')}|${state.channels.join(',')}|${state.q}`
  const [turned, setTurned] = useState<{ filter: string; keys: ReadonlySet<string> }>({ filter: filterKey, keys: NONE })
  const turnedKeys = turned.filter === filterKey ? turned.keys : NONE
  const expanded = useMemo(() => new Set(families.filter(HAS_VARIANTS).map(ITEM_KEY).filter((k) => turnedKeys.has(k) !== openAtStart)), [families, turnedKeys, openAtStart])
  const turn = useCallback((keys: readonly string[], open: boolean) => setTurned((prev) => {
    const next = new Set(prev.filter === filterKey ? prev.keys : NONE)
    for (const k of keys) if (open === openAtStart) next.delete(k); else next.add(k)
    return { filter: filterKey, keys: next }
  }), [filterKey, openAtStart])
  const expandAll = useCallback(() => turn(allGroups, true), [turn, allGroups])
  const collapseAll = useCallback(() => turn(allGroups, false), [turn, allGroups])
  const tree = useChildRows<TowerItem>({
    rows: pageItems, rowId: ITEM_KEY, hasChildren: HAS_VARIANTS, childrenOf: VARIANTS_OF, linesWords: VARIANT_WORDS, nameOf: NAME_OF,
    open: expanded, onToggle: (i, open) => turn([i.key], open),
  })

  // ── Ticks: Push now for the ticked rows. Each listing once; only the channels shown; never an FBA listing. A new filter clears them. ──
  const [ticks, setTicks] = useState<{ filter: string; keys: Set<string> }>({ filter: filterKey, keys: new Set() })
  const tickedKeys = useMemo(() => (ticks.filter === filterKey ? ticks.keys : new Set<string>()), [ticks, filterKey])
  const setTicked = useCallback((keys: Set<string>) => setTicks({ filter: filterKey, keys }), [filterKey])
  const clearTicks = useCallback(() => setTicked(new Set()), [setTicked])
  const ticked = useMemo(() => tickedPush(families, tickedKeys, state.channels, fba), [families, tickedKeys, state.channels, fba])
  const tickable = useCallback((i: TowerItem) => rows != null && pushable(i, state.channels, fba).length > 0, [rows, state.channels, fba])

  // ── Writes ──
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [preview, setPreview] = useState<{ cell: TowerCell; sku: string } | null>(null)
  const held = heldReason ?? (busy ? 'Working…' : null)
  const answered = useCallback((a: WriteAnswer, ok: string) => {
    const words = typeof a.body?.error === 'string' ? a.body.error : `HTTP ${a.status}`
    if (a.status === 409) { setConflict(words); return false }
    if (a.status < 200 || a.status >= 300) { setNotice({ tone: 'danger', text: words }); return false }
    setNotice({ tone: 'info', text: ok })
    return true
  }, [])
  const run = useCallback(async (next: Ask) => {
    setBusy(next.kind)
    try {
      if (next.kind === 'resync') {
        const label = whereWords(next.cell.channel, next.cell.marketplace)
        const a = await postResync([next.cell.channelListingId])
        const job = typeof a.body?.jobId === 'string' ? ` · job ${a.body.jobId.slice(-6)}` : ''
        answered(a, `Resync queued · ${next.sku} on ${label}${job}`)
      } else if (next.kind === 'resyncMany') {
        const a = await postResync(next.listingIds)
        const job = typeof a.body?.jobId === 'string' ? ` · job ${a.body.jobId.slice(-6)}` : ''
        if (answered(a, `Resync queued · ${next.listingIds.length.toLocaleString('en-GB')} ${next.listingIds.length === 1 ? 'listing' : 'listings'}${job}`)) clearTicks()
      } else if (next.kind === 'suppress') {
        const label = whereWords(next.cell.channel, next.cell.marketplace)
        const a = await patchOfferActive(next.row.productId, next.cell.channel, next.cell.marketplace, next.activate)
        answered(a, `${next.activate ? 'Activate' : 'Suppress'} · ${next.row.sku} on ${label}`)
      } else {
        const a = await postRetryFailed(next.channel)
        answered(a, retryResultWords(next.channel, a.body as { count?: number; heldSkipped?: number; note?: string } | null))
        dead.refetch()
      }
    } catch (e) {
      setNotice({ tone: 'danger', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
      setAsk(null)
      setPreview(null)
      void tower.refresh()
    }
  }, [answered, dead, tower, clearTicks])

  const retryChannel = state.channels.length === 1 ? state.channels[0]! : null
  const retryRows = useMemo(() => {
    const st = dead.data?.stats
    if (!st) return null
    if (retryChannel) { const c = st.byChannel?.[retryChannel]; return c ? c.failed + c.dead : null }
    return (st.failed ?? 0) + (st.dead ?? 0)
  }, [dead.data, retryChannel])
  const deadLetters = dead.data?.stats?.dead ?? null

  // ── Keys: / search · e expand all (r refresh and Esc are the page's and the dialogs') ──
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'e') { e.preventDefault(); if (allGroups.every((k) => expanded.has(k))) collapseAll(); else expandAll() }
      else if (e.key === 'Escape' && tickedKeys.size > 0) clearTicks()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [allGroups, expanded, expandAll, collapseAll, tickedKeys, clearTicks])

  // ── Columns + density (one dialog) ──
  const [colsOpen, setColsOpen] = useState(false)
  const [density, setDensity] = useState<GridDensityName>('cozy')
  const [draftDensity, setDraftDensity] = useState<GridDensityName>('cozy')
  const [hidden, setHidden] = useState<string[]>([])

  // ── Filters ──
  const statusDim: FilterDimension = {
    key: 'status', label: 'Status', kind: 'multiselect', allLabel: 'Every status',
    options: PUSH_STATUSES.map((k) => ({ value: k, label: STATUS_WORDS[k] })),
    value: state.pushStatus, onChange: (v) => set({ pushStatus: v as PushStatus[] }),
  }
  const channelDim: FilterDimension = {
    key: 'channel', label: 'Channel', kind: 'multiselect', allLabel: 'All channels',
    options: towerChannels(all, []).map((c) => ({ value: c, label: channelWord(c) })),
    value: state.channels, onChange: (v) => set({ channels: v }),
  }
  const clear = () => setState((q) => ({ ...q, q: '', channels: [], pushStatus: [...DEFAULT_SYNC_PARAMS.pushStatus], page: 1 }))
  const toggleStatus = (k: PushStatus) => set({ pushStatus: state.pushStatus.includes(k) ? state.pushStatus.filter((x) => x !== k) : [...state.pushStatus, k] })

  // ── Cells ──
  const cellView = (row: TowerRow, c: TowerCell) => {
    const isFba = fba.has(cellKey(row.productId, c.channel, c.marketplace))
    return (
      <span key={c.channelListingId} className={s.pushCell}>
        <span className={s.pushCellHead}>
          {isFba ? <Pill tone="neutral">FBA</Pill> : <Pill tone={STATUS_TONE[c.status]} dot>{STATUS_WORDS[c.status]}</Pill>}
          <b className={s.num}>{c.quantity ?? '—'}</b>
          <span className={s.sub}>{whenWords(c.lastSyncedAt)}</span>
          {c.marketplace && c.marketplace !== 'GLOBAL' && <span className={s.sub}>{c.marketplace}</span>}
          {!c.offerActive && <Pill tone="warning">suppressed</Pill>}
        </span>
        {isFba && <span className={`${s.sub} ${s.lockLine}`}><Lock size={11} aria-hidden /> Amazon-managed</span>}
      </span>
    )
  }
  /** The row's actions, last: per listing Preview, Push now, Suppress / Activate. An FBA listing offers none. */
  const rowMenu = (i: TowerItem) => {
    const row = i.row
    const cells = row ? pushable(i, state.channels, fba) : []
    if (!row || cells.length === 0 || rows == null) return null
    const why = held ? { disabled: true, description: held } : {}
    const items: MenuItemDef[] = cells.flatMap((c) => {
      const id = c.channelListingId
      return [
        ...(cells.length > 1 ? [{ id: `${id}:h`, heading: true, label: whereWords(c.channel, c.marketplace) }] : []),
        { id: `${id}:preview`, label: 'Preview the push…', icon: <Eye size={13} aria-hidden />, onSelect: () => setPreview({ cell: c, sku: row.sku }) },
        { id: `${id}:push`, label: 'Push now…', icon: <Send size={13} aria-hidden />, onSelect: () => setAsk({ kind: 'resync', cell: c, sku: row.sku }), ...why },
        { id: `${id}:offer`, label: c.offerActive ? 'Suppress pushes…' : 'Activate pushes…', icon: c.offerActive ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />,
          onSelect: () => setAsk({ kind: 'suppress', cell: c, row, activate: !c.offerActive }), ...why },
      ]
    })
    return <Menu touch={phone} align="right" label={phone ? 'Push…' : <MoreHorizontal size={14} aria-hidden />} triggerProps={{ 'aria-label': `Push actions of ${row.sku}`, title: 'Preview, push now, suppress' }} items={items} />
  }
  const channelView = (i: TowerItem, ch: string) => {
    if (!i.row) {
      const st = i.rollup.find((r) => r.channel === ch)
      return st ? <Pill tone={STATUS_TONE[st.status]} dot>{STATUS_WORDS[st.status]}</Pill> : <span className={s.later}>not listed</span>
    }
    const row = i.row
    const cells = row.channels.filter((c) => c.channel === ch)
    return cells.length ? <span className={s.pushCells}>{cells.map((c) => cellView(row, c))}</span> : <span className={s.later}>not listed</span>
  }
  const underName = (i: TowerItem) => <>
    {i.of && <span className={s.sub}> of {i.of}</span>}
    {i.row?.negativeAvailable && <span className={s.warnText}> Negative qty</span>}
  </>
  const columns = useMemo<Array<Column<TowerItem>>>(() => [
    {
      key: 'product', label: 'Product', width: 320, sticky: true, prefsLabel: 'Product', prefsLocked: true,
      render: (i) => (
        <RowIdentity tree={tree.control} row={i} image={i.imageUrl} sku={i.sku} sub={underName(i)}
          title={<Link href={OLD_PAGES.productEditor(i.productId)} target="_blank" rel="noopener" className="nds-cell-title-link" title={i.name}>{i.name}</Link>} />
      ),
    },
    ...channelCols.filter((c) => !hidden.includes(c)).map<Column<TowerItem>>((ch) => ({
      key: ch, label: channelWord(ch), prefsLabel: channelWord(ch), render: (i) => channelView(i, ch),
    })),
    { key: 'actions', label: '', align: 'right', width: 76, stickyRight: true, render: rowMenu },
  ], [channelCols, hidden, tree.control, held, fba, rows, state.channels]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── States ──
  const read = <ReadError thing="the push status" error={tower.error} shown={!!tower.data} at={tower.at} onRetry={() => void tower.refresh()} reading={tower.loading} />
  const emptyState = tower.error && !tower.data ? read
    : !tower.data ? <span className={s.muted}>Reading…</span>
    : all.length === 0 ? <EmptyState title="All channels in sync" description="No active listings have sync issues." />
    : <EmptyState title="No SKU matches these filters" description={isNeedsYou(state.pushStatus) && !state.channels.length && !state.q ? 'Nothing needs you: no push is dead, failed or clamped.' : 'Try clearing the status or channel filter.'}
        action={<Button size="sm" onClick={clear}>Clear filters</Button>} />

  const strip = (
    <section className={s.pushStrip} aria-label="Push status, every listing">
      <p className={s.muted}><b>Push status, every listing</b> <b className={s.num}>{tower.data ? countTotal : '…'}</b> SKUs · <span className={needYou ? s.dangerText : undefined}>{needYou} need you</span> · counts follow the filters</p>
      <span className={s.statusBar} aria-hidden>
        {PUSH_STATUSES.map((k) => counts[k] > 0 && <span key={k} className={s[`tone_${STATUS_TONE[k] === 'info' ? 'primary' : STATUS_TONE[k] === 'neutral' ? 'neutral' : STATUS_TONE[k]}`]} style={{ flexGrow: counts[k] }} />)}
      </span>
      <span className={s.statusChips}>
        {PUSH_STATUSES.map((k) => (
          <Button key={k} size="xs" variant={state.pushStatus.includes(k) ? 'tonal' : 'secondary'} aria-pressed={state.pushStatus.includes(k)} title={`${STATUS_WORDS[k]}: ${counts[k]}`} onClick={() => toggleStatus(k)}>
            {phone ? <>{STATUS_WORDS[k]} <b className={s.num}>{counts[k]}</b></>
              : <><Pill tone={STATUS_TONE[k]} dot>{STATUS_WORDS[k]}</Pill> <b className={s.num}>{counts[k]}</b> <span className={s.sub}>{pct(counts[k], countTotal)}</span></>}
          </Button>
        ))}
      </span>
    </section>
  )

  const alertBanners = alerts.length > 0 && (
    <div className={s.alerts} role="region" aria-label="Live sync alerts">
      {alerts.map((a, n) => (
        <Banner key={a.id} tone={a.tone} title={a.title} onDismiss={() => dismiss(a.id)}>
          {whenWords(a.at)} · {a.body}{n === 0 ? ` (${n + 1} of ${alerts.length} live ${alerts.length === 1 ? 'alert' : 'alerts'}, newest first, max 5)` : ''}
        </Banner>
      ))}
    </div>
  )

  const searchBox = (
    <Input ref={searchRef} type="search" size="sm" touch={phone} className={phone ? s.phoneSearch : s.search} aria-label="Search SKU"
      placeholder="Search SKU" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
  )
  const toolsEnd = (
    <span className={s.toolRow}>
      <Button size="sm" variant="ghost" onClick={expandAll} heldReason={allGroups.length ? null : 'No variant group on this page'}>Expand all</Button>
      <Button size="sm" variant="ghost" onClick={collapseAll} heldReason={allGroups.length ? null : 'No variant group on this page'}>Collapse all</Button>
      <Button asChild size="sm"><Link href={OUTBOUND_QUEUE_PAGE} title="Opens the outbound queue (dead letters) in Nexus">Dead letters {deadLetters != null && <Pill tone={deadLetters > 0 ? 'danger' : 'neutral'}>{deadLetters}</Pill>}</Link></Button>
      <Button size="sm" variant="primary" heldReason={held} onClick={() => setAsk({ kind: 'retry', channel: retryChannel, rows: retryRows })}><RotateCcw size={13} aria-hidden /> {retryChannel ? `Retry failed · ${channelWord(retryChannel)}…` : 'Retry failed…'}</Button>
      <Button size="sm" onClick={() => { setDraftDensity(density); setColsOpen(true) }} title="Columns, order and density"><Columns3 size={13} aria-hidden /> Columns</Button>
    </span>
  )
  const skus = tower.data ? filtered.length : null
  const total = tower.data ? families.length : null
  const footer = (
    <GridSheetFooter
      count={total == null ? 'Reading…' : `${rangeWords((state.page - 1) * state.pageSize, state.pageSize, total)} products · ${(skus ?? 0).toLocaleString('en-GB')} SKUs`}
      hints={phone ? null : KEY_HINTS}
      touch={phone}
      pager={{
        page: state.page, pageCount: Math.max(1, Math.ceil((total ?? 0) / state.pageSize)), pageSize: state.pageSize, pageSizes: AREA_PAGE_SIZES,
        onPage: (page) => setState((q) => ({ ...q, page })), onPageSize: (size) => setState((q) => ({ ...q, pageSize: size, page: 1 })),
      }}
    />
  )
  const countWords = `${isNeedsYou(state.pushStatus) ? 'Needs you' : `Status: ${statusChipWords(state.pushStatus)}`} · ${skus ?? '…'} ${skus === 1 ? 'SKU' : 'SKUs'}`

  const tooMany = ticked.listingIds.length > PUSH_MAX ? `One push takes at most ${PUSH_MAX.toLocaleString('en-GB')} listings: tick fewer rows` : null
  const pushTicked = (
    <Button size="sm" touch={phone} variant="primary" heldReason={held ?? tooMany} onClick={() => setAsk({ kind: 'resyncMany', listingIds: ticked.listingIds })}><Send size={13} aria-hidden /> Push now…</Button>
  )
  const bulkBar = tickedKeys.size > 0 && (
    <div className={s.bulk} role="region" aria-label="Bulk actions">
      <span className={s.bulkLine}>{pushTickWords(ticked)}</span>
      <div className={s.bulkButtons}>{pushTicked}<Button size="sm" variant="link" onClick={clearTicks}>Clear</Button></div>
    </div>
  )

  const heal = diag.data?.crons?.find((c) => c.name === 'stock-push-heal') ?? null
  const healCard = (
    <section className={s.card} aria-label="Push heal">
      <h2 className={s.cardTitle}>Push heal (every 10 min)</h2>
      <ol className={s.points}>
        <li><span className={s.pointNo}>1</span>One fresh push per dead, stuck or stale quantity row.</li>
        <li><span className={s.pointNo}>2</span>Refused by the channel: once per 24 h. Retryable: at most 3 per 24 h, ≥ 1 h apart.</li>
        <li><span className={s.pointNo}>3</span>Never sends where the cascade would not: held, policy, FBA, Uncounted, draft, account off.</li>
      </ol>
      <p className={s.cardFoot}>
        Last run: {heal?.lastRunAt ? `${whenWords(heal.lastRunAt)}${heal.lastStatus ? ` (${heal.lastStatus.toLowerCase()})` : ''}` : diag.error ? 'only an admin can read it' : '—'}.{' '}
        <span title={HEAL_LATER}>Mode and queued / skipped counts: {HEAL_LATER}</span>
      </p>
    </section>
  )
  const maxProblem = Math.max(1, ...problems.map((p) => p.total))
  const problemsCard = (
    <section className={s.card} aria-label="Push problems by channel">
      <h2 className={s.cardTitle}>Push problems by channel · now</h2>
      <div className={s.problemRows}>
        {problems.map((p) => (
          <span key={p.channel} className={s.problemRow}>
            <span>{channelWord(p.channel)}</span>
            <span className={s.problemBar} aria-hidden><span className={p.dead ? s.tone_danger : s.tone_warning} style={{ width: `${(p.total / maxProblem) * 100}%` }} /></span>
            <span className={p.dead ? s.dangerText : s.small}>{problemWords(p)}</span>
          </span>
        ))}
        {problems.length === 0 && <span className={s.muted}>No channel listed.</span>}
      </div>
      <p className={s.cardFoot}>Clamped = Nexus sent less than asked so it cannot oversell. Per source push health also shows on each channel card (Overview).</p>
    </section>
  )

  const banners = <>
    {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); void tower.refresh() }} reading={tower.loading} />}
    {notice && <Banner tone={notice.tone} title={notice.text} onDismiss={() => setNotice(null)} />}
    {tower.error && tower.data && read}
  </>

  const dialogs = <>
    {preview && <PreviewDialog cell={preview.cell} sku={preview.sku} held={held} onClose={() => setPreview(null)}
      onPush={() => void run({ kind: 'resync', cell: preview.cell, sku: preview.sku })} />}
    {ask && <AskDialog ask={ask} busy={!!busy} onClose={() => { if (!busy) setAsk(null) }} onConfirm={() => void run(ask)} />}
    <PreferencesModal open={colsOpen} onClose={() => setColsOpen(false)} title="Columns"
      allColumns={[{ key: 'product', label: 'Product' }, ...channelCols.map((c) => ({ key: c, label: channelWord(c) }))]}
      defaultVisible={['product', ...channelCols]}
      value={{ ...PREFERENCES_DEFAULTS, visibleColumns: ['product', ...channelCols.filter((c) => !hidden.includes(c))] }}
      pageSizeChoices={[]} sortFieldOptions={[]}
      workspaceSlot={<fieldset className="nds-prefs-set"><legend>Density</legend><GridDensityToggle value={draftDensity} onChange={setDraftDensity} /></fieldset>}
      onConfirm={(next) => { setHidden(channelCols.filter((c) => !next.visibleColumns.includes(c))); setDensity(draftDensity) }} />
  </>

  if (phone) {
    const cardCols: ColDef<TowerItem>[] = [
      { colId: 'name', headerName: 'Product', valueGetter: (p) => p.data?.name ?? '' }, { colId: 'status', headerName: 'Status' }, { colId: 'sku', headerName: 'SKU' },
      ...channelCols.map((c) => ({ colId: c, headerName: channelWord(c) })), { colId: 'actions', headerName: '' },
    ]
    const statusOf = (i: TowerItem) => (i.row ? rowStatus(i.row, state.channels) : worstOf(i.rollup.map((r) => r.status)))
    return (
      <div className={s.phoneStack}>
        {strip}
        {alertBanners}
        {banners}
        {searchBox}
        <GridCardList<TowerItem> touch label="Push status" rows={tower.data ? tree.list : null} rowId={ITEM_KEY} tree={tree.cardTree} photo={(i) => ({ src: i.imageUrl })} columns={cardCols}
          isRowSelectable={(i) => (tickable(i) ? null : NOT_PUSHABLE)}
          selection={{ selected: [...tickedKeys], onChange: (ids) => setTicked(new Set(ids)), actions: <><span className={s.bulkLine}>{pushTickWords(ticked)}</span>{pushTicked}</> }}
          count={<span>{countWords}</span>}
          tools={<span className={s.phoneTools}><FilterBar layout="chips" dimensions={[statusDim, channelDim]} onClear={clear} activeCount={(isNeedsYou(state.pushStatus) ? 0 : 1) + state.channels.length + (state.q ? 1 : 0)} />
            <Button touch heldReason={held} onClick={() => setAsk({ kind: 'retry', channel: retryChannel, rows: retryRows })}>Retry failed…</Button></span>}
          state={(tower.error && !tower.data) || (tower.data && pageItems.length === 0) ? emptyState : null}
          fields={{
            name: { role: 'title', draw: (i) => <span className={s.cardName}><Link href={OLD_PAGES.productEditor(i.productId)} className="nds-cell-title-link">{i.name}</Link></span> },
            status: { role: 'aside', draw: (i) => { const st = statusOf(i); return <Pill tone={STATUS_TONE[st]} dot>{STATUS_WORDS[st]}</Pill> } },
            sku: { role: 'subtitle', draw: (i) => <><span className={s.mono}>{i.sku}</span>{underName(i)}</> },
            ...Object.fromEntries(channelCols.map((ch) => [ch, { role: 'field' as const, label: channelWord(ch), draw: (i: TowerItem) => channelView(i, ch) }])),
            actions: { role: 'footer', hideWhileSelecting: true, draw: rowMenu },
          }}
        />
        {tower.data && footer}
        {healCard}
        {problemsCard}
        <p className={s.muted}>{FOOT}</p>
        <Link href={OUTBOUND_QUEUE_PAGE} className="nds-cell-title-link">Dead letters{deadLetters != null ? ` (${deadLetters})` : ''} <ArrowRight size={12} aria-hidden /></Link>
        {dialogs}
      </div>
    )
  }

  return (
    <div className={s.pushTab}>
      {strip}
      {alertBanners}
      {banners}
      <div className="nds-gridcard">
        <GridToolbar count={<span>{countWords}</span>} right={toolsEnd}>
          <span className={s.toolRow}>
            {searchBox}
            <FilterBar layout="chips" dimensions={[statusDim, channelDim]} onClear={clear} activeCount={filterOn ? 1 : 0} />
          </span>
        </GridToolbar>
        {bulkBar}
        <DataGrid<TowerItem> key={channelCols.filter((c) => !hidden.includes(c)).join(',')} size={DENSITY_SIZE[density]} headerMenus={false}
          columns={columns} rows={tower.error && !tower.data ? [] : pageItems} rowKey={ITEM_KEY} emptyState={emptyState}
          expanded={tree.open} getSubRows={VARIANTS_OF} subRowSelectable
          selectable selected={tickedKeys} onSelectedChange={setTicked} rowSelectable={tickable} rowSelectableHint={rows ? NOT_PUSHABLE : 'Reading which listings are Amazon-managed…'} />
        {tower.data && footer}
      </div>
      <div className={s.pushBelow}>
        {healCard}
        {problemsCard}
      </div>
      <p className={s.muted}>{FOOT}</p>
      {dialogs}
    </div>
  )
}

/** The rows' cells in the picked channels only (the problems card counts what the grid shows). */
function inChannelsOnly(rows: readonly TowerRow[], channels: readonly string[]): TowerRow[] {
  return channels.length ? rows.map((r) => ({ ...r, channels: shownCells(r, channels) })) : [...rows]
}

/** Preview the push: what the next push would set (read only — nothing is pushed or changed). */
function PreviewDialog({ cell, sku, held, onClose, onPush }: { cell: TowerCell; sku: string; held: string | null; onClose: () => void; onPush: () => void }) {
  const [data, setData] = useState<DeltaAnswer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const where = whereWords(cell.channel, cell.marketplace)
  const load = useCallback(async () => {
    setError(null)
    try { setData(await readDelta(sku, cell.channel, cell.marketplace)) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [sku, cell.channel, cell.marketplace])
  useEffect(() => { void load() }, [load])
  const lines = data ? deltaLines(data, where) : []
  const max = Math.max(1, ...lines.map((l) => l.value ?? 0))
  const sentence = data ? deltaSentence(data, where) : null
  return (
    <Modal open onClose={onClose} size="md" title={`Preview the push · ${sku} on ${where}`} subtitle="Read-only preview — nothing is pushed or changed"
      footer={<>
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" heldReason={data?.fbaManaged ? 'Amazon-managed (FBA): Nexus never pushes an FBA number' : held} onClick={onPush}><Send size={13} aria-hidden /> Push now</Button>
      </>}>
      <div className={s.dialogBody}>
        {error ? <Banner tone="danger" title="Could not load delta" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}</Banner>
          : !data ? <p className={s.muted}>Reading…</p> : <>
            <div className={s.deltaRows} role="table" aria-label={`${where} target for ${sku}`}>
              {lines.map((l) => (
                <span key={l.key} className={s.deltaRow} role="row">
                  <span role="cell">{l.label}</span>
                  <span role="cell" className={s.deltaBar} aria-hidden><span className={l.key === 'target' ? s.tone_success : l.key === 'live' ? s.tone_warning : l.key === 'buffer' ? s.tone_neutral : s.tone_primary} style={{ width: `${((l.value ?? 0) / max) * 100}%` }} /></span>
                  <span role="cell" className={s.num}>{l.strong ? <b>{l.value ?? '—'}</b> : l.value ?? '—'}</span>
                </span>
              ))}
            </div>
            {sentence && <Banner tone={sentence.tone} title={sentence.title}>{sentence.body}</Banner>}
            <p className={s.muted}>Read-only preview — nothing is pushed or changed. It reflects what the next FBM sync would set. Push now marks the listing as PENDING and re-queues it for channel sync.</p>
          </>}
      </div>
    </Modal>
  )
}

/** The confirms: Push now (Resync), Suppress / Activate, Retry failed — the old page's words. */
function AskDialog({ ask, busy, onClose, onConfirm }: { ask: Ask; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  if (ask.kind === 'retry') {
    const w = retryWords(ask.channel, ask.rows)
    return (
      <Modal open onClose={onClose} size="md" title={w.title} subtitle={w.subtitle}
        footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={onConfirm} heldReason={busy ? 'Working…' : null}><RotateCcw size={13} aria-hidden /> {w.confirm}</Button></>}>
        <div className={s.dialogBody}><p>{w.description}</p></div>
      </Modal>
    )
  }
  if (ask.kind === 'resyncMany') {
    const w = resyncManyWords(ask.listingIds.length)
    return (
      <Modal open onClose={onClose} size="sm" title={w.title}
        footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="warning" onClick={onConfirm} heldReason={busy ? 'Working…' : null}>Push now</Button></>}>
        <div className={s.dialogBody}><p>{w.description}</p></div>
      </Modal>
    )
  }
  const label = whereWords(ask.cell.channel, ask.cell.marketplace)
  const w = ask.kind === 'resync' ? { ...resyncWords(`${ask.sku} on ${label}`), note: null } : suppressWords(label, ask.activate)
  const confirm = ask.kind === 'resync' ? 'Push now' : ask.activate ? 'Activate' : 'Suppress'
  return (
    <Modal open onClose={onClose} size="sm" title={w.title}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="warning" onClick={onConfirm} heldReason={busy ? 'Working…' : null}>{confirm}</Button></>}>
      <div className={s.dialogBody}><p>{w.description}</p>{w.note && <p className={s.muted}>{w.note}</p>}</div>
    </Modal>
  )
}
