import { INTL_LOCALE, type Locale } from './locales'
import { formatTime } from './format'
import { pageTimeZone } from './clock'

/** "1 Dec 2026, 18:20" — a day with its year and its time, as the message card and the picture's window say it (Session 3 PR 2; pictures 01, 20). */
export function whenWords(at: string, locale: Locale, timeZone: string = pageTimeZone()): string {
  const day = new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(at))
  return `${day}, ${formatTime(at, { locale, timeZone })}`
}
