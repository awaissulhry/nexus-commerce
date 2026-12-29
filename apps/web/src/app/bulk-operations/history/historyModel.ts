/**
 * Bulk operations › History (HIST-1) — the pure words and rules of the page: tabs, run statuses, filters, the run
 * window's actions and previews, and the schedules list. No React, no fetch (historyApi.ts reads; the panels draw).
 * Boards: History-runs, History-run-detail, History-scheduled (docs/bulk-operations/design/project).
 */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export interface StatusWords { words: string; tone: Tone }

// ── Tabs ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type HistoryTab = 'runs' | 'edits' | 'scheduled'
export function tabOf(param: string | null): HistoryTab {
  return param === 'edits' || param === 'scheduled' ? param : 'runs'
}

// ── Rows (the API's shapes, `GET /api/bulk-operations/history`, `/:id/items`, `/api/scheduled-bulk-actions`) ─────────

export interface RunRow {
  id: string
  jobName: string
  actionType: string
  channel: string | null
  status: string
  totalItems: number
  processedItems: number
  failedItems: number
  skippedItems: number
  progressPercent: number
  lastError: string | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
  isRollbackable: boolean
  rollbackJobId: string | null
  actionPayload?: Record<string, unknown> | null
  filters?: Record<string, unknown> | null
  /** A person's display name or a system label (bulk-action-actor.ts); null when unknown. */
  createdByName?: string | null
}

export interface ItemRow {
  id: string
  productId: string | null
  channelListingId: string | null
  status: string
  errorMessage: string | null
  beforeState: Record<string, unknown> | null
  afterState: Record<string, unknown> | null
  durationMs: number | null
  sku: string | null
  channelLabel: string | null
}

export interface OutboundSends {
  queued: number
  held: number
  refused: number
  refusedBy: { currency: number; productBounds: number; amazonBounds: number }
  listings: number
  markets: number
}

export interface RollbackPreviewItem {
  itemId: string
  productId: string | null
  sku: string | null
  name: string | null
  field: string
  now: unknown
  new: unknown
  putBack: boolean
  reason: string | null
}

export interface RollbackPreview {
  jobId: string
  jobName: string
  actionType: string
  canRollBack: boolean
  heldReason: string | null
  note: string | null
  counts: { items: number; putBack: number; leftAsIs: number }
  items: RollbackPreviewItem[]
  moreItems: number
  sends: OutboundSends | null
  livePushCap: number
  overCap: boolean
}

export interface RetryPreview {
  jobId: string
  failedItems: number
  canRetry: boolean
  heldReason: string | null
  affectedCount: number
  sampleItems: Array<{ id: string; sku: string | null; name: string | null; currentValue: unknown; newValue: unknown; status: 'processed' | 'skipped'; reason?: string }>
}

export interface ScheduleRow {
  id: string
  name: string
  description: string | null
  actionType: string
  channel: string | null
  scheduledFor: string | null
  cronExpression: string | null
  timezone: string
  nextRunAt: string | null
  enabled: boolean
  lastRunAt: string | null
  lastJobId: string | null
  lastStatus: string | null
  runCount: number
}

// ── Runs: status, type, scope ─────────────────────────────────────────────────────────────────────────────────────────

const RUNNING = new Set(['PENDING', 'QUEUED', 'IN_PROGRESS', 'CANCELLING'])
const FINISHED = new Set(['COMPLETED', 'PARTIALLY_COMPLETED'])

/** A run that has not ended yet (it can be cancelled; its numbers still move). */
export const isRunning = (run: Pick<RunRow, 'status'>) => RUNNING.has(run.status)

export function runStatus(status: string): StatusWords {
  switch (status) {
    case 'PENDING':
    case 'QUEUED': return { words: 'Waiting', tone: 'info' }
    case 'IN_PROGRESS': return { words: 'Running', tone: 'info' }
    case 'CANCELLING': return { words: 'Cancelling', tone: 'warning' }
    case 'COMPLETED': return { words: 'Completed', tone: 'success' }
    case 'PARTIALLY_COMPLETED': return { words: 'Partial', tone: 'warning' }
    case 'FAILED': return { words: 'Failed', tone: 'danger' }
    case 'CANCELLED': return { words: 'Cancelled', tone: 'neutral' }
    default: return { words: status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' '), tone: 'neutral' }
  }
}

