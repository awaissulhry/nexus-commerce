import { pageTimeZone } from './clock'
import { INTL_LOCALE, type Locale } from './locales'

/**
 * Numbers, dates and times as the person reads them (PLT-134, PLT-135). The API stores and sends instants in UTC
 * (ISO 8601); a screen shows them on the page's clock (clock.ts: the company's, on the floor the site's), never the
 * browser's: two people looking at one work order see the same time. A day without a time (`2026-10-28`) is no moment: every
 * clock writes the same day. Italian: decimal comma, `28/10/2026`.
 * English: European order too (`28/10/2026`, 24-hour clock), with a decimal point.
 */

export interface FormatPlace {
  locale: Locale
  /** IANA name; without it the page's clock. Named only for a better one: the site a plan is for, `UTC` for a day kept as a moment. */
  timeZone?: string
}

const toDate = (value: Date | string | number): Date => (value instanceof Date ? value : new Date(value))

/** A calendar day is read at midnight UTC: written in UTC it stays that day, also where the clock is behind. */
const clockOf = (value: Date | string | number, timeZone: string | undefined): string => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : (timeZone ?? pageTimeZone()))

/**
 * A number in the person's language. Money (`style: 'currency'`) is written by `formatMoney`, the ONE money rule, so no screen writes
 * an amount another way; a legal amount calls `formatLegalMoney` itself.
 */
export function formatNumber(value: number, locale: Locale, options?: Intl.NumberFormatOptions): string {
  if (options?.style === 'currency' && options.currency) {
    return formatMoney(value, options.currency, locale, { maximumFractionDigits: options.maximumFractionDigits, currencyDisplay: options.currencyDisplay })
  }
  return new Intl.NumberFormat(INTL_LOCALE[locale], options).format(value)
}

// ── money (owr-b-10) ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * owr-b-10 (design `prototype/js/sheet.js:8` eur(); the legal twin `prototype/js/cost.js:18` eur2) — money as the design writes it, the
 * factory's ONE money rule (both doors, every screen):
 * - English: the currency's sign, a SPACE, the number as en-GB writes it: `€ 560`, `€ 1,080`, `€ 4,099.20`, `€ 12.50` (a minus before
 *   the sign: `-€ 5`); the space does not break, so no line ends with the sign alone. Italian: as Intl writes it-IT: `560 €`, `4099,20 €`,
 *   `18.450,50 €` (Italian groups from five digits; its space does not break either).
 * - `formatMoney`: the cents only when the amount has them, and then both places (`€ 12.50`, never `€ 12.5`); a whole amount has none.
 * - `formatLegalMoney` — the LAW: invoices, credit notes, payments, DDTs and every printed / legal document keep the currency's cents,
 *   on a whole amount too: `€ 560.00`, `560,00 €`.
 * The value is in the currency's units (minor units ÷ 100 for EUR). A currency without cents (JPY) never shows any.
 */
export interface MoneyOptions {
  /** The most places to show: a unit price's or a rate's 4 (`€ 0.0125`), a big figure's 0. Default: the currency's own (EUR 2). */
  readonly maximumFractionDigits?: number
  /** Intl's `currencyDisplay` (`narrowSymbol`, `code`); default its symbol. */
  readonly currencyDisplay?: Intl.NumberFormatOptions['currencyDisplay']
}

const PLACES = new Map<string, number>()

/** The currency's own places (EUR 2, JPY 0); 2 for a code Intl does not know. */
export function currencyPlaces(currency: string): number {
  let places = PLACES.get(currency)
  if (places === undefined) {
    try {
      places = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
    } catch {
      places = 2
    }
    PLACES.set(currency, places)
  }
  return places
}

/** Whether the amount, rounded to `max` places, has a part after the point. */
const hasCents = (value: number, max: number): boolean => max > 0 && Number.isFinite(value) && Math.round(Math.abs(value) * 10 ** max) % 10 ** max !== 0

