/**
 * ISR v2 FW-4 — the bell's Supply panel (boards design/fba-v3/X14AlertsBell, X17AlertsDeskStates, X18AlertsPhone), as
 * pure functions. No React: the tests import it in Node.
 *
 * Data (all reads exist; no API change):
 *   GET  /api/notifications?limit=…          the person's in-app notices (apps/api/src/routes/notifications.routes.ts):
 *                                            unread first, then read ones fill the room left; `unreadCount` is exact.
 *        type `supply-level`                 one per level change (FB-7 supply-alert-sender.service.ts): `href` = the
 *                                            page that acts (supplyHref), `meta` = { sku, productId, from, to, level,
 *                                            nextPage, nextWords, at }, `body` = "<own and Amazon facts>. Next: <step>"
 *        type `fba-send`                     a send to Amazon that needs its person (easy send slice 7, plan-notify.ts):
 *                                            its price is ready, its labels are ready, or it stopped; `href` = the send
 *        type `supply-alert-webhook-failed`  the alerts' webhook gave up (X17): under Everything only
 *        type `auto-po-drafts`               orders to suppliers were made in the night (auto-po.service.ts); `href` = To send
 *        type `scenario-asked`               somebody who may not order asks this person to look at a what-if (scenario-ask.service.ts)
 *   GET/PUT/DELETE /api/notifications/supply/snoozes[/:productId]   the person's snoozes and mutes (FB-6)
 *   GET  /api/settings/notifications/supply-alerts                  quiet hours and the digest time (X17: shown only while on)
 *
 * The bell's count is the unread SUPPLY entries of this business, a send to Amazon included (the Notification isolation
 * policy scopes the read), and the unread RED alerts of a channel (2026-12-24: a shop's sign-in ended and the bell said 0
 * and "Nothing needs you").
 * Nothing is decided in the bell: an entry is one link to the page that acts.
 */
import { isSupplyLevel, type SupplyLevel, type SupplyPage } from '@nexus/shared/supply-status'

export const SUPPLY_LEVEL_TYPE = 'supply-level'
export const FBA_SEND_TYPE = 'fba-send'
export const NIGHT_ORDERS_TYPE = 'auto-po-drafts'
export const SCENARIO_ASKED_TYPE = 'scenario-asked'
export const SUPPLY_WEBHOOK_FAILED_TYPE = 'supply-alert-webhook-failed'

/** How many notices one read asks for (the API caps at 200; unread come first). */
export const BELL_READ_LIMIT = 100
export const BELL_READ_PATH = `/api/notifications?limit=${BELL_READ_LIMIT}`
/** Where the gear goes (X14 / X18 header). */
export const ALERT_SETTINGS_HREF = '/settings/alerts'

/** One notice as GET /api/notifications answers it. */
export interface NotificationRow {
  id: string
  type: string
  severity: string
  title: string
  body: string | null
  entityType: string | null
  entityId: string | null
  meta: unknown
  href: string | null
  readAt: string | null
  createdAt: string
}

export type BellChip = 'supply' | 'everything' | 'unread'
export const BELL_CHIPS: readonly BellChip[] = ['supply', 'everything', 'unread']
export const BELL_CHIP_WORDS: Readonly<Record<BellChip, string>> = { supply: 'Supply', everything: 'Everything', unread: 'Unread' }

/** The page that acts, as the entry names it (X14: "· Inbound", "· Outbound › FBA"). */
export const SUPPLY_PAGE_WORDS: Readonly<Record<SupplyPage, string>> = {
  replenishment: 'Replenishment', inbound: 'Inbound', stock: 'Stock', outbound: 'Outbound › FBA',
}
const isSupplyPage = (v: unknown): v is SupplyPage => typeof v === 'string' && v in SUPPLY_PAGE_WORDS

