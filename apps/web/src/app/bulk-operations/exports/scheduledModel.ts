/**
 * Bulk operations › Exports › Scheduled (EXP-2, board Exports-scheduled): the words and rules of the tab, pure.
 *
 * The server decides who a schedule's runs follow (`createdById`, the signed-in person), whether its webhook may
 * receive files (the allowed list and public addresses, at save and on every send) and what happened to each run's
 * file (Sent · Notification saved · Not sent + reason). This file only says it in words.
 */
import { WHAT_WORD, type ExportWhat } from './exportsModel'

/** One schedule as `GET /api/scheduled-exports` lists it. */
export interface ScheduleRow {
  id: string
  name: string
  format: string
  targetEntity: string
  columns: unknown
  filters: unknown
  delivery: string
  deliveryTarget: string | null
  cronExpression: string | null
  scheduledFor: string | null
  timezone: string
  nextRunAt: string | null
  enabled: boolean
  lastRunAt: string | null
  lastJobId: string | null
  lastStatus: string | null
  lastError: string | null
  runCount: number
  personName: string | null
  needsPerson: boolean
  webhookRefusal: string | null
}

export const SAVE_AGAIN_LINE = 'Save this schedule again to include cost columns.'
export const EMAIL_NOTE = 'Saved as a notification — e-mail sending is off'
export const EMAIL_BANNER = {
  title: 'Exports are not e-mailed.',
  description: 'An export set to e-mail is saved as a notification for the person who set it up. Nobody gets an e-mail.',
}
export const SCHEDULED_NOTE =
  'Webhooks go only to addresses on the allowed list; private network addresses are always blocked. Each run uses only the columns the person who set it up may see now. Each file also shows under Recent.'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')

export function ordinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/** "Every day at 02:00" · "Every Monday at 07:00" · "1st of each month, 06:00" · "Once, 12 Dec 06:00" · "Custom: …". */
export function cadenceWords(row: Pick<ScheduleRow, 'cronExpression' | 'scheduledFor'>): string {
  if (!row.cronExpression) {
    if (!row.scheduledFor) return 'No time set'
    const at = new Date(row.scheduledFor)
    return `Once, ${at.getDate()} ${MONTHS[at.getMonth()]} ${pad(at.getHours())}:${pad(at.getMinutes())}`
  }
  const parts = row.cronExpression.trim().split(/\s+/)
  if (parts.length === 5 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1]) && parts[3] === '*') {
    const time = `${pad(Number(parts[1]))}:${pad(Number(parts[0]))}`
    const [, , day, , weekday] = parts
    if (day === '*' && weekday === '*') return `Every day at ${time}`
    if (day === '*' && /^[0-6]$/.test(weekday)) return `Every ${WEEKDAYS[Number(weekday)]} at ${time}`
    if (/^\d+$/.test(day) && weekday === '*') return `${ordinal(Number(day))} of each month, ${time}`
  }
  return `Custom: ${row.cronExpression}`
}

/** The tag under the cadence: Recurring / Once / Paused. */
export function kindOf(row: Pick<ScheduleRow, 'enabled' | 'cronExpression'>): { words: string; tone: 'info' | 'warning' } {
  if (!row.enabled) return { words: 'Paused', tone: 'warning' }
  return { words: row.cronExpression ? 'Recurring' : 'Once', tone: 'info' }
}

