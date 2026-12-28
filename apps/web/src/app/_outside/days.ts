/** Days and times in the words of the reader. A day ("2027-01-08") is the 8th for everybody; an instant is told on the clock where the buyer lives. Pure. */
import type { Lang } from './languages'

const LOCALE: Record<Lang, string> = { en: 'en-GB', it: 'it-IT', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)

/** "venerdì 8 gennaio" */
export const dayWords = (day: string, lang: Lang): string => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(asDate(day))
/** "venerdì" */
export const weekdayWords = (day: string, lang: Lang): string => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', weekday: 'long' }).format(asDate(day))
/** The day an instant falls on, where the buyer lives. */
export const dayOf = (at: string | number | Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
/** "11:42" */
export const clockWords = (at: string, lang: Lang, timeZone: string): string => new Intl.DateTimeFormat(LOCALE[lang], { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))
/** "mar 5 gen 14:20"; German keeps its points: "Di., 5. Jan., 14:20". */
export function stampWords(at: string, lang: Lang, timeZone: string): string {
  if (lang === 'de') return new Intl.DateTimeFormat(LOCALE.de, { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))
  const parts = new Intl.DateTimeFormat(LOCALE[lang], { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(new Date(at))
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('weekday').replace(/\.$/, '')} ${part('day')} ${part('month')} ${clockWords(at, lang, timeZone)}`
}
export const daysBetween = (from: string, to: string): number => Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000)
