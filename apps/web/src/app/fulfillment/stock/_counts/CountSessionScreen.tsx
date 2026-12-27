'use client'

/**
 * ISR v2 ST-8 — one count (`/fulfillment/stock/counts/<id>`; boards S07aCountSession, S07PPhoneCount, S07sCountsStates).
 * Was `/cycle-count/<id>`.
 *
 *   Header   "<name> · <location>" + its status; "Started … · 12 lines from the due list (A 4 · B 5 · C 3) · snapshot 08:40";
 *            right: "Updated 10:42 · live" + Refresh, Start (a draft), Cancel count…, Complete (held while lines are open)
 *   Lines    one bar with Open · Counted · Applied · Ignored chips (a chip filters the lines) + "Only lines that differ"
 *   Note     Apply books counted − on hand NOW in one locked step; a line applies once (a second apply is refused)
 *   Save     the one save line: counts save one at a time in the order typed; "Saving X = 4…", "n waiting"; a failed count
 *            keeps its number on screen with Try again (countSave.ts, 5 tests)
 *   Scan     a SKU (USB scanner, typed, or the camera) jumps to its line and focuses Counted; "Blind" hides the expected
 *   Sheet    tick · Product · At start · On hand now · Counted · Apply books · Status · Apply / Ignore…; ticked lines:
 *            Apply N counted (a confirm with what each line books, from live stock) · Ignore ticked…
 *   Phone    CountPhone: scan → size family → blind count on the pad; Finish → what Apply books → Apply.
 *
 * Live (ST-1 §6.3: the old session had none): the stock events, a 30 s check and a check when the tab comes back read
 * the count and on hand now again; reads stay off the screen while a write is in line (countSave).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, CheckCircle2, Info, Play, RotateCcw } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState, useNarrow, useToast } from '@/design-system/components'
import { CameraScan } from '@/design-system/floor'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSelectionActions, NexusGrid, gridSelection, useGridShortcuts,
  type GridApi, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Input, Tag, Toggle } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import Link from '@/lib/workspaces/Link'
import { windowHref } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { stockLink } from '../_overview/overviewLinks'
import { ConfirmDialog } from '../_reserved/ReservedDialogs'
import { usePublishProductList } from '../_window/productList'
import { countSave, type CountSave } from './countSave'
import { CountPhone } from './CountPhone'
import { applyLine, cancelCount, completeCount, ignoreLine, readCount, readCountMovements, readLiveLevels, recordCount, startCount } from './countsApi'
import { ApplyDialog, ReasonDialog } from './CountsDialogs'
import {
  LINE_FILTERS, LINE_STATUS, applyPreview, autoMix, bookedByLine, clock, countCarriesLive, countName, countStatus,
  filterLines, findLine, lineRow, mixOfLines, parseCounted, refusalWords, signed, when, leftOutWords, unsavedWords,
  type ApiCount, type LineBooking, type LineFilter, type LiveLevel, type WriteResult,
} from './countsModel'
import { SESSION_DEFAULT_COLDEF, sessionColumns, type SessionGridContext, type SessionRow } from './sessionColumns'
import s from './counts.module.css'

const LIST = stockHref('counts')
const ROW_ID: NonNullable<NexusGridProps<SessionRow>['getRowId']> = (p) => p.data.id
// The tick rule sits in the selection itself: the grid does not read its own `isRowSelectable` beside one.
const SELECTION = gridSelection<SessionRow>({ selectAll: 'filtered', isRowSelectable: (n) => !!n.data && (n.data.canApply || n.data.canIgnore) }) as NexusGridProps<SessionRow>['rowSelection']
const READ_WORDS = 'The count read did not answer. Nothing was changed.'
const PAGE_SIZE = 50
const FILTER_TONE: Record<LineFilter, 'neutral' | 'cat-1' | 'good' | 'seq-2'> = { PENDING: 'neutral', COUNTED: 'cat-1', RECONCILED: 'good', IGNORED: 'seq-2' }

type Pending =
  | { kind: 'apply'; rows: SessionRow[] }
  | { kind: 'ignore'; rows: SessionRow[] }
  | { kind: 'cancel' }
  | { kind: 'complete' }

class Refused extends Error { constructor(readonly r: WriteResult) { super(r.error ?? 'refused') } }

/** The day before `iso` (the ledger's day is the operator's zone; a day early never misses the count's first move). */
const isoDay = (iso: string) => { const d = new Date(new Date(iso).getTime() - 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function CountSessionScreen({ countId }: { countId: string }) {
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('stock.count') ? null : needsPermission('Stock: count', 'count, apply or ignore lines')
  const query = search?.toString() ?? ''
  const here = `${LIST}/${encodeURIComponent(countId)}`

  // ── The count, through the one save line ──
  const [data, setData] = useState<ApiCount | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const [failed, setFailed] = useState<Record<string, { value: string; words: string; at: number }>>({})
  const [queue, setQueue] = useState<Array<{ id: string; sku: string; value: string }>>([])
  const [reading, setReading] = useState(false)
  const saveRef = useRef<{ countId: string; save: CountSave } | null>(null)
  if (saveRef.current?.countId !== countId) {
    saveRef.current = {
      countId,
      save: countSave<ApiCount | null>({
        read: () => readCount(countId),
        paint: (count, settled) => {
          setData(count)
          setReadError(null)
          setUpdatedAt(Date.now())
          setReading(false)
          if (settled.length) {
            setDrafts((d) => {
              const next = { ...d }
              for (const { itemId, draft } of settled) if (next[itemId] === draft) delete next[itemId]
              return next
            })
          }
        },
        readFailed: (e) => { setReadError(e instanceof Error ? e.message : String(e)); setReading(false) },
        busy: (ids) => setBusyIds(ids),
      }),
    }
  }
  const save = saveRef.current.save

  // On hand NOW at the count's location, and what applied lines booked. SK-4a: the count read carries both (per line);
  // only an older API needs the two side reads (live levels, the ledger).
  const serverSide = countCarriesLive(data)
  const [live, setLive] = useState<Map<string, LiveLevel> | null>(null)
  const [liveFailed, setLiveFailed] = useState(false)
  const [booked, setBooked] = useState<Map<string, LineBooking> | null>(null)
  const locationId = data?.location?.id ?? null
  const createdAt = data?.createdAt ?? null
  const readSide = useCallback(async () => {
    if (!locationId || !createdAt || serverSide) return
    const [l, m] = await Promise.all([readLiveLevels(locationId), readCountMovements({ from: isoDay(createdAt), locationId })])
    if (l) { setLive(l); setLiveFailed(false) } else setLiveFailed(true)
    if (m && !m.cut) setBooked(bookedByLine(m.moves, countId))
  }, [locationId, createdAt, countId, serverSide])
  const refresh = useCallback(() => { setReading(true); void save.refresh(); void readSide() }, [save, readSide])
  useEffect(() => { if (canView) refresh() }, [canView]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void readSide() }, [readSide, updatedAt])
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void save.refresh() }, 30_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void save.refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [save])
  const { connected } = useListingEvents(canView && streamsEnabled())
  useInvalidationChannel(['stock.adjusted', 'stock.transferred', 'inventory.stock_changed', 'inbound.received'], () => { void save.refresh() })

  // ── Rows ──
  const status = data?.status ?? 'DRAFT'
  const snapshotAt = data?.createdAt ?? new Date().toISOString()
  const allRows: SessionRow[] = useMemo(() => (data?.items ?? []).map((l) => {
    const r = lineRow(l, status, live, booked)
    const typed = { draft: drafts[l.id] ?? null, saving: busyIds.has(l.id), failed: failed[l.id]?.words ?? null }
    return { ...r, ...typed, unsaved: unsavedWords(typed) }
  }), [data, status, live, booked, drafts, busyIds, failed])
  const mix = useMemo(() => mixOfLines(allRows), [allRows])
  const [filter, setFilter] = useState<LineFilter | null>(null)
  const [onlyDiffer, setOnlyDiffer] = useState(false)
  const [blind, setBlind] = useState(false)
  const shown = useMemo(() => filterLines(allRows, filter, onlyDiffer), [allRows, filter, onlyDiffer])
  const differ = allRows.filter((r) => r.books != null && r.books !== 0 && r.canApply && !r.unsaved).length
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const offset = (page - 1) * pageSize < shown.length ? (page - 1) * pageSize : 0
  const rows = useMemo(() => shown.slice(offset, offset + pageSize), [shown, offset, pageSize])
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${here}?${query}` : here, sku), [query, here])
  usePublishProductList('Count', useMemo(() => rows.map((r) => ({ sku: r.sku, productId: r.productId, parentId: null, title: r.title })), [rows]))

  // ── Offline: counts wait on this page, in order, and go when the signal is back ──
  const [online, setOnline] = useState(true)
  const [waiting, setWaiting] = useState<Array<{ row: SessionRow; raw: string; at: number }>>([])
  useEffect(() => {
    setOnline(navigator.onLine)
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // ── Writes: one line, one at a time; one press = one keyed write ──
  const [refusal, setRefusal] = useState<string | null>(null)
  const [last, setLast] = useState<{ sku: string; at: number } | null>(null)
  const record = useCallback(async (row: SessionRow, raw: string, at: number = Date.now()) => {
    const text = raw.trim()
    if (text === '') return
    const v = parseCounted(text)
    if (v == null) { setFailed((f) => ({ ...f, [row.id]: { value: text, words: 'Type a whole number, 0 or more.', at } })); return }
    if (save.held(row.id) === text) return
    setDrafts((d) => ({ ...d, [row.id]: text }))
    if (!navigator.onLine) { setWaiting((w) => [...w.filter((x) => x.row.id !== row.id), { row, raw: text, at }]); return }
    setQueue((q) => [...q, { id: row.id, sku: row.sku, value: text }])
    try {
      await save.write(async () => {
        const a = await recordCount(countId, row.id, v, at)
        if (!a.ok) throw new Refused(a)
      }, { itemId: row.id, draft: text })
      setFailed((f) => { const n = { ...f }; delete n[row.id]; return n })
      setLast({ sku: row.sku, at: Date.now() })
    } catch (e) {
      const r = e instanceof Refused ? e.r : { ok: false, status: 0, code: null, error: null }
      setFailed((f) => ({ ...f, [row.id]: { value: text, words: r.status === 0 ? 'no answer' : r.error ?? `HTTP ${r.status}`, at } }))
    } finally {
      setQueue((q) => { const i = q.findIndex((x) => x.id === row.id && x.value === text); return i < 0 ? q : [...q.slice(0, i), ...q.slice(i + 1)] })
    }
  }, [save, countId])
  useEffect(() => {
    if (!online || waiting.length === 0) return
    const list = waiting
    setWaiting([])
    void (async () => { for (const w of list) await record(w.row, w.raw, w.at) })()
  }, [online, waiting, record])

  const runApply = useCallback(async (list: SessionRow[]) => {
    const refused: string[] = []
    let net = 0
    for (const row of list) {
      try {
        await save.write(async () => {
          const a = await applyLine(countId, row.id, row.counted)
          if (!a.ok) throw new Refused(a)
        }, { itemId: row.id })
        net += row.books ?? 0
      } catch (e) {
        refused.push(`${row.sku}: ${refusalWords('Apply', e instanceof Refused ? e.r : { ok: false, status: 0, code: null, error: null })}`)
      }
    }
    setPending(null)
    liveApi()?.deselectAll()
    setTicked([])
    if (refused.length) setRefusal(refused.length === 1 ? refused[0] : `${list.length - refused.length} of ${list.length} applied · ${refused.join(' · ')}`)
    else { setRefusal(null); toast(list.length === 1 ? `${list[0].sku} applied: the shelf is ${list[0].after}` : `${list.length} lines applied · net about ${signed(net)} (the server booked against live stock)`, 'success') }
    void (serverSide ? save.refresh() : readSide())
  }, [save, countId, toast, readSide, serverSide]) // eslint-disable-line react-hooks/exhaustive-deps
  const runIgnore = useCallback(async (list: SessionRow[], why: string | null) => {
    const refused: string[] = []
    for (const row of list) {
      try {
        await save.write(async () => {
          const a = await ignoreLine(countId, row.id, why)
          if (!a.ok) throw new Refused(a)
        }, { itemId: row.id })
      } catch (e) {
        refused.push(`${row.sku}: ${refusalWords('Ignore', e instanceof Refused ? e.r : { ok: false, status: 0, code: null, error: null })}`)
      }
    }
    setPending(null)
    liveApi()?.deselectAll()
    setTicked([])
    if (refused.length) setRefusal(refused.join(' · '))
    else { setRefusal(null); toast(list.length === 1 ? `${list[0].sku} ignored: it books nothing and stays due` : `${list.length} lines ignored`, 'success') }
  }, [save, countId, toast]) // eslint-disable-line react-hooks/exhaustive-deps
  const [top, setTop] = useState<string | null>(null)
  const runTop = useCallback(async (kind: 'start' | 'complete' | 'cancel', reason?: string | null) => {
    setTop(kind)
    try {
      await save.write(async () => {
        const a = kind === 'start' ? await startCount(countId) : kind === 'complete' ? await completeCount(countId) : await cancelCount(countId, reason ?? null)
        if (!a.ok) throw new Refused(a)
      })
      setRefusal(null)
      toast(kind === 'start' ? 'Count started: type or scan what is on the shelf' : kind === 'complete' ? 'Count completed: its products count as checked' : 'Count cancelled: applied lines stay applied', 'success')
    } catch (e) {
      setRefusal(refusalWords(kind === 'start' ? 'Start' : kind === 'complete' ? 'Complete' : 'Cancel', e instanceof Refused ? e.r : { ok: false, status: 0, code: null, error: null }))
    } finally {
      setTop(null)
      setPending(null)
    }
  }, [save, countId, toast])

  // ── The grid ──
  const [pending, setPending] = useState<Pending | null>(null)
  const apiRef = useRef<GridApi<SessionRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const hostRef = useRef<HTMLDivElement | null>(null)
  const scanRef = useRef<HTMLInputElement | null>(null)
  const ctxRef = useRef<SessionGridContext>(null as unknown as SessionGridContext)
  ctxRef.current = {
    snapshotAt,
    productHref,
    movementHref: (sku) => stockLink('movements', { q: sku, reason: 'count' }) ?? '/fulfillment/stock/movements',
    ledgerRead: serverSide || booked != null,
    held: writeHeld,
    onRecord: (row, raw) => void record(row, raw),
    onApply: (row) => setPending({ kind: 'apply', rows: [row] }),
    onIgnore: (row) => setPending({ kind: 'ignore', rows: [row] }),
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const columnDefs = useMemo(() => sessionColumns(snapshotAt, blind), [snapshotAt, blind])
  useEffect(() => { liveApi()?.refreshCells({ columns: ['counted', 'action', 'status'], force: true }) }, [writeHeld, booked, liveApi])
  const [ticked, setTicked] = useState<string[]>([])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<SessionRow>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const onGridReady = useCallback<NonNullable<NexusGridProps<SessionRow>['onGridReady']>>((e) => { apiRef.current = e.api }, [])
  const tickedRows = useMemo(() => allRows.filter((r) => ticked.includes(r.id)), [allRows, ticked])

  // ── Scan to jump ──
  const [code, setCode] = useState('')
  const jump = useCallback((raw: string) => {
    const hit = findLine(allRows, raw)
    if (!hit) { toast(`${raw.trim()} is not in this count`, 'danger'); return }
    if (!hit.editable) { toast(`${hit.sku} is ${hit.statusWords.toLowerCase()} already`, 'success'); return }
    if (!filterLines([hit], filter, onlyDiffer).length) { setFilter(null); setOnlyDiffer(false) }
    const at = filterLines(allRows, null, false).findIndex((r) => r.id === hit.id)
    if (filter || onlyDiffer || at >= offset + pageSize || at < offset) setPage(Math.floor(Math.max(0, at) / pageSize) + 1)
    window.setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>(`input[data-count-input="${hit.id}"]`)
      if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); el.select() }
    }, 60)
  }, [allRows, filter, onlyDiffer, offset, pageSize, toast])

  // ── Keys (S07a: / Scan · J Next · K Previous · X Tick · Enter Type the count · A Apply · I Ignore · Esc Clear) ──
  const focusedRow = () => { const i = liveApi()?.getFocusedCell()?.rowIndex; return i == null ? null : rows[i] ?? null }
  const move = (step: number) => {
    const a = liveApi()
    if (!a || rows.length === 0) return
    const at = a.getFocusedCell()?.rowIndex ?? -1
    const next = Math.max(0, Math.min(rows.length - 1, at + step))
    a.ensureIndexVisible(next)
    a.setFocusedCell(next, 'product')
  }
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Scan or search', run: (e) => { e.preventDefault(); scanRef.current?.focus() } },
    { key: 'j', label: 'Next line', run: () => move(1), repeat: true },
    { key: 'k', label: 'Previous line', run: () => move(-1), repeat: true },
    { key: 'x', label: 'Tick', run: () => { const r = focusedRow(); const node = r ? liveApi()?.getRowNode(r.id) : null; if (node?.selectable) node.setSelected(!node.isSelected()) } },
    { key: 'Enter', label: 'Type the count', run: () => { const r = focusedRow(); if (r) document.querySelector<HTMLInputElement>(`input[data-count-input="${r.id}"]`)?.focus() } },
    { key: 'a', label: 'Apply the line', run: () => { const r = focusedRow(); if (r?.canApply && !writeHeld) { if (r.unsaved) toast(`${r.sku}: ${r.unsaved}`, 'warning'); else setPending({ kind: 'apply', rows: [r] }) } } },
    { key: 'i', label: 'Ignore', run: () => { const r = focusedRow(); if (r?.canIgnore && !writeHeld) setPending({ kind: 'ignore', rows: [r] }) } },
    { key: 'r', label: 'Refresh', run: () => refresh() },
    { key: 'Escape', label: 'Clear', run: () => { liveApi()?.deselectAll(); setTicked([]) } },
  ]
  // The host draws once the count is read: bind the keys then.
  useGridShortcuts(hostRef, shortcuts, { fromPage: true, enabled: !!data && !phone })
  const keyHints = [
    { keyLabel: '/', label: 'Scan or search' }, { keyLabel: 'J', label: 'Next line' }, { keyLabel: 'K', label: 'Previous line' },
    { keyLabel: 'X', label: 'Tick' }, { keyLabel: 'Enter', label: 'Type the count' }, { keyLabel: 'A', label: 'Apply the line' },
    { keyLabel: 'I', label: 'Ignore' }, { keyLabel: 'R', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Clear' },
  ]

  // ── Header ──
  const name = countName(data?.notes)
  const code_ = data?.location?.code ?? '—'
  const st = countStatus(status)
  const unresolved = mix.open + mix.counted
  const busyTop = top ? (top === 'start' ? 'Starting…' : top === 'complete' ? 'Completing…' : 'Cancelling…') : null
  const completeHeld = writeHeld ?? busyTop ?? (unresolved ? `${unresolved} ${unresolved === 1 ? 'line is' : 'lines are'} still open: apply or ignore ${unresolved === 1 ? 'it' : 'them'}, then Complete.` : null)
  const mixWords = autoMix(data?.notes)
  const subtitle = data ? [
    status === 'COMPLETED' && data.completedAt ? `Completed ${when(data.completedAt, Date.now())}`
      : status === 'CANCELLED' ? `Cancelled${data.cancelledAt ? ` ${when(data.cancelledAt, Date.now())}` : ''}${data.cancelledReason ? `: “${data.cancelledReason}”` : ''}`
        : data.startedAt ? `Started ${when(data.startedAt, Date.now())}` : `Made ${when(data.createdAt, Date.now())} · not started`,
    `${data.items.length} ${data.items.length === 1 ? 'line' : 'lines'}${mixWords ? ` from the due list (${mixWords})` : ''}`,
    `snapshot ${clock(data.createdAt)}`,
  ].join(' · ') : undefined
  const title = data ? <span className={s.productLine}>{phone ? `Count ${code_}` : `${name} · ${code_}`}{!phone && <Tag tone={st.tone}>{st.words}</Tag>}</span> : 'Count'
  const [finishing, setFinishing] = useState(false)
  const actions = data && (
    <span className={s.headerEnd}>
      {phone
        ? <>
            <RefreshButton phone reading={reading} onRefresh={refresh} />
            {status === 'IN_PROGRESS' && <Button touch onClick={() => setFinishing((f) => !f)}>{finishing ? 'Keep counting' : 'Finish'}</Button>}
          </>
        : <LiveNote updatedAt={updatedAt} live={connected} failed={!!readError && !!data} reading={reading} onRefresh={refresh} />}
      {!phone && (status === 'DRAFT' || status === 'IN_PROGRESS') && <Button size="sm" heldReason={writeHeld ?? busyTop} onClick={() => setPending({ kind: 'cancel' })}><Ban size={14} aria-hidden /> Cancel count…</Button>}
      {!phone && status === 'DRAFT' && <Button size="sm" variant="primary" heldReason={writeHeld ?? busyTop} onClick={() => void runTop('start')}><Play size={14} aria-hidden /> Start</Button>}
      {!phone && status === 'IN_PROGRESS' && <Button size="sm" variant="primary" heldReason={completeHeld} onClick={() => setPending({ kind: 'complete' })}><CheckCircle2 size={14} aria-hidden /> Complete</Button>}
    </span>
  )

  // ── Dialogs ──
  const dialogs = pending && (
    pending.kind === 'apply'
      ? <ApplyDialog preview={applyPreview(pending.rows)} locationCode={code_} atStartOf={(id) => allRows.find((r) => r.id === id)?.atStart ?? 0} onConfirm={() => runApply(pending.rows.filter((r) => r.canApply && r.now != null && !r.unsaved))} onClose={() => setPending(null)} />
      : pending.kind === 'ignore'
        ? <ReasonDialog
            title={pending.rows.length === 1 ? `Ignore ${pending.rows[0].sku}?` : `Ignore ${pending.rows.length} lines?`}
            subtitle={`Books nothing. The ${pending.rows.length === 1 ? 'product stays' : 'products stay'} due.`}
            label="Why (kept in the count)" confirm={pending.rows.length === 1 ? 'Ignore the line' : `Ignore ${pending.rows.length} lines`} cancel="Back" busyWords="Ignoring…"
            onConfirm={(why) => runIgnore(pending.rows, why)} onClose={() => setPending(null)} />
        : pending.kind === 'cancel'
          ? <ReasonDialog danger title="Cancel this count?"
              subtitle={`${mix.applied} ${mix.applied === 1 ? 'line' : 'lines'} already applied stay applied. Counted lines not applied change nothing.`}
              label="Reason" confirm="Cancel count" cancel="Keep counting" busyWords="Cancelling…"
              onConfirm={(why) => runTop('cancel', why)} onClose={() => setPending(null)} />
          : <ConfirmDialog title="Complete this count?" subtitle={`Every line is applied or ignored. Its products count as checked from now, for the ABC due list. Net booked by this count: ${serverSide ? signed(data?.bookedNet ?? 0) : booked ? signed([...booked.values()].reduce((t, b) => t + b.change, 0)) : '—'}.`}
              confirm="Complete" cancel="Keep it open" busyWords="Completing…" onConfirm={() => runTop('complete')} onClose={() => setPending(null)} />
  )

  // ── States (S07s) ──
  if (!canView) {
    return (
      <StockFrame kind="page" title="Count">
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see counts')} /></div>
      </StockFrame>
    )
  }
  if (!data) {
    const notFound = readError === 'NOT_FOUND'
    return (
      <StockFrame kind="page" title="Count" crumb="Count">
        <div className={s.emptyCentre}>
          {notFound
            ? <EmptyState title="This count does not exist" description="It may belong to another business, or the link is wrong." action={<Button asChild><Link href={LIST}>Back to Counts</Link></Button>} />
            : readError ? <ReadError thing="the count" error={READ_WORDS} shown={false} onRetry={refresh} reading={reading} />
              : <GridLoadingOverlay rows={6} />}
        </div>
      </StockFrame>
    )
  }

  // It stands here from the start of the count: a line that came with every number typed pushed the whole table down and up again.
  const quiet = queue.length === 0 && Object.keys(failed).length === 0
  const saveLine = status === 'IN_PROGRESS' && !writeHeld && (
    <div className={s.saveLine} role="status" aria-live="polite">
      {queue.length > 0 && <><RotateCcw size={14} aria-hidden /><b>Saving {queue[0].sku} = {queue[0].value}…</b><span className={s.saveLineWords}>{queue.length > 1 ? `${queue.length - 1} waiting · ` : ''}counts save one at a time, in the order you typed</span></>}
      {Object.entries(failed).slice(0, 1).map(([id, f]) => {
        const row = allRows.find((r) => r.id === id)
        return (
          <span key={id} className={s.saveLineFailed}>
            {row?.sku ?? 'A line'} not saved ({f.words}) · your {f.value} is kept
            {row && row.editable && parseCounted(f.value) != null && <Button size="sm" heldReason={writeHeld} onClick={() => void record(row, f.value, f.at)}><RotateCcw size={13} aria-hidden /> Try again</Button>}
          </span>
        )
      })}
      {quiet && <span className={s.saveLineWords}>{waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'count waits' : 'counts wait'} for the signal` : last ? `Last: ${last.sku} · saved ${clock(last.at)}` : 'Each count saves by itself: press Enter or leave the field.'}</span>}
    </div>
  )

  const banners = (
    <>
      {refusal && <ConflictBanner sentence={refusal} onReload={() => { setRefusal(null); refresh() }} reading={reading} />}
      {readError && <RefreshFailedBanner thing="the count" error={READ_WORDS} at={updatedAt} onRetry={refresh} reading={reading} />}
      {liveFailed && !serverSide && <Banner tone="warning" title="On hand now was not read">Apply waits until it is: refresh to try again. The counts you type still save.</Banner>}
      {writeHeld && authStatus === 'authed' && <Banner tone="info" title="View only">You can see this count and its results. Counting, applying and starting need the Stock: count permission.</Banner>}
    </>
  )

  if (phone) {
    return (
      <StockFrame kind="page" title={title} crumb={`${name} ${code_}`} actions={actions}>
        <div ref={hostRef}>
          <div className={s.above}>{banners}{saveLine}</div>
          <CountPhone
            rows={allRows}
            status={status}
            held={writeHeld}
            productHref={productHref}
            onRecord={(row, raw) => void record(row, raw)}
            onApply={(list) => setPending({ kind: 'apply', rows: list })}
            onStart={() => void runTop('start')}
            startHeld={writeHeld ?? busyTop}
            online={online}
            waiting={waiting.length}
            finishing={finishing}
            onFinishing={setFinishing}
            onScanMiss={(c, why) => toast(`${c} ${why}`, 'danger')}
          />
          {dialogs}
        </div>
      </StockFrame>
    )
  }

  const preview = applyPreview(tickedRows)
  const toolbar = ticked.length > 0 ? (
    <GridToolbar
      count={<><b>{ticked.length}</b> ticked <span className={s.muted}>counted lines: {preview.lines.map((l) => signed(l.books)).join(' · ') || 'none'} against on hand now{preview.unsaved ? ` · ${leftOutWords(preview.unsaved)}` : ''}</span></>}
      right={<Button size="sm" onClick={() => { liveApi()?.deselectAll(); setTicked([]) }}>Clear</Button>}
    >
      <GridSelectionActions>
        <Button size="sm" heldReason={writeHeld ?? (tickedRows.some((r) => r.canIgnore && !r.unsaved) ? null : 'No ticked line can be ignored.')} onClick={() => setPending({ kind: 'ignore', rows: tickedRows.filter((r) => r.canIgnore && !r.unsaved) })}>Ignore ticked…</Button>
        <Button size="sm" variant="primary" heldReason={writeHeld ?? (preview.lines.length ? null : preview.unsaved ? leftOutWords(preview.unsaved) : 'Tick counted lines to apply them.')} onClick={() => setPending({ kind: 'apply', rows: tickedRows.filter((r) => r.canApply) })}><CheckCircle2 size={14} aria-hidden /> {`Apply ${preview.lines.length} counted`}</Button>
      </GridSelectionActions>
    </GridToolbar>
  ) : (
    <GridToolbar
      count={<><b>{shown.length}</b> {shown.length === 1 ? 'line' : 'lines'}{filter || onlyDiffer ? ' match' : ''}</>}
      right={<Button size="sm" variant={onlyDiffer ? 'primary' : 'secondary'} aria-pressed={onlyDiffer} onClick={() => { setOnlyDiffer((v) => !v); setPage(1) }}>{`Only lines that differ (${differ})`}</Button>}
    />
  )
  let body
  if (rows.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay title="No line matches" message="Clear the line filter to see every line." action={{ label: 'Clear the filter', onClick: () => { setFilter(null); setOnlyDiffer(false) } }} /></div>
  else body = (
    <NexusGrid<SessionRow>
      rows="two-line"
      density="compact"
      domLayout="autoHeight"
      rowData={rows}
      getRowId={ROW_ID}
      columnDefs={columnDefs}
      defaultColDef={SESSION_DEFAULT_COLDEF}
      context={context}
      rowSelection={status === 'IN_PROGRESS' && !writeHeld ? SELECTION : undefined}
      suppressCellFocus={false}
      onGridReady={onGridReady}
      onSelectionChanged={onSelectionChanged}
    />
  )

  return (
    <StockFrame kind="page" title={title} subtitle={subtitle} crumb={`${name} ${code_}`} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {banners}
          <StageBar
            label="Lines"
            title="Lines"
            summary={<><b>{allRows.length}</b> lines · {mix.applied} applied · <b>{mix.counted}</b> counted, not applied · {mix.ignored} ignored · {mix.open} open</>}
            noun="lines"
            selected={filter}
            onSelect={(id) => { setFilter((id as LineFilter | null) ?? null); setPage(1) }}
            segments={LINE_FILTERS.map((f) => ({ id: f, label: LINE_STATUS[f].words, value: f === 'PENDING' ? mix.open : f === 'COUNTED' ? mix.counted : f === 'RECONCILED' ? mix.applied : mix.ignored, tone: FILTER_TONE[f] }))}
          />
          {status === 'IN_PROGRESS' && (
            <Banner tone="info" icon={<Info size={16} aria-hidden />} title="Apply sets the shelf to the number you counted">
              What came or left after you counted a line stays as it is: count 10, sell 3, apply, and the shelf is 7. Apply a line soon after you count it. A line applies once: a second apply, here or on a phone, is refused and books nothing.
            </Banner>
          )}
          {status === 'DRAFT' && <Banner tone="info" title="This count has not started">Start it at the shelf. The expected numbers were noted at {clock(snapshotAt)}; what comes or leaves after that is not lost.</Banner>}
          {saveLine}
          {status === 'IN_PROGRESS' && (
            <div className={s.scanCard}>
              <form className={s.scanField} onSubmit={(e) => { e.preventDefault(); if (code.trim()) { jump(code); setCode('') } }}>
                <label className={s.twoLine}>
                  <b>Scan to jump</b>
                  <Input ref={scanRef} size="sm" type="search" aria-label="Scan or type a SKU" placeholder="Scan or type a SKU (USB scanner or camera)" value={code} onChange={(e) => setCode(e.target.value)} />
                  <span className={s.sub}>An exact SKU match jumps to its line and focuses Counted.</span>
                </label>
                <CameraScan trigger="icon" onScan={jump} heldReason={writeHeld} />
              </form>
              <span className={s.scanEnd}>
                <Toggle checked={blind} onChange={setBlind} aria-label="Blind: hide the expected numbers" />
                <span>Blind: hide the expected numbers</span>
              </span>
            </div>
          )}
        </div>
        <div className={s.sheet}>
          <GridCard toolbar={toolbar} footer={(
            <AreaGridFooter offset={offset} pageSize={pageSize} total={shown.length}
              onPage={(o) => setPage(Math.floor(o / pageSize) + 1)} onPageSize={(n) => { setPageSize(n); setPage(1) }} hints={keyHints} />
          )}>{body}</GridCard>
          {status === 'IN_PROGRESS' && unresolved > 0 && <p className={s.note}><b>{unresolved}</b> still open: Complete waits for them.</p>}
        </div>
        {dialogs}
      </div>
    </StockFrame>
  )
}
