'use client'

/**
 * ISR v2 RE-5 — Replenishment › Plan (boards R11 What-if, R11b states, R12 Cash flow, R12P phone, R13 Events).
 *
 *   /fulfillment/replenishment/plan?tab=what-if|cash-flow|events   (parsePlanTab; anything else → What-if)
 *
 *   Header   "Plan" · "Try a change before it happens, and plan cash and events" · LiveNote (updated, refresh) ·
 *            the tab's one primary button (New scenario / New event; none on Cash flow)
 *   Tabs     What-if <scenarios> · Cash flow · Events <events in view>  (one bar, under the frame's flow strip)
 *
 * The scenario and event lists are read here (their counts sit on the tabs of every tab); the cash flow is read only
 * on its tab. Each tab draws its own states (R11b): loading, empty, read failed ≠ empty (Try again), refresh failed,
 * 409, no permission. Writes need the "Run replenishment" permission; without it every write button stays drawn and
 * held with the reason.
 */
import { useCallback, useMemo, type ReactElement, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { Plus, RefreshCw } from 'lucide-react'
import { EmptyState, Tabs, ToastProvider, useNarrow } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { usePoEvents } from '@/lib/sync/use-po-events'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { PLAN_TABS, parsePlanTab, type PlanTab } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import { ReplFrame } from '../_shell/ReplShell'
import { CashFlowTab } from './CashFlowTab'
import { EventsTab } from './EventsTab'
import { WhatIfTab } from './WhatIfTab'
import { filterEvents, joinEvents, type EventView, type RetailEvent, type UpcomingEvent } from './eventsModel'
import { romeToday } from './planWords'
import type { Scenario, Supplier } from './whatIfModel'
import s from './plan.module.css'

export const PLAN_API = '/api/fulfillment/replenishment'
export const PLAN_PATH = `${REPL_ROOT}/plan`
export const RUN_HELD = 'You can look, not change: changes need the "Run replenishment" permission.'
const TITLE = 'Plan'
const SUBTITLE = 'Try a change before it happens, and plan cash and events'
const TAB_WORDS: Record<PlanTab, string> = { 'what-if': 'What-if', 'cash-flow': 'Cash flow', events: 'Events' }
const PO_TYPES: InvalidationType[] = ['po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received']

export function PlanClient() {
  return (
    <ToastProvider>
      <PlanPage />
    </ToastProvider>
  )
}

/** What a tab hands to the page header: its read's time and state, and its one primary button. */
export interface PlanHead {
  updatedAt: number | null
  failed: boolean
  reading: boolean
  onRefresh: () => void
  primary?: { label: string; onClick: () => void; heldReason: string | null }
}

export interface PlanContext {
  tab: PlanTab
  narrow: boolean
  canRun: boolean
  heldReason: string | null
  live: boolean
  /** The address: which what-if is open (`scenario`), whether the 12-month plan has it in it (`year=if`), and which one stands beside Cash flow (`if`). */
  scenarioId: string | null
  yearIf: boolean
  ifId: string | null
  /** Another scenario, or the 12-month plan with or without it: the address changes, the page stays where it is. */
  show: (next: { scenario?: string | null; year?: 'if' | null }) => void
  onCashFlow: (scenarioId: string | null) => void
  /** Draws the page header and the tab bar around the tab's own body. */
  frame: (head: PlanHead, body: ReactNode) => ReactElement
}

function PlanPage() {
  const router = useRouter()
  const params = useSearchParams()
  const tab = parsePlanTab(params?.get('tab'))
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const canView = !authed || has('replenishment.view')
  const canRun = authed && has('replenishment.run')
  const narrow = useNarrow()
  const po = usePoEvents()
  const on = authed && canView

  // The lists behind the tab counts (and the What-if / Events tabs themselves).
  const scenarios = usePolledList<{ scenarios: Scenario[] }>({ url: on ? `${PLAN_API}/scenarios` : null, intervalMs: 60_000 })
  const events = usePolledList<{ events: RetailEvent[] }>({ url: on ? `${PLAN_API}/events` : null, intervalMs: 60_000 })
  const upcoming = usePolledList<{ events: UpcomingEvent[] }>({ url: on ? `${PLAN_API}/upcoming-events` : null, intervalMs: 300_000, invalidationTypes: PO_TYPES })
  const suppliers = usePolledList<{ items: Supplier[] }>({ url: on && tab === 'what-if' ? '/api/fulfillment/suppliers?activeOnly=true' : null, intervalMs: 600_000 })

  const scenarioList = useMemo(() => (Array.isArray(scenarios.data?.scenarios) ? scenarios.data!.scenarios : null), [scenarios.data])
  const eventRows = useMemo(
    () => (Array.isArray(events.data?.events) ? joinEvents(events.data!.events, upcoming.data?.events ?? []) : null),
    [events.data, upcoming.data],
  )
  const today = romeToday()
  const eventView: EventView = params?.get('view') === 'all' ? 'all' : 'next-12'
  const eventCount = eventRows ? filterEvents(eventRows, { q: '', sources: [], channels: [], view: eventView, today }).length : null

  const go = useCallback((next: string) => {
    const t = parsePlanTab(next)
    // The what-if that stood beside Cash flow is the one What-if opens with.
    const id = params?.get('if') ?? params?.get('scenario')
    router.replace(t === 'what-if' ? `${PLAN_PATH}${id ? `?scenario=${encodeURIComponent(id)}` : ''}` : `${PLAN_PATH}?tab=${t}`, { scroll: false })
  }, [router, params])

  const scenarioId = params?.get('scenario') || null, yearIf = params?.get('year') === 'if', ifId = params?.get('if') || null
  const show = useCallback((next: { scenario?: string | null; year?: 'if' | null }) => {
    const p = new URLSearchParams(params?.toString() ?? '')
    for (const [key, value] of Object.entries(next)) { if (value) p.set(key, value); else p.delete(key) }
    const q = p.toString()
    router.replace(q ? `${PLAN_PATH}?${q}` : PLAN_PATH, { scroll: false })
  }, [params, router])
  // A way of its own to another tab, so Back leads back to the what-if.
  const onCashFlow = useCallback((id: string | null) => {
    if (id) router.push(`${PLAN_PATH}?tab=cash-flow&if=${encodeURIComponent(id)}`)
    else router.replace(`${PLAN_PATH}?tab=cash-flow`, { scroll: false })
  }, [router])

  const heldReason = canRun ? null : RUN_HELD

  const frame = useCallback((head: PlanHead, body: ReactNode) => {
    const live = <LiveNote updatedAt={head.updatedAt} live={po.connected} failed={head.failed} reading={head.reading} onRefresh={narrow ? undefined : head.onRefresh} pollSeconds={60} />
    const primary = head.primary
      ? <Button size="sm" variant="primary" touch={narrow} heldReason={head.primary.heldReason} onClick={head.primary.onClick}><Plus size={14} aria-hidden /> {head.primary.label}</Button>
      : null
    // R12P: on a phone the title keeps its line; Refresh sits under it as an icon button, the live note under the tabs.
    const actions = narrow
      ? (
        <>
          <Button size="sm" touch aria-label="Refresh" title="Refresh" onClick={head.onRefresh} heldReason={head.reading ? 'Reading…' : null}><RefreshCw size={16} aria-hidden /></Button>
          {primary}
        </>
      )
      : <span className={s.headActions}>{live}{primary}</span>
    const tabs = PLAN_TABS.map(id => ({
      id,
      label: TAB_WORDS[id],
      count: id === 'what-if' ? scenarioList?.length ?? null : id === 'events' ? eventCount : undefined,
    }))
    return (
      <ReplFrame kind="page" title={TITLE} subtitle={narrow ? undefined : SUBTITLE} actions={actions}>
        <div className={s.page}>
          <Tabs ariaLabel="Plan" tabs={tabs} active={tab} onChange={go} size="lg" overflow="scroll" touch={narrow} idBase="plan" />
          {narrow && <div className={s.liveLine}>{live}</div>}
          {body}
        </div>
      </ReplFrame>
    )
  }, [narrow, po.connected, scenarioList, eventCount, tab, go])

  if (authed && !canView) {
    return (
      <ReplFrame kind="page" title={TITLE} subtitle={SUBTITLE}>
        <div className={s.page}>
          <EmptyState title="You cannot see Replenishment" description='Ask an owner of this business for the "View replenishment" permission.' />
        </div>
      </ReplFrame>
    )
  }

  const ctx: PlanContext = { tab, narrow, canRun, heldReason, live: po.connected, scenarioId, yearIf, ifId, show, onCashFlow, frame }
  if (tab === 'cash-flow') return <CashFlowTab ctx={ctx} enabled={on} scenarios={scenarioList} onOpenWhatIf={() => go('what-if')} />
  if (tab === 'events') return <EventsTab ctx={ctx} read={events} upcoming={upcoming} rows={eventRows} view={eventView} today={today} />
  return <WhatIfTab ctx={ctx} read={scenarios} list={scenarioList} suppliers={suppliers.data?.items ?? []} />
}
