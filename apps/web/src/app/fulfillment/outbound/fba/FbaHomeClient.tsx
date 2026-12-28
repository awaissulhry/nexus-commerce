'use client'

/**
 * Outbound › FBA — the ONE FBA home (`/fulfillment/outbound/fba`, visual pass spec P2 §A1–A2; boards O25FbaShipments,
 * O25FbaShipmentsPhone; FBA v3 header F30 / F42).
 *
 *   header      "FBA" · the live note "Updated 08:31 · live" + Refresh · the automation pill (level · next run; its menu:
 *               the level Off · Watch · Propose · Auto within limits, Proposals, Rules) · Emergency stop (FB-17: asks
 *               once, "." opens it; `StopVoidDialogs`) · Print labels · New draft (phone: stop, + and a ⋯ menu with
 *               Print labels and the automation)
 *   views       Today · Shipments · Proposals · SKUs · Rules · Run log (link tabs, keys 1–6) · the read ages at the right
 *   Today       the landing view (`views/TodayView`, FW-20): only what needs a person, then what ran by itself
 *   Shipments   the 5-lane board (`FbaBoard`)
 *   windows     `?plan=<id>&tab=` the plan window (`FbaPlanModal`) on top of any view; `?do=` a card's action asks there;
 *               `?exception=<id>` the exception window (`ExceptionWindow`, FW-22, F36) on top of any view
 *   All exceptions  `?exceptions=all[&code=]` on Today (FW-22, F35): every open exception card (`ExceptionsList`)
 *
 * The address is the state (`fbaHome.ts`). Reads: GET /api/fba/inbound/plans (drafts, active, done — 100 each, the board's
 * whole picture), GET /api/fba/inbound/automation (the pill and the tab counts), the Restock report's status (the read age),
 * GET /api/fba/inbound/automation/today (Today, its tab count, the live note and the read ages; `useAreaLive`).
 * Live: the server's plan event re-reads the board and the open plan (coalesced); while the job moves a plan, every 8 s.
 * Today re-reads on the FBA events (fba.automation_changed), supply.status_changed (outbound stream) and every 30 s;
 * All exceptions and the exception window re-read on fba.automation_changed (GET …/automation/exceptions[/:id]).
 * A person without "Manage FBA inbound" sees every card and held buttons that say why.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Barcode, ChevronDown, CircleStop, MoreHorizontal, Plus } from 'lucide-react'
import { useSearchParams } from 'next/navigation'

import { FBA_PLAN_VIEWS, FBA_SEND_COPY, type FbaPlanView } from '@nexus/shared/fba-send'

import { Banner, Menu, Tabs, useNarrow } from '@/design-system/components'
import { LiveNote, type DetailNav } from '@/design-system/patterns'
import { Button, Pill } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'

import {
  FBA_ROUTES, commandSlot, isFbaPlanEvent, planProductIds, readOnePlanAnswer, readPlanAnswer, readPlanListAnswer,
} from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { usePageKeys } from '@/lib/page-keys'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { useSupplyStatusChanged } from '../../_area/supply/useSupplyLive'
import { OutboundFrame } from '../_shell/OutboundShell'
import { outboundHref } from '../_lib/outboundRoutes'
import { FbaBoard } from './FbaBoard'
import { FbaPlanModal } from './FbaPlanModal'
import { NewSendPicker, startSendNow } from './send/NewSend'
import { boardOrder, buildBoard, type BoardCard, type CardActionId, type Lane } from './fbaBoardModel'
import {
  FBA_HOME_VIEWS, HOME_COPY, VIEW_KEYS, VIEW_LABEL, automationPill, fbaSkusHeader, headerAges, needsViewWritten, parseHomeParams, pollsFor, readAutomationHome, restockAge, viewIsBuilt, withHomeParams,
  type AutomationHomeAnswer, type FbaHomeParams, type FbaHomeView, type StockRead,
} from './fbaHome'
import ProposalsView from './views/ProposalsView'
import RulesView from './views/RulesView'
import RunsView from './views/RunsView'
import SkusView from './views/SkusView'
import TodayView from './views/TodayView'
import { TODAY_ROUTE, needsCount, parseToday, readAgesWords } from './views/today/todayModel'
import { useStopAndVoid } from './views/today/StopVoidDialogs'
import { useLevelControl } from './views/today/useLevelControl'
import { withViewParams, type FbaViewContext } from './views/viewContext'
import { ExceptionWindow } from './views/exceptions/ExceptionWindow'
import { ExceptionsList } from './views/exceptions/ExceptionsList'
import { codeFilter, exceptionsListRoute, listCards, readExceptionList } from './views/exceptions/exceptionsModel'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useGet } from './views/useGet'
import { NO_PERMISSION, NOTICES, PAGE_COPY, fnskuHref, readCopy, withoutCodeNames, writeOutcome, type Notice } from './fbaShipments'
import { ReadError } from '../../_ui/ReadError'
import { readFailedTitle } from '../../_lib/readErrorWords'
import s from './fbaHome.module.css'

const FBA_PATH = outboundHref('fbaShipments')
const AUTOMATION_ROUTE = '/api/fba/inbound/automation'
const RESTOCK_STATUS_ROUTE = '/api/fulfillment/replenishment/fba-restock/status'
const SKUS_ROUTE = '/api/fulfillment/replenishment/fba'
const READ_LIMIT = 100
const LIVE_DEBOUNCE_MS = 400
const RUNNING_POLL_MS = 8_000
const TIME_ZONE = 'Europe/Rome'
/** A burst of supply.status_changed (a receipt moves many SKUs) reads Today once. */
const SUPPLY_DEBOUNCE_MS = 1_000

