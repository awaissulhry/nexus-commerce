'use client'

/**
 * ISR v2 RE-6 — Replenishment › Rules (boards R14 Automation, R14b states, R15 Auto-PO, R15P phone, R17 Reorder settings).
 *
 *   /fulfillment/replenishment/rules?tab=automation|auto-po|reorder   (parseRulesTab; anything else → Reorder settings)
 *
 *   Header   "Rules" · "Automation rules, automatic draft POs and per-SKU reorder settings" · LiveNote (updated,
 *            refresh) · the tab's buttons (Automation: Run now + New rule; Auto-PO: Dry run now; Reorder: none)
 *   Tabs     Automation <rules> · Auto-PO · Reorder settings <stored settings>
 *
 * The rule list and the stored reorder settings are read here (their counts sit on the tabs). Each tab draws its own
 * states (R14b): loading, empty, read failed ≠ empty (Try again), refresh failed, 409, no permission. Writes need the
 * "Run replenishment" permission; without it every write button stays drawn and held with the reason.
 *
 * Never offered here: the auto-PO business switch (NEXUS_ENABLE_AUTO_PO_CRON, server only — RULINGS O8).
 */
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { EmptyState, Tabs, ToastProvider, useNarrow } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { usePoEvents } from '@/lib/sync/use-po-events'
import { useRouter } from '@/lib/workspaces/navigation'
import { parseRulesTab, type RulesTab } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import { ReplFrame } from '../_shell/ReplShell'
import { AutomationTab } from './AutomationTab'
import { AutoPoTab } from './AutoPoTab'
import { ReorderTab } from './ReorderTab'
import type { AutoRule } from './automationModel'
import type { StoredRule } from './reorderModel'
import s from './rules.module.css'

export const RULES_API = '/api/fulfillment/replenishment'
export const RULES_PATH = `${REPL_ROOT}/rules`
export const RUN_HELD = 'You can look, not change: changes need the "Run replenishment" permission.'
const TITLE = 'Rules'
const SUBTITLE = 'Automation rules, automatic draft POs and per-SKU reorder settings'
const TAB_WORDS: Record<RulesTab, string> = { automation: 'Automation', 'auto-po': 'Auto-PO', reorder: 'Reorder settings' }
/** Board order: Automation · Auto-PO · Reorder settings. */
const TAB_ORDER: readonly RulesTab[] = ['automation', 'auto-po', 'reorder']

export function RulesClient() {
  return (
    <ToastProvider>
      <RulesPage />
    </ToastProvider>
  )
}

/** What a tab hands to the page header: its read's time and state, and its buttons. */
export interface RulesHead {
  updatedAt: number | null
  failed: boolean
  reading: boolean
  onRefresh: () => void
  buttons?: ReactNode
}

export interface RulesContext {
  tab: RulesTab
  narrow: boolean
  canRun: boolean
  heldReason: string | null
  frame: (head: RulesHead, body: ReactNode) => ReactElement
}

/** Every stored reorder setting (GET …/rules is keyset-paged by 500): one list, its token per product. */
export interface StoredRulesRead {
  data: Map<string, StoredRule> | null
  error: string | null
  loading: boolean
  lastFetchedAt: number | null
  refetch: () => void
}

const MAX_PAGES = 40

function useStoredRules(enabled: boolean): StoredRulesRead {
  const [state, setState] = useState<Omit<StoredRulesRead, 'refetch'>>({ data: null, error: null, loading: false, lastFetchedAt: null })
  const [tick, setTick] = useState(0)
  const run = useRef(0)
  useEffect(() => {
    if (!enabled) return
    const id = ++run.current
    setState(x => ({ ...x, loading: true }))
    void (async () => {
      try {
        const map = new Map<string, StoredRule>()
        let cursor: string | null = null
        for (let page = 0; page < MAX_PAGES; page++) {
          const res: Response = await fetch(`${getBackendUrl()}${RULES_API}/rules?limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { cache: 'no-store' })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const body = (await res.json()) as { items?: StoredRule[]; nextCursor?: string | null }
          if (!Array.isArray(body.items)) throw new Error('Nexus answered without a list.')
          for (const r of body.items) map.set(r.productId, r)
          cursor = body.nextCursor ?? null
          if (!cursor) break
        }
        if (id === run.current) setState({ data: map, error: null, loading: false, lastFetchedAt: Date.now() })
      } catch (err) {
        if (id === run.current) setState(x => ({ ...x, loading: false, error: err instanceof Error ? err.message : String(err) }))
      }
    })()
  }, [enabled, tick])
  const refetch = useCallback(() => setTick(t => t + 1), [])
  return { ...state, refetch }
}

function RulesPage() {
  const router = useRouter()
  const params = useSearchParams()
  const tab = parseRulesTab(params?.get('tab'))
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const canView = !authed || has('replenishment.view')
  const canRun = authed && has('replenishment.run')
  const narrow = useNarrow()
  const po = usePoEvents()
  const on = authed && canView

  const rules = usePolledList<{ rules: AutoRule[] }>({ url: on ? `${RULES_API}/automation/rules?domain=replenishment` : null, intervalMs: 60_000 })
  const stored = useStoredRules(on)
  const ruleList = Array.isArray(rules.data?.rules) ? rules.data!.rules : null

  const go = useCallback((next: string) => {
    router.replace(`${RULES_PATH}?tab=${parseRulesTab(next)}`, { scroll: false })
  }, [router])

  const heldReason = canRun ? null : RUN_HELD

  const frame = useCallback((head: RulesHead, body: ReactNode) => {
    const live = <LiveNote updatedAt={head.updatedAt} live={po.connected} failed={head.failed} reading={head.reading} onRefresh={narrow ? undefined : head.onRefresh} pollSeconds={60} />
    // R15P: on a phone the title keeps its line; Refresh sits under it as an icon button, the live note under the tabs.
    const actions = narrow
      ? <Button size="sm" touch aria-label="Refresh" title="Refresh" onClick={head.onRefresh} heldReason={head.reading ? 'Reading…' : null}><RefreshCw size={16} aria-hidden /></Button>
      : <span className={s.headActions}>{live}{head.buttons}</span>
    const tabs = TAB_ORDER.map(id => ({
      id,
      label: TAB_WORDS[id],
      count: id === 'automation' ? ruleList?.length ?? null : id === 'reorder' ? stored.data?.size ?? null : undefined,
    }))
    return (
      <ReplFrame kind="page" title={TITLE} subtitle={narrow ? undefined : SUBTITLE} actions={actions}>
        <div className={s.page}>
          <Tabs ariaLabel="Rules" tabs={tabs} active={tab} onChange={go} size="lg" overflow="scroll" touch={narrow} idBase="rules" />
          {narrow && <div className={s.liveLine}>{live}</div>}
          {body}
        </div>
      </ReplFrame>
    )
  }, [narrow, po.connected, ruleList, stored.data, tab, go])

  if (authed && !canView) {
    return (
      <ReplFrame kind="page" title={TITLE} subtitle={SUBTITLE}>
        <div className={s.page}>
          <EmptyState title="You cannot see Replenishment" description='Ask an owner of this business for the "View replenishment" permission.' />
        </div>
      </ReplFrame>
    )
  }

  const ctx: RulesContext = { tab, narrow, canRun, heldReason, frame }
  if (tab === 'automation') return <AutomationTab ctx={ctx} read={rules} list={ruleList} />
  if (tab === 'auto-po') return <AutoPoTab ctx={ctx} enabled={on} />
  return <ReorderTab ctx={ctx} enabled={on} stored={stored} />
}
