/**
 * Outbound › FBA — the ONE FBA home (`/fulfillment/outbound/fba`, visual pass spec P2 §A1; boards O25FbaShipments,
 * O25FbaShipmentsPhone, F01–F07) — the pure part: the address, the five views and their tab words, the header's
 * automation words and the read ages. Framework-free: the tests import it in Node.
 *
 *   ?view=today (default, not written) | shipments | proposals | skus | rules | runs
 *   ?lane=needs|working|way|receiving|done   the StageBar part pressed (the phone's lane)
 *   ?exception=<proposalId>                  the exception window over any view (FW-22, board F36; Esc closes it)
 *   ?exceptions=all[&code=]                  Today's "All exceptions" (FW-22, board F35): every card, one kind with `code`
 *   ?q= · ?market=IT,DE · ?from=IT-MAIN       the board's search and filters
 *   ?plan=<id>&tab=                           the plan window, on top of any view
 *   ?do=delete|ship                           a card's action that asks in the plan window (dropped once asked)
 * The old tabs `?view=drafts|active|done` still open: drafts → Needs you, active → Amazon working, done → Done.
 * Today is the landing view (FBA v3, Owner pick FA 1). An address with the board's keys and no view (`?lane=`, `?q=`,
 * `?market=`, `?from=` — an older saved Shipments address) still opens Shipments.
 */
import { FBA_HOME_LIVE_VIEWS, FBA_HOME_VIEWS, type FbaHomeView } from '../_lib/fbaLegacyRedirect'
import { isLane, type Lane } from './fbaBoardModel'
import { PLAN_TABS, type PlanTab } from './fbaShipments'
import { isRunning } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import type { StatusTone } from '../../_ui/statusTone'
import { FBA_RUN_AT_DEFAULT, fbaLevelTone, fbaLevelWords } from './views/fbaLevel'

export { FBA_RUN_AT_DEFAULT }

export { FBA_HOME_VIEWS, type FbaHomeView }

export const PLAN_ASKS = ['delete', 'ship'] as const
export type PlanAsk = (typeof PLAN_ASKS)[number]

export interface FbaHomeParams {
  view: FbaHomeView
  lane: Lane | null
  q: string
  market: string[]
  from: string[]
  plan: string | null
  tab: PlanTab
  ask: PlanAsk | null
  /** The exception window's card (`?exception=<proposalId>`), over any view. */
  exception: string | null
  /** Today shows every exception card (`?exceptions=all`, F35) instead of its sections. */
  allExceptions: boolean
}

/** Address keys the non-board views own; another view drops them. */
export const VIEW_OWN_KEYS = ['exception', 'exceptions', 'code', 'proposal', 'sku', 'unread', 'band', 'rule', 'run', 'calc', 'status', 'day', 'why', 'srule', 'decision'] as const

const OLD_VIEW_LANE: Record<string, Lane> = { drafts: 'needs', active: 'working', done: 'done' }
/** The old tabs' `view` values (drafts / active / done), written as their lane on load. */
export const isOldView = (raw: string | null | undefined): boolean => !!raw && Object.prototype.hasOwnProperty.call(OLD_VIEW_LANE, raw.trim())
/** An old tab, or a link that names a SKU and no view: the address is written with its view once, so it says what is shown. */
export function needsViewWritten(query: string): boolean {
  const q = new URLSearchParams(query)
  return isOldView(q.get('view')) || (!q.get('view') && parseHomeParams(query).view === 'skus')
}
const list = (raw: string | null) => (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)