function writeMoney(value: number, currency: string, locale: Locale, min: number, max: number, currencyDisplay: MoneyOptions['currencyDisplay']): string {
  let parts: Intl.NumberFormatPart[]
  try {
    parts = new Intl.NumberFormat(INTL_LOCALE[locale], { style: 'currency', currency, currencyDisplay, minimumFractionDigits: min, maximumFractionDigits: max }).formatToParts(value)
  } catch {
    noteMark(currency) // N18: the eye hides `12.50 XYZ` too
    return `${new Intl.NumberFormat(INTL_LOCALE[locale], { minimumFractionDigits: min, maximumFractionDigits: max }).format(value)}\u00a0${currency}`
  }
  for (const part of parts) if (part.type === 'currency') noteMark(part.value) // N18: every mark this writer writes
  if (locale !== 'en') return parts.map((part) => part.value).join('')
  // eur(): '€ ' + the number — a space after a sign that stands right before the number (a code like CHF has Intl's own space).
  return parts
    .map((part, index) => {
      const next = parts[index + 1]
      return part.type === 'currency' && next !== undefined && next.type !== 'literal' ? `${part.value}\u00a0` : part.value
    })
    .join('')
}

/** Money as the design writes it (eur()): `€ 560`, `€ 4,099.20` · `560 €`, `4099,20 €`. */
export function formatMoney(value: number, currency: string, locale: Locale, options?: MoneyOptions): string {
  const places = currencyPlaces(currency)
  const max = Math.max(0, options?.maximumFractionDigits ?? places)
  return writeMoney(value, currency, locale, hasCents(value, max) ? Math.min(places, max) : 0, max, options?.currencyDisplay)
}

/** Words that leave the page, for a file or the clipboard: every blank is a plain one, or a bank's form refuses "€ 1,250.00". */
export const plainBlanks = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ')

/** A legal amount (invoices, credit notes, payments, DDTs, every printed / legal document): always the cents — `€ 560.00`, `560,00 €`. */
export function formatLegalMoney(value: number, currency: string, locale: Locale, options?: MoneyOptions): string {
  const places = currencyPlaces(currency)
  return writeMoney(value, currency, locale, places, Math.max(places, options?.maximumFractionDigits ?? places), options?.currencyDisplay)
}

// ── N18: what the eye hides (lib/money-privacy) ───────────────────────────────────────────────────────────────────────────────

/**
 * N18 (the Owner, 2026-12-17: one eye button that hides every amount on the screen, for privacy). The screen mask
 * (lib/money-privacy/mask.ts) hides EXACTLY what this writer writes, so the pattern lives here, next to `writeMoney`:
 *  - a currency mark this writer wrote (it notes each one as it writes: `€`, `US$`, `£`, `CHF`, `JP¥`, `EUR`, a bad code's `XYZ`;
 *    the usual currencies' marks are known before any amount is written) and a number, on the side the writer puts it:
 *    `€ 560`, `-€ 5`, `CHF 12.50`, `18.450,50 €`, `12.50 XYZ`;
 *  - a bare amount written by `formatBareMoney` (a screen that knows no currency): `18,450.00`.
 * So `DDT 45`, `ISO 9001`, `12 pieces`, dates and order numbers stay. mask.vitest.test.ts holds the contract: a writer change the
 * mask cannot read fails there.
 */
const MARKS = new Set<string>()
const BARE = new Set<string>()
/** The most bare amounts kept (the oldest go first): a fallback writes few. */
const BARE_LIMIT = 5000
const SEED_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY'] as const
const SEED_DISPLAYS = ['symbol', 'narrowSymbol', 'code'] as const
const unsigned = (text: string): string => text.replace(/^[-\u2212+]/, '')

function noteMark(mark: string): void {
  if (mark.trim() !== '') MARKS.add(mark)
}

/**
 * An amount whose currency the screen does not know (a fallback branch, a report that names none): the number alone, with at
 * least two places (`18,450.00`, `1200,50`) — and noted, so the eye hides it as it hides every marked amount. Money only.
 */