export function itemStatus(status: string): StatusWords {
  switch (status) {
    case 'SUCCEEDED': return { words: 'Succeeded', tone: 'success' }
    case 'FAILED': return { words: 'Failed', tone: 'danger' }
    case 'SKIPPED': return { words: 'Skipped', tone: 'neutral' }
    default: return { words: 'Waiting', tone: 'neutral' }
  }
}

/** The kinds of run, as History names them (the API's action types). */
export const RUN_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'PRICING_UPDATE', label: 'Price' },
  { value: 'INVENTORY_UPDATE', label: 'Stock' },
  { value: 'STATUS_UPDATE', label: 'Status' },
  { value: 'ATTRIBUTE_UPDATE', label: 'Attributes' },
  { value: 'MARKETPLACE_OVERRIDE_UPDATE', label: 'Listing values' },
  { value: 'LISTING_SYNC', label: 'Listing sync' },
  { value: 'LISTING_BULK_ACTION', label: 'Listings' },
  { value: 'CHANNEL_BATCH', label: 'Channel batch' },
  { value: 'AI_TRANSLATE_PRODUCT', label: 'Translation' },
  { value: 'AI_SEO_REGEN', label: 'SEO text' },
  { value: 'AI_ALT_TEXT', label: 'Image text' },
]
export function runType(actionType: string): string {
  return RUN_TYPES.find((t) => t.value === actionType)?.label ?? actionType
}

const CHANNEL_WORDS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
const channelWords = (channel: string) => CHANNEL_WORDS[channel.toUpperCase()] ?? channel

/** A roll back run names the run it puts back (bulk-action.service rollbackBulkActionJob). */
export function rolledBackFrom(run: Pick<RunRow, 'actionPayload'>): string | null {
  const payload = run.actionPayload
  if (!payload || payload.__rollback !== true) return null
  return typeof payload.originalJobName === 'string' ? payload.originalJobName : 'an earlier run'
}

/** Where a run acted: its channel (and market, when its filter names one), or the shared product. */
export function runScope(run: Pick<RunRow, 'channel' | 'filters' | 'actionType'>): string {
  if (run.actionType === 'STATUS_UPDATE') return 'Nexus status only'
  if (!run.channel) return run.actionType === 'LISTING_BULK_ACTION' ? 'Listings on the channels' : 'Shared product'
  const market = run.filters && typeof run.filters.marketplace === 'string' ? ` ${run.filters.marketplace}` : ''
  return `${channelWords(run.channel)}${market}`
}

/** The second line under a run's name. */
export function runSub(run: Pick<RunRow, 'channel' | 'filters' | 'actionType' | 'actionPayload'>): string {
  const from = rolledBackFrom(run)
  return from ? `Roll back of “${from}”` : runScope(run)
}

/** The small tag under a run's status: a roll back, or a run that was rolled back. */
export function runFlag(run: Pick<RunRow, 'actionPayload' | 'rollbackJobId'>): StatusWords | null {
  if (rolledBackFrom(run)) return { words: 'Roll back', tone: 'neutral' }
  if (run.rollbackJobId) return { words: 'Rolled back', tone: 'warning' }
  return null
}