/** "Today 02:00" · "Tomorrow 02:00" · "Mon 14 Dec 07:00" · "1 Jan 06:00" · "Paused" · "—". */
export function nextRunWords(row: Pick<ScheduleRow, 'enabled' | 'nextRunAt'>, now: Date): string {
  if (!row.enabled) return 'Paused'
  if (!row.nextRunAt) return '—'
  const at = new Date(row.nextRunAt)
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(at) - startOf(now)) / 86_400_000)
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  if (days === 0) return `Today ${time}`
  if (days === 1) return `Tomorrow ${time}`
  const date = `${at.getDate()} ${MONTHS[at.getMonth()]}`
  if (days > 1 && days < 7) return `${SHORT_DAYS[at.getDay()]} ${date} ${time}`
  return `${date}${at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`} ${time}`
}

export interface PillWords { words: string; tone: 'success' | 'neutral' | 'danger' }

/** What happened to the last run's file. A run before 2026-12-08 only said the file was made. */
export function lastStatusOf(status: string | null): PillWords | null {
  if (!status) return null
  if (status === 'SENT') return { words: 'Sent', tone: 'success' }
  if (status === 'NOTIFICATION_SAVED') return { words: 'Notification saved', tone: 'neutral' }
  if (status === 'NOT_SENT') return { words: 'Not sent', tone: 'danger' }
  if (status === 'FAILED') return { words: 'Failed', tone: 'danger' }
  if (status === 'SKIPPED') return { words: 'Skipped', tone: 'neutral' }
  if (status === 'COMPLETED') return { words: 'File made', tone: 'neutral' }
  return { words: status, tone: 'neutral' }
}

/** "Today 02:00" / "1 Dec 06:00" for the last run, or "Not run yet". */
export function lastRunWords(row: Pick<ScheduleRow, 'lastRunAt'>, now: Date): string {
  if (!row.lastRunAt) return 'Not run yet'
  const at = new Date(row.lastRunAt)
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(at)) / 86_400_000)
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  if (days === 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`} ${time}`
}

const WHAT_OF: Record<string, ExportWhat> = { product: 'products', channelListing: 'listings', inventory: 'stock', catalog: 'workbook' }

/** "Products · JSON · 14 columns" · "Catalogue workbook · XLSX". */
export function whatSummary(row: Pick<ScheduleRow, 'targetEntity' | 'format' | 'columns'>): string {
  const what = WHAT_WORD[WHAT_OF[row.targetEntity] ?? 'products']
  if (row.format === 'workbook' || row.targetEntity === 'catalog') return `${what} · XLSX`
  const count = Array.isArray(row.columns) ? row.columns.length : 0
  return `${what} · ${row.format.toUpperCase()} · ${count} ${count === 1 ? 'column' : 'columns'}`
}

export interface DeliveryWords {
  icon: 'mail' | 'webhook'
  kind: string
  target: string
  mono: boolean
  note: string
  tone: 'ok' | 'warning' | 'danger'
}

/** The Delivery cell: how, where to, and a line that says honestly what happens to the file. */
export function deliveryOf(row: Pick<ScheduleRow, 'delivery' | 'deliveryTarget' | 'webhookRefusal' | 'lastStatus' | 'lastError'>): DeliveryWords {
  if (row.delivery === 'webhook') {
    let host = row.deliveryTarget ?? ''
    try { host = row.deliveryTarget ? new URL(row.deliveryTarget).host : '' } catch { /* show it as typed */ }
    if (row.webhookRefusal) return { icon: 'webhook', kind: 'Webhook', target: host, mono: true, note: `Not sent: ${row.webhookRefusal}`, tone: 'danger' }
    if (row.lastStatus === 'NOT_SENT' && row.lastError) return { icon: 'webhook', kind: 'Webhook', target: host, mono: true, note: `Not sent: ${row.lastError}`, tone: 'danger' }
    return { icon: 'webhook', kind: 'Webhook', target: host, mono: true, note: 'On the allowed list', tone: 'ok' }
  }
  return { icon: 'mail', kind: 'E-mail', target: row.deliveryTarget || 'No address', mono: false, note: EMAIL_NOTE, tone: 'warning' }
}

/** The schedules whose last run was not delivered while they are on: one warning each (the board's banner). */
export function notSentBanners(rows: readonly ScheduleRow[], now: Date): { id: string; title: string; description: string }[] {
  return rows
    .filter((r) => r.enabled && (r.lastStatus === 'NOT_SENT' || r.lastStatus === 'FAILED'))
    .slice(0, 3)
    .map((r) => {
      const day = lastRunWords(r, now).replace(/ \d\d:\d\d$/, '')
      const verb = r.lastStatus === 'FAILED' ? 'was not made' : 'was not sent'
      const always = r.webhookRefusal ? ' Every run of it will fail until this changes.' : ''
      return { id: r.id, title: `“${r.name}” ${verb} ${/^(Today|Yesterday)$/.test(day) ? day.toLowerCase() : `on ${day}`}.`, description: `${r.lastError ?? 'No reason was recorded.'}${always}` }
    })
}

export interface BulkReach { ids: string[]; label: string; held?: string }

/** Pause / Resume for the ticked schedules: the partial reach in the label, held with the reason when none can. */
export function bulkReach(rows: readonly ScheduleRow[], verb: 'Pause' | 'Resume'): BulkReach {
  const can = rows.filter((r) => (verb === 'Pause' ? r.enabled : !r.enabled))
  if (can.length === 0) return { ids: [], label: verb, held: verb === 'Pause' ? 'None of the selected exports is on' : 'None of the selected exports is paused' }
  return { ids: can.map((r) => r.id), label: can.length === rows.length ? verb : `${verb} ${can.length} of ${rows.length}` }
}

export function countWords(rows: readonly ScheduleRow[]): { total: number; on: number } {
  return { total: rows.length, on: rows.filter((r) => r.enabled).length }
}

export function deleteQuestion(rows: readonly Pick<ScheduleRow, 'name'>[]): { title: string; confirmLabel: string; consequences: string[] } {
  const n = rows.length
  return {
    title: n === 1 ? `Delete the scheduled export “${rows[0].name}”?` : `Delete ${n} scheduled exports?`,
    confirmLabel: n === 1 ? 'Delete schedule' : `Delete ${n} schedules`,
    consequences: [
      n === 1 ? 'It stops running and its row is removed for good.' : 'They stop running and their rows are removed for good.',
      'Files it already made stay under Recent.',
    ],
  }
}

export function resultWords(verb: 'Paused' | 'Resumed' | 'Deleted', done: number, failed: number): { words: string; tone: 'success' | 'warning' | 'danger' } {
  const n = (k: number) => `${k} ${k === 1 ? 'scheduled export' : 'scheduled exports'}`
  if (failed === 0) return { words: `${verb} ${n(done)}.`, tone: 'success' }
  if (done === 0) return { words: `Nothing changed: ${n(failed)} could not be changed. Try again.`, tone: 'danger' }
  return { words: `${verb} ${n(done)}. ${n(failed)} could not be changed.`, tone: 'warning' }
}

// ── New scheduled export: when and how ─────────────────────────────────────────────────────────────────────────────

export type CadenceKind = 'daily' | 'weekly' | 'monthly' | 'once'

export interface ScheduleDraft {
  cadence: CadenceKind
  hour: number
  minute: number
  weekday: number
  monthDay: number
  /** ISO instant for "Once". */
  onceAt: string
  delivery: 'webhook' | 'email'
  webhook: string
  email: string
}

export const CADENCES: readonly { key: CadenceKind; title: string; description: string }[] = [
  { key: 'daily', title: 'Every day', description: 'At the same time each day.' },
  { key: 'weekly', title: 'Every week', description: 'On one day of the week.' },
  { key: 'monthly', title: 'Every month', description: 'On one day of the month (1–28).' },
  { key: 'once', title: 'Once', description: 'One run at a set moment.' },
]

export const WEEKDAY_CHOICES = WEEKDAYS.map((label, value) => ({ value: String(value), label }))
export const HOUR_CHOICES = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: pad(h) }))
export const MINUTE_CHOICES = [0, 15, 30, 45].map((m) => ({ value: String(m), label: pad(m) }))
export const MONTH_DAY_CHOICES = Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: ordinal(i + 1) }))
export const TIME_ZONE_NOTE = 'Times are Italy time (Europe/Rome), the time Nexus runs schedules in.'

export function newScheduleDraft(): ScheduleDraft {
  return { cadence: 'daily', hour: 2, minute: 0, weekday: 1, monthDay: 1, onceAt: '', delivery: 'webhook', webhook: '', email: '' }
}

/** The server's schedule fields: a cron for a recurring one, an instant for "Once". */
export function whenFields(d: ScheduleDraft): { cronExpression: string | null; scheduledFor: string | null } {
  if (d.cadence === 'once') return { cronExpression: null, scheduledFor: d.onceAt || null }
  const day = d.cadence === 'monthly' ? String(d.monthDay) : '*'
  const weekday = d.cadence === 'weekly' ? String(d.weekday) : '*'
  return { cronExpression: `${d.minute} ${d.hour} ${day} * ${weekday}`, scheduledFor: null }
}

/** Why the When or the Delivery step cannot go on, or nothing. */
export function scheduleStepHeld(step: 'when' | 'delivery', d: ScheduleDraft): string | undefined {
  if (step === 'when') return d.cadence === 'once' && !d.onceAt ? 'Pick the day and time' : undefined
  if (d.delivery === 'webhook') {
    if (!/^https:\/\/\S+$/i.test(d.webhook.trim())) return 'Give an https:// address'
    return undefined
  }
  if (d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) return 'Give a valid e-mail address, or leave it empty'
  return undefined
}

export function deliveryFields(d: ScheduleDraft): { delivery: 'webhook' | 'email'; deliveryTarget: string | null } {
  if (d.delivery === 'webhook') return { delivery: 'webhook', deliveryTarget: d.webhook.trim() }
  return { delivery: 'email', deliveryTarget: d.email.trim() || null }
}

/** The server's words without its prefix ("webhook delivery refused: …" → "…"). */
export function saveErrorWords(error: string): string {
  return error.replace(/^webhook delivery refused:\s*/i, '').replace(/^Invalid cron expression.*/i, 'That time is not valid.')
}

/** "Every day at 02:00 · Webhook to erp.example.com" for the window's summary. */
export function scheduleSummary(d: ScheduleDraft): { when: string; delivery: string } {
  const when = d.cadence === 'once'
    ? cadenceWords({ cronExpression: null, scheduledFor: d.onceAt || null })
    : cadenceWords({ ...whenFields(d), scheduledFor: null })
  let host = d.webhook.trim()
  try { host = new URL(d.webhook.trim()).host } catch { /* as typed */ }
  const delivery = d.delivery === 'webhook' ? `Webhook to ${host || '—'}` : `Notification${d.email.trim() ? ` (e-mail kept: ${d.email.trim()})` : ''}`
  return { when, delivery }
}

