/**
 * ISR v2 FW-5 — Settings › Notifications › low-stock alerts (board design/fba-v3/X15AlertSettings, phone X18, example X16).
 * Pure: the shapes the API answers, the form a person edits, the PUT body (only the fields that changed), the dirty check,
 * the checks the server makes (so Save can say why it is held), and the words the section shows. Node tests import it.
 *
 * API (apps/api/src/routes/supply-alerts.routes.ts, services/supply/supply-alert-settings.service.ts):
 *   GET  /api/settings/notifications/supply-alerts               → SupplyAlertSettingsView
 *   PUT  /api/settings/notifications/supply-alerts               (Idempotency-Key) only the fields sent → the same shape
 *   GET  /api/settings/notifications/supply-alerts/deliveries    ?channel=&kind=&limit= → { deliveries, nextCursor }
 *   POST /api/settings/notifications/supply-alerts/test          (Idempotency-Key) → { delivery }
 *
 * Words on the board → stored words: "Buyers" = the OPS_MANAGER role; "Where" Own only / Amazon only / Own or Amazon =
 * OWN / AMAZON / EITHER. A mail becomes BOUNCED when the mail service says so at Nexus's mail door (`bouncesHeard`).
 */

// ── The API's shapes (mirrors of the service's types; the web cannot import the API) ────────────────────────────────

export const ALERT_LEVELS = ['OUT', 'CRITICAL', 'LOW', 'BACK_TO_OK', 'OVER'] as const
export type AlertLevel = (typeof ALERT_LEVELS)[number]
export const ALERT_WHERE = ['OWN', 'AMAZON', 'EITHER'] as const
export type AlertWhere = (typeof ALERT_WHERE)[number]
/** How often a SKU that stays at its level is told again. ONCE = only when the level changes: the born choice. */
export const REPEATS = ['ONCE', 'DAILY_OUT', 'WEEKLY'] as const
export type Repeat = (typeof REPEATS)[number]
export const WEEK_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const
export type WeekDay = (typeof WEEK_DAYS)[number]

export interface AlertLevelRule {
  inApp: boolean
  email: boolean
  webhook: boolean
  where: AlertWhere
  roles: string[]
  userIds: string[]
}

export interface SupplyAlertSettings {
  levels: Record<AlertLevel, AlertLevelRule>
  soldWithinDays: number
  brands: string[]
  quietHoursOn: boolean
  quietFrom: string
  quietTo: string
  outIgnoresQuiet: boolean
  timeZone: string
  digestOn: boolean
  digestAt: string
  digestDays: string[]
  digestRoles: string[]
  digestUserIds: string[]
  digestEmails: string[]
  webhookId: string | null
  repeat: Repeat
}

export interface AlertWebhookView {
  id: string
  label: string
  url: string
  secretPrefix: string
  isActive: boolean
  lastFiredAt: string | null
  lastStatus: number | null
}

export interface SupplyAlertSettingsView {
  settings: SupplyAlertSettings
  source: 'BUSINESS' | 'DEFAULTS'
  seededAt: string | null
  updatedAt: string | null
  updatedBy: string | null
  webhook: AlertWebhookView | null
  /** The team: single people who can hear a level or get the digest. */
  people?: Array<{ id: string; name: string }>
  /** The mail service can tell this server that a mail came back. */
  bouncesHeard?: boolean
  phonePush: false
}

export interface DeliveryView {
  id: string; kind: string; channel: string; recipient: string; productId: string | null; sku: string | null
  fromLevel: string | null; level: string | null; status: string; attempts: number; answerStatus: number | null
  answerMs: number | null; error: string | null; skipReason: string | null; dayKey: string; sentAt: string | null; createdAt: string
}

/** A row of GET /api/settings/webhooks (Settings › Webhooks), the part this section reads. */
export interface WebhookChoice {
  id: string
  label: string
  url: string
  secretPrefix: string
  events: string[]
  isActive: boolean
}


/** Whether an answer is the settings view (a read or a save). */
export function isSettingsView(v: unknown): v is SupplyAlertSettingsView {
  if (!v || typeof v !== 'object') return false
  const s = (v as { settings?: unknown }).settings
  return !!s && typeof s === 'object' && !!(s as { levels?: unknown }).levels && typeof (s as { levels?: unknown }).levels === 'object'
}

