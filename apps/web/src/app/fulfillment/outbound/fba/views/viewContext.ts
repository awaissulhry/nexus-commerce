/**
 * The FBA home's views (visual pass P2 §A1, B2–B5): what the home hands each view. A view draws below the view tabs, reads
 * its own data and keeps its own state in the address (`?view=…` plus its own keys: `proposal`, `sku`, `band`, `rule`,
 * `run`, …). Windows on top of a view are addressed the same way and Esc closes them.
 */
import type { AutomationHomeAnswer } from '../fbaHome'
import type { TodayAnswer } from './today/todayModel'
import type { LevelStep } from './today/useLevelControl'

export interface FbaViewContext {
  /** The current query string (without "?"). */
  query: string
  /** Set (string) or drop (null) address keys of this view; the view itself and other keys stay. */
  setParams: (change: Record<string, string | null>) => void
  /** Open a plan's window on the Shipments view (`?plan=`), e.g. the draft an approve made. */
  openPlan: (planId: string) => void
  /** Why a person may not change anything here (no inbound.manage), else null. */
  heldReason: string | null
  phone: boolean
  /** The header's automation read (level, kill, next run, rules, pending proposals); null while it loads or failed. */
  auto: AutomationHomeAnswer | null
  /** Re-read the header (after a change that moves its counts). */
  reloadHeader: () => void
  /** Goes up by one on every 'fba.automation_changed' (a run finished, a proposal changed): re-read on change. */
  automationTick: number
  /** The home's live Today read (FB-12/FB-17): bookings + void windows, who may change limits, capacity, read ages; null while it loads or failed. */
  today?: TodayAnswer | null
  /** A banner under the tabs. */
  onNotice: (notice: { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string } | null) => void
  timeZone: string
  /** Open the emergency stop's dialog (FB-17: anyone with the FBA role; it asks once). */
  onStop?: () => void
  /** Start again after an emergency stop (POST …/automation/start; the server answers 403 for anyone but the Owner). */
  onStartAgain?: () => void
  /** The business level's four steps (FW-20 `useLevelControl`, the header pill's own state): the Rules ladder (F32). */
  levelSteps?: LevelStep[]
}

/** The query after a view's own change: `null` drops a key. */
export function withViewParams(query: string, change: Record<string, string | null>): string {
  const next = new URLSearchParams(query)
  for (const [k, v] of Object.entries(change)) (v ? next.set(k, v) : next.delete(k))
  const s = next.toString()
  return s ? `?${s}` : ''
}