export function formatBareMoney(value: number, locale: Locale, options?: { readonly maximumFractionDigits?: number }): string {
  const text = new Intl.NumberFormat(INTL_LOCALE[locale], { minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, options?.maximumFractionDigits ?? 2) }).format(value)
  const key = unsigned(text)
  if (!BARE.has(key)) {
    if (BARE.size >= BARE_LIMIT) BARE.delete(BARE.values().next().value as string)
    BARE.add(key)
  }
  return text
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SIGN = '[-\\u2212+]?'
const GAP = '[ \\u00a0\\u202f]?'
const NUMBER = '\\d+(?:[.,]\\d+)*'
/** A number with a decimal or group separator (a bare amount always has its two places). */
const BARE_NUMBER = /(?<![\p{L}\p{N}.,])[-\u2212+]?\d+(?:[.,]\d+)+(?!\p{N})/gu
let seeded = false
let marked: { readonly size: number; readonly pattern: RegExp } | null = null

/** The writer's marked amounts: a mark it wrote, then the number (`€ 560`, `CHF 12.50`), or the number, then the mark (`560 €`). */
function markedPattern(): RegExp {
  if (!seeded) {
    // The usual currencies' marks, as this writer writes them, before the page wrote any (an amount drawn by the server's words).
    seeded = true
    for (const currency of SEED_CURRENCIES) for (const locale of ['en', 'it'] as const) for (const display of SEED_DISPLAYS) writeMoney(1, currency, locale, 0, 0, display)
  }
  if (marked === null || marked.size !== MARKS.size) {
    const any = [...MARKS].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')
    const before = `(?<![\\p{L}\\p{N}])${SIGN}(?<before>${any})(?<gapBefore>${GAP})${SIGN}${NUMBER}(?!\\p{N})`
    const after = `(?<![\\p{L}\\p{N}.,])${SIGN}${NUMBER}(?<gapAfter>${GAP})(?<after>${any})(?![\\p{L}\\p{N}])`
    marked = { size: MARKS.size, pattern: new RegExp(`${before}|${after}`, 'gu') }
  }
  return marked.pattern
}

/**
 * Every amount this writer wrote in `text`, as `dots` with its currency mark where the writer put it (`€ ••••`, `•••• €`,
 * `CHF ••••`; a sign goes with the amount); a bare amount as `dots` alone. The rest of the text is kept as it is.
 */
export function maskWrittenMoney(text: string, dots: string): string {
  const masked = text.replace(markedPattern(), (...args: unknown[]) => {
    const groups = args[args.length - 1] as { before?: string; gapBefore?: string; after?: string; gapAfter?: string }
    return groups.before !== undefined ? `${groups.before}${groups.gapBefore ?? ''}${dots}` : `${dots}${groups.gapAfter ?? ''}${groups.after ?? ''}`
  })
  return BARE.size === 0 ? masked : masked.replace(BARE_NUMBER, (token) => (BARE.has(unsigned(token)) ? dots : token))
}

/** `28/10/2026` */
export function formatDate(value: Date | string | number, { locale, timeZone }: FormatPlace): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: clockOf(value, timeZone), day: '2-digit', month: '2-digit', year: 'numeric' }).format(toDate(value))
}

/** `14:05` */
export function formatTime(value: Date | string | number, { locale, timeZone = pageTimeZone() }: FormatPlace): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(toDate(value))
}

/** `28/10/2026, 14:05` */
export function formatDateTime(value: Date | string | number, place: FormatPlace): string {
  return `${formatDate(value, place)}, ${formatTime(value, place)}`
}

/** `28/10 14:05` — a recent moment in a list, without the year (owb-of-wf2: the orders List's "Last change", as the design). */
export function formatDayTime(value: Date | string | number, place: FormatPlace): string {
  const day = new Intl.DateTimeFormat(INTL_LOCALE[place.locale], { timeZone: clockOf(value, place.timeZone), day: '2-digit', month: '2-digit' }).format(toDate(value))
  return `${day} ${formatTime(value, place)}`
}