/** The deliveries of an answer, or [] when it is not one. */
export function deliveriesOf(v: unknown): DeliveryView[] {
  const list = v && typeof v === 'object' ? (v as { deliveries?: unknown }).deliveries : undefined
  return Array.isArray(list) ? (list as DeliveryView[]) : []
}

/** The webhooks of a Settings › Webhooks answer, or [] when it is not one. */
export function webhooksOf(v: unknown): WebhookChoice[] {
  const list = v && typeof v === 'object' ? (v as { webhooks?: unknown }).webhooks : undefined
  return Array.isArray(list) ? (list as WebhookChoice[]) : []
}

// ── The form ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a person edits. Numbers stay text while typed (an empty box is "not a number yet", not 0). */
export interface SupplyAlertForm {
  levels: Record<AlertLevel, AlertLevelRule>
  soldWithinDays: string
  brands: string[]
  quietHoursOn: boolean
  quietFrom: string
  quietTo: string
  outIgnoresQuiet: boolean
  timeZone: string
  digestOn: boolean
  digestAt: string
  digestDays: string[]
  digestRoles: string[]
  digestUserIds: string[]
  digestEmails: string[]
  webhookId: string | null
  repeat: Repeat
}

export function formFromSettings(s: SupplyAlertSettings): SupplyAlertForm {
  const levels = {} as Record<AlertLevel, AlertLevelRule>
  for (const level of ALERT_LEVELS) {
    const r = s.levels[level]
    levels[level] = { inApp: r.inApp, email: r.email, webhook: r.webhook, where: r.where, roles: [...r.roles], userIds: [...r.userIds] }
  }
  return {
    levels, soldWithinDays: String(s.soldWithinDays), brands: [...s.brands], quietHoursOn: s.quietHoursOn, quietFrom: s.quietFrom,
    quietTo: s.quietTo, outIgnoresQuiet: s.outIgnoresQuiet, timeZone: s.timeZone, digestOn: s.digestOn, digestAt: s.digestAt,
    digestDays: [...s.digestDays], digestRoles: [...s.digestRoles], digestUserIds: [...s.digestUserIds],
    digestEmails: [...s.digestEmails], webhookId: s.webhookId, repeat: s.repeat ?? 'ONCE',
  }
}

const tidy = (list: string[]) => [...new Set(list.map((x) => x.trim()).filter(Boolean))]
const sameSet = (a: readonly string[], b: readonly string[]) => {
  const x = [...new Set(a)].sort()
  const y = [...new Set(b)].sort()
  return x.length === y.length && x.every((v, i) => v === y[i])
}
const sameRule = (a: AlertLevelRule, b: AlertLevelRule) =>
  a.inApp === b.inApp && a.email === b.email && a.webhook === b.webhook && a.where === b.where &&
  sameSet(a.roles, b.roles) && sameSet(a.userIds, b.userIds)

/** The settings the form would store (as the server normalises them: trimmed, e-mails lower case, days in week order). */
export function settingsFromForm(f: SupplyAlertForm): Omit<SupplyAlertSettings, 'soldWithinDays'> & { soldWithinDays: number | null } {
  const days = f.soldWithinDays.trim()
  const levels = {} as Record<AlertLevel, AlertLevelRule>
  for (const level of ALERT_LEVELS) {
    const r = f.levels[level]
    levels[level] = { ...r, roles: tidy(r.roles), userIds: tidy(r.userIds) }
  }
  return {
    levels,
    soldWithinDays: /^\d+$/.test(days) ? Number(days) : null,
    brands: tidy(f.brands),
    quietHoursOn: f.quietHoursOn, quietFrom: f.quietFrom.trim(), quietTo: f.quietTo.trim(), outIgnoresQuiet: f.outIgnoresQuiet,
    timeZone: f.timeZone.trim(),
    digestOn: f.digestOn, digestAt: f.digestAt.trim(),
    digestDays: WEEK_DAYS.filter((d) => f.digestDays.includes(d)),
    digestRoles: tidy(f.digestRoles), digestUserIds: tidy(f.digestUserIds),
    digestEmails: tidy(f.digestEmails.map((e) => e.toLowerCase())),
    webhookId: f.webhookId,
    repeat: f.repeat,
  }
}