export function parseHomeParams(query: string): FbaHomeParams {
  const q = new URLSearchParams(query)
  const rawView = (q.get('view') ?? '').trim()
  const old = OLD_VIEW_LANE[rawView]
  const lane = q.get('lane')
  // No (known) view: an old tab or a board key means Shipments (older saved addresses); else the landing view, Today.
  const boardKeys = old !== undefined || ['lane', 'q', 'market', 'from'].some((k) => q.has(k))
  const view: FbaHomeView = (FBA_HOME_VIEWS as readonly string[]).includes(rawView) ? (rawView as FbaHomeView) : boardKeys ? 'shipments' : q.has('sku') ? 'skus' : 'today'
  const tab = q.get('tab')
  const ask = q.get('do')
  return {
    view: viewIsBuilt(view) ? view : 'today',
    lane: isLane(lane) ? lane : old ?? null,
    q: q.get('q') ?? '',
    market: list(q.get('market')).map((m) => m.toUpperCase()),
    from: list(q.get('from')),
    plan: q.get('plan')?.trim() || null,
    tab: PLAN_TABS.some((t) => t.id === tab) ? (tab as PlanTab) : 'overview',
    ask: (PLAN_ASKS as readonly string[]).includes(ask ?? '') ? (ask as PlanAsk) : null,
    exception: q.get('exception')?.trim() || null,
    allExceptions: q.get('exceptions') === 'all',
  }
}

/** A view the home draws (the tabs of views not built yet link to their old pages until then). */
export const viewIsBuilt = (view: FbaHomeView): boolean => FBA_HOME_LIVE_VIEWS.includes(view)

/**
 * The query after a change. Another view drops the board's lane, search and filters; closing the plan drops its tab and
 * ask. The old `view=drafts|active|done` is rewritten on the first change. Other keys (`order`, …) stay.
 */
export function withHomeParams(current: string, change: Partial<FbaHomeParams>): string {
  let next = new URLSearchParams(current)
  const set = (key: string, value: string | null | undefined) => (value ? next.set(key, value) : next.delete(key))
  const now = parseHomeParams(current)
  if (!(FBA_HOME_VIEWS as readonly string[]).includes(next.get('view') ?? '')) {
    next.delete('view')
    // An old tab or a board key with no view was Shipments: written so (first), now that Today is the landing view.
    if (now.view !== 'today') next = new URLSearchParams([['view', now.view], ...next.entries()])
    if (now.lane && change.lane === undefined) next.set('lane', now.lane)
  }
  next.delete('page')
  if (change.view !== undefined) {
    set('view', change.view === 'today' ? null : change.view)
    // The views' own keys go too (Proposals `proposal`, SKUs `sku` / `band`, Rules `rule`, Run log `run`, …).
    for (const k of ['lane', 'q', 'market', 'from', 'plan', 'tab', 'do', ...VIEW_OWN_KEYS]) next.delete(k)
  }
  if (change.lane !== undefined) set('lane', change.lane)
  if (change.q !== undefined) set('q', change.q.trim() ? change.q : null)
  if (change.market !== undefined) set('market', change.market.join(','))
  if (change.from !== undefined) set('from', change.from.join(','))
  if (change.plan !== undefined) {
    set('plan', change.plan)
    if (!change.plan) { next.delete('tab'); next.delete('do') }
  }
  if (change.tab !== undefined) set('tab', change.tab === 'overview' ? null : change.tab)
  if (change.ask !== undefined) set('do', change.ask)
  if (change.exception !== undefined) set('exception', change.exception)
  if (change.allExceptions !== undefined) {
    set('exceptions', change.allExceptions ? 'all' : null)
    if (!change.allExceptions) next.delete('code')
  }
  const s = next.toString()
  return s ? `?${s}` : ''
}

/* ── the header ───────────────────────────────────────────────────────────────────────────────── */

export const HOME_COPY = {
  title: 'FBA',
  subtitle: 'What needs you and what ran by itself.',
  viewsLabel: 'FBA views',
  printLabels: 'Print labels',
  newDraft: 'New draft',
  more: 'More',
  automation: 'Automation',
  boardLabel: 'Where they are',
  search: 'Search a SKU or a plan',
  readFailed: 'FBA shipments could not be read',
  footnote: 'One card per plan. A plan with a flag sits in Needs you only.',
  phoneFootnote: 'Tap a part of the bar to see that lane.',
  showAllDone: (n: number) => `Show all ${n.toLocaleString('en-GB')} done`,
  newest: (n: number) => `Showing the newest ${n.toLocaleString('en-GB')} of this lane.`,
} as const

