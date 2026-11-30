import { INTL_LOCALE, type Locale } from './locales'

/**
 * Numbers, dates and times as the person reads them (PLT-134, PLT-135). The API stores and sends instants in UTC
 * (ISO 8601); a screen shows them in the SITE's time zone (the company's `timezone`, Europe/Rome by default), never
 * the browser's: two people looking at one work order see the same time. Italian: decimal comma, `28/10/2026`.
 * English: European order too (`28/10/2026`, 24-hour clock), with a decimal point.
 */

export const DEFAULT_TIME_ZONE = 'Europe/Rome'

export interface FormatPlace {
  locale: Locale
  /** IANA name; the site's. */
  timeZone?: string
}

const toDate = (value: Date | string | number): Date => (value instanceof Date ? value : new Date(value))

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
 *   the sign: `-€ 5`). Italian: as Intl writes it-IT: `560 €`, `4099,20 €`, `18.450,50 €` (Italian groups from five digits).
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
    return `${new Intl.NumberFormat(INTL_LOCALE[locale], { minimumFractionDigits: min, maximumFractionDigits: max }).format(value)} ${currency}`
  }
  if (locale !== 'en') return parts.map((part) => part.value).join('')
  // eur(): '€ ' + the number — a space after a sign that stands right before the number (a code like CHF has Intl's own space).
  return parts
    .map((part, index) => {
      const next = parts[index + 1]
      return part.type === 'currency' && next !== undefined && next.type !== 'literal' ? `${part.value} ` : part.value
    })
    .join('')
}

/** Money as the design writes it (eur()): `€ 560`, `€ 4,099.20` · `560 €`, `4099,20 €`. */
export function formatMoney(value: number, currency: string, locale: Locale, options?: MoneyOptions): string {
  const places = currencyPlaces(currency)
  const max = Math.max(0, options?.maximumFractionDigits ?? places)
  return writeMoney(value, currency, locale, hasCents(value, max) ? Math.min(places, max) : 0, max, options?.currencyDisplay)
}

/** A legal amount (invoices, credit notes, payments, DDTs, every printed / legal document): always the cents — `€ 560.00`, `560,00 €`. */
export function formatLegalMoney(value: number, currency: string, locale: Locale, options?: MoneyOptions): string {
  const places = currencyPlaces(currency)
  return writeMoney(value, currency, locale, places, Math.max(places, options?.maximumFractionDigits ?? places), options?.currencyDisplay)
}

/** `28/10/2026` */
export function formatDate(value: Date | string | number, { locale, timeZone = DEFAULT_TIME_ZONE }: FormatPlace): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(toDate(value))
}

/** `14:05` */
export function formatTime(value: Date | string | number, { locale, timeZone = DEFAULT_TIME_ZONE }: FormatPlace): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(toDate(value))
}

/** `28/10/2026, 14:05` */
export function formatDateTime(value: Date | string | number, place: FormatPlace): string {
  return `${formatDate(value, place)}, ${formatTime(value, place)}`
}

/** `28/10 14:05` — a recent moment in a list, without the year (owb-of-wf2: the orders List's "Last change", as the design). */
export function formatDayTime(value: Date | string | number, place: FormatPlace): string {
  const day = new Intl.DateTimeFormat(INTL_LOCALE[place.locale], { timeZone: place.timeZone ?? DEFAULT_TIME_ZONE, day: '2-digit', month: '2-digit' }).format(toDate(value))
  return `${day} ${formatTime(value, place)}`
}