/** The PUT body: only the fields that differ from what is stored (the server changes only the fields sent). */
export function putBody(saved: SupplyAlertSettings, f: SupplyAlertForm): Record<string, unknown> {
  const next = settingsFromForm(f)
  const body: Record<string, unknown> = {}
  const levels: Partial<Record<AlertLevel, AlertLevelRule>> = {}
  for (const level of ALERT_LEVELS) if (!sameRule(saved.levels[level], next.levels[level])) levels[level] = next.levels[level]
  if (Object.keys(levels).length) body.levels = levels
  if (next.soldWithinDays !== saved.soldWithinDays) body.soldWithinDays = next.soldWithinDays ?? f.soldWithinDays.trim()
  if (!sameSet(saved.brands, next.brands)) body.brands = next.brands
  for (const k of ['quietHoursOn', 'quietFrom', 'quietTo', 'outIgnoresQuiet', 'timeZone', 'digestOn', 'digestAt', 'webhookId'] as const) {
    if (saved[k] !== next[k]) body[k] = next[k]
  }
  if ((saved.repeat ?? 'ONCE') !== next.repeat) body.repeat = next.repeat
  for (const k of ['digestDays', 'digestRoles', 'digestUserIds', 'digestEmails'] as const) {
    if (!sameSet(saved[k], next[k])) body[k] = next[k]
  }
  return body
}

export const isDirty = (saved: SupplyAlertSettings, f: SupplyAlertForm) => Object.keys(putBody(saved, f)).length > 0

// ── The server's checks, before Save ────────────────────────────────────────────────────────────────────────────

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
export const isHhMm = (v: string) => HHMM.test(v.trim())
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isTimeZone(v: string): boolean {
  if (!v.includes('/')) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: v })
    return true
  } catch {
    return false
  }
}

/** What is wrong, per field (empty = Save may run). The same rules the server refuses with a 400. */
export type FormProblems = Partial<Record<'soldWithinDays' | 'quietFrom' | 'quietTo' | 'timeZone' | 'digestAt' | 'digestDays' | 'digestTo' | AlertLevel, string>>

export function formProblems(f: SupplyAlertForm): FormProblems {
  const p: FormProblems = {}
  const days = f.soldWithinDays.trim()
  if (!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 365) p.soldWithinDays = 'A whole number of days, 1 to 365.'
  if (!isHhMm(f.quietFrom)) p.quietFrom = 'A time such as 20:00.'
  if (!isHhMm(f.quietTo)) p.quietTo = 'A time such as 07:30.'
  if (f.quietHoursOn && !p.quietFrom && !p.quietTo && f.quietFrom.trim() === f.quietTo.trim()) p.quietTo = 'From and To must differ.'
  if (!isTimeZone(f.timeZone.trim())) p.timeZone = 'A time zone such as Europe/Rome.'
  if (!isHhMm(f.digestAt)) p.digestAt = 'A time such as 07:30.'
  if (f.digestOn && f.digestDays.length === 0) p.digestDays = 'Pick at least one day.'
  const badEmails = f.digestEmails.filter((e) => !EMAIL.test(e.trim()))
  if (badEmails.length) p.digestTo = `Not an e-mail address: ${badEmails.join(', ')}.`
  else if (f.digestOn && !tidy(f.digestRoles).length && !tidy(f.digestUserIds).length && !tidy(f.digestEmails).length) {
    p.digestTo = 'The digest needs at least one recipient.'
  }
  for (const level of ALERT_LEVELS) {
    const r = f.levels[level]
    if ((r.inApp || r.email) && !tidy(r.roles).length && !tidy(r.userIds).length) {
      p[level] = `${LEVEL_WORDS[level].label}: in-app or e-mail needs at least one role or person.`
    }
  }
  return p
}

/** Why Save is held (null = it runs). Order: the right to change, then busy, then nothing to save, then a problem. */
export function saveHeldReason(i: { canEdit: boolean; saving: boolean; dirty: boolean; problems: FormProblems }): string | null {
  if (!i.canEdit) return 'Only the Owner and admins change these settings.'
  if (i.saving) return 'Saving…'
  if (!i.dirty) return 'Nothing changed yet.'
  const first = Object.values(i.problems).find(Boolean)
  return first ? `Fix this first: ${first}` : null
}

export function cancelHeldReason(i: { saving: boolean; dirty: boolean }): string | null {
  if (i.saving) return 'Saving…'
  return i.dirty ? null : 'Nothing changed yet.'
}