// ── Time ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** "Today" · "Yesterday" · "6 Dec" (· "6 Dec 2025" in another year), and "14:02". */
export function dayAndTime(iso: string | null, now = new Date()): { day: string; time: string } {
  if (!iso) return { day: '—', time: '' }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { day: '—', time: '' }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const day = sameDay(d, now) ? 'Today' : sameDay(d, yesterday) ? 'Yesterday'
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
  return { day, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

/** "38 s" · "1 min 52 s" · "2 h 5 min". */
export function durationWords(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
}

/** An item's own time: "0.4 s". */
export function itemTook(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—'
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : durationWords(ms)
}

const between = (from: string | null, to: string | null) => (from && to ? new Date(to).getTime() - new Date(from).getTime() : null)

/** How far a run got: items done + failed + skipped, of its total. */
export const reached = (run: Pick<RunRow, 'processedItems' | 'failedItems' | 'skippedItems'>) => run.processedItems + run.failedItems + run.skippedItems

/** The Progress cell of a finished run: how long it took, or where a cancelled run stopped. */
export function runTook(run: RunRow): string {
  if (run.status === 'CANCELLED') return `Stopped at ${reached(run).toLocaleString('en-GB')} of ${run.totalItems.toLocaleString('en-GB')}`
  const ms = between(run.startedAt ?? run.createdAt, run.completedAt)
  return ms == null ? '—' : `Took ${durationWords(ms)}`
}

/** How long a running run has run (the elapsed timer). */
export function runElapsed(run: RunRow, now = Date.now()): string {
  const start = run.startedAt ?? run.createdAt
  return durationWords(now - new Date(start).getTime())
}

// ── Runs: filters, list words, the bulk bar ───────────────────────────────────────────────────────────────────────────

export type RunChip = 'all' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled'
export const RUN_CHIPS: ReadonlyArray<{ key: RunChip; label: string; status: string | null }> = [
  { key: 'all', label: 'All', status: null },
  { key: 'running', label: 'Running', status: 'active' },
  { key: 'completed', label: 'Completed', status: 'COMPLETED' },
  { key: 'partial', label: 'Partial', status: 'PARTIALLY_COMPLETED' },
  { key: 'failed', label: 'Failed', status: 'FAILED' },
  { key: 'cancelled', label: 'Cancelled', status: 'CANCELLED' },
]
export function chipOf(param: string | null): RunChip {
  return RUN_CHIPS.some((c) => c.key === param) ? (param as RunChip) : 'all'
}

export const STARTED_CHOICES: ReadonlyArray<{ value: string; label: string; days: number | null }> = [
  { value: '1', label: 'Last 24 hours', days: 1 },
  { value: '7', label: 'Last 7 days', days: 7 },
  { value: '30', label: 'Last 30 days', days: 30 },
  { value: '90', label: 'Last 90 days', days: 90 },
  { value: 'all', label: 'Any time', days: null },
]
export const DEFAULT_STARTED = '30'

/** The newest runs the list reads (the API's most). */
export const RUNS_READ = 100

/** HIST-2 — every filter and the search run on the server: a run name, or a SKU in the run's items. */
export interface RunQuery { chip: RunChip; types: readonly string[]; started: string; who: readonly string[]; q: string }

/** The list's address: status (the chip), types, since (Started), who (`createdBy`), q. */
export function runsUrl(base: string, q: RunQuery, now = Date.now()): string {
  const url = new URLSearchParams({ limit: String(RUNS_READ) })
  const status = RUN_CHIPS.find((c) => c.key === q.chip)?.status
  if (status) url.set('status', status)
  if (q.types.length) url.set('actionType', q.types.join(','))
  const days = STARTED_CHOICES.find((c) => c.value === q.started)?.days
  if (days) url.set('since', new Date(now - days * 86_400_000).toISOString())
  if (q.who.length) url.set('createdBy', q.who.join(','))
  if (q.q.trim()) url.set('q', q.q.trim())
  return `${base}/api/bulk-operations/history?${url.toString()}`
}

/** People who started runs or saved the sheet (`/history/actors`, `/sheet-saves/actors`), for a Who filter. */
export interface Actor { id: string; name: string }
export const actorOptions = (actors: readonly Actor[]) => actors.map((a) => ({ value: a.id, label: a.name }))

export const runCountWords = (n: number) => (n === 1 ? 'run' : 'runs')

export function runsPagerWords(shown: number, started: string): string {
  if (shown === 0) return 'Nothing to show'
  const when = STARTED_CHOICES.find((c) => c.value === started)
  const tail = when?.days ? ` · started in the ${when.label.toLowerCase()}` : ''
  return `Showing 1–${shown.toLocaleString('en-GB')} of ${shown.toLocaleString('en-GB')}${tail}`
}

/** Cancel in the bulk bar: partial reach in the label; held when none of the ticked runs is running. */
export function cancelAction(ticked: readonly RunRow[]): { label: string; heldReason?: string; ids: string[] } {
  const running = ticked.filter((r) => isRunning(r) && r.status !== 'CANCELLING')
  if (running.length === 0) return { label: 'Cancel', heldReason: 'None of the selected runs is running', ids: [] }
  return { label: running.length === ticked.length ? 'Cancel' : `Cancel ${running.length} of ${ticked.length}`, ids: running.map((r) => r.id) }
}

export function cancelResultWords(cancelled: number, failed: number): StatusWords {
  if (failed === 0) return { words: `Cancelling ${cancelled} ${runCountWords(cancelled)}. Items already sent keep their new value.`, tone: 'success' }
  return { words: `Cancelling ${cancelled} ${runCountWords(cancelled)}; ${failed} could not be cancelled.`, tone: cancelled ? 'warning' : 'danger' }
}

// ── The run window ────────────────────────────────────────────────────────────────────────────────────────────────────

export function runSubtitle(run: RunRow): string {
  return `${runType(run.actionType)} · ${runScope(run)} · ${run.totalItems.toLocaleString('en-GB')} ${run.totalItems === 1 ? 'item' : 'items'}`
}

export function runMeta(run: RunRow, now = new Date()): string {
  const { day, time } = dayAndTime(run.startedAt ?? run.createdAt, now)
  const who = run.createdByName ? ` by ${run.createdByName}` : ''
  const when = `${day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day} ${time}`.trim()
  const took = isRunning(run) ? '' : ` · ${runTook(run).replace(/^Took/, 'took')}`
  return `Started${who} ${when}${took}`
}

/** "215 of 480 items · 212 done · 3 failed · 0 skipped". */
export function progressDetail(run: RunRow): string {
  return `${reached(run).toLocaleString('en-GB')} of ${run.totalItems.toLocaleString('en-GB')} items · ${run.processedItems.toLocaleString('en-GB')} done · ${run.failedItems.toLocaleString('en-GB')} failed · ${run.skippedItems.toLocaleString('en-GB')} skipped`
}

export const RUNNING_NOTE = 'You can close this window. The run goes on in Nexus. Cancel stops the items not yet sent; items already sent keep their new value.'

/** The run types a roll back can put back (bulk-action/rollback-check.ts ROLLBACK_TYPES). */
const ROLLBACK_TYPES = new Set(['PRICING_UPDATE', 'STATUS_UPDATE', 'ATTRIBUTE_UPDATE'])
export const STOCK_ROLLBACK_HELD = 'Stock moved since — count it instead'
const FINISH_FIRST = 'Wait for the run to finish'

/** Why Roll back is held before any preview is read, in the server's words (rollbackRefusal); undefined when it may run. */
export function rollbackHeld(run: RunRow): string | undefined {
  if (isRunning(run)) return FINISH_FIRST
  if (run.rollbackJobId) return 'This run was already rolled back.'
  if (!run.isRollbackable) return 'A roll back cannot itself be rolled back.'
  if (run.actionType === 'INVENTORY_UPDATE') return STOCK_ROLLBACK_HELD
  if (!ROLLBACK_TYPES.has(run.actionType)) return 'This kind of run cannot be rolled back.'
  if (!FINISHED.has(run.status)) return 'Only a finished run can be rolled back.'
  if (run.processedItems === 0) return 'Nothing in this run changed, so there is nothing to put back.'
  return undefined
}

export function retryLabel(run: RunRow): string {
  return run.failedItems > 0 && !isRunning(run) ? `Retry ${run.failedItems.toLocaleString('en-GB')} failed` : 'Retry failed'
}

export function retryHeld(run: RunRow): string | undefined {
  if (isRunning(run)) return FINISH_FIRST
  if (run.failedItems === 0) return 'Nothing failed in this run'
  return undefined
}

/** What a put back puts back, per kind of run: "prices", "statuses", "values". */
export function valueNoun(actionType: string, n: number): string {
  if (actionType === 'PRICING_UPDATE') return n === 1 ? 'price' : 'prices'
  if (actionType === 'STATUS_UPDATE') return n === 1 ? 'status' : 'statuses'
  return n === 1 ? 'value' : 'values'
}

/** The words of a roll back preview (board History-run-detail, price run). */
export function rollbackWords(p: RollbackPreview): { go: string; sentence: string; stay: string | null } {
  const noun = valueNoun(p.actionType, p.counts.putBack)
  const n = p.counts.putBack.toLocaleString('en-GB')
  const of = p.counts.items.toLocaleString('en-GB')
  const left = p.counts.leftAsIs
  return {
    go: `Put back ${n} ${noun}`,
    sentence: left > 0
      ? `Put back ${n} of ${of} ${valueNoun(p.actionType, p.counts.items)}. ${left.toLocaleString('en-GB')} changed since this run or kept no record, and stay as they are.`
      : `Put back ${n} ${noun}.`,
    stay: left > 0 ? `${left.toLocaleString('en-GB')} stay as they are — changed since this run` : null,
  }
}

/** "Reaches 160 live listings" + "on 6 markets · 12 held · 3 refused" (the cascade's own count). */
export function reachWords(sends: OutboundSends): { reach: string; sub: string } {
  const listings = sends.listings
  const parts = [`on ${sends.markets.toLocaleString('en-GB')} ${sends.markets === 1 ? 'market' : 'markets'}`]
  if (sends.held > 0) parts.push(`${sends.held.toLocaleString('en-GB')} held`)
  if (sends.refused > 0) parts.push(`${sends.refused.toLocaleString('en-GB')} refused`)
  return { reach: `Reaches ${listings.toLocaleString('en-GB')} live ${listings === 1 ? 'listing' : 'listings'}`, sub: parts.join(' · ') }
}

/** The toast after a roll back: the server's counts. */
export function rollbackResultWords(r: { succeeded: number; failed: number; skipped: number; sends?: OutboundSends }, actionType: string): StatusWords {
  const parts = [`Put back ${r.succeeded.toLocaleString('en-GB')} ${valueNoun(actionType, r.succeeded)}`]
  if (r.skipped > 0) parts.push(`${r.skipped.toLocaleString('en-GB')} left as they are`)
  if (r.failed > 0) parts.push(`${r.failed.toLocaleString('en-GB')} failed`)
  if (r.sends && r.sends.listings > 0) parts.push(`sent to ${r.sends.listings.toLocaleString('en-GB')} live listings`)
  return { words: `${parts.join(' · ')}.`, tone: r.failed > 0 ? 'warning' : 'success' }
}

/** The words of a retry preview: the retry job's own Now → New (no reach count on the server for a retry). */
export function retryWords(run: RunRow, p: RetryPreview): { go: string; sentence: string } {
  const n = p.failedItems.toLocaleString('en-GB')
  const noun = valueNoun(run.actionType, p.failedItems)
  return {
    go: run.actionType === 'PRICING_UPDATE' || run.actionType === 'STATUS_UPDATE' ? `Send ${n} ${noun} again` : `Run ${n} again`,
    sentence: `Run the ${n} failed ${p.failedItems === 1 ? 'item' : 'items'} again with this run's change, on the values they hold now.`,
  }
}

export type ItemChip = 'all' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED'
export function itemChips(run: RunRow): Array<{ key: ItemChip; label: string; count: number }> {
  return [
    { key: 'all', label: 'All', count: reached(run) },
    { key: 'SUCCEEDED', label: 'Succeeded', count: run.processedItems },
    { key: 'FAILED', label: 'Failed', count: run.failedItems },
    { key: 'SKIPPED', label: 'Skipped', count: run.skippedItems },
  ]
}

/** The most items the run window lists (the API's default page). */
export const ITEMS_READ = 200

const FIELD_WORDS: Record<string, string> = {
  basePrice: 'Price', totalStock: 'Stock', status: 'Status', price: 'Price', priceOverride: 'Price override', quantity: 'Quantity',
  quantityOverride: 'Quantity override', stockBuffer: 'Buffer', followMasterPrice: 'Follows the price', followMasterQuantity: 'Follows the stock',
  pricingRule: 'Price rule', priceAdjustmentPercent: 'Price change %',
}

/** An item's before → after, one line per field that changed (an attribute under its own name). */
export function itemChanges(item: Pick<ItemRow, 'beforeState' | 'afterState'>): Array<{ field: string; from: unknown; to: unknown }> {
  const before = item.beforeState ?? {}
  const after = item.afterState ?? {}
  if (typeof before.attributeName === 'string' || typeof after.attributeName === 'string') {
    const name = String(before.attributeName ?? after.attributeName)
    return [{ field: name, from: before.value ?? null, to: after.value ?? null }]
  }
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  return keys
    .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null) || keys.length === 1)
    .map((k) => ({ field: FIELD_WORDS[k] ?? k, from: before[k] ?? null, to: after[k] ?? null }))
}