/** A view's own address in the home (the automation menu and the phone menu link to them). */
const VIEW_HREF = (view: Exclude<FbaHomeView, 'today' | 'shipments'>, extra = '') => `${FBA_PATH}?view=${view}${extra}`

interface Loaded { plans: FbaPlanView[]; error: string | null; status: number | null; capped: boolean }

const openButton = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-fba-open="${CSS.escape(id)}"]`)

export default function FbaHomeClient() {
  useListingEvents()
  const router = usePageRouter()
  const search = useSearchParams()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('inbound.manage')
  const held = canManage ? null : NO_PERMISSION

  // ── the address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseHomeParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const go = useCallback((change: Partial<FbaHomeParams>) => {
    router.replace(`${FBA_PATH}${withHomeParams(queryRef.current, change)}`, { scroll: false })
  }, [router])
  // An old saved address (`?view=drafts|active|done`) and a link with only a SKU are written with their view once.
  const oldView = needsViewWritten(query)
  useEffect(() => { if (oldView) go({}) }, [oldView, go])

  // ── the board's read: every plan of the three tabs (newest 100 each) ──
  const [list, setList] = useState<Loaded | null>(null)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      const answers = await Promise.all(FBA_PLAN_VIEWS.map(async (v) => {
        let res: Response
        try { res = await fetch(`${getBackendUrl()}${FBA_ROUTES.list(v, null, READ_LIMIT)}`, { cache: 'no-store', signal: controller.signal }) } catch (e) {
          if (controller.signal.aborted) throw e
          throw new Error('No answer from the server.')
        }
        const body = await res.json().catch(() => null)
        if (!res.ok) {
          const said = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : `Nexus answered ${res.status}.`
          throw Object.assign(new Error(said), { status: res.status })
        }
        return readPlanListAnswer(res.status, body)
      }))
      if (controller.signal.aborted) return
      // Each plan carries what its card needs (costs, hold end, Amazon-ahead, receiving: the list's planViews + `card`).
      const plans = answers.flatMap((a) => a.plans)
      setList({ plans, error: null, status: 200, capped: answers.some((a) => !!a.next) })
    } catch (e) {
      if (controller.signal.aborted) return
      const status = (e as { status?: number }).status ?? null
      setList((prev) => ({ plans: prev?.plans ?? [], error: e instanceof Error ? e.message : String(e), status, capped: prev?.capped ?? false }))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => abort.current?.abort(), [])

  // ── the header's reads: the automation and the Restock report's age ──
  const [auto, setAuto] = useState<AutomationHomeAnswer | null>(null)
  const [autoFailed, setAutoFailed] = useState(false)
  const [ages, setAges] = useState<string | null>(null)
  const [stockRead, setStockRead] = useState<StockRead | null>(null)
  const [skuCount, setSkuCount] = useState<number | null>(null)
  const readHeader = useCallback(async () => {
    const get = async (url: string) => {
      try { const res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store' }); return { status: res.status, body: await res.json().catch(() => null) } } catch { return { status: 0, body: null } }
    }
    // The SKUs read gives the SKUs tab its count and the header its "FBA stock read …" age (board O25).
    const [a, r, k] = await Promise.all([get(AUTOMATION_ROUTE), get(RESTOCK_STATUS_ROUTE), get(SKUS_ROUTE)])
    const home = readAutomationHome(a.status, a.body)
    setAuto(home)
    setAutoFailed(home === null)
    const skus = fbaSkusHeader(k.status, k.body, Date.now())
    setSkuCount(skus.count)
    setStockRead(skus.stock)
    setAges(headerAges(restockAge(r.status, r.body, Date.now()), skus.stockAge))
  }, [])
  useEffect(() => { void readHeader() }, [readHeader])
  // A run finished or a proposal changed (fba.automation_run / fba.proposal_changed): the header and the open view re-read.
  const [automationTick, setAutomationTick] = useState(0)
  useInvalidationChannel('fba.automation_changed', () => { setAutomationTick((n) => n + 1); void readHeader() })

  // ── Today (FW-20): one read, live on the FBA events, supply.status_changed and a 30 s poll ──
  const todayLive = useAreaLive<unknown>({ url: TODAY_ROUTE, stream: 'outbound', invalidationTypes: ['fba.automation_changed'] })
  const today = useMemo(() => parseToday(todayLive.data), [todayLive.data])
  const { refresh: refreshToday } = todayLive
  // Several events close together (a level change, a send that moves step by step) read Today once.
  const todayTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const refreshTodaySoon = useCallback(() => {
    if (todayTimer.current) return
    todayTimer.current = setTimeout(() => { todayTimer.current = null; refreshToday() }, SUPPLY_DEBOUNCE_MS)
  }, [refreshToday])
  useSupplyStatusChanged({ enabled: true, stream: 'outbound', onEvent: refreshTodaySoon })
  useEffect(() => () => { if (todayTimer.current) clearTimeout(todayTimer.current) }, [])
  // A read that answered but is not Today's shape is a failed read (never an empty Today that says "Nothing needs you").
  const todayShapeFailed = todayLive.data !== null && today === null
  const todayView = {
    updatedAt: todayLive.updatedAt,
    loading: todayLive.loading,
    refreshFailed: todayLive.refreshFailed && today !== null,
    readFailed: todayLive.readFailed || todayShapeFailed,
    error: todayShapeFailed ? 'The server answered something that is not FBA today.' : todayLive.error,
    refresh: refreshToday,
  }

  // ── All exceptions (FW-22, F35): read while shown, again on every fba.automation_changed ──
  const showAll = state.view === 'today' && state.allExceptions
  const code = codeFilter(query)
  const exList = useGet(showAll ? exceptionsListRoute(code) : null, readExceptionList)
  const { reload: reloadList } = exList
  const listTick = useRef(automationTick)
  useEffect(() => { if (automationTick !== listTick.current) { listTick.current = automationTick; if (showAll) reloadList() } }, [automationTick, showAll, reloadList])
  const [listAt, setListAt] = useState<number | null>(null)
  useEffect(() => { if (exList.data) setListAt(Date.now()) }, [exList.data])
  const allCards = useMemo(() => (exList.data ? listCards(exList.data, today) : []), [exList.data, today])
  const exceptionDecided = useCallback(() => { refreshToday(); void readHeader(); if (showAll) reloadList() }, [refreshToday, readHeader, showAll, reloadList])
  const lastException = useRef<string | null>(null)
  if (state.exception) lastException.current = state.exception
  const exceptionFocus = useCallback(() => (lastException.current ? document.getElementById(`fba-ex-${lastException.current}`) : null), [])

  // ── the board ──
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])
  useEffect(() => { if (list) setNow(Date.now()) }, [list])
  const board = useMemo(
    () => (list && (list.plans.length > 0 || !list.error) ? buildBoard(list.plans, { q: state.q, market: state.market, from: state.from }, { now, timeZone: TIME_ZONE }) : null),
    [list, state.q, state.market, state.from, now],
  )
  const boardStatus: 'loading' | 'ready' | 'failed' = !list ? 'loading' : list.error && list.plans.length === 0 ? 'failed' : 'ready'

  // ── the open plan: read fresh; the board's copy shows while it is read ──
  const [detail, setDetail] = useState<{ id: string; plan: FbaPlanView | null; error: string | null; readAt?: number } | null>(null)
  const detailSeq = useRef(0)
  const readPlan = useCallback(async (id: string) => {
    const mine = ++detailSeq.current
    try {
      let res: Response
      try { res = await fetch(`${getBackendUrl()}${FBA_ROUTES.plan(id)}`, { cache: 'no-store' }) } catch { throw new Error('No answer from the server.') }
      const plan = readOnePlanAnswer(res.status, await res.json().catch(() => null))
      if (mine !== detailSeq.current) return
      setDetail({ id, plan, error: plan ? null : PAGE_COPY.notHere, readAt: Date.now() })
    } catch (e) {
      if (mine !== detailSeq.current) return
      setDetail((prev) => ({ id, plan: prev?.id === id ? prev.plan : null, error: e instanceof Error ? e.message : String(e), readAt: prev?.id === id ? prev.readAt : undefined }))
    }
  }, [])
  useEffect(() => {
    if (!state.plan) { setDetail(null); return }
    setDetail((prev) => (prev?.id === state.plan ? prev : { id: state.plan!, plan: null, error: null }))
    void readPlan(state.plan)
  }, [state.plan, readPlan])
  const shownPlan = detail?.plan ?? list?.plans.find((p) => p.id === state.plan) ?? null

  // ── live ──
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)
  const planRef = useRef(state.plan)
  planRef.current = state.plan
  const reload = useCallback(() => {
    if (debounce.current) return
    debounce.current = setTimeout(() => {
      debounce.current = null
      void load()
      if (planRef.current) void readPlan(planRef.current)
    }, LIVE_DEBOUNCE_MS)
  }, [load, readPlan])
  // Today lists the sends that wait for a person, so a send that moved reads it again too.
  useInvalidationChannel('inventory.stock_changed', (event) => { if (isFbaPlanEvent(event)) { reload(); refreshTodaySoon() } })
  useEffect(() => () => { if (debounce.current) clearTimeout(debounce.current) }, [])
  // A HELD plan waits for a setting (writes off, a sign-in), not for a job: it is not polled every 8 s (audit V); the
  // invalidation events and the next read show it moving.
  const running = (list?.plans ?? []).some((p) => pollsFor(p.status)) || (!!shownPlan && pollsFor(shownPlan.status))
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload() }, RUNNING_POLL_MS)
    return () => clearInterval(t)
  }, [running, reload])

  // ── notices, New draft ──
  const [notice, setNotice] = useState<Notice | null>(null)
  const viewNotice = useCallback((n: { tone: Notice['tone']; title: string; description?: string } | null) => setNotice(n ? { ...n, description: n.description ?? '' } : null), [])
  const [newOpen, setNewOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const startNew = useCallback(async (picked: string[]) => {
    setNewOpen(false)
    if (picked.length === 0) return
    setStarting(true)
    const made = await startSendNow(picked)
    setStarting(false)
    if (!made.ok) { setNotice({ tone: 'danger', title: 'The draft was not made', description: made.words }); return }
    setNotice(NOTICES.created(made.skus))
    go({ plan: made.planId })
    reload()
  }, [go, reload])

  // ── the cards' actions ──
  const [busy, setBusy] = useState<string | null>(null)
  const retry = useCallback(async (card: BoardCard) => {
    setBusy(card.id); setNotice(null)
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(commandSlot('retry', card.id)), `${getBackendUrl()}${FBA_ROUTES.retry(card.id)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      if (writeOutcome(response.status, body) === 'unknown') { setNotice(NOTICES.unknown(FBA_SEND_COPY.tryAgain)); return }
      const result = readPlanAnswer(response.status, body, conflict)
      if (!result.ok) { setNotice({ tone: 'danger', title: 'Nothing was changed', description: [result.message, ...result.problems].join(' · ') }); return }
      for (const productId of planProductIds(result.plan)) {
        emitInvalidation({ type: 'inventory.stock_changed', id: productId, meta: { source: 'fba-shipments-page', subtype: 'fba-plan', planId: result.plan.id, productId } })
      }
    } catch {
      setNotice(NOTICES.unknown(FBA_SEND_COPY.tryAgain))
    } finally {
      setBusy(null)
      reload()
    }
  }, [reload])
  /** A cancelled send starts again as a draft: checked again by the server, nothing goes to Amazon; its window opens. */
  const copy = useCallback(async (card: BoardCard) => {
    setBusy(card.id); setNotice(null)
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(`fba-copy:${card.id}`), `${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(card.id)}/copy`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      if (writeOutcome(response.status, body) === 'unknown') { setNotice(NOTICES.unknown('“Copy into a new draft”')); return }
      const made = response.ok && !conflict ? readCopy(body) : null
      if (!made) { setNotice({ tone: 'danger', title: 'Nothing was copied', description: conflict ? commandConflictMessage(conflict, 'copy') : (body as { error?: string } | null)?.error ?? `Nexus answered ${response.status}.` }); return }
      const said = NOTICES.copied(made)
      setNotice(said)
      // Everything went in: its window opens. Something is short or left out: the words stay on top, with the way to the draft.
      if (made.added.length && made.planId && !said.openPlan) go({ plan: made.planId, tab: 'overview' })
    } catch {
      setNotice(NOTICES.unknown('“Copy into a new draft”'))
    } finally {
      setBusy(null)
      reload()
    }
  }, [go, reload])
  const onAction = useCallback((card: BoardCard, action: CardActionId) => {
    setNotice(null)
    switch (action) {
      case 'copy': void copy(card); return
      case 'retry': void retry(card); return
      case 'delete': go({ plan: card.id, tab: 'overview', ask: 'delete' }); return
      // Everything else is pressed in the window: the price, the labels, Shipped.
      default: go({ plan: card.id, tab: 'overview' })
    }
  }, [go, retry, copy])

  // ── the window ──
  const lastOpen = useRef<string | null>(null)
  if (state.plan) lastOpen.current = state.plan
  const ids = useMemo(() => (board ? boardOrder(board, state.lane) : []), [board, state.lane])
  // A plan the board does not show (just made, or filtered out) has no neighbours: no arrows.
  const nav: DetailNav | undefined = state.plan && ids.includes(state.plan)
    ? { ids, current: state.plan, onGo: (id) => go({ plan: id }), noun: 'plan', offset: 0, total: ids.length } : undefined
  const close = useCallback(() => go({ plan: null }), [go])
  const returnFocusTo = useCallback(() => (lastOpen.current ? openButton(lastOpen.current) : null), [])
  const applied = useCallback((plan: FbaPlanView) => { detailSeq.current += 1; setDetail({ id: plan.id, plan, error: null }); reload() }, [reload])
  const changed = useCallback(() => { detailSeq.current += 1; reload() }, [reload])
  const gone = useCallback(() => { detailSeq.current += 1; close(); reload() }, [close, reload])
  const askTaken = useCallback(() => go({ ask: null }), [go])

  // ── keys 1–6 pick a view (never while typing or a window is open) ──
  const keysOn = !state.plan && !state.exception && !newOpen
  useEffect(() => {
    if (!keysOn) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const t = e.target instanceof HTMLElement ? e.target : null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const i = ['1', '2', '3', '4', '5', '6'].indexOf(e.key)
      if (i < 0) return
      e.preventDefault()
      const v = FBA_HOME_VIEWS[i]
      if (viewIsBuilt(v)) go({ view: v })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [keysOn, go])

  // ── the emergency stop (anyone with the FBA role), Start again (the Owner) and Void now (FB-17, board F37) ──
  const stopVoid = useStopAndVoid({
    heldReason: held,
    timeZone: TIME_ZONE,
    // FW-32: a void from the plan window's Transport step also re-reads the plan.
    onChanged: () => { setAutomationTick((n) => n + 1); void readHeader(); refreshToday(); changed() },
    onNotice: viewNotice,
  })

  // The business level (Off · Watch · Propose · Auto within limits), from the pill's menu (F30).
  const level = useLevelControl({
    level: auto?.level ?? today?.nextRun.level.business ?? null,
    ceiling: auto?.env?.ceiling ?? null,
    autoSwitch: today?.nextRun.level.autoSwitch ?? false,
    isOwner: today?.viewer.mayEditLimits ?? false,
    heldReason: held ?? (today ? null : 'Reading who may change the level…'),
    runAt: today?.nextRun.runAt ?? auto?.runAt ?? null,
    onChanged: () => { void readHeader(); refreshToday() },
    onNotice: viewNotice,
  })
  // ── the other views ──
  const viewCtx: FbaViewContext = {
    query,
    setParams: (change) => router.replace(`${FBA_PATH}${withViewParams(queryRef.current, change)}`, { scroll: false }),
    openPlan: (planId) => router.push(`${FBA_PATH}${withHomeParams('', { view: 'shipments', plan: planId })}`),
    heldReason: held,
    phone: false,
    auto,
    reloadHeader: () => { void readHeader(); refreshToday() },
    automationTick,
    today,
    onNotice: viewNotice,
    timeZone: TIME_ZONE,
    onStop: stopVoid.openStop,
    onStartAgain: stopVoid.startAgain,
    levelSteps: level.steps,
  }

  // ── render ──
  const shownAges = readAgesWords(today?.readAges, Date.now(), TIME_ZONE, stockRead) ?? ages
  const narrow = useNarrow()
  const phone = narrow
  usePageKeys(phone ? null : VIEW_KEYS)
  const pill = automationPill(auto, { timeZone: TIME_ZONE, failed: autoFailed })
  const shipmentsCount = board ? board.total : null
  const tabs = FBA_HOME_VIEWS.map((v) => ({
    id: v,
    label: VIEW_LABEL[v],
    count: v === 'today' ? (today ? needsCount(today) : null) : v === 'shipments' ? shipmentsCount : v === 'proposals' ? (auto ? auto.pendingProposals : null) : v === 'rules' ? (auto ? auto.rules.length : null) : v === 'skus' ? skuCount : undefined,
    href: `${FBA_PATH}${withHomeParams('', { view: v })}`,
  }))
  const automationItems = [
    { id: 'level', label: `${pill.words}${pill.next ? ` · ${pill.next}` : ''}`, disabled: true },
    ...level.items,
    // R-V1: a failed read says so in the one pattern's words and offers one Try again (never a stuck "Automation: …").
    ...(autoFailed ? [{ id: 'retry', label: `${readFailedTitle('the automation')} · Try again`, onSelect: () => void readHeader() }] : []),
    ...(withoutCodeNames(auto?.note) ? [{ id: 'note', label: withoutCodeNames(auto?.note)!, disabled: true }] : []),
    { id: 'proposals', label: 'Open Proposals', href: VIEW_HREF('proposals') },
    { id: 'rules', label: 'Open Rules', href: VIEW_HREF('rules') },
    { id: 'settings', label: 'FBA settings', href: VIEW_HREF('rules', '&rule=settings') },
  ]
  const automationMenu = (
    <Menu
      label={<span className={s.autoPill}><Pill tone={pill.tone} dot>{pill.words}</Pill>{pill.next && <span className={s.muted}>· {pill.next}</span>}<ChevronDown size={14} aria-hidden /></span>}
      items={automationItems}
      align="right"
      triggerProps={{ 'aria-label': `${pill.words}${pill.next ? `, ${pill.next}` : ''}` }}
    />
  )
  const liveNote = <LiveNote updatedAt={todayLive.updatedAt} live={todayLive.live} failed={todayView.refreshFailed} reading={todayLive.loading} onRefresh={refreshToday} touch={phone} />
  // The emergency stop (F37): anyone with the FBA role; it asks once. Already stopped → held with who pressed it.
  const stopHeld = held ?? (today?.nextRun.kill ? (today.stop?.words || 'The emergency stop is on') : null)
  const stopButton = phone
    ? <Button size="sm" variant="danger-outline" className={s.touchIcon} aria-label="Emergency stop" aria-keyshortcuts="." heldReason={stopHeld} onClick={stopVoid.openStop}><CircleStop size={15} aria-hidden /></Button>
    : <Button size="sm" variant="danger-outline" aria-keyshortcuts="." heldReason={stopHeld} onClick={stopVoid.openStop}><CircleStop size={13} aria-hidden /> Emergency stop</Button>
  const actions = phone ? (
    <>
      {stopButton}
      <Button size="sm" variant="secondary" className={s.touchIcon} aria-label={HOME_COPY.newDraft} heldReason={held ?? (starting ? 'Opening the send…' : null)} onClick={() => { setNotice(null); setNewOpen(true) }}><Plus size={15} aria-hidden /></Button>
      <Menu
        label={<MoreHorizontal size={15} aria-label={HOME_COPY.more} />}
        triggerProps={{ className: `nds-btn sm ${s.touchIcon}`, 'aria-label': HOME_COPY.more }}
        align="right"
        touch
        items={[
          { id: 'labels', label: HOME_COPY.printLabels, href: fnskuHref() },
          { id: 'level', label: `${pill.words}${pill.next ? ` · ${pill.next}` : ''}`, disabled: true },
          ...level.items,
          ...(autoFailed ? [{ id: 'retry', label: `${readFailedTitle('the automation')} · Try again`, onSelect: () => void readHeader() }] : []),
          { id: 'proposals', label: 'Open Proposals', href: VIEW_HREF('proposals') },
          ...(shownAges ? [{ id: 'ages', label: shownAges, disabled: true }] : []),
        ]}
      />
    </>
  ) : (
    <>
      {liveNote}
      {automationMenu}
      {stopButton}
      <Button size="sm" asChild><Link href={fnskuHref()}><Barcode size={13} aria-hidden /> {HOME_COPY.printLabels}</Link></Button>
      <Button size="sm" variant="primary" heldReason={held ?? (starting ? 'Opening the send…' : null)} onClick={() => { setNotice(null); setNewOpen(true) }}><Plus size={13} aria-hidden /> <SteadyWords now={starting ? 'Opening…' : HOME_COPY.newDraft} all={[HOME_COPY.newDraft, 'Opening…']} /></Button>
    </>
  )

  return (
    <OutboundFrame kind="sheet" title={HOME_COPY.title} subtitle={phone ? undefined : HOME_COPY.subtitle} actions={actions}>
      <div className={s.page}>
        <div className={s.viewsRow}>
          <Tabs ariaLabel={HOME_COPY.viewsLabel} tabs={tabs} active={state.view} linkAs={Link} overflow="scroll" touch={phone} />
          {!phone && shownAges && <span className={s.ages}>{shownAges}</span>}
        </div>
        {notice && (
          <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}
            action={notice.openPlan ? <Button size="sm" touch={phone} onClick={() => go({ plan: notice.openPlan!, tab: 'overview' })}>Open the draft</Button> : undefined}>
            {notice.description}
          </Banner>
        )}
        {showAll && (
          <ExceptionsList
            list={exList.data}
            cards={allCards}
            error={exList.status === 403 ? NO_PERMISSION : exList.error}
            loading={exList.loading}
            updatedAt={listAt}
            onReload={reloadList}
            today={today}
            query={query}
            code={code}
            heldReason={held}
            phone={phone}
            timeZone={TIME_ZONE}
            onDecided={() => { refreshToday(); void readHeader() }}
          />
        )}
        {state.view === 'today' && !showAll && (
          <TodayView
            today={today}
            live={todayView}
            phone={phone}
            heldReason={held}
            timeZone={TIME_ZONE}
            liveNote={liveNote}
            onStartAgain={today?.viewer.mayStart ? stopVoid.startAgain : null}
            startAgainBusy={stopVoid.startBusy}
            onVoid={stopVoid.openVoid}
          />
        )}
        {state.view === 'proposals' && <ProposalsView ctx={{ ...viewCtx, phone }} />}
        {state.view === 'skus' && <SkusView ctx={{ ...viewCtx, phone }} />}
        {state.view === 'rules' && <RulesView ctx={{ ...viewCtx, phone }} />}
        {state.view === 'runs' && <RunsView ctx={{ ...viewCtx, phone }} />}
        {state.view === 'shipments' && (
          <>
          {/* R-V1: cards already shown → they stay, one "Could not refresh …" banner. */}
          {list?.error && list.plans.length > 0 && <ReadError thing="the FBA plans" error={list.error} shown onRetry={() => void load()} />}
          {list?.capped && <p className={s.muted}>{HOME_COPY.newest(READ_LIMIT)}</p>}
          <FbaBoard
            board={board}
            status={boardStatus}
            error={list?.status === 403 ? NO_PERMISSION : list?.error ?? null}
            onRetry={() => void load()}
            lane={state.lane}
            onLane={(lane: Lane | null) => go({ lane })}
            q={state.q}
            onSearch={(q) => go({ q })}
            market={state.market}
            onMarket={(market) => go({ market })}
            from={state.from}
            onFrom={(from) => go({ from })}
            onAction={onAction}
            busy={busy}
            heldReason={held}
            phone={phone}
            keysOn={keysOn}
          />
          </>
        )}
      </div>

      <FbaPlanModal
        open={!!state.plan}
        plan={shownPlan}
        loading={!shownPlan && !detail?.error}
        error={!shownPlan ? detail?.error ?? null : null}
        onRetryRead={() => state.plan && void readPlan(state.plan)}
        readAt={detail?.plan ? detail.readAt ?? null : null}
        refreshFailed={!!shownPlan && !!detail?.error}
        tab={state.tab}
        nav={nav}
        onClose={close}
        heldReason={held}
        isOwner={today?.viewer.mayEditLimits ?? null}
        onApplied={applied}
        onChanged={changed}
        onGone={gone}
        onNotice={setNotice}
        returnFocusTo={returnFocusTo}
        ask={state.ask}
        onAskTaken={askTaken}
        onVoid={stopVoid.openVoid}
      />
      <ExceptionWindow
        id={state.exception}
        today={today}
        listIds={showAll ? allCards.map((c) => c.proposalId) : null}
        heldReason={held}
        phone={phone}
        timeZone={TIME_ZONE}
        automationTick={automationTick}
        onGo={(id) => go({ exception: id })}
        onClose={() => go({ exception: null })}
        onDecided={exceptionDecided}
        returnFocusTo={exceptionFocus}
      />
      {level.confirm}
      {stopVoid.dialogs}
      <NewSendPicker open={newOpen} onClose={() => setNewOpen(false)} onPicked={(ids) => void startNew(ids)} />
    </OutboundFrame>
  )
}