export const VIEW_LABEL: Record<FbaHomeView, string> = {
  today: 'Today', shipments: 'Shipments', proposals: 'Proposals', skus: 'SKUs', rules: 'Rules', runs: 'Run log',
}

/** The views' keys (1–6) in the one info icon. */
export const VIEW_KEYS = FBA_HOME_VIEWS.map((v, i) => ({ keyLabel: String(i + 1), label: `Go to ${VIEW_LABEL[v]}` }))

/** The board's keys (the one info icon by the footer). */
export const BOARD_KEYS = [
  { keyLabel: 'J / K', label: 'Next / previous card' },
  { keyLabel: 'H / L', label: 'Previous / next lane' },
  { keyLabel: 'Enter', label: 'Open the plan' },
  { keyLabel: 'S', label: "The card's next action" },
  { keyLabel: '/', label: 'Search' },
  ...VIEW_KEYS,
] as const

/** GET /api/fba/inbound/automation (the header pill and the tab counts). Only the fields the header reads. */
export interface AutomationHomeAnswer {
  level: 'OFF' | 'WATCH' | 'OBSERVE' | 'PROPOSE' | 'AUTO' | string
  kill: boolean
  runAt: string
  nextRunAt: string | null
  pendingProposals: number
  rules: unknown[]
  note?: string | null
  env?: { ceiling?: string | null; reason?: string | null } | null
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function readAutomationHome(status: number, body: unknown): AutomationHomeAnswer | null {
  if (status < 200 || status >= 300 || !isRecord(body)) return null
  const b = isRecord(body.data) ? body.data : body
  if (typeof b.level !== 'string') return null
  return {
    level: b.level,
    kill: b.kill === true,
    // The run time default is 02:00 (FB-10, lead ruling REVIEW-QUEUE FB 1); the server always sends its own.
    runAt: typeof b.runAt === 'string' ? b.runAt : FBA_RUN_AT_DEFAULT,
    nextRunAt: typeof b.nextRunAt === 'string' ? b.nextRunAt : null,
    pendingProposals: typeof b.pendingProposals === 'number' ? b.pendingProposals : 0,
    rules: Array.isArray(b.rules) ? b.rules : [],
    note: typeof b.note === 'string' ? b.note : null,
    env: isRecord(b.env) ? { ceiling: typeof b.env.ceiling === 'string' ? b.env.ceiling : null, reason: typeof b.env.reason === 'string' ? b.env.reason : null } : null,
  }
}

/** The level's word: the FBA views' one map (`views/fbaLevel.ts`). */
export const levelWords = (level: string): string => fbaLevelWords(level)

/**
 * "Automation: Propose · next run 15 Dec 02:00" · "Automation: Off" · "Automation: stopped (kill switch)"; a failed read
 * says "Automation: —" and why (R-V1: never a level it did not read).
 */
export function automationPill(a: AutomationHomeAnswer | null, opts: { timeZone?: string; failed?: boolean } = {}): { words: string; next: string | null; tone: StatusTone } {
  if (!a) return opts.failed ? { words: 'Automation: —', next: 'could not be read', tone: 'neutral' } : { words: 'Automation: …', next: null, tone: 'neutral' }
  if (a.kill) return { words: 'Automation: stopped', next: 'kill switch on', tone: 'danger' }
  if (a.level === 'OFF') return { words: 'Automation: Off', next: null, tone: fbaLevelTone('OFF') }
  const next = a.nextRunAt ? `next run ${nextRunWords(a.nextRunAt, opts.timeZone)}` : null
  return { words: `Automation: ${levelWords(a.level)}`, next, tone: fbaLevelTone(a.level) }
}

function nextRunWords(iso: string, timeZone?: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return '—'
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at)
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(at)
  return `${day} ${time}`
}