/** A value as the run window shows it. */
export function shown(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2)
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'string') return /^(ACTIVE|INACTIVE|DRAFT)$/.test(value) ? value.charAt(0) + value.slice(1).toLowerCase() : value
  return JSON.stringify(value)
}

/** A SKIPPED item's message is its reason (neutral); any other item's message is an error (red). */
export const itemMessageKind = (status: string): 'reason' | 'error' => (status === 'SKIPPED' ? 'reason' : 'error')

/** "6 of 51 shown". */
export function itemsShownWords(shownCount: number, total: number): string {
  return `${shownCount.toLocaleString('en-GB')} of ${total.toLocaleString('en-GB')} shown`
}

// ── Schedules ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`

/** A moment in the schedule's own time zone: "Today" · "Tomorrow" · "Yesterday" · "2 Dec" (· "1 Mar 2027"), and "07:00". */
export function partsIn(iso: string | null, timeZone: string, now = new Date()): { day: string; time: string } | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  let zone = timeZone
  try { new Intl.DateTimeFormat('en-GB', { timeZone: zone }) } catch { zone = 'UTC' }
  const time = d.toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const dayOf = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: zone })
  const day = dayOf(d)
  const today = dayOf(now)
  if (day === today) return { day: 'Today', time }
  if (day === dayOf(new Date(now.getTime() + 86_400_000))) return { day: 'Tomorrow', time }
  if (day === dayOf(new Date(now.getTime() - 86_400_000))) return { day: 'Yesterday', time }
  const date = d.toLocaleDateString('en-GB', { timeZone: zone, day: 'numeric', month: 'short', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) })
  return { day: date, time }
}

