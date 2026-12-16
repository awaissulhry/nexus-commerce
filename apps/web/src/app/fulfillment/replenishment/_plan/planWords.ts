/**
 * ISR v2 RE-5 — the Plan page's shared words (boards R11, R11b, R12, R12P, R13): money in full euros, calendar days and
 * times in Europe/Rome, the 409 sentence and the read-failed words. Framework-free (no React): the tests import it in
 * Node.
 *
 *   euros(1282000)          "€12,820"       full euros, never "€12.8K" (RE-1 #14: €100k–€999k no longer 10×)
 *   signedEuros(331200)     "+€3,312"       a change: + / − / €0
 *   signedUnits(96)         "+96"
 *   dayWords('2026-12-14')  "14 Dec"        a calendar day ('YYYY-MM-DD' is a day, not an instant: never shifted)
 *   dayRange(from, to)      "20 Nov – 1 Dec 2026", "14 – 20 Dec"
 *   whenWords(iso, now)     "today 08:40", "10 Dec 09:12" (Rome clock)
 *   conflictSentence(body)  the server's own 409 sentence (STALE_SCENARIO, STALE_EVENT, EVENT_READ_ONLY)
 */

const ROME = 'Europe/Rome'

/** Whole euros, with thousands commas and a real minus. Null / NaN → "—". */
export function euros(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return '—'
  const whole = Math.round(cents / 100)
  const abs = Math.abs(whole).toLocaleString('en-GB')
  return whole < 0 ? `−€${abs}` : `€${abs}`
}

/** A change in money: "+€3,312", "−€640", "€0". */
export function signedEuros(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return '—'
  const whole = Math.round(cents / 100)
  if (whole === 0) return '€0'
  return `${whole > 0 ? '+' : '−'}€${Math.abs(whole).toLocaleString('en-GB')}`
}

/** A change in units: "+96", "−4", "0". */
export function signedUnits(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const v = Math.round(n)
  if (v === 0) return '0'
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toLocaleString('en-GB')}`
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

const DAY = /^(\d{4})-(\d{2})-(\d{2})/

/** A calendar day 'YYYY-MM-DD' (or the day part of an ISO date-time) at UTC noon, so no zone moves it. */
function noon(iso: string): Date | null {
  const m = DAY.exec(iso ?? '')
  if (!m) return null
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** "14 Dec"; with `year` "14 Dec 2026"; with `weekday` "Fri 18 Dec". Not a day → the text as given. */
export function dayWords(iso: string | null | undefined, opts: { year?: boolean; weekday?: boolean } = {}): string {
  if (!iso) return '—'
  const d = noon(iso)
  if (!d) return iso
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', day: 'numeric', month: 'short', ...(opts.year ? { year: 'numeric' } : {}), ...(opts.weekday ? { weekday: 'short' } : {}),
  }).format(d).replace(/,/g, '')
}

/** "Mon 14 Dec" (a week's Monday). */
export const weekWords = (iso: string) => dayWords(iso, { weekday: true })

/**
 * A span of days as the boards write it: "14 – 20 Dec" (same month), "2 Jan – 15 Feb" (same year), "20 Nov – 1 Dec 2026"
 * with `year`, "1 Jan – 28 Feb 2027"; open ends: "from 1 Mar", "until 28 Feb".
 */
export function dayRange(from: string | null | undefined, to: string | null | undefined, opts: { year?: boolean } = {}): string {
  const a = from ? noon(from) : null
  const b = to ? noon(to) : null
  if (!a && !b) return '—'
  if (a && !b) return `from ${dayWords(from, opts)}`
  if (!a && b) return `until ${dayWords(to, opts)}`
  const sameYear = a!.getUTCFullYear() === b!.getUTCFullYear()
  const sameMonth = sameYear && a!.getUTCMonth() === b!.getUTCMonth()
  const end = dayWords(to, opts)
  if (sameMonth) return `${a!.getUTCDate()} – ${end}`
  return `${dayWords(from, { year: opts.year && !sameYear })} – ${end}`
}

/** Today as 'YYYY-MM-DD' on the Rome calendar. */
export function romeToday(now: Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ROME, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return p.slice(0, 10)
}

/** Whole days from one calendar day to another (b − a). */
export function daysBetween(a: string, b: string): number {
  const x = noon(a)
  const y = noon(b)
  if (!x || !y) return NaN
  return Math.round((y.getTime() - x.getTime()) / 86_400_000)
}

/** 'YYYY-MM-DD' plus n days. */
export function addDays(iso: string, n: number): string {
  const d = noon(iso)
  if (!d) return iso
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** An instant on the Rome clock: "today 08:40", "10 Dec 09:12", "10 Dec 2025 09:12" in another year. */
export function whenWords(at: string | number | Date | null | undefined, now: Date = new Date()): string {
  if (at == null) return '—'
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return '—'
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: ROME, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
  const day = romeToday(d)
  if (day === romeToday(now)) return `today ${time}`
  const sameYear = day.slice(0, 4) === romeToday(now).slice(0, 4)
  return `${dayWords(day, { year: !sameYear })} ${time}`
}

/** The same, capitalised for the start of a line ("Today 08:40"). */
export const WhenWords = (at: string | number | Date | null | undefined, now?: Date) => {
  const w = whenWords(at, now)
  return w.charAt(0).toUpperCase() + w.slice(1)
}

/** The server's words from a failed answer. */
export function answerError(body: unknown, status: number | null): string {
  const e = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  if (typeof e === 'string' && e.trim()) return e.trim()
  return status == null ? 'Nexus did not answer.' : `Nexus answered ${status}.`
}

/** The 409 codes the Plan page draws as the one inline banner + "Load the new numbers" (Addendum 1). */
export const STALE_CODES = ['STALE_SCENARIO', 'STALE_EVENT', 'STALE_CASH'] as const

export interface ConflictRead { sentence: string; code: string | null; hint: string | null }

/**
 * A 409 answer → the banner's sentence (the server's own) and its code. EVENT_READ_ONLY keeps its hint
 * ("Open in Pricing"); any other status → null.
 */
export function conflictOf(status: number, body: unknown): ConflictRead | null {
  if (status !== 409) return null
  const b = body && typeof body === 'object' ? (body as { error?: unknown; code?: unknown; hint?: unknown }) : {}
  const sentence = typeof b.error === 'string' && b.error.trim() ? b.error.trim() : 'Someone changed this first. Nothing was saved.'
  return { sentence, code: typeof b.code === 'string' ? b.code : null, hint: typeof b.hint === 'string' ? b.hint : null }
}

/** A failed read's words for the empty state (an `HTTP 502` from the poller → "Nexus answered 502."). */
export function readFailedWords(error: string | null | undefined): string {
  const m = /HTTP (\d{3})/.exec(error ?? '')
  if (m) return `Nexus answered ${m[1]}. Nothing was changed.`
  return error?.trim() ? error.trim() : 'Nexus did not answer. Nothing was changed.'
}

/** One CSV cell. */
export function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvLines = (rows: ReadonlyArray<ReadonlyArray<unknown>>) => rows.map(r => r.map(csvCell).join(',')).join('\n')
