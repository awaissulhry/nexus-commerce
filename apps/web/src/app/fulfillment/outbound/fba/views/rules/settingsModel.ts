/**
 * FBA home › Rules › FBA settings (`?view=rules&rule=settings`; board F41FbaSettingsV3, FW-26) — the pure part.
 * The business's FBA numbers (`GET /api/fba/inbound/settings`: BrandSettings.fba* + fbaAuto*), the form the window edits,
 * the body `PUT /api/fba/inbound/settings` gets (only what changed), the day ruler and the supply levels drawn from the
 * days, the per-market partnered-carrier terms and capacity (FB-10 market settings, `limitsModel.ts`), and the
 * notification rows (the supply rows are Settings › Notifications' own supply alerts). Framework-free (Node tests).
 */
import {
  FBA_PACK_MODES, FBA_ROUNDINGS, FBA_SEND_DEFAULTS, isFbaPackMode, isFbaRounding, type FbaPackMode, type FbaRounding,
} from '@nexus/shared/fba-send-qty'
import { SUPPLY_LEVEL_WORDS, SUPPLY_OVER_DAYS } from '@nexus/shared/supply-status'

import { dayMonth } from '../today/todayModel'
import type { AlertLevel, SupplyAlertForm, SupplyAlertSettingsView } from '../../../../../settings/notifications/_supplyAlerts/supplyAlertsModel'
import { isSettingsView } from '../../../../../settings/notifications/_supplyAlerts/supplyAlertsModel'
import { FBA_LEVEL_WORDS } from '../fbaLevel'
import type { MarketSetting } from './limitsModel'

export const PACK_WORDS: Record<FbaPackMode, string> = { CASE_AND_LOOSE: 'Case + loose', CASE_ONLY: 'Case only', LOOSE_ONLY: 'Loose only' }
export const FBA_PACK_OPTIONS: readonly FbaPackMode[] = FBA_PACK_MODES
export const FBA_ROUNDING_OPTIONS: readonly FbaRounding[] = FBA_ROUNDINGS
export const ROUNDING_WORDS: Record<FbaRounding, string> = { UP: 'Up', DOWN: 'Down', NEAREST: 'Nearest' }

// A read (GET); the keyed PUT is written in full where sendCommand sends it (command-key contract).
const FBA_INBOUND = '/api/fba/inbound'
export const SETTINGS_ROUTE = `${FBA_INBOUND}/settings`