/** "Tomorrow 07:00" in the schedule's own time zone; "—" when there is none. */
export function formatIn(iso: string | null, timeZone: string, now = new Date()): string {
  const p = partsIn(iso, timeZone, now)
  return p ? `${p.day} ${p.time}` : '—'
}

/** A schedule's cadence in words: the common cron shapes; any other is shown as written, honestly. */
export function cadenceWords(s: Pick<ScheduleRow, 'cronExpression' | 'scheduledFor' | 'timezone'>, now = new Date()): string {
  if (!s.cronExpression) {
    const p = partsIn(s.scheduledFor, s.timezone, now)
    if (!p) return 'Once'
    return /^(Today|Tomorrow|Yesterday)$/.test(p.day) ? `Once ${p.day.toLowerCase()} at ${p.time}` : `Once on ${p.day} at ${p.time}`
  }
  const parts = s.cronExpression.trim().split(/\s+/)
  if (parts.length !== 5) return `Cron: ${s.cronExpression}`
  const [min, hour, dom, mon, dow] = parts
  if (!/^\d+$/.test(min) || !/^\d+$/.test(hour) || mon !== '*') return `Cron: ${s.cronExpression}`
  const at = `${pad(Number(hour))}:${pad(Number(min))}`
  if (dom === '*' && dow === '*') return `Every day at ${at}`
  if (dom === '*' && /^[0-6]$/.test(dow)) return `Every ${DAYS[Number(dow)]} at ${at}`
  if (dom === '*' && dow === '1-5') return `Every weekday at ${at}`
  if (/^\d+$/.test(dom) && dow === '*') return `${ordinal(Number(dom))} of each month at ${at}`
  return `Cron: ${s.cronExpression}`
}

