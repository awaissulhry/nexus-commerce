import { pageYear } from '../i18n/clock'

/**
 * What somebody types into a date field, read as a day: "31/12/2026", "31.12.26", "3 1 2026", "31122026", and a day copied from elsewhere ("2026-12-31"). Day first,
 * then month, as every page of the Factory shows it; the stored day is always `yyyy-mm-dd`.
 */
export type TypedDay =
  | { readonly kind: 'empty' }
  /** `whole`: the year has its four figures, nothing more can come. */
  | { readonly kind: 'day'; readonly iso: string; readonly whole: boolean }
  /** Not finished, or no day of any calendar ("31/02/2026"). */
  | { readonly kind: 'part' | 'wrong' }
  /** A year nobody means: "31123026" is a slip of a finger, and the calendar never got there. */
  | { readonly kind: 'year'; readonly year: string }
  /** "64" is 1964 for a day of birth and 2064 for nobody: all four figures are asked. */
  | { readonly kind: 'short' }

const YEARS = [1900, 2099] as const
/** A year of two figures counts up to so many years from now: longer than any paper of a factory is valid. */
const AHEAD = 20

const two = (value: number): string => String(value).padStart(2, '0')

function dayOf(year: number, month: number, day: number): string | null {
  const at = new Date(Date.UTC(year, month - 1, day))
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? `${year}-${two(month)}-${two(day)}` : null
}

export function readDay(text: string, thisYear: number = pageYear()): TypedDay {
  const words = text.trim()
  if (words === '') return { kind: 'empty' }
  const stored = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(words)
  const typed = /^(\d{1,2})[/.\-\s]+(\d{1,2})[/.\-\s]+(\d{4}|\d{2})$/.exec(words) ?? /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(words)
  const [year, month, day] = stored ? [stored[1]!, stored[2]!, stored[3]!] : typed ? [typed[3]!, typed[2]!, typed[1]!] : []
  if (year === undefined) return { kind: /^[\d/.\-\s]*$/.test(words) && words.replace(/\D/g, '').length < 8 ? 'part' : 'wrong' }
  const full = year.length === 2 ? 2000 + Number(year) : Number(year)
  if (full < YEARS[0] || full > YEARS[1]) return { kind: 'year', year }
  if (year.length === 2 && full > thisYear + AHEAD) return { kind: 'short' }
  const iso = dayOf(full, Number(month), Number(day))
  return iso === null ? { kind: 'wrong' } : { kind: 'day', iso, whole: year.length === 4 }
}

/** The slashes come by themselves while somebody types on ("311" is "31/1"); who takes figures away is left alone. */
export function withSlashes(text: string, before: string): string {
  if (text.length <= before.length || /^\d{4}-/.test(text)) return text
  const even = text.replace(/[.\-\s]/g, '/').replace(/\/{2,}/g, '/').replace(/^\//, '')
  if (/^\d{5,8}$/.test(even)) return `${even.slice(0, 2)}/${even.slice(2, 4)}/${even.slice(4)}`
  return even.replace(/^(\d{2})(\d{1,2})$/, '$1/$2').replace(/^(\d{1,2}\/\d{2})(\d{1,4})$/, '$1/$2')
}

/** A stored day as the pages show it. */
export const shownDay = (iso: string): string => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')

/** The day with its month as a word, as the reader's language writes it: "5 gennaio 2027". */
export const saidDay = (iso: string, locale: string): string => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`))

export type DayProblem = { readonly key: 'wrong'; readonly text: string } | { readonly key: 'year'; readonly year: string } | { readonly key: 'early'; readonly day: string } | { readonly key: 'late'; readonly day: string } | { readonly key: 'needed' } | { readonly key: 'short' }

/** Why a finished text does not count; null: it does. `last`: the field is left, so nothing more comes. */
export function problemOf(text: string, { min, max, clearable }: { readonly min?: string | undefined; readonly max?: string | undefined; readonly clearable: boolean }): DayProblem | null {
  const read = readDay(text)
  if (read.kind === 'empty') return clearable ? null : { key: 'needed' }
  if (read.kind === 'year') return { key: 'year', year: read.year }
  if (read.kind === 'short') return { key: 'short' }
  if (read.kind !== 'day') return { key: 'wrong', text: text.trim() }
  if (min && read.iso < min) return { key: 'early', day: shownDay(min) }
  if (max && read.iso > max) return { key: 'late', day: shownDay(max) }
  return null
}
