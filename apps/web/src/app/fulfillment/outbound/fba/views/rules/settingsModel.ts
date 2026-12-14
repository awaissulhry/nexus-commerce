/**
 * FBA home › Rules › FBA settings (`?view=rules&rule=settings`, board F07FbaSettings; spec P2 §B4, §B6) — the pure part.
 * The business's FBA numbers (`GET /api/fba/inbound/settings`: BrandSettings.fba* + fbaAuto*), the form the window edits,
 * the body `PUT /api/fba/inbound/settings` gets (only what changed), the day ruler and the bands drawn from the days, and
 * the business level's words (Off · Observe · Propose · Send by itself, drawn locked). Framework-free (Node tests).
 */
import {
  FBA_PACK_MODES, FBA_ROUNDINGS, FBA_SEND_DEFAULTS, isFbaPackMode, isFbaRounding, type FbaPackMode, type FbaRounding,
} from '@nexus/shared/fba-send-qty'
import { FBA_LEVEL_WORDS, serverSwitchWords } from '../fbaLevel'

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

/** The bands from the same days (shared `fbaBand`): Critical ≤ L/2 · High ≤ L · Reorder ≤ L + safety · OK above. */
export function bandLimits(d: Pick<Days, 'daysToAmazon' | 'safetyDays'>): { critical: number; high: number; reorder: number } {
  return { critical: d.daysToAmazon / 2, high: d.daysToAmazon, reorder: reorderPoint(d) }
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

export const LEVELS = ['OFF', 'OBSERVE', 'PROPOSE'] as const
export type Level = (typeof LEVELS)[number]
export const isLevel = (v: unknown): v is Level => typeof v === 'string' && (LEVELS as readonly string[]).includes(v)
/** A level as the API answers it (FB-11: a stored OBSERVE comes back as WATCH); null when it is none of these. */
export const asLevel = (v: unknown): Level | null => (v === 'WATCH' ? 'OBSERVE' : isLevel(v) ? v : null)
/** The level words: the FBA views' one map (`../fbaLevel.ts`). */
export const LEVEL_WORDS: Record<Level, string> = FBA_LEVEL_WORDS
export const rankOf = (l: Level) => LEVELS.indexOf(l)


/** The locked fourth level: drawn, never built (spec §0, §B1). */
export const SEND_BY_ITSELF = {
  label: 'Send by itself',
  held: "Not built. Needs the Owner's switch, 14 days of Propose with 10 or more decided cards, and Amazon writes on",
} as const

export const LEVEL_MEANING: Record<Level, string> = {
  OFF: 'No run, no proposals',
  OBSERVE: 'Runs and logs "would propose N"; nothing to approve',
  PROPOSE: 'Runs and makes proposal cards you approve',
}

/** Turning the level up asks the person first (`confirm: true`); down goes straight. */
export const needsConfirm = (from: Level, to: Level) => rankOf(to) > rankOf(from)

/** Why the server would refuse this level now: it is above the server switch (env). Null when it may go there. */
export function aboveCeiling(to: Level, ceiling: string | null | undefined, _reason?: string | null): string | null {
  const top = asLevel(ceiling)
  if (!top || rankOf(to) <= rankOf(top)) return null
  // R-V4: never the env variable the API's reason names (`_reason`); the server switch in plain words.
  return `${serverSwitchWords(ceiling) ?? `This server lets the FBA automation go no higher than ${LEVEL_WORDS[top]}`}. It is the Owner's server setting and is not changed here.`
}

export const LEVEL_CONFIRM = {
  title: (to: Level) => `Turn the FBA automation up to ${LEVEL_WORDS[to]}?`,
  text: (to: Level) => to === 'PROPOSE'
    ? 'Each rule switched on may then make proposal cards from the next run. Approve still only makes a DRAFT; Send to Amazon stays a person’s click.'
    : 'Each rule switched on may then run and log what it would propose. Nothing is proposed or sent.',
  yes: (to: Level) => `Turn up to ${LEVEL_WORDS[to]}`,
} as const

export const SETTINGS_COPY = {
  title: 'FBA settings',
  subtitle: 'One save for the page. Changes count from the next run; past runs keep their stored numbers.',
  compute: 'How we compute (business defaults)',
  automation: 'Automation',
  levelLabel: 'Level for this business',
  levelHint: 'Off: no run. Observe: logs only. Propose: cards you approve into a draft. Send by itself is not built.',
  fixed: 'Fixed in this version: speed = Amazon sales of the last 30 days · Amazon’s inbound older than 48 h skips that SKU.',
  feedHint: 'Rules pick their From warehouse from this list.',
  feedNone: 'None chosen: every active warehouse may feed Amazon.',
  serverRun: 'Read only · set on the server; Off stops every business',
  saved: 'Saved for this business',
  defaults: 'Defaults: nothing saved for this business yet',
  cancel: 'Cancel',
  save: 'Save settings',
  noChanges: 'No changes to save.',
} as const