/** A one-time schedule that has run has no next run: it cannot run again. */
export const ranOnce = (s: Pick<ScheduleRow, 'cronExpression' | 'nextRunAt' | 'runCount'>) => !s.cronExpression && !s.nextRunAt && s.runCount > 0
export const RAN_ONCE_HELD = 'Ran once — a one-time schedule cannot run again'

export function scheduleKind(s: ScheduleRow): StatusWords {
  if (ranOnce(s)) return { words: 'Ran once', tone: 'neutral' }
  if (!s.enabled) return { words: 'Paused', tone: 'warning' }
  return { words: s.cronExpression ? 'Recurring' : 'One-time', tone: 'info' }
}

export function scheduleNext(s: ScheduleRow, now = new Date()): string {
  if (ranOnce(s)) return '—'
  if (!s.enabled) return 'Paused'
  return formatIn(s.nextRunAt, s.timezone, now)
}

/** Pause / Resume in the bulk bar: partial reach in the label, held with the reason when none can. */
export function scheduleBulk(ticked: readonly ScheduleRow[]): {
  pause: { label: string; heldReason?: string; ids: string[] }
  resume: { label: string; heldReason?: string; ids: string[] }
  leftOut: string | null
} {
  const n = ticked.length
  const label = (verb: string, k: number) => (k === n ? verb : `${verb} ${k} of ${n}`)
  const canPause = ticked.filter((s) => !ranOnce(s) && s.enabled)
  const canResume = ticked.filter((s) => !ranOnce(s) && !s.enabled)
  const once = ticked.filter(ranOnce).length
  return {
    pause: canPause.length ? { label: label('Pause', canPause.length), ids: canPause.map((s) => s.id) } : { label: 'Pause', heldReason: 'None of the selected schedules is on', ids: [] },
    resume: canResume.length ? { label: label('Resume', canResume.length), ids: canResume.map((s) => s.id) }
      : { label: 'Resume', heldReason: once > 0 && once === n ? RAN_ONCE_HELD : 'None of the selected schedules is paused', ids: [] },
    leftOut: once > 0 ? `${once} ran once and ${once === 1 ? 'is' : 'are'} left out of Resume` : null,
  }
}

