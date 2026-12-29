/** Calendar — days, weeks and the lines of a board. Pure: `days.vitest.test.ts`. */
import type { Entry, Kind } from './answers'

const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
export const addDays = (d: string, n: number) => new Date(ms(d) + n * 86_400_000).toISOString().slice(0, 10)
export const between = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86_400_000)
export const lastDay = (e: Pick<Entry, 'from' | 'until'>) => e.until ?? e.from
export const onDay = (e: Pick<Entry, 'from' | 'until'>, d: string) => e.from <= d && d <= lastDay(e)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const weekday = (d: string) => DAYS[new Date(ms(d)).getUTCDay()]
export const weekend = (d: string) => [0, 6].includes(new Date(ms(d)).getUTCDay())
export const dayNo = (d: string) => Number(d.slice(8))
export const monthName = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1]
export const shortDay = (d: string) => `${dayNo(d)} ${monthName(d).slice(0, 3)}`
export const dayWords = (d: string) => `${weekday(d)} ${shortDay(d)}`
export const isDay = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(ms(d))
/** The first day of the month `n` months on. */
export const monthOn = (d: string, n: number) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10)
/** Monday of the week of `d`. */
export const monday = (d: string) => addDays(d, -((new Date(ms(d)).getUTCDay() + 6) % 7))
/** The Mondays of the weeks that show the month of `d`. */
export function weeksOf(d: string): string[] {
  const first = `${d.slice(0, 7)}-01`, out: string[] = []
  for (let m = monday(first); m.slice(0, 7) <= d.slice(0, 7); m = addDays(m, 7)) out.push(m)
  return out
}

export interface Placed { entry: Entry; lane: number; start: number; span: number; before: boolean; after: boolean }
/** Puts the entries of `days` days from `first` into lines: long ones on top, so a bar keeps its line. */
export function place(entries: readonly Entry[], first: string, days: number): Placed[] {
  const last = addDays(first, days - 1)
  const here = entries.filter((e) => e.from <= last && lastDay(e) >= first)
    .sort((a, b) => Number(!!b.until) - Number(!!a.until) || (a.from < first ? first : a.from).localeCompare(b.from < first ? first : b.from) || a.from.localeCompare(b.from) || Number(!!b.tone) - Number(!!a.tone))
  const lanes: boolean[][] = []
  return here.map((e) => {
    const start = Math.max(0, between(first, e.from)), end = Math.min(days - 1, between(first, lastDay(e)))
    let lane = 0
    for (; ; lane++) { const row = (lanes[lane] ??= Array<boolean>(days).fill(false)); if (!row.slice(start, end + 1).some(Boolean)) break }
    for (let i = start; i <= end; i++) lanes[lane][i] = true
    return { entry: e, lane, start, span: end - start + 1, before: e.from < first, after: lastDay(e) > last }
  })
}
/** What a week shows in `lanes` lines, and how many of each day do not fit: that line says "+2 more". */
export function fit(placed: readonly Placed[], lanes: number, days = 7): { shown: Placed[]; hidden: number[] } {
  const covers = (p: Placed, i: number) => p.start <= i && i < p.start + p.span
  const over = Array.from({ length: days }, (_, i) => placed.filter((p) => covers(p, i) && p.lane >= lanes).length)
  const shown = placed.filter((p) => p.lane < lanes && !(p.lane === lanes - 1 && over.slice(p.start, p.start + p.span).some((n) => n > 0)))
  return { shown, hidden: Array.from({ length: days }, (_, i) => placed.filter((p) => covers(p, i) && !shown.includes(p)).length) }
}

export interface Put { entry: Entry; lane: number; start: number; span: number; before: boolean; after: boolean; late: boolean }
/** 14 days: short dates take the room of their words, so the words are not cut; a long one takes its days; what is late stands on today. */
export function rowsOf(entries: readonly Entry[], kind: Kind, first: string, today: string, wide: number, n = 14): Put[] {
  const last = addDays(first, n - 1), lanes: number[] = []
  return entries.filter((e) => e.kind === kind && ((e.from <= last && lastDay(e) >= first) || (e.tone === 'late' && e.from < first && first === today))).sort((a, b) => a.from.localeCompare(b.from)).map((e) => {
    const late = e.tone === 'late' && e.from < first
    const start = Math.max(0, between(first, e.from)), end = late ? 0 : Math.min(n - 1, between(first, lastDay(e)))
    const words = Math.ceil((e.text.length * 6.3 + 34) / Math.max(40, wide)), span = Math.min(n - start, Math.max(end - start + 1, e.until ? 0 : words))
    let lane = lanes.findIndex((until) => until <= start)
    if (lane < 0) { lane = lanes.length; lanes.push(0) }
    lanes[lane] = start + span
    return { entry: e, lane, start, span, before: e.from < first && !late, after: lastDay(e) > last, late }
  })
}

/** "day 3 of 27" · "last day" · "in 8 days" · "3 days ago". */
export function progress(e: Pick<Entry, 'from' | 'until'>, day: string, today: string): string {
  if (e.until) return lastDay(e) === day ? 'last day' : `day ${between(e.from, day) + 1} of ${between(e.from, e.until) + 1}`
  const n = between(today, e.from)
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 ? `in ${n} days` : `${-n} ${n === -1 ? 'day' : 'days'} ago`
}
export const spanWords = (e: Pick<Entry, 'from' | 'until'>) => (e.until ? `${shortDay(e.from)} – ${shortDay(e.until)}` : dayWords(e.from))
/** The list: a long date stands on its first day; one that runs already, or is late, stands on the first day of the list. */
export function byDay(entries: readonly Entry[], from: string, until: string): Array<{ day: string; entries: Entry[] }> {
  const rank = (e: Entry) => (e.tone === 'late' ? 0 : e.tone === 'now' ? 1 : e.from >= from ? 2 : 3)
  const by = new Map<string, Entry[]>()
  for (const e of entries) if ((e.from <= until && lastDay(e) >= from) || (e.tone === 'late' && e.from < from)) { const d = e.from < from ? from : e.from; by.set(d, [...(by.get(d) ?? []), e]) }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, entries: list.sort((a, b) => rank(a) - rank(b)) }))
}
/** Where a dragged entry goes: it keeps its length; the day under the pointer is the day that was held. */
export const movedTo = (e: Pick<Entry, 'from' | 'until'>, days: number) => ({ from: addDays(e.from, days), until: e.until ? addDays(e.until, days) : null })
