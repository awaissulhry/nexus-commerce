import { DEFAULT_TIME_ZONE } from '../lib/i18n/format'
import { floorLocaleOf, INTL_LOCALE, type FloorLocale } from '../lib/i18n/locales'

/**
 * owr-s5-4 step 1 (R4 § 3; owb- DONE-S5.md:28 "the floor formats with the page locale") — numbers, dates and times as the FLOOR reads
 * them: Italian and English as the office (lib/i18n/format.ts: it-IT, en-GB, the site's time zone), Urdu as `ur-PK` with LATIN digits
 * and a 24-hour clock. Latin, not Urdu digits: the prototype writes every number and date in Latin digits in Urdu too (P/core.js fmtT
 * "dd/mm HH:MM", fmtDay "dd/mm/yyyy"; codes and counts in <bdi>), and the floor's codes (B-0412) are Latin. Before, an Urdu page took
 * English's formats (its words' base, `baseLocaleOf`). lib/i18n is not the floor's file, so the floor's own tag lives here.
 */

/** The `Intl` tag of a floor language. */
export const FLOOR_INTL: Readonly<Record<FloorLocale, string>> = Object.freeze({ ...INTL_LOCALE, ur: 'ur-PK-u-nu-latn' })

/** A floor language's `Intl` tag (`ur-PK`, `it`, `en-GB` …); an unknown one reads as English. */
export const floorIntlOf = (locale: string): string => FLOOR_INTL[floorLocaleOf(locale) ?? 'en']

export interface FloorPlace {
  /** The floor's own language (Urdu where the site offers it), or a page's. */
  readonly locale: string
  /** IANA name; the site's. */
  readonly timeZone?: string
}

const toDate = (value: Date | string | number): Date => (value instanceof Date ? value : new Date(value))

let siteZone: string | null = null
const knownZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/**
 * owr-a-gh7 (glitch hunt 2026-12-07, row A3) — the clock every floor time is shown in: the signed-in device's site (Site.timezone, sent
 * with GET /floor/me and /floor/device), set by the floor app (FloorApp.tsx) before its screens draw; null or a name `Intl` does not
 * know: the default (Europe/Rome). Before, every floor time was Rome time — 4 hours early on a floor in Pakistan in winter. A view that
 * names a zone (a date-only fact in UTC, a model's site zone) keeps it.
 */
export function setFloorTimeZone(zone: string | null | undefined): void {
  siteZone = zone && knownZone(zone) ? zone : null
}
/** The clock of the floor's times now (the site's, else the default). */
export const floorTimeZone = (): string => siteZone ?? DEFAULT_TIME_ZONE

export function floorNumber(value: number, locale: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(floorIntlOf(locale), options).format(value)
}

/** `30/11/2026` */
export function floorDate(value: Date | string | number, { locale, timeZone = floorTimeZone() }: FloorPlace): string {
  return new Intl.DateTimeFormat(floorIntlOf(locale), { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(toDate(value))
}

/** `14:05` */
export function floorTime(value: Date | string | number, { locale, timeZone = floorTimeZone() }: FloorPlace): string {
  return new Intl.DateTimeFormat(floorIntlOf(locale), { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(toDate(value))
}

/** `30/11 14:05` — the day and the time of a line (P/core.js fmtT). */
export function floorDayTime(value: Date | string | number, place: FloorPlace): string {
  const { locale, timeZone = floorTimeZone() } = place
  return `${new Intl.DateTimeFormat(floorIntlOf(locale), { timeZone, day: '2-digit', month: '2-digit' }).format(toDate(value))} ${floorTime(value, { locale, timeZone })}`
}

/** `30/11/2026, 14:05` (as lib/i18n/format.ts formatDateTime). */
export function floorDateTime(value: Date | string | number, place: FloorPlace): string {
  return `${floorDate(value, place)}, ${floorTime(value, place)}`
}