/** Why "Send a test" is held (null = it runs): it goes to the SAVED webhook. */
export function testHeldReason(i: { canEdit: boolean; savedWebhookId: string | null; formWebhookId: string | null; sending: boolean }): string | null {
  if (!i.canEdit) return 'Only the Owner and admins send a test.'
  if (i.sending) return 'Sending the test…'
  if (i.formWebhookId !== i.savedWebhookId) return 'Save first: the test goes to the saved webhook.'
  if (!i.savedWebhookId) return 'Pick a webhook and save first.'
  return null
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const LEVEL_WORDS: Record<AlertLevel, { label: string; means: string; phoneMeans: string }> = {
  OUT: { label: 'Out', means: '0 sellable (own) or 0 at Amazon', phoneMeans: '0 sellable or 0 at Amazon' },
  CRITICAL: { label: 'Critical', means: 'Cover ≤ half the lead time', phoneMeans: 'Half the lead time or less' },
  LOW: { label: 'Low', means: 'Cover ≤ the lead time, or at the reorder point', phoneMeans: 'At the reorder point' },
  BACK_TO_OK: { label: 'Back to OK', means: 'Was Out or Critical, now covered', phoneMeans: 'Covered again' },
  OVER: { label: 'Over', means: 'Cover above 120 d (slow mover)', phoneMeans: 'Slow mover' },
}

export const WHERE_WORDS: Record<AlertWhere, string> = { OWN: 'Own only', AMAZON: 'Amazon only', EITHER: 'Own or Amazon' }

export const DAY_WORDS: Record<WeekDay, string> = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' }

/** "Mon – Sat", "Every day", "Mon, Wed, Fri", "No days". */
export function daysWords(days: readonly string[]): string {
  const idx = WEEK_DAYS.map((d, i) => (days.includes(d) ? i : -1)).filter((i) => i >= 0)
  if (!idx.length) return 'No days'
  if (idx.length === 7) return 'Every day'
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1)
  if (run && idx.length >= 3) return `${DAY_WORDS[WEEK_DAYS[idx[0]!]!]} – ${DAY_WORDS[WEEK_DAYS[idx[idx.length - 1]!]!]}`
  return idx.map((i) => DAY_WORDS[WEEK_DAYS[i]!]).join(', ')
}

/** A role's word: OPS_MANAGER is "Buyers" (the board's word); else the role's name, else its key. */
export function roleWord(key: string, names: Readonly<Record<string, string>>): string {
  if (key === 'OPS_MANAGER') return 'Buyers'
  return names[key] ?? key
}

/** The role options: Buyers first, then Owner, then the rest by name; a stored key nobody names is kept. */
export function roleOptions(names: Readonly<Record<string, string>>, stored: readonly string[]): Array<{ value: string; label: string }> {
  const keys = [...new Set([...Object.keys(names), ...stored])]
  const rank = (k: string) => (k === 'OPS_MANAGER' ? 0 : k === 'OWNER' ? 1 : 2)
  return keys
    .map((k) => ({ value: k, label: roleWord(k, names) }))
    .sort((a, b) => rank(a.value) - rank(b.value) || a.label.localeCompare(b.label))
}

/** The Repeat choices, and what each one does (the hint under the field). `digestAt` = the time of the daily digest. */
export const REPEAT_WORDS: Record<Repeat, string> = { ONCE: 'Once per level change', DAILY_OUT: 'Each day while it is Out', WEEKLY: 'Each week, on Monday' }
export function repeatHint(r: Repeat, digestAt: string): string {
  if (r === 'DAILY_OUT') return `Also each day at ${digestAt}: one message with every SKU that is still Out.`
  if (r === 'WEEKLY') return `Also each Monday at ${digestAt}: one message with every SKU that is still Out, Critical or Low.`
  return 'A SKU that stays Out is only in the digest.'
}

/** One list for "Who": the roles, then the people of the business. A stored person who left the team is kept, and says so. */
export function whoOptions(roles: ReadonlyArray<{ value: string; label: string }>, people: ReadonlyArray<{ id: string; name: string }>, stored: readonly string[]): Array<{ value: string; label: string; group: string }> {
  const gone = stored.filter((id) => !people.some((p) => p.id === id))
  return [
    ...roles.map((r) => ({ value: `role:${r.value}`, label: r.label, group: 'Roles: everybody who has it' })),
    ...people.map((p) => ({ value: `user:${p.id}`, label: p.name, group: 'People' })),
    ...gone.map((id) => ({ value: `user:${id}`, label: 'Somebody who left the team', group: 'People' })),
  ]
}
export const whoValue = (roles: readonly string[], userIds: readonly string[]): string[] => [...roles.map((r) => `role:${r}`), ...userIds.map((u) => `user:${u}`)]
export const splitWho = (value: readonly string[]): { roles: string[]; userIds: string[] } => ({
  roles: value.filter((v) => v.startsWith('role:')).map((v) => v.slice(5)), userIds: value.filter((v) => v.startsWith('user:')).map((v) => v.slice(5)),
})

