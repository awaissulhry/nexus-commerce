'use client'

/**
 * Outbound › Warehouse routing (`/fulfillment/outbound/routing`, plan U16; boards O32WarehouseRouting, O32bRoutingLog,
 * O32cRoutingTest): which warehouse ships an order, set when its shipment is created.
 *
 *   tabs     Rules (n) · Log (n), `?tab=log`; keys 1–2 pick a tab
 *
 *   header   Test routing (opens the test) · New rule
 *   notice   the last write's answer; a failed read + Try again; no permission
 *   Rules    a GridCard: Priority · Rule (name opens Edit, the note under it) · Matches · Ships from · On (switch) ·
 *            Action (Edit, ⋯ → Delete…); the footer's info icon lists the keys (j / k, Enter edits, Space switches)
 *   Editor   New / Edit routing rule (DS Modal): name, priority, channel, market, ships to, ships from, note, on
 *   Delete…  asks first (DS Modal): Keep it / Delete rule
 *   Test     Test routing (DS Modal): channel, market, ships to → Run the test → "Ships from …", Rule match or Scored,
 *            and the score per warehouse when no rule matched (POST routing-rules/preview: the resolve shipment create runs)
 *
 *   Log      `RoutingLog.tsx`: the filters, the decisions with names; the order number opens the
 *            order's page (/orders/<id>, board O99), Enter on a row opens the order popup here (`?order=`)
 *
 * The rules read and every write need carriers.manage (the API's permission for /fulfillment/routing*); the log read
 * needs orders.routing.manage. The routing writes carry no Idempotency-Key (the API keys none of them): a lost
 * answer says "Outcome unknown" and reads the list again.
 */
import { createElement, memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { AlertTriangle, FlaskConical, MoreHorizontal, Network, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Menu, Modal, Tabs, tabPanelProps, useNarrow, type MenuItemDef } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridSheetFooter, IdentityCell, NexusGrid, keepFromGrid, numericColumn,
  useGridShortcuts, type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Checkbox, Input, Select, Toggle, Tooltip } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, sendCommand } from '@/lib/command-key'
import { usePageKeys } from '@/lib/page-keys'
import { usePageRouter } from '../../../_area/pageRouter'
import { useSearchParams } from 'next/navigation'
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import { withOrder } from '../../_lib/orderParam'
import { crossLinkHref } from '../../../_area/links'
import { outboundHref } from '../../_lib/outboundRoutes'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { needsPermission } from '../../../_lib/heldWords'
import { ReadError } from '../../../_ui/ReadError'
import { MatchesTags, ShipsFrom, TestResult } from './RoutingParts'
import { RoutingLog, useRoutingLog } from './RoutingLog'
import { RoutingFlow } from './RoutingFlow'
import { NO_FILTERS, TABS_LABEL, filtersOf, logQuery, logRows, tabForKey, tabOf, withFilters, withTab, type LogFilters, type RoutingTab } from './routingLogModel'
import {
  CHANNELS, DELETE_WORDS, FOOT_NOTE, KEY_HINTS, PAGE_TITLE, PERMISSION, PERMISSION_NAME, TEST_START, TEST_WORDS,
  FROZEN_HELD, answerFits, blankDraft, channelOptions, countWords, createKeyKept, createNotice, draftBody, draftErrors, draftOf, editorTitle, focusAfterDelete, hasErrors, ruleRows, testBody,
  testView, warehouseOptions, writeNotice,
  type Draft, type Notice, type PreviewAnswer, type RuleRow, type RulesAnswer, type TestInput, type TestRun, type TestView,
} from './routingModel'
import s from './routing.module.css'

const API = '/api/fulfillment/routing-rules'
const ROUTING_PATH = outboundHref('routing')
const TABS_ID = 'routing-tabs'

interface Loaded { answer: RulesAnswer | null; error: string | null; status: number | null }

/** A grid row: the rule as drawn, and whether its controls are held now (and why). */
interface GridRow extends RuleRow { held: string | null }

interface Verbs { edit: (row: GridRow) => void; flip: (row: GridRow) => void; askDelete: (row: GridRow) => void }