/** What `GET /api/fba/inbound/settings` answers. */
export interface FbaSettings {
  fbaDaysToAmazon: number
  fbaSafetyDays: number
  fbaTargetCoverDays: number
  fbaKeepBackDays: number
  fbaRounding: FbaRounding
  fbaPackMode: FbaPackMode
  fbaAutoRunAt: string
  fbaAutoKill: boolean
  fbaAutoMaxUnitsPerRun: number | null
  fbaAutoMaxUnitsPerSku: number | null
  fbaAutoMinUnits: number | null
  fbaAutoStaleHours: number
  fbaAutoIgnoreStuckDays: number
  fbaAutoFeedLocationIds: string[]
  source: 'BUSINESS' | 'DEFAULTS'
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The server's error sentence (`{ ok: false, error }`), or a plain one. */
export function errorOf(status: number, body: unknown): string {
  if (isRecord(body) && typeof body.error === 'string' && body.error.trim()) return body.error
  if (status === 403) return 'You do not have the permission to change this.'
  return `The server answered ${status}.`
}

/** The settings, or an error sentence. Missing numbers fall back to the defaults the server itself uses. */
export function readSettings(status: number, body: unknown): FbaSettings {
  if (status < 200 || status >= 300 || !isRecord(body)) throw new Error(errorOf(status, body))
  const d = FBA_SEND_DEFAULTS
  return {
    fbaDaysToAmazon: num(body.fbaDaysToAmazon, d.daysToAmazon),
    fbaSafetyDays: num(body.fbaSafetyDays, d.safetyDays),
    fbaTargetCoverDays: num(body.fbaTargetCoverDays, d.targetCoverDays),
    fbaKeepBackDays: num(body.fbaKeepBackDays, d.keepBackDays),
    fbaRounding: isFbaRounding(body.fbaRounding) ? body.fbaRounding : d.rounding,
    fbaPackMode: isFbaPackMode(body.fbaPackMode) ? body.fbaPackMode : d.packMode,
    fbaAutoRunAt: typeof body.fbaAutoRunAt === 'string' ? body.fbaAutoRunAt : '06:30',
    fbaAutoKill: body.fbaAutoKill === true,
    fbaAutoMaxUnitsPerRun: numOrNull(body.fbaAutoMaxUnitsPerRun),
    fbaAutoMaxUnitsPerSku: numOrNull(body.fbaAutoMaxUnitsPerSku),
    fbaAutoMinUnits: numOrNull(body.fbaAutoMinUnits),
    fbaAutoStaleHours: num(body.fbaAutoStaleHours, 26),
    fbaAutoIgnoreStuckDays: num(body.fbaAutoIgnoreStuckDays, 30),
    fbaAutoFeedLocationIds: Array.isArray(body.fbaAutoFeedLocationIds) ? body.fbaAutoFeedLocationIds.filter((x): x is string => typeof x === 'string') : [],
    source: body.source === 'BUSINESS' ? 'BUSINESS' : 'DEFAULTS',
  }
}

/* ── the day ruler and the bands (board F02/F07: two meters drawn from the same days) ─────────── */

export interface Days { daysToAmazon: number; safetyDays: number; targetCoverDays: number }

const dayWords = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} d`
export const targetDays = (d: Days) => d.daysToAmazon + d.safetyDays + d.targetCoverDays
export const reorderPoint = (d: Pick<Days, 'daysToAmazon' | 'safetyDays'>) => d.daysToAmazon + d.safetyDays

/** "9 days to Amazon, 7 safety days, 35 days of cover: target 51 days" — the ruler's name for a screen reader. */
export function rulerText(d: Days): string {
  return `${d.daysToAmazon} days to Amazon, ${d.safetyDays} safety days, ${d.targetCoverDays} days of cover: target ${targetDays(d)} days`
}

/** The bands from the same days, in the one ladder (`fbaBand.ts`): Critical ≤ L/2 · Low ≤ L + safety (the server's High
 *  and Reorder) · OK above. */
export function bandLimits(d: Pick<Days, 'daysToAmazon' | 'safetyDays'>): { critical: number; low: number } {
  return { critical: d.daysToAmazon / 2, low: reorderPoint(d) }
}
export const bandWord = dayWords

/* ── the form (F07) ─────────────────────────────────────────────────────────────────────────── */

/** Every number as typed (a string), so an empty or half-typed field never becomes a number by itself. */
export interface SettingsForm {
  daysToAmazon: string
  safetyDays: string
  targetCoverDays: string
  keepBackDays: string
  packMode: FbaPackMode
  rounding: FbaRounding
  runAt: string
  maxUnitsPerRun: string
  ignoreStuckDays: string
  staleHours: string
  feedLocationIds: string[]
}

const s = (n: number | null) => (n === null ? '' : String(n))

export function settingsForm(x: FbaSettings): SettingsForm {
  return {
    daysToAmazon: s(x.fbaDaysToAmazon), safetyDays: s(x.fbaSafetyDays), targetCoverDays: s(x.fbaTargetCoverDays),
    keepBackDays: s(x.fbaKeepBackDays), packMode: x.fbaPackMode, rounding: x.fbaRounding, runAt: x.fbaAutoRunAt,
    maxUnitsPerRun: s(x.fbaAutoMaxUnitsPerRun), ignoreStuckDays: s(x.fbaAutoIgnoreStuckDays), staleHours: s(x.fbaAutoStaleHours),
    feedLocationIds: [...x.fbaAutoFeedLocationIds],
  }
}

/** A whole number as typed; null for empty; NaN for anything else (the server says what is allowed). */
export function wholeOf(text: string): number | null {
  const t = text.trim()
  if (!t) return null
  return /^\d+$/.test(t) ? Number(t) : Number.NaN
}

/** The days the ruler draws while typing: a field not (yet) a number keeps its saved value. */
export function formDays(form: Pick<SettingsForm, 'daysToAmazon' | 'safetyDays' | 'targetCoverDays'>, fallback: Days): Days {
  const pick = (text: string, saved: number) => {
    const n = wholeOf(text)
    return n === null || Number.isNaN(n) ? saved : n
  }
  return {
    daysToAmazon: pick(form.daysToAmazon, fallback.daysToAmazon),
    safetyDays: pick(form.safetyDays, fallback.safetyDays),
    targetCoverDays: pick(form.targetCoverDays, fallback.targetCoverDays),
  }
}

export const savedDays = (x: FbaSettings): Days => ({ daysToAmazon: x.fbaDaysToAmazon, safetyDays: x.fbaSafetyDays, targetCoverDays: x.fbaTargetCoverDays })

/**
 * The PUT body: only the fields that changed. A typed value that is not a whole number is sent as typed (a string), so
 * the server's sentence says what is wrong — the web never guesses a range. Empty "Max units a day" = no cap (null).
 */
export function settingsBody(saved: FbaSettings, form: SettingsForm): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const whole = (key: keyof FbaSettings, text: string, nullable = false) => {
    const n = wholeOf(text)
    const value = n === null ? (nullable ? null : text) : Number.isNaN(n) ? text : n
    if (value !== saved[key]) out[key] = value
  }
  whole('fbaDaysToAmazon', form.daysToAmazon)
  whole('fbaSafetyDays', form.safetyDays)
  whole('fbaTargetCoverDays', form.targetCoverDays)
  whole('fbaKeepBackDays', form.keepBackDays)
  whole('fbaAutoMaxUnitsPerRun', form.maxUnitsPerRun, true)
  whole('fbaAutoIgnoreStuckDays', form.ignoreStuckDays)
  whole('fbaAutoStaleHours', form.staleHours)
  if (form.packMode !== saved.fbaPackMode) out.fbaPackMode = form.packMode
  if (form.rounding !== saved.fbaRounding) out.fbaRounding = form.rounding
  if (form.runAt.trim() !== saved.fbaAutoRunAt) out.fbaAutoRunAt = form.runAt.trim()
  const a = [...form.feedLocationIds].sort().join(',')
  const b = [...saved.fbaAutoFeedLocationIds].sort().join(',')
  if (a !== b) out.fbaAutoFeedLocationIds = form.feedLocationIds
  return out
}

/* ── the business level (F02 top card, F07 right) ───────────────────────────────────────────── */

/** The four levels, lowest first (FB-11: Auto within limits is the fourth; FW-21 rule window and the F32 ladder). */
export const ALL_LEVELS = ['OFF', 'OBSERVE', 'PROPOSE', 'AUTO'] as const
export type Level = (typeof ALL_LEVELS)[number]
export const isLevel = (v: unknown): v is Level => typeof v === 'string' && (ALL_LEVELS as readonly string[]).includes(v)
/** A level as the API answers it (FB-11: a stored OBSERVE comes back as WATCH); null when it is none of these. */
export const asLevel = (v: unknown): Level | null => (v === 'WATCH' ? 'OBSERVE' : isLevel(v) ? v : null)
/** The level words: the FBA views' one map (`../fbaLevel.ts`). */
export const LEVEL_WORDS: Record<Level, string> = FBA_LEVEL_WORDS
export const rankOf = (l: Level) => ALL_LEVELS.indexOf(l)


export const SETTINGS_COPY = {
  title: 'FBA settings',
  subtitle: 'One save for the page. Changes count from the next run; past runs keep their stored numbers.',
  capacityTitle: 'Capacity limits · m³ per month and storage type',
  capacityNote: 'Amazon has no API for these: copy them from Seller Central › Capacity on the 1st. A send that does not fit stops for you.',
  termsTitle: 'Partnered-carrier terms · accepted once, by hand, in Seller Central',
  termsNote: 'Nexus cannot check this. Until a market is ticked, Auto never books a partnered carrier there.',
  runTitle: 'Run and data',
  defaultsTitle: 'Business defaults: days, pack, rounding, max units a day, FBA stock age',
  maxUnitsNote: 'All cards of a day together. Not the Limits window’s units per send, which caps one send.',
  staleNote: 'The whole run is skipped, at every level. Not the Limits window’s data hours, which only Auto keeps.',
  notifyTitle: 'Notifications',
  quietNote: (digestAt: string) => `During quiet hours only "Void window ends" and "Emergency stop" ring; the rest waits for the ${digestAt} digest (the same digest as Alerts).`,
  webhookHint: 'signed; event names fba.exception, fba.booked, fba.void_ending, supply.status_changed',
  notifyMore: 'Change quiet hours, the digest, who gets e-mails and the webhook in Settings › Notifications.',
  ownerOnly: 'Owner only for capacity and terms; notifications per person.',
  feedHint: 'Rules pick their From warehouse from this list.',
  feedNone: 'None chosen: every active warehouse may feed Amazon.',
  saved: 'Saved for this business',
  defaults: 'Defaults: nothing saved for this business yet',
  cancel: 'Cancel',
  save: 'Save settings',
} as const

/* ── v3 (F41): supply levels, terms, capacity months, notifications ─────────────────────────────── */

const oneDecimal = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))

/** "Out 0 sellable · Critical ≤ 4.5 d · Low ≤ 16 d · OK · Over above 120 d": the one ladder, from the same days. */
export function supplyLevelsLine(d: Pick<Days, 'daysToAmazon' | 'safetyDays'>): Array<{ word: string; rest: string }> {
  const b = bandLimits(d)
  return [
    { word: SUPPLY_LEVEL_WORDS.OUT, rest: '0 sellable' },
    { word: SUPPLY_LEVEL_WORDS.CRITICAL, rest: `≤ ${oneDecimal(b.critical)} d` },
    { word: SUPPLY_LEVEL_WORDS.LOW, rest: `≤ ${oneDecimal(b.low)} d` },
    { word: SUPPLY_LEVEL_WORDS.OK, rest: '' },
    { word: SUPPLY_LEVEL_WORDS.OVER, rest: `above ${SUPPLY_OVER_DAYS} d` },
  ]
}

/** The month after "YYYY-MM". */
export function nextMonth(month: string): string {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** Under each market's tick: who ticked it and when (only the Owner may), or that it is not ticked. */
export function termsWords(m: Pick<MarketSetting, 'termsAccepted' | 'termsAt'>, timeZone = 'Europe/Rome'): string {
  if (!m.termsAccepted) return 'not ticked · Auto never books a partnered carrier here'
  const at = m.termsAt ? Date.parse(m.termsAt) : Number.NaN
  return Number.isFinite(at) ? `ticked ${dayMonth(at, timeZone)} by the Owner` : 'ticked by the Owner'
}

/** market → terms ticked, as on the page. */
export type TermsForm = Record<string, boolean>
export const termsForm = (markets: readonly MarketSetting[]): TermsForm =>
  Object.fromEntries(markets.filter((m) => m.active).map((m) => [m.marketplace, m.termsAccepted]))

type CapacityBody = { market: string; body: { capacity: Array<{ month: string; m3ByType: Record<string, number | string> }> } }
/**
 * One PUT body per market for the page's market parts: the terms that changed, and every month's capacity that changed
 * (`capacityBodies` of `limitsModel.ts`, once per month), joined so each market is written once.
 */
export function marketBodies(markets: readonly MarketSetting[], terms: TermsForm, capacity: readonly CapacityBody[][]): Array<{ market: string; body: { termsAccepted?: boolean; capacity?: CapacityBody['body']['capacity'] } }> {
  const out = new Map<string, { termsAccepted?: boolean; capacity?: CapacityBody['body']['capacity'] }>()
  for (const m of markets) if (m.marketplace in terms && terms[m.marketplace] !== m.termsAccepted) out.set(m.marketplace, { termsAccepted: terms[m.marketplace] })
  for (const list of capacity) {
    for (const c of list) {
      const body = out.get(c.market) ?? {}
      body.capacity = [...(body.capacity ?? []), ...c.body.capacity]
      out.set(c.market, body)
    }
  }
  return [...out.entries()].map(([market, body]) => ({ market, body }))
}

/** The supply alerts view (`GET /api/settings/notifications/supply-alerts`, Settings › Notifications), or an error. */
export function readSupplyAlerts(status: number, body: unknown): SupplyAlertSettingsView {
  if (status < 200 || status >= 300 || !isSettingsView(body)) throw new Error(errorOf(status, body))
  return body
}

export const NOTIFY_CHANNELS = ['inApp', 'email', 'webhook'] as const
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number]
export const NOTIFY_CHANNEL_WORDS: Record<NotifyChannel, string> = { inApp: 'in-app', email: 'e-mail', webhook: 'webhook' }

/** A row of F41's matrix: an FBA event (no stored choice yet: held) or one or two supply alert levels. */
export type NotifyRow = { id: string; label: string; kind: 'fba' } | { id: string; label: string; kind: 'supply'; levels: readonly AlertLevel[] }
export const NOTIFY_ROWS: readonly NotifyRow[] = [
  { id: 'exception', label: 'Exception card (stopped by a limit)', kind: 'fba' },
  { id: 'void', label: 'Void window ends in 30 min', kind: 'fba' },
  { id: 'booked', label: 'Booked by Auto', kind: 'fba' },
  { id: 'run', label: 'Run skipped or failed', kind: 'fba' },
  { id: 'out', label: 'Supply Out or Critical', kind: 'supply', levels: ['OUT', 'CRITICAL'] },
  { id: 'low', label: 'Supply Low', kind: 'supply', levels: ['LOW'] },
  { id: 'ok', label: 'Supply back to OK', kind: 'supply', levels: ['BACK_TO_OK'] },
]
/** NEED FW-26-a: the server keeps no choice for the FBA event notifications (fba.exception, fba.booked, …) yet. */
export const FBA_EVENTS_HELD = 'Not stored yet: the server keeps no choice for the FBA event notifications (fba.exception, fba.booked, fba.void_ending, run skipped). Until then the home and the exception cards show them.'

/** A supply row is on for a channel when every level it joins is on. */
export const notifyOn = (form: SupplyAlertForm, levels: readonly AlertLevel[], channel: NotifyChannel) => levels.every((l) => form.levels[l][channel])
/** The form with that row's channel set for each level it joins. */
export function setNotify(form: SupplyAlertForm, levels: readonly AlertLevel[], channel: NotifyChannel, on: boolean): SupplyAlertForm {
  const next = { ...form.levels }
  for (const l of levels) next[l] = { ...next[l], [channel]: on }
  return { ...form, levels: next }
}

/** Quiet hours, digest and e-mail as the board draws them (read here; changed in Settings › Notifications). */
export function notifyFacts(v: Pick<SupplyAlertSettingsView, 'settings'>): { quiet: string; digest: string; email: string; digestAt: string } {
  const x = v.settings
  return {
    quiet: x.quietHoursOn ? `${x.quietFrom} – ${x.quietTo}` : 'Off',
    digest: x.digestOn ? x.digestAt : 'Off',
    email: x.digestEmails.length ? x.digestEmails.join(', ') : 'the people of each level',
    digestAt: x.digestOn ? x.digestAt : 'next',
  }
}

/** "Used + booked" of one storage type this month (Today's capacity read): at Amazon + booked last night, or not known. */
export function usedBookedWords(row: { atAmazon: number | null; booked: number | null } | undefined): string {
  if (!row || row.atAmazon === null) return 'not known yet'
  return `${Math.round((row.atAmazon + (row.booked ?? 0)) * 10) / 10} m³`
}
