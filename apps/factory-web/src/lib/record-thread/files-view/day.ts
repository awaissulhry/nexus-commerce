import type { Locale } from '../../i18n/locales'
import { dayOf, shortDateOf, timeOf } from '../parts/time'

/**
 * fx5w (walk W-11): a day as the app writes it — "29 Oct" (another year adds it: "31 Dec 2036") — in the company's time zone, for the
 * order's Files tab, its windows and its asks (never "29/10/2026"). `now` for a test.
 */
export function dayWords(at: string, locale: Locale, now: Date = new Date()): string {
  return shortDateOf(at, locale, dayOf(now))
}

/**
 * owr-s2-30 (look round 5 M-59; prototype core.js:343 `fmtT` "24/11 10:00", files.js:64-65 the Versions window's head and `fmtT(v.t).slice(0,
 * 5)` "24/11"): the Versions window's day as the design writes it — dd/mm, in the company's time zone (another year adds it: "31/12/2036");
 * `withTime` adds the time of day ("24/11 10:00"). The same in every language. `now` for a test.
 */
export function ddmmOf(at: string, locale: Locale, now: Date = new Date(), withTime = false): string {
  const [year, month, date] = dayOf(at).split('-')
  const day = `${date}/${month}${year === dayOf(now).slice(0, 4) ? '' : `/${year}`}`
  return withTime ? `${day} ${timeOf(at, locale)}` : day
}