/** A write's answer: the status (null = none came) and the body. */
async function send(path: string, init: RequestInit): Promise<{ status: number | null; body: ({ error?: string } & Record<string, unknown>) | null }> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, init)
    return { status: res.status, body: (await res.json().catch(() => null)) as never }
  } catch {
    return { status: null, body: null }
  }
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

// ── Cells (the verbs come through the grid's context, a ref: the columns never change) ──────────────────────────────

type CellProps = ICellRendererParams<GridRow> & { context: { current: Verbs } }

const NameCell = memo(function NameCell({ data, context }: CellProps) {
  if (!data) return null
  return (
    <span onClickCapture={keepFromGrid}>
      <IdentityCell
        noImage
        title={<Button variant="link" size="sm" inline onClick={() => context.current.edit(data)} heldReason={data.held}>{data.name}</Button>}
        sub={data.notes || undefined}
      />
    </span>
  )
})

const MatchesCell = memo(function MatchesCell({ data }: CellProps) {
  return data ? <MatchesTags chips={data.chips} /> : null
})

const ShipsFromCell = memo(function ShipsFromCell({ data }: CellProps) {
  return data ? <ShipsFrom code={data.whCode} name={data.whName} /> : null
})

const OnCell = memo(function OnCell({ data, context }: CellProps) {
  if (!data) return null
  const toggle = (
    <Toggle
      size="sm"
      checked={data.on}
      aria-label={`${data.name} on`}
      aria-disabled={data.held ? true : undefined}
      aria-description={data.held ?? undefined}
      onChange={data.held ? undefined : () => context.current.flip(data)}
    />
  )
  return <span className={s.switch} onClickCapture={keepFromGrid}>{data.held ? <Tooltip label={data.held} portal>{toggle}</Tooltip> : toggle}</span>
})

function rowMenu(data: GridRow, verbs: Verbs): MenuItemDef[] {
  return [data.held
    ? { id: 'delete', label: 'Delete…', icon: <Trash2 size={14} aria-hidden />, disabled: true, description: data.held }
    : { id: 'delete', label: 'Delete…', icon: <Trash2 size={14} aria-hidden />, tone: 'danger', onSelect: () => verbs.askDelete(data) }]
}

const ActionCell = memo(function ActionCell({ data, context }: CellProps) {
  const narrow = useNarrow()
  if (!data) return null
  return (
    <span className={s.actions} onClickCapture={keepFromGrid}>
      <Button size="sm" className={s.touch} onClick={() => context.current.edit(data)} heldReason={data.held}><Pencil size={13} aria-hidden /> Edit</Button>
      <Menu label={<MoreHorizontal size={14} aria-hidden />} items={rowMenu(data, context.current)} align="right" touch={narrow} triggerProps={{ className: `nds-btn sm ${s.touch}`, 'aria-label': `More for ${data.name}` }} />
    </span>
  )
})

/** A phone card's ⋯ alone (audit V): the name opens the editor, as on Shipping rules' cards, so the two lists act alike
 *  and the title keeps the card's width (an Edit button beside it cut "Winter overflow → IT-NOR…"). */