export const scheduleCountWords = (n: number) => (n === 1 ? 'schedule' : 'schedules')

export function scheduleDeleteQuestion(rows: readonly ScheduleRow[]): { title: string; body: string; confirmLabel: string } {
  const n = rows.length
  return {
    title: n === 1 ? `Delete the schedule “${rows[0].name}”?` : `Delete ${n} schedules?`,
    body: `${n === 1 ? 'It stops' : 'They stop'} for good. The runs ${n === 1 ? 'it' : 'they'} already made stay under Runs.`,
    confirmLabel: n === 1 ? 'Delete schedule' : `Delete ${n} schedules`,
  }
}

export function scheduleResultWords(verb: 'Paused' | 'Resumed' | 'Deleted', done: number, failed: number): StatusWords {
  const words = `${verb} ${done} ${scheduleCountWords(done)}${failed ? `; ${failed} could not be changed` : ''}.`
  return { words, tone: failed ? (done ? 'warning' : 'danger') : 'success' }
}

export const SCHEDULES_NOTE = 'Automation rules make schedules. Each time a schedule fires it starts a real bulk run, which shows under Runs. Times are in each schedule’s own time zone.'

// ── Edits (HIST-2): every save of the product sheet, one line per operation ──────────────────────────────────────────

export interface SheetSaveLine {
  key: string
  savedAt: string
  lastAt: string
  userId: string | null
  who: string | null
  where: string | null
  products: number
  cells: number
  fields: string[]
  saved: number
  refused: number
  firstRefusal: string | null
  requests: number
  /** HIST-2b — which page made it ('studio' | 'bulk-operations'); null when the save did not say. */
  source: string | null
}

/** HIST-2b — From: the page that made a save; "—" when it did not say (never a guess). */
export function sourceWords(source: string | null): string {
  return source === 'studio' ? 'Studio' : source === 'bulk-operations' ? 'Bulk operations' : '—'
}

export interface SheetSaveCell {
  sku: string | null
  field: string
  from: unknown
  to: unknown
  beforeKnown: boolean
  withheld: boolean
  where: string | null
  refused: string | null
}

export interface SheetSaveDetail {
  line: SheetSaveLine
  groups: Array<{ productId: string; name: string | null; sku: string | null; cells: SheetSaveCell[] }>
  channelBeforeMissing: boolean
}