/** "Restock IT read 2 h ago" from GET /api/fulfillment/replenishment/fba-restock/status. */
export function restockAge(status: number, body: unknown, now: number): string | null {
  if (status < 200 || status >= 300 || !isRecord(body)) return null
  const rows = Array.isArray(body.items) ? body.items : null
  if (!rows) return null
  let best: { market: string; at: number } | null = null
  for (const r of rows) {
    if (!isRecord(r)) continue
    const market = typeof r.marketplaceCode === 'string' ? r.marketplaceCode : null
    const at = typeof r.lastIngestedAt === 'string' ? Date.parse(r.lastIngestedAt) : NaN
    if (!market || !Number.isFinite(at)) continue
    if (!best || at > best.at) best = { market, at }
  }
  if (!best) return null
  return `Restock ${best.market} read ${agoWords(now - best.at)}`
}

export function agoWords(ms: number): string {
  const m = Math.max(0, ms)
  if (m < 60_000) return 'just now'
  if (m < 3_600_000) return `${Math.round(m / 60_000)} min ago`
  if (m < 48 * 3_600_000) return `${Math.round(m / 3_600_000)} h ago`
  return `${Math.floor(m / 86_400_000)} d ago`
}

/** Whether a plan in this status keeps the board re-reading every few seconds: only while a JOB moves it. HELD is in the
 *  job's statuses but waits for a setting (writes off, a sign-in), so it is not polled (audit V: 15 list reads in 30 s). */
export const pollsFor = (status: string): boolean => status !== 'HELD' && isRunning(status)

/** The newest Amazon FBA stock read; `missed` = ", 2 SKUs not read" or ''. */
export interface StockRead { at: string | null; failed: boolean; missed: string }

/** The SKUs read (GET /api/fulfillment/replenishment/fba): how many FBA SKUs (the SKUs tab's count), and when Amazon's
 *  FBA stock was last read (`fbaSync`, the header's "FBA stock read 12 min ago"). null parts = not read. */
export function fbaSkusHeader(status: number, body: unknown, now: number): { count: number | null; stockAge: string | null; stock: StockRead | null } {
  if (status < 200 || status >= 300 || !isRecord(body)) return { count: null, stockAge: null, stock: null }
  const count = Array.isArray(body.rows) ? body.rows.length : null
  const sync = isRecord(body.fbaSync) ? body.fbaSync : null
  let stockAge: string | null = null
  let stock: StockRead | null = null
  if (sync) {
    const at = typeof sync.lastRunAt === 'string' ? Date.parse(sync.lastRunAt) : NaN
    if (sync.failed === true) { stockAge = 'FBA stock read failed'; stock = { at: null, failed: true, missed: '' } }
    else if (Number.isFinite(at)) {
      // The products the read names, as the SKUs view counts them; one product can be two of Amazon's rows.
      const named = isRecord(sync.notRead) && sync.unknownErrors === 0 ? Object.keys(sync.notRead).length : 0
      const missed = named || (typeof sync.notWritten === 'number' ? sync.notWritten : 0)
      stock = { at: String(sync.lastRunAt), failed: false, missed: missed > 0 ? `, ${missed} SKU${missed === 1 ? '' : 's'} not read` : '' }
      stockAge = `FBA stock read ${agoWords(now - at)}${stock.missed}`
    }
    else stockAge = 'FBA stock not read yet'
  }
  return { count, stockAge, stock }
}

/** The header's read ages in one line: "Restock IT read 2 h ago · FBA stock read 12 min ago". */
export const headerAges = (restock: string | null, stock: string | null): string | null => [restock, stock].filter(Boolean).join(' · ') || null