const CardMenu = memo(function CardMenu({ data, context }: CellProps) {
  if (!data) return null
  return <Menu label={<MoreHorizontal size={14} aria-hidden />} items={rowMenu(data, context.current)} align="right" touch triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More for ${data.name}` }} />
})

/** A phone card's title: the name (opens the editor), whole; its note is a line of its own under it, wrapped, never cut. */
const CardName = memo(function CardName({ data, context }: CellProps) {
  if (!data) return null
  return <Button variant="link" size="sm" inline onClick={() => context.current.edit(data)} heldReason={data.held}>{data.name}</Button>
})

/** Space belongs to the page's "Switch on or off" key, not to AG (which would take it and stop it). */
const SPACE_IS_OURS: ColDef<GridRow>['suppressKeyboardEvent'] = (p) => p.event.key === ' ' && !p.editing
const COLUMNS: ColDef<GridRow>[] = ([
  { colId: 'priority', field: 'priority', headerName: 'Priority', ...numericColumn, minWidth: 90, maxWidth: 110 },
  { colId: 'rule', headerName: 'Rule', cellRenderer: NameCell, minWidth: 240, flex: 1.4 },
  { colId: 'matches', headerName: 'Matches', cellRenderer: MatchesCell, minWidth: 180, flex: 1 },
  { colId: 'from', headerName: 'Ships from', cellRenderer: ShipsFromCell, minWidth: 200, flex: 1 },
  { colId: 'on', headerName: 'On', cellRenderer: OnCell, minWidth: 70, maxWidth: 80 },
  { colId: 'action', headerName: 'Action', cellRenderer: ActionCell, minWidth: 150, maxWidth: 160 },
] as ColDef<GridRow>[]).map((c) => ({ ...c, suppressKeyboardEvent: SPACE_IS_OURS }))
/** No column menus (audit V: board O32 draws none, as /rules and /mcf; a ⋮ showed on every header). */
const ROUTING_DEFAULT_COLDEF: ColDef<GridRow> = { suppressHeaderMenuButton: true }
/** The cards' columns: the grid's, with the rule's note as a field of its own (wrapped on the card). */
const CARD_COLUMNS: ColDef<GridRow>[] = [...COLUMNS, { colId: 'notes', headerName: 'Note', field: 'notes' }]
const ROW_ID: NonNullable<NexusGridProps<GridRow>['getRowId']> = (p) => p.data.id

/** A phone card per rule (round 2, L4): the grid's own cells, given the verbs the grid would give them — the name (opens
 *  Edit) · On · ⋯; the note under the name; Priority, Matches and Ships from as fields. */
function cardFields(verbs: { current: Verbs }) {
  const cell = (C: ComponentType<CellProps>) => (row: GridRow) => createElement(C, { data: row, context: verbs } as unknown as CellProps)
  return {
    rule: { role: 'title' as const, draw: cell(CardName) },
    notes: { role: 'subtitle' as const, draw: (row: GridRow) => (row.notes && row.notes !== '—' ? <span className={s.cardNote}>{row.notes}</span> : null) },
    on: { role: 'aside' as const, draw: cell(OnCell) },
    action: { role: 'actions' as const, draw: cell(CardMenu) },
    matches: { draw: cell(MatchesCell) },
    from: { draw: cell(ShipsFromCell) },
  }
}

// ── The page ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export default function RoutingClient() {
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has(PERMISSION)
  const held = canManage ? null : needsPermission(PERMISSION_NAME, 'change warehouse routing')
  const narrow = useNarrow()
  const phone = useCardList()

  // ── The tab (in the address) ──
  const router = usePageRouter()
  const search = useSearchParams()?.toString() ?? ''
  const searchRef = useRef(search)
  searchRef.current = search
  const tab = tabOf(search)
  const orderOpen = new URLSearchParams(search).has('order')
  const goTab = useCallback((next: RoutingTab) => {
    const q = withTab(withOrder(searchRef.current, null), next)
    router.replace(q ? `${ROUTING_PATH}?${q}` : ROUTING_PATH, { scroll: false })
  }, [router])
  // Board O99 (O35OrderDetail ← O32b): the order NUMBER opens the order's page in Orders; Enter on a row opens it here.
  const hrefFor = useCallback((orderId: string) => crossLinkHref('order', orderId), [])
  const openOrder = useCallback((orderId: string) => {
    router.replace(`${ROUTING_PATH}?${withOrder(searchRef.current, orderId)}`, { scroll: false })
  }, [router])
  useOutboundEvents() // once: the stream that brings shipment.created to the reads of the log
  const log = useRoutingLog()
  const filters = useMemo(() => filtersOf(search), [search])
  const goFilters = useCallback((next: Partial<LogFilters>) => {
    const q = withFilters(searchRef.current, next)
    router.replace(q ? `${ROUTING_PATH}?${q}` : ROUTING_PATH, { scroll: false })
  }, [router])
  // The filtered log is a read of its own, over every decision; the last 50 stay for the flow above and the tab's number.
  const query = tab === 'log' ? logQuery(filters) : ''
  const filteredLog = useRoutingLog(query || null)
  const shownLog = query ? filteredLog : log
  // A flow step opens the Log on that step's decisions, without the other filters (its number counts them all); the step
  // already shown lets the filter go.
  const goStep = useCallback((next: string) => {
    const shown = tabOf(searchRef.current) === 'log' && filtersOf(searchRef.current).method === next
    const q = withFilters(withTab(withOrder(searchRef.current, null), 'log'), { ...NO_FILTERS, method: shown ? '' : next })
    router.replace(q ? `${ROUTING_PATH}?${q}` : ROUTING_PATH, { scroll: false })
  }, [router])
  // Opening the Log tab reads the log again (the first read is the page's own).
  const lastTab = useRef(tab)
  const reloadLog = log.reload
  useEffect(() => {
    if (tab === 'log' && lastTab.current !== 'log') reloadLog()
    lastTab.current = tab
  }, [tab, reloadLog])

  // ── The read ──
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      const res = await fetch(`${getBackendUrl()}${API}`, { cache: 'no-store', signal: controller.signal })
      const body = (await res.json().catch(() => null)) as (RulesAnswer & { error?: string }) | null
      if (controller.signal.aborted) return
      // A failed read keeps the rows it has (and says so).
      setLoaded((prev) => (res.ok && body?.rules
        ? { answer: { rules: body.rules, warehouses: body.warehouses ?? [] }, error: null, status: res.status }
        : { answer: prev?.answer ?? null, error: body?.error ?? `Nexus answered ${res.status}.`, status: res.status }))
    } catch (e) {
      if (controller.signal.aborted) return
      setLoaded((prev) => ({ answer: prev?.answer ?? null, error: e instanceof Error ? e.message : 'The routing rules did not answer.', status: null }))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => abort.current?.abort(), [])
  const answer = loaded?.answer ?? null
  const logAnswer = log.read?.answer ?? null
  const flowRows = useMemo(
    () => (logAnswer ? logRows(logAnswer.decisions, answer?.rules ?? [], answer?.warehouses ?? [], logAnswer.warehouses) : null),
    [logAnswer, answer],
  )
  const forbidden = loaded?.status === 403
  const failed = !!loaded?.error && !answer

  const [notice, setNotice] = useState<Notice | null>(null)
  const say = useCallback((n: Notice) => setNotice(n), [])

  // ── The switch: every press acts; a row whose switch is saving is held ('Saving…') until its answer ──
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set())
  const busyRef = useRef(new Set<string>())
  const rows = useMemo<GridRow[]>(
    () => ruleRows(answer).map((r) => ({ ...r, held: held ?? (busyIds.has(r.id) ? 'Saving…' : null) })),
    [answer, held, busyIds],
  )
  const flip = useCallback(async (row: GridRow) => {
    if (busyRef.current.has(row.id)) return // that row's switch is held, and says so
    busyRef.current.add(row.id)
    setBusyIds(new Set(busyRef.current))
    setNotice(null)
    const next = !row.on
    const { status, body } = await send(`${API}/${encodeURIComponent(row.id)}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ isActive: next }) })
    say(writeNotice('switch', row.name, status, body, next))
    await load()
    busyRef.current.delete(row.id)
    setBusyIds(new Set(busyRef.current))
  }, [load, say])

  // ── New / Edit ──
  const [draft, setDraft] = useState<Draft | null>(null)
  const [editing, setEditing] = useState<RuleRow['rule'] | null>(null)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editorNotice, setEditorNotice] = useState<Notice | null>(null)
  // One key per New rule editor: kept while a Save's outcome is unknown (the editor is then frozen), dropped by Cancel.
  const createKey = useRef<CommandKey | null>(null)
  const [frozen, setFrozen] = useState(false)
  const openNew = useCallback(() => {
    setNotice(null)
    setEditing(null)
    setDraft(blankDraft(answer))
    setTried(false)
    setEditorNotice(null)
    setFrozen(false)
    createKey.current = new CommandKey()
  }, [answer])
  const openEdit = useCallback((row: GridRow) => {
    setNotice(null)
    setEditing(row.rule)
    setDraft(draftOf(row.rule))
    setTried(false)
    setEditorNotice(null)
    setFrozen(false)
    createKey.current = null
  }, [])
  const closeEditor = useCallback(() => {
    if (saving) return
    setDraft(null)
    createKey.current = null
    // Cancel after an unknown outcome: the rule may be there; the list shows it.
    if (frozen) { setFrozen(false); void load() }
  }, [saving, frozen, load])
  const lock = frozen ? { 'aria-disabled': true as const, 'aria-description': FROZEN_HELD } : {}
  const errors = draft ? draftErrors(draft) : {}
  const shownErrors = tried ? errors : {}
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { if (!frozen) setDraft((d) => (d ? { ...d, [k]: v } : d)) }
  const save = useCallback(async () => {
    if (!draft || saving) return
    setTried(true)
    if (hasErrors(draftErrors(draft))) return
    setSaving(true)
    setEditorNotice(null)
    const name = draft.name.trim()
    if (!draft.id) {
      // A new rule: keyed. Unknown → the editor stays open and frozen with the same key; Save sends it again.
      const slot = createKey.current ?? (createKey.current = new CommandKey())
      let status: number | null = null
      let body: unknown = null
      try {
        const r = await sendCommand(slot, `${getBackendUrl()}${API}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(draftBody(draft)) })
        status = r.response.status
        body = r.body
      } catch { /* no answer: the key stays */ }
      setSaving(false)
      const n = createNotice(name, status, body)
      if (createKeyKept(status, body)) {
        setFrozen(true)
        setEditorNotice(n)
        return
      }
      setFrozen(false)
      if (status !== null && status >= 400) { setEditorNotice(n); return }
      createKey.current = null
      setDraft(null)
      say(n)
      void load()
      return
    }
    const { status, body } = await send(`${API}/${encodeURIComponent(draft.id)}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(draftBody(draft)) })
    setSaving(false)
    const n = writeNotice('save', name, status, body)
    // A refusal or a lost answer keeps the editor open with its words (a PATCH sent again sets the same values); a gone
    // rule or a success closes it and reads the list again.
    if (status === null || (status >= 400 && status !== 404)) {
      setEditorNotice(n)
      return
    }
    setDraft(null)
    say(n)
    void load()
  }, [draft, saving, load, say])

  // ── Delete… ──
  const [doomed, setDoomed] = useState<GridRow | null>(null)
  const [deleting, setDeleting] = useState(false)
  const askDelete = useCallback((row: GridRow) => { setNotice(null); setDoomed(row) }, [])
  const confirmDelete = useCallback(async () => {
    if (!doomed || deleting) return
    setDeleting(true)
    const ids = rows.map((r) => r.id)
    const { status, body } = await send(`${API}/${encodeURIComponent(doomed.id)}`, { method: 'DELETE' })
    setDeleting(false)
    setDoomed(null)
    say(writeNotice('delete', doomed.name, status, body))
    // Gone (deleted now, or already): the focus goes to the next row, else the previous one, else New rule.
    if (status !== null && (status < 400 || status === 404)) refocus.current = { gone: doomed.id, next: focusAfterDelete(ids, doomed.id) }
    void load()
  }, [doomed, deleting, load, say, rows])
  const refocus = useRef<{ gone: string; next: string | null } | null>(null)

  // ── Test routing ──
  const [testOpen, setTestOpen] = useState(false)
  const [testIn, setTestIn] = useState<TestInput>(TEST_START)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<TestView | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  // An answer counts only for the run and the inputs it was asked for: an edit, a close or a reopen starts a new run.
  const testSeq = useRef(0)
  const testInRef = useRef(testIn)
  testInRef.current = testIn
  const newRun = () => { testSeq.current += 1; setResult(null); setTestError(null); setTesting(false) }
  const setTest = (k: keyof TestInput, v: string) => { setTestIn((t) => ({ ...t, [k]: v })); newRun() }
  const openTest = useCallback(() => { setNotice(null); setTestOpen(true); newRun() }, [])
  const closeTest = useCallback(() => { setTestOpen(false); newRun() }, [])
  const runTest = useCallback(async () => {
    if (testing) return
    newRun()
    setTesting(true)
    const sent: TestRun = { seq: testSeq.current, input: testIn }
    const { status, body } = await send(`${API}/preview`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(testBody(testIn)) })
    if (!answerFits(sent, { seq: testSeq.current, input: testInRef.current })) return // a stale answer is dropped
    setTesting(false)
    if (status === null || status >= 400 || !body) {
      const permission = status === 403 && (!body || body.code === 'forbidden')
      setTestError(permission ? needsPermission(PERMISSION_NAME, 'test warehouse routing') : body?.error ?? (status ? `Nexus answered ${status}.` : 'No answer from Nexus.'))
      return
    }
    setResult(testView(body as unknown as PreviewAnswer, answer?.warehouses ?? [], answer?.rules ?? []))
  }, [testing, testIn, answer])

  // ── The grid, its verbs and keys ──
  const verbs = useRef<Verbs>({ edit: openEdit, flip: (r) => void flip(r), askDelete })
  verbs.current = { edit: openEdit, flip: (r) => void flip(r), askDelete }
  const apiRef = useRef<GridApi<GridRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const onGridReady = useCallback((e: GridReadyEvent<GridRow>) => { apiRef.current = e.api }, [])
  const focusedRow = useCallback((): GridRow | null => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'rule')
  }, [liveApi])
  const hostRef = useRef<HTMLDivElement>(null)
  // After a delete: once the read no longer has the row, focus the next (or previous) row's Rule cell, else New rule.
  useEffect(() => {
    const want = refocus.current
    if (!want || rows.some((r) => r.id === want.gone)) return
    refocus.current = null
    requestAnimationFrame(() => {
      const api = liveApi()
      const index = want.next ? api?.getRowNode(want.next)?.rowIndex : null
      if (api && index != null) {
        api.ensureIndexVisible(index)
        api.setFocusedCell(index, 'rule')
      } else {
        document.querySelector<HTMLElement>('[data-routing-new]')?.focus()
      }
    })
  }, [rows, liveApi])
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'Enter', label: 'Edit', disabled: held ?? false, run: () => { const r = focusedRow(); if (r && !r.held) openEdit(r) } },
    { key: 'Space', label: 'Switch on or off', disabled: held ?? false, run: () => { const r = focusedRow(); if (r && !r.held) void flip(r) } },
  ]
  const modalOpen = !!draft || !!doomed || testOpen || orderOpen
  useGridShortcuts(hostRef, shortcuts, { enabled: tab === 'rules' && !modalOpen, fromPage: true })
  usePageKeys(narrow || tab !== 'rules' ? null : KEY_HINTS)
  // 1–2 pick a tab from anywhere on the page: never while a window is open, while typing, or with a modifier.
  useEffect(() => {
    if (modalOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const next = tabForKey(event.key)
      const el = event.target instanceof HTMLElement ? event.target : null
      if (!next || (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)))) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      goTab(next)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [modalOpen, goTab])

  const newFromHeader = useCallback(() => {
    if (tab !== 'rules') goTab('rules')
    openNew()
  }, [tab, goTab, openNew])
  const readHeld = answer ? null : failed ? (forbidden ? needsPermission(PERMISSION_NAME, 'see warehouse routing') : 'The rules could not be read.') : 'Reading the rules…'
  const pageHeld = held ?? readHeld
  const rule = editing
  const draftWarehouses = useMemo(() => warehouseOptions(answer?.warehouses ?? [], rule), [answer, rule])

  const phoneFields = useMemo(() => cardFields(verbs), [])
  // R-V1: one error per failed read — the card says it when nothing is shown, a warning banner when rules are shown.
  const rulesState = failed ? (forbidden
    ? <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="You cannot see warehouse routing" description={needsPermission(PERMISSION_NAME, 'see and change warehouse routing')} />
    : <ReadError thing="the routing rules" error={loaded?.error} shown={false} onRetry={() => void load()} />
  ) : answer && rows.length === 0 ? (
    <EmptyState
      icon={<Network size={20} aria-hidden />}
      title="No routing rules"
      description="Every order ships from the best-scored warehouse: +10 in the ship-to country, +1 for the default warehouse."
      action={<Button size="sm" variant="primary" onClick={openNew} heldReason={held}><Plus size={13} aria-hidden /> New rule</Button>}
    />
  ) : null

  return (
    <OutboundFrame
      title={PAGE_TITLE}
      // Board O32bRoutingLog: the header keeps Test routing and New rule on the Log tab too. A new rule opens over the
      // Rules tab, where it is added and its notice shows.
      actions={(
        <>
          <Button size="sm" onClick={openTest} heldReason={pageHeld}><FlaskConical size={13} aria-hidden /> Test routing</Button>
          <Button size="sm" variant="primary" data-routing-new onClick={newFromHeader} heldReason={pageHeld}><Plus size={13} aria-hidden /> New rule</Button>
        </>
      )}
    >
      {/* Round 2 (L1): a sheet page — the notices and tabs above at the 16 px inset, the grid docked edge to edge under the
          pinned band; a phone shows cards (L4). */}
      <div className={s.page}>
        <div className={s.above}>
          {tab === 'rules' && notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner>}
          {tab === 'rules' && answer && <ReadError thing="the routing rules" error={loaded?.error} shown onRetry={() => void load()} />}

          {/* Visual pass (boards O32 / O32b): the router's steps with their counts; a step opens the Log on its decisions. */}
          <RoutingFlow
            rows={flowRows}
            read={log.read?.answer ? log.read.answer.decisions.length : null}
            rulesOn={answer ? answer.rules.filter((r) => r.isActive).length : null}
            current={tab === 'log' ? filters.method : ''}
            failed={!!log.read?.error && !log.read.answer}
            onStep={goStep}
          />
          <Tabs
            ariaLabel={TABS_LABEL}
            idBase={TABS_ID}
            tabs={[
              { id: 'rules', label: 'Rules', count: answer ? answer.rules.length : null },
              { id: 'log', label: 'Log', count: log.read?.answer?.total ?? null },
            ]}
            active={tab}
            onChange={(id) => goTab(id as RoutingTab)}
            overflow="scroll"
            touch={narrow}
          />
        </div>
        {tab === 'log' ? (
          <div className={s.panel} {...tabPanelProps(TABS_ID, 'log')}>
            <RoutingLog
              read={shownLog.read}
              reload={shownLog.reload}
              rules={answer?.rules ?? []}
              warehouses={answer?.warehouses ?? []}
              hrefFor={hrefFor}
              openOrder={openOrder}
              keysOn={!modalOpen}
              filters={filters}
              onFilters={goFilters}
            />
          </div>
        ) : (
        <div ref={hostRef} className={phone ? s.cards : s.sheet} {...tabPanelProps(TABS_ID, 'rules')}>
          {phone ? (
            <GridCardList<GridRow>
              label="Routing rules"
              rows={failed || answer ? rows : null}
              rowId={(row) => row.id}
              columns={CARD_COLUMNS}
              fields={phoneFields}
              count={answer ? countWords(answer.rules.length, answer.warehouses.length) : undefined}
              state={failed || (answer && rows.length === 0) ? rulesState : null}
            />
          ) : (
          <GridCard
            dock
            toolbar={<GridToolbar count={answer ? countWords(answer.rules.length, answer.warehouses.length) : undefined} />}
            // The DS's one sheet footer (round 2, L2): the note and the `?` keys.
            footer={<GridSheetFooter count={FOOT_NOTE} hints={narrow ? null : KEY_HINTS} touch={narrow} />}
          >
            {rulesState ?? (!answer ? <GridLoadingOverlay rows={3} /> : (
              <NexusGrid<GridRow>
                fill
                rows="two-line"
                rowData={rows}
                getRowId={ROW_ID}
                columnDefs={COLUMNS}
                defaultColDef={ROUTING_DEFAULT_COLDEF}
                context={verbs}
                suppressCellFocus={false}
                onGridReady={onGridReady}
              />
            ))}
          </GridCard>
          )}
        </div>
        )}
      </div>

      {/* New / Edit */}
      <Modal
        open={!!draft}
        onClose={closeEditor}
        title={editorTitle(draft)}
        subtitle="Empty fields match every order"
        size="md"
        closeHeld={saving ? 'Saving…' : null}
        footer={(
          <>
            <Button onClick={closeEditor} heldReason={saving ? 'Saving…' : null}>Cancel</Button>
            <Button variant="primary" onClick={() => void save()} heldReason={held ?? (saving ? 'Saving…' : null)}>Save rule</Button>
          </>
        )}
      >
        {draft && (
          <div className={s.body}>
            {editorNotice && <Banner tone={editorNotice.tone} title={editorNotice.title} onDismiss={frozen ? undefined : () => setEditorNotice(null)}>{editorNotice.description}</Banner>}
            <div className={s.g2}>
              <Field label="Name" required error={shownErrors.name}>
                <Input {...lock} readOnly={frozen} autoFocus value={draft.name} maxLength={120} placeholder="e.g. Italy orders → IT-MAIN" onChange={(e) => set('name', e.target.value)} />
              </Field>
              <Field label="Priority" hint="Lower is checked first" error={shownErrors.priority}>
                <Input {...lock} readOnly={frozen} inputMode="numeric" value={draft.priority} onChange={(e) => set('priority', e.target.value)} />
              </Field>
            </div>
            <div className={s.g3}>
              <Field label="Channel">
                <Select {...lock} value={draft.channel} onChange={(e) => set('channel', e.target.value)}>
                  {channelOptions(draft.channel).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
              <Field label="Market" hint="One market code">
                <Input {...lock} readOnly={frozen} value={draft.marketplace} maxLength={20} placeholder="e.g. IT" onChange={(e) => set('marketplace', e.target.value)} />
              </Field>
              <Field label="Ships to" hint="One country code">
                <Input {...lock} readOnly={frozen} value={draft.country} maxLength={2} placeholder="e.g. IT" onChange={(e) => set('country', e.target.value)} />
              </Field>
            </div>
            <Field label="Ships from" error={shownErrors.warehouse}>
              <Select {...lock} value={draft.warehouseId} onChange={(e) => set('warehouseId', e.target.value)}>
                {!draft.warehouseId && <option value="">Pick a warehouse</option>}
                {draftWarehouses.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label="Note">
              <Input {...lock} readOnly={frozen} value={draft.notes} maxLength={200} placeholder="Why this rule exists" onChange={(e) => set('notes', e.target.value)} />
            </Field>
            <Checkbox {...lock} checked={draft.active} onChange={(e) => set('active', e.target.checked)} label="Rule is on" />
          </div>
        )}
      </Modal>

      {/* Delete… */}
      <Modal
        open={!!doomed}
        onClose={() => { if (!deleting) setDoomed(null) }}
        title={doomed ? DELETE_WORDS.title(doomed.name) : undefined}
        subtitle={DELETE_WORDS.subtitle}
        size="md"
        closeHeld={deleting ? 'Deleting…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={() => setDoomed(null)} heldReason={deleting ? 'Deleting…' : null}>{DELETE_WORDS.keep}</Button>
            <Button variant="danger" onClick={() => void confirmDelete()} heldReason={held ?? (deleting ? 'Deleting…' : null)}>{DELETE_WORDS.confirm}</Button>
          </>
        )}
      >
        <p className={s.p}>{DELETE_WORDS.body}</p>
      </Modal>

      {/* Test routing */}
      <Modal
        open={testOpen}
        onClose={closeTest}
        title={TEST_WORDS.title}
        subtitle={TEST_WORDS.subtitle}
        size="lg"
        footer={<Button variant="primary" onClick={closeTest}>Done</Button>}
      >
        <div className={s.body}>
          <div className={s.g3}>
            <Field label="Channel">
              <Select value={testIn.channel} onChange={(e) => setTest('channel', e.target.value)}>
                {CHANNELS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label="Market">
              <Input value={testIn.marketplace} maxLength={20} placeholder="e.g. IT" onChange={(e) => setTest('marketplace', e.target.value)} />
            </Field>
            <Field label="Ships to">
              <Input value={testIn.country} maxLength={2} placeholder="e.g. DE" onChange={(e) => setTest('country', e.target.value)} />
            </Field>
          </div>
          <div>
            <Button onClick={() => void runTest()} heldReason={held ?? (testing ? 'Testing…' : null)}><Play size={13} aria-hidden /> Run the test</Button>
          </div>
          {testError && <Banner tone="danger" title="The test did not run">{testError}</Banner>}
          {result ? <TestResult view={result} /> : !testError && <p className={s.p}>{TEST_WORDS.idle}</p>}
        </div>
      </Modal>
    </OutboundFrame>
  )
}
