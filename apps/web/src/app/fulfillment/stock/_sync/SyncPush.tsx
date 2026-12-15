'use client'

/**
 * ISR v2 ST-15 — Stock sync › Push health (`?tab=push`, board S19). Replaces the control tower (control-tower/*), every
 * feature kept:
 *
 *   Status strip   "Push status, every listing": a bar and one chip per status (Dead · Failed · Clamped · Pending · In
 *                  sync · Unknown) with count and share; a chip toggles that status in the filter (the old cards). The
 *                  counts follow the search and the Channel filter (the old cards ignored every filter).
 *   Live alerts    the six SSE sync alerts, newest first, at most five, each dismissible (ControlTowerBanner)
 *   Grid           one row per SKU, variants under their parent (Expand all / Collapse all; a filter opens every group),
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
import { ArrowRight, ChevronDown, ChevronRight, Columns3, Eye, Lock, Pause, Play, RotateCcw, Search, Send } from 'lucide-react'
import { Banner, EmptyState, Modal } from '@/design-system/components'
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
import { DENSITY_SIZE } from '../sync-control/sync-control-shared'
import {
  DEAD_LETTERS_URL, OUTBOUND_QUEUE_PAGE, SYNC_DIAGNOSTICS_URL, orderEventsUrl, patchOfferActive, postResync, postRetryFailed,
  readControlTower, readDelta, type WriteAnswer,
} from './syncPushApi'
import {
  ALERT_TYPES, STATUS_TONE, STATUS_WORDS, addAlert, alertWords, cellKey, deltaLines, deltaSentence, fbaKeys, filterTower,
  groupKeys, isNeedsYou, pct, problemWords, problemsByChannel, resyncWords, retryResultWords, retryWords, rowStatus,
  shownCells, statusChipWords, statusCounts, suppressWords, towerChannels, towerItems, whereWords,
  type DeltaAnswer, type PushAlert, type TowerCell, type TowerItem, type TowerRow,
} from './syncPushModel'
import { channelWord, type Row } from './syncModel'
import { AREA_PAGE_SIZES, DEFAULT_SYNC_PARAMS, NEEDS_YOU, PUSH_STATUSES, type PushStatus, type SyncParams } from './syncParams'
import s from './sync.module.css'

const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'listing.updated', 'product.updated']
const KEY_HINTS: KeyHint[] = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'e', label: 'Expand all' }, { keyLabel: 'r', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Close' }]
const HEAL_LATER = comingLater('the heal job\'s server switch and its queued / skipped counts are not read by any route yet')
const ITEM_KEY = (i: TowerItem) => `${i.kind}:${i.key}`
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
  const pageRows = useMemo(() => filtered.slice((state.page - 1) * state.pageSize, state.page * state.pageSize), [filtered, state.page, state.pageSize])
  const channelCols = useMemo(() => towerChannels(all, state.channels), [all, state.channels])
  const problems = useMemo(() => problemsByChannel(inChannelsOnly(filtered, state.channels), channelCols), [filtered, state.channels, channelCols])
  const filterOn = state.pushStatus.length > 0 || state.channels.length > 0 || !!state.q

  // Groups: closed by default, every group open while a filter narrows the rows (the old page's rule).
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const baseItems = useMemo(() => towerItems(pageRows, new Set(), state.channels), [pageRows, state.channels])
  const allGroups = useMemo(() => groupKeys(baseItems), [baseItems])
  const filterKey = `${state.pushStatus.join(',')}|${state.channels.join(',')}|${state.q}`
  useEffect(() => { setExpanded(state.pushStatus.length || state.channels.length || state.q ? new Set(allGroups) : new Set()) }, [filterKey, tower.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => towerItems(pageRows, expanded, state.channels), [pageRows, expanded, state.channels])
  const toggleGroup = useCallback((key: string) => setExpanded((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n }), [])
  const expandAll = useCallback(() => setExpanded(new Set(allGroups)), [allGroups])
  const collapseAll = useCallback(() => setExpanded(new Set()), [])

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
        const a = await postResync(next.cell.channelListingId)
        const job = typeof a.body?.jobId === 'string' ? ` · job ${a.body.jobId.slice(-6)}` : ''
        answered(a, `Resync queued · ${next.sku} on ${label}${job}`)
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
  }, [answered, dead, tower])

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
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [allGroups, expanded, expandAll, collapseAll])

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
  const cellButtons = (row: TowerRow, c: TowerCell) => {
    const label = `${row.sku} on ${whereWords(c.channel, c.marketplace)}`
    return (
      <span className={s.cellTools}>
        <Button size="xs" variant="quiet" aria-label={`Preview the push of ${label}`} title="Preview the push (read only)" onClick={() => setPreview({ cell: c, sku: row.sku })}><Eye size={13} aria-hidden /></Button>
        <Button size="xs" variant="quiet" aria-label={`Push now: ${label}`} title="Push now (Resync)" heldReason={held} onClick={() => setAsk({ kind: 'resync', cell: c, sku: row.sku })}><Send size={13} aria-hidden /></Button>
        <Button size="xs" variant="quiet" aria-label={`${c.offerActive ? 'Suppress' : 'Activate'} ${label}`} title={c.offerActive ? 'Suppress pushes' : 'Activate pushes'} heldReason={held}
          onClick={() => setAsk({ kind: 'suppress', cell: c, row, activate: !c.offerActive })}>{c.offerActive ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}</Button>
      </span>
    )
  }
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
        {isFba ? <span className={s.sub}><Lock size={11} aria-hidden /> Amazon-managed</span> : cellButtons(row, c)}
      </span>
    )
  }
  const columns = useMemo<Array<Column<TowerItem>>>(() => [
    {
      key: 'product', label: 'Product', width: 240, prefsLabel: 'Product', prefsLocked: true,
      render: (i) => i.kind === 'group' ? (
        <span className={s.product}>
          <Button size="xs" variant="ghost" aria-expanded={expanded.has(i.key)} aria-label={`${expanded.has(i.key) ? 'Hide' : 'Show'} the variants of ${i.label}`} onClick={() => toggleGroup(i.key)}>
            {expanded.has(i.key) ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          </Button>
          <span className={s.productText}><b className={s.mono}>{i.label}</b><span className={s.sub}>{i.members.length} {i.members.length === 1 ? 'variant' : 'variants'}</span></span>
        </span>
      ) : (
        <span className={i.child ? s.pushChild : s.productText}>
          <span className={s.mono}>{i.row.sku}</span>
          {!i.child && i.row.parentSku && <span className={s.sub}>of {i.row.parentSku}</span>}
          {i.row.negativeAvailable && <span className={s.warnText}>Negative qty</span>}
        </span>
      ),
    },
    ...channelCols.filter((c) => !hidden.includes(c)).map<Column<TowerItem>>((ch) => ({
      key: ch, label: channelWord(ch), prefsLabel: channelWord(ch),
      render: (i) => {
        if (i.kind === 'group') {
          const st = i.rollup.find((r) => r.channel === ch)
          return st ? <Pill tone={STATUS_TONE[st.status]} dot>{STATUS_WORDS[st.status]}</Pill> : <span className={s.later}>not listed</span>
        }
        const cells = i.row.channels.filter((c) => c.channel === ch)
        return cells.length ? <span className={s.pushCells}>{cells.map((c) => cellView(i.row, c))}</span> : <span className={s.later}>not listed</span>
      },
    })),
  ], [channelCols, hidden, expanded, toggleGroup, held, fba]) // eslint-disable-line react-hooks/exhaustive-deps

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
  const total = tower.data ? filtered.length : null
  const footer = (
    <GridSheetFooter
      count={total == null ? 'Reading…' : `${rangeWords((state.page - 1) * state.pageSize, state.pageSize, total)} SKUs`}
      hints={phone ? null : KEY_HINTS}
      touch={phone}
      pager={{
        page: state.page, pageCount: Math.max(1, Math.ceil((total ?? 0) / state.pageSize)), pageSize: state.pageSize, pageSizes: AREA_PAGE_SIZES,
        onPage: (page) => setState((q) => ({ ...q, page })), onPageSize: (size) => setState((q) => ({ ...q, pageSize: size, page: 1 })),
      }}
    />
  )
  const countWords = `${isNeedsYou(state.pushStatus) ? 'Needs you' : `Status: ${statusChipWords(state.pushStatus)}`} · ${total ?? '…'} ${total === 1 ? 'SKU' : 'SKUs'}`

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
    const cardCols: ColDef<TowerRow>[] = [{ colId: 'sku', headerName: 'SKU' }, { colId: 'status', headerName: 'Status' }, ...channelCols.map((c) => ({ colId: c, headerName: channelWord(c) }))]
    return (
      <div className={s.phoneStack}>
        {strip}
        {alertBanners}
        {banners}
        {searchBox}
        <GridCardList<TowerRow> touch label="Push status" rows={tower.data ? pageRows : null} rowId={(r) => r.productId} columns={cardCols}
          count={<span>{countWords}</span>}
          tools={<span className={s.phoneTools}><FilterBar layout="chips" dimensions={[statusDim, channelDim]} onClear={clear} activeCount={(isNeedsYou(state.pushStatus) ? 0 : 1) + state.channels.length + (state.q ? 1 : 0)} />
            <Button touch heldReason={held} onClick={() => setAsk({ kind: 'retry', channel: retryChannel, rows: retryRows })}>Retry failed…</Button></span>}
          state={(tower.error && !tower.data) || (tower.data && pageRows.length === 0) ? emptyState : null}
          fields={{
            sku: { role: 'title', draw: (r) => <span className={s.mono}>{r.sku}</span> },
            status: { role: 'aside', draw: (r) => { const st = rowStatus(r, state.channels); return <Pill tone={STATUS_TONE[st]} dot>{STATUS_WORDS[st]}</Pill> } },
            ...Object.fromEntries(channelCols.map((ch) => [ch, {
              role: 'field' as const, label: channelWord(ch),
              draw: (r: TowerRow) => { const cells = shownCells(r, [ch]); return cells.length ? <span className={s.pushCells}>{cells.map((c) => cellView(r, c))}</span> : <span className={s.later}>not listed</span> },
            }])),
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
        <DataGrid<TowerItem> key={channelCols.filter((c) => !hidden.includes(c)).join(',')} size={DENSITY_SIZE[density]} headerMenus={false}
          columns={columns} rows={tower.error && !tower.data ? [] : items} rowKey={ITEM_KEY} emptyState={emptyState} />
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