/** "Buyers + Owner", "Owner + Anna", "Owner + 2 people", "Nobody". */
export function whoWords(roles: readonly string[], userIds: readonly string[], names: Readonly<Record<string, string>>, people: ReadonlyArray<{ id: string; name: string }> = []): string {
  const rank = (k: string) => (k === 'OPS_MANAGER' ? 0 : k === 'OWNER' ? 1 : 2)
  const parts = [...roles].sort((a, b) => rank(a) - rank(b)).map((k) => roleWord(k, names))
  const one = userIds.length === 1 ? people.find((p) => p.id === userIds[0])?.name : undefined
  if (userIds.length) parts.push(one ?? `${userIds.length} ${userIds.length === 1 ? 'person' : 'people'}`)
  return parts.length ? parts.join(' + ') : 'Nobody'
}

/** "All brands" or "2 brands: GALE, XAVIA". */
export function brandsWords(brands: readonly string[]): string {
  if (!brands.length) return 'All brands'
  return `${brands.length} ${brands.length === 1 ? 'brand' : 'brands'}: ${brands.join(', ')}`
}

/**
 * The webhook URL as the board draws it: the host, word-like path parts, the first two letters of an id, the last part
 * hidden — "https://hooks.slack.com/services/T0…/B0…/••••". The full URL can carry a secret (Slack's does).
 */
export function maskWebhookUrl(url: string): string {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return url.length > 12 ? `${url.slice(0, 12)}…` : url
  }
  const parts = u.pathname.split('/').filter(Boolean)
  const shown = parts.map((p, i) => (i === parts.length - 1 ? '••••' : /^[a-z][a-z-]{0,15}$/.test(p) ? p : `${p.slice(0, 2)}…`))
  return `${u.protocol}//${u.host}${shown.length ? `/${shown.join('/')}` : ''}`
}

/** The signing secret, never in full: its prefix and dots. */
export const secretWords = (prefix: string) => `${prefix}••••••••`

/** A webhook can carry the alerts when it listens to Supply status (or to everything). */
export const webhookListens = (w: Pick<WebhookChoice, 'events'>) => w.events.length === 0 || w.events.includes('SUPPLY_STATUS')

const LEVEL_LABEL: Record<string, string> = { ...Object.fromEntries(ALERT_LEVELS.map((l) => [l, LEVEL_WORDS[l].label])), OK: 'OK' }
const levelLabel = (l: string | null) => (l ? LEVEL_LABEL[l] ?? l : '?')

/** The Event column: "supply.status_changed · Critical → Out", "supply.digest", "supply.repeat", "supply.test". A digest row with a level is a repeat. */
export function eventWords(d: Pick<DeliveryView, 'kind' | 'fromLevel' | 'level'>): string {
  if (d.kind === 'DIGEST') return d.level ? 'supply.repeat' : 'supply.digest'
  if (d.kind === 'TEST') return 'supply.test'
  const to = d.level === 'BACK_TO_OK' ? 'OK' : d.level
  return `supply.status_changed · ${levelLabel(d.fromLevel)} → ${levelLabel(to)}`
}

/** The Answer column. */
export function answerWords(d: Pick<DeliveryView, 'status' | 'answerStatus' | 'answerMs' | 'error' | 'skipReason'>): { text: string; tone: 'neutral' | 'success' | 'danger' | 'warning' } {
  const ms = d.answerMs != null ? ` · ${d.answerMs} ms` : ''
  const code = d.answerStatus != null ? `${d.answerStatus}${d.answerStatus >= 200 && d.answerStatus < 300 ? ' OK' : ''}` : ''
  switch (d.status) {
    case 'SENT': return { text: `${code || 'Sent'}${ms}`, tone: 'success' }
    case 'FAILED': return { text: ['Failed', code, d.error?.slice(0, 80)].filter(Boolean).join(' · '), tone: 'danger' }
    case 'PENDING': return { text: 'Sending', tone: 'neutral' }
    case 'WAITING': return { text: `Waits${d.skipReason ? ` (${d.skipReason})` : ''}`, tone: 'warning' }
    case 'SKIPPED': return { text: `Not sent${d.skipReason ? ` · ${d.skipReason}` : ''}`, tone: 'neutral' }
    case 'BOUNCED': return { text: 'Bounced: the mail came back', tone: 'danger' }
    default: return { text: d.status, tone: 'neutral' }
  }
}