export const EDITS_WHEN: ReadonlyArray<{ value: string; label: string; days: number | null }> = [
  { value: '1', label: 'Last 24 hours', days: 1 },
  { value: '7', label: 'Last 7 days', days: 7 },
  { value: '30', label: 'Last 30 days', days: 30 },
  { value: 'all', label: 'Any time', days: null },
]
export const DEFAULT_EDITS_WHEN = '7'
/** Lines per page of Edits. */
export const EDITS_PAGE = 50

export function sheetSavesUrl(base: string, f: { who: readonly string[]; when: string }, cursor: string | null, now = Date.now()): string {
  const url = new URLSearchParams({ limit: String(EDITS_PAGE) })
  if (f.who.length) url.set('userId', f.who.join(','))
  const days = EDITS_WHEN.find((c) => c.value === f.when)?.days
  if (days) url.set('since', new Date(now - days * 86_400_000).toISOString())
  if (cursor) url.set('cursor', cursor)
  return `${base}/api/bulk-operations/sheet-saves?${url.toString()}`
}

const SHEET_FIELD_WORDS: Record<string, string> = {
  basePrice: 'Price', minPrice: 'Min price', maxPrice: 'Max price', costPrice: 'Cost', status: 'Status', brand: 'Brand', name: 'Title',
  totalStock: 'Stock', salePrice: 'Sale price', minMargin: 'Min margin', lowStockThreshold: 'Low-stock alert',
}
const CHANNEL_PREFIX = /^(amazon|ebay|shopify|etsy)_(.+)$/
/** A sheet field key in words: "basePrice" → "Price", "amazon_title" → "Title", "title_it" → "Title IT". */
export function sheetFieldWords(field: string): string {
  if (SHEET_FIELD_WORDS[field]) return SHEET_FIELD_WORDS[field]
  const ch = CHANNEL_PREFIX.exec(field)
  const rest = ch ? ch[2] : field
  const lang = /^(.*)_([a-z]{2})$/.exec(rest)
  const base = (lang ? lang[1] : rest).replace(/_/g, ' ')
  const words = base.charAt(0).toUpperCase() + base.slice(1)
  return lang ? `${words} ${lang[2].toUpperCase()}` : words
}

export function fieldsWords(fields: readonly string[]): string {
  return [...new Set(fields.map(sheetFieldWords))].join(' · ')
}

/** The Result cell: "Saved" · "152 saved · 8 refused" · "Refused", with the first reason as its note. */
export function saveResult(line: Pick<SheetSaveLine, 'saved' | 'refused' | 'firstRefusal'>): StatusWords & { note: string | null } {
  if (line.refused === 0) return { words: 'Saved', tone: 'success', note: null }
  if (line.saved === 0) return { words: 'Refused', tone: 'danger', note: line.firstRefusal }
  return { words: `${line.saved.toLocaleString('en-GB')} saved · ${line.refused.toLocaleString('en-GB')} refused`, tone: 'warning', note: line.firstRefusal }
}

/** "6 min ago" · "3 h ago" · "2 days ago". */
export function agoWords(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.floor(h / 24)
  return d === 1 ? '1 day ago' : `${d} days ago`
}

export const saveCountWords = (n: number) => (n === 1 ? 'save' : 'saves')

export const EDITS_NOTE = 'Every save from Edit in bulk and the studio sheet. One save is one ⌘Z. Open a save to see each cell before → after, grouped by product. Saves made before this page went live show no person.'
export const CHANNEL_BEFORE_NOTE = 'A listing’s own value is saved without a copy of what it held before, so those cells show only the new value.'

/** A run that a press on Listings made is saved with the code of the press ("Listings: set-price (6)"). In words; every other name as it is. */
const PRESSES: Record<string, string> = {
  'set-price': 'Set price', 'follow-master': 'Follow the master price', 'unfollow-master': 'Own price, no master', 'set-pricing-rule': 'Price rule', publish: 'Publish', unpublish: 'Take off sale', resync: 'Send again', undo: 'Undo',
}
export function jobTitle(name: string): string {
  const press = /^Listings: ([a-z-]+) \((\d+)\)$/.exec(name)
  return press ? `${PRESSES[press[1]] ?? press[1].replace(/-/g, ' ')}, ${Number(press[2]).toLocaleString('en-GB')} ${press[2] === '1' ? 'listing' : 'listings'}` : name
}