/** One supply entry (X14): old → new level · SKU · time / title / facts / next step · the page that acts. */
export interface SupplyEntry {
  id: string
  unread: boolean
  from: SupplyLevel | null
  to: SupplyLevel
  sku: string
  productId: string | null
  /** When the notice was written (ISO). */
  at: string
  title: string
  /** Own and Amazon in a few words; null when the server had none. */
  facts: string | null
  /** The next step's words; null when none. */
  next: string | null
  page: SupplyPage | null
  /** The page that acts (workspace-free; the workspace Link adds the business). */
  href: string | null
}

const NEXT_MARK = 'Next: '

/** "Own 0 sellable · Amazon 4 d (Critical). Next: Chase PO-0418" → facts + next. */
export function splitSupplyBody(body: string | null): { facts: string | null; next: string | null } {
  const b = (body ?? '').trim()
  if (!b) return { facts: null, next: null }
  if (b.startsWith(NEXT_MARK)) return { facts: null, next: b.slice(NEXT_MARK.length).trim() || null }
  const at = b.lastIndexOf(`. ${NEXT_MARK}`)
  if (at < 0) return { facts: b, next: null }
  return { facts: b.slice(0, at).trim() || null, next: b.slice(at + 2 + NEXT_MARK.length).trim() || null }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** The entry of a `supply-level` notice; null for any other notice or one whose meta has no level. */
export function supplyEntryOf(row: NotificationRow): SupplyEntry | null {
  if (row.type !== SUPPLY_LEVEL_TYPE) return null
  const meta = obj(row.meta)
  const to = meta.to
  if (!isSupplyLevel(to)) return null
  const body = splitSupplyBody(row.body)
  const page = isSupplyPage(meta.nextPage) ? meta.nextPage : null
  return {
    id: row.id,
    unread: row.readAt === null,
    from: isSupplyLevel(meta.from) ? meta.from : null,
    to,
    sku: str(meta.sku) ?? '',
    productId: str(meta.productId) ?? (row.entityType === 'Product' ? row.entityId : null),
    at: row.createdAt,
    title: row.title,
    facts: body.facts,
    next: str(meta.nextWords) ?? body.next,
    page,
    href: row.href,
  }
}

/** An unread red alert of a sales channel (`channel-…`: a sign-in that ended, orders that could not be read, …). */
export const isOpenChannelAlert = (row: NotificationRow): boolean => row.readAt === null && row.severity === 'danger' && row.type.startsWith('channel-')

/** A question that waits for this person's yes or no (`right.asked`, services/team/right-requests.service.ts). Read is not answered: it
 *  stands until an answer changes its kind, at most a week, as long as the server counts it. */
export const isOpenQuestion = (row: NotificationRow, now = Date.now()): boolean => row.type === 'right.asked' && now - Date.parse(row.createdAt) < 7 * 86_400_000
/** What stands above the Supply entries, whatever chip is chosen. */
export const waitsForYou = (row: NotificationRow): boolean => isOpenChannelAlert(row) || isOpenQuestion(row)

/** What the Supply chip shows and the bell counts: a level change, a send to Amazon that needs its person, orders of the night, a what-if to look at. */
export const isSupplyRow = (row: NotificationRow): boolean => row.type === FBA_SEND_TYPE || row.type === NIGHT_ORDERS_TYPE || row.type === SCENARIO_ASKED_TYPE || supplyEntryOf(row) !== null

/** One line of the Supply chip: `entry` for a level change; null for a send to Amazon (drawn from its row). */
export interface BellItem { at: string; row: NotificationRow; entry: SupplyEntry | null }

/** The lines of the Supply chip, newest first. */
export function bellItems(rows: readonly NotificationRow[]): BellItem[] {
  return rows.filter(isSupplyRow).map((row) => ({ at: row.createdAt, row, entry: supplyEntryOf(row) })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/** The rows a chip shows (Supply: level changes and sends to Amazon; Everything: all; Unread: every unread notice). */
export function rowsForChip(rows: readonly NotificationRow[], chip: BellChip): NotificationRow[] {
  if (chip === 'supply') return rows.filter(isSupplyRow)
  if (chip === 'unread') return rows.filter((r) => r.readAt === null)
  return [...rows]
}

/** The bell's count (X14): what needs somebody. Unread supply entries, the red channel alerts and the questions that stand open. */
export const bellUnreadCount = (rows: readonly NotificationRow[]): number => rows.filter((r) => waitsForYou(r) || (r.readAt === null && isSupplyRow(r))).length

/** What the bell button is called. */
export const bellLabel = (unread: number): string => (unread > 0 ? `Notifications, ${unread} unread` : 'Notifications')

/** The chips' numbers: Supply and Everything count the entries read; Unread is the API's exact count. */
export function chipCounts(rows: readonly NotificationRow[], unreadCount: number): Record<BellChip, number> {
  return { supply: rows.filter(isSupplyRow).length, everything: rows.length, unread: Math.max(unreadCount, rows.filter((r) => r.readAt === null).length) }
}

// ── Time ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
const daysAgo = (d: Date, now: Date) => Math.round((dayStart(now) - dayStart(d)) / 86_400_000)

/** The entry's time (X14): "10:41" today, "Sun 16:20" in the last week, "14 Dec" before. Local time. */
export function entryTime(iso: string, now: Date): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const ago = daysAgo(d, now)
  if (ago <= 0) return hhmm(d)
  if (ago < 7) return `${DAYS[d.getDay()]} ${hhmm(d)}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** "10:42" — a read's time, for "Nexus answered 503 at 10:42". */
export const clockTime = (at: Date): string => hhmm(at)

export interface DayGroup<T> {
  key: string
  label: string
  items: T[]
}

/** Today / Yesterday / "Mon 7 Dec" groups, in the order given (X14's "Today", "Yesterday"). */
export function dayGroups<T extends { at: string }>(items: readonly T[], now: Date): DayGroup<T>[] {
  const groups: DayGroup<T>[] = []
  for (const item of items) {
    const d = new Date(item.at)
    const ago = Number.isNaN(d.getTime()) ? 0 : daysAgo(d, now)
    const key = ago <= 0 ? 'today' : ago === 1 ? 'yesterday' : `d${dayStart(d)}`
    const label = ago <= 0 ? 'Today' : ago === 1 ? 'Yesterday' : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
    const last = groups[groups.length - 1]
    if (last?.key === key) last.items.push(item)
    else groups.push({ key, label, items: [item] })
  }
  return groups
}

// ── States (X17) ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface BellReadFailure {
  /** The HTTP status, or null when no answer came. */
  status: number | null
  at: Date
}

/** "Nexus answered 503 at 10:42. Page badges still show the last counts (09:12)." — error ≠ empty. */
export function readFailedWords(f: BellReadFailure, badgesAt: Date | null): string {
  const answered = f.status === 401
    ? 'Sign in to see your notifications.'
    : f.status != null ? `Nexus answered ${f.status} at ${clockTime(f.at)}.` : `Nexus did not answer at ${clockTime(f.at)}.`
  return badgesAt ? `${answered} Page badges still show the last counts (${clockTime(badgesAt)}).` : answered
}

/** The empty Supply view (X17 "Nothing needs you"); the digest sentence only when the digest is on. */
export function nothingNewWords(digestAt: string | null): string {
  return `No SKU changed level since you last looked.${digestAt ? ` The daily digest goes at ${digestAt}.` : ''}`
}

/** The settings the bell reads (GET /api/settings/notifications/supply-alerts → settings). */
export interface BellAlertSettings {
  quietHoursOn: boolean
  quietFrom: string
  quietTo: string
  outIgnoresQuiet: boolean
  timeZone: string
  digestOn: boolean
  digestAt: string
}

const minutesOf = (hhmmWords: string): number => {
  const [h, m] = hhmmWords.split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

/** The minutes past midnight of `at` in a time zone (the business's quiet hours are in its own zone). */
export function zonedMinutes(at: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0')
    return (get('hour') % 24) * 60 + get('minute')
  } catch {
    return at.getHours() * 60 + at.getMinutes()
  }
}

/** The end of quiet hours ("07:30") while they are on now; null otherwise (X17: shown in the bell only while on). */
export function quietHoursUntil(s: BellAlertSettings | null, now: Date): string | null {
  if (!s || !s.quietHoursOn || s.quietFrom === s.quietTo) return null
  const m = zonedMinutes(now, s.timeZone)
  const from = minutesOf(s.quietFrom)
  const to = minutesOf(s.quietTo)
  const inside = from < to ? m >= from && m < to : m >= from || m < to
  return inside ? s.quietTo : null
}

/** The settings' fields the bell uses, or null when the answer has none (no permission, a failed read). */
export function bellSettingsOf(answer: unknown): BellAlertSettings | null {
  const s = obj(obj(answer).settings)
  if (typeof s.quietHoursOn !== 'boolean') return null
  return {
    quietHoursOn: s.quietHoursOn,
    quietFrom: str(s.quietFrom) ?? '00:00',
    quietTo: str(s.quietTo) ?? '00:00',
    outIgnoresQuiet: s.outIgnoresQuiet !== false,
    timeZone: str(s.timeZone) ?? 'Europe/Rome',
    digestOn: s.digestOn === true,
    digestAt: str(s.digestAt) ?? '07:30',
  }
}

// ── Snoozes (per person, per SKU) ───────────────────────────────────────────────────────────────────────────────────

export type SnoozeChoice = '1d' | '3d' | 'level-change' | 'mute'

/** One snooze as the API answers it (FB-6 SnoozeView). */
export interface SnoozeView {
  productId: string
  sku: string | null
  mode: 'UNTIL' | 'LEVEL_CHANGE' | 'MUTE'
  until: string | null
  levelAtSnooze: string | null
  createdAt: string
}

/** The snoozes in force, by product (an UNTIL past its time is dropped). */
export function snoozesByProduct(answer: unknown, now: Date): Map<string, SnoozeView> {
  const list = obj(answer).snoozes
  const out = new Map<string, SnoozeView>()
  if (!Array.isArray(list)) return out
  for (const raw of list) {
    const s = obj(raw) as unknown as SnoozeView
    if (typeof s.productId !== 'string') continue
    if (s.mode === 'UNTIL' && (!s.until || Date.parse(s.until) <= now.getTime())) continue
    out.set(s.productId, s)
  }
  return out
}

/** "Snoozed until Tue 10:44" / "Muted" / "Snoozed until its level changes" — what the entry's ⋯ says it holds. */
export function snoozeWords(s: SnoozeView, now: Date): string {
  if (s.mode === 'MUTE') return 'Muted for you'
  if (s.mode === 'LEVEL_CHANGE') return 'Snoozed until its level changes'
  return s.until ? `Snoozed until ${untilWords(s.until, now)}` : 'Snoozed'
}

/** "Tue 10:44" (a time ahead: the weekday and the time; today: the time). */
export function untilWords(iso: string, now: Date): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return dayStart(d) === dayStart(now) ? hhmm(d) : `${DAYS[d.getDay()]} ${hhmm(d)}`
}

/** The toast after a snooze or a mute (X17: "Snoozed until Tue 10:44 · only for you."; Out still comes through). */
export function snoozedToastWords(choice: SnoozeChoice, sku: string, until: string | null, now: Date): string {
  if (choice === 'mute') return `${sku} muted · only for you.`
  if (choice === 'level-change') return `${sku} snoozed until its level changes · only for you. Out still comes through.`
  return `${sku} snoozed until ${until ? untilWords(until, now) : 'later'} · only for you. Out still comes through.`
}

/** The PUT body of a snooze (FB-6 snoozeFor). */
export const snoozeBody = (choice: SnoozeChoice): string => JSON.stringify({ for: choice })