/** What an e-mail said, in a few words: the digest, a repeat, or the SKU and its level. */
export function mailWords(d: Pick<DeliveryView, 'kind' | 'level' | 'sku' | 'fromLevel'>): string {
  if (d.kind === 'DIGEST') return d.level ? 'Told again' : 'Daily digest'
  return `${d.sku ?? 'A SKU'} · ${levelLabel(d.fromLevel)} → ${levelLabel(d.level === 'BACK_TO_OK' ? 'OK' : d.level)}`
}
/** What Nexus can know about a mail that comes back, as it is set up now. */
export const bounceWords = (heard: boolean): string => heard
  ? 'A mail that comes back later is marked Bounced here, when the mail service reports it (its webhook must send “email.bounced” to Nexus).'
  : 'The mail service cannot tell Nexus about a mail that comes back later: its webhook is not set up on this server. A mail that it refuses at once stands here.'

const two = (n: number) => String(n).padStart(2, '0')
function partsIn(iso: string, timeZone: string): { day: string; time: string } | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  let tz: string | undefined = timeZone
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }) } catch { tz = undefined }
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
  return { day: `${p.day} ${p.month}`, time: `${two(Number(p.hour) % 24)}:${p.minute}` }
}

/** "10:41" today, "12 Dec 10:41" another day (in the business's time zone). */
export function sentWords(iso: string, timeZone: string, now: Date): string {
  const at = partsIn(iso, timeZone)
  const today = partsIn(now.toISOString(), timeZone)
  if (!at) return '—'
  return today && at.day === today.day ? at.time : `${at.day} ${at.time}`
}

/** The pill beside "Send a test": "Last test 200 OK · 09:12" (null = no test yet). */
export function lastTestWords(d: DeliveryView | null | undefined, timeZone: string, now: Date): { text: string; tone: 'success' | 'danger' | 'neutral' } | null {
  if (!d) return null
  const when = sentWords(d.sentAt ?? d.createdAt, timeZone, now)
  if (d.status === 'SENT') {
    const code = d.answerStatus != null ? `${d.answerStatus}${d.answerStatus < 300 ? ' OK' : ''}` : 'sent'
    return { text: `Last test ${code} · ${when}`, tone: 'success' }
  }
  if (d.status === 'FAILED') return { text: `Last test failed${d.answerStatus ? ` · ${d.answerStatus}` : ''} · ${when}`, tone: 'danger' }
  return { text: `Last test ${d.status.toLowerCase()} · ${when}`, tone: 'neutral' }
}

/** The footer line: "For Xavia Racing only · last changed by Awais 12 Dec". */
export function footerWords(i: { business: string; source: 'BUSINESS' | 'DEFAULTS'; updatedAt: string | null; updatedBy: string | null; me: { id: string; displayName: string } | null; timeZone: string }): string {
  const head = `For ${i.business} only`
  if (i.source === 'DEFAULTS' || !i.updatedAt) return `${head} · Nexus's starting settings, not changed yet`
  const day = partsIn(i.updatedAt, i.timeZone)?.day ?? ''
  const who = i.updatedBy && i.me && i.updatedBy === i.me.id ? (i.me.displayName.trim() || 'you') : i.updatedBy ? 'a team member' : 'Nexus'
  return `${head} · last changed by ${who} ${day}`.trim()
}

/** The server's words from an error answer, or a sentence with the status. */
export function serverWords(body: unknown, status: number): string {
  const e = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  return typeof e === 'string' && e.trim() ? e.trim() : `Nexus answered ${status}.`
}

/** Time zones for the picker: the browser's list (with the stored one kept), or a short list. */
export function timeZoneChoices(current: string, all: readonly string[] | null): string[] {
  // The server takes Region/City names only (a bare "UTC" is refused).
  const base = (all && all.length ? [...all] : ['Europe/Rome', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Europe/Madrid', 'America/New_York']).filter((z) => z.includes('/'))
  return base.includes(current) || !current ? base : [current, ...base]
}
