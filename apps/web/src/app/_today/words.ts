/** The words and the choices of Today that are no drawing. Pure: tests run it in Node. */
import { TODAY_PARTS, type SalesDay, type TodayLayout, type TodayPart, type TodaySales } from '@nexus/shared/today'
import { addDays, dayWords, euros, MONTH_NAMES, ownMoney, pct, signed, weekday } from './days'

export interface SaleNumber { id: string; name: string; orders: string; value: string; short: string; /** null = nothing to compare with. */ delta: { words: string; short: string; up: boolean } | null }
/** Whole euros on the phone: "€2,318". */
const whole = (cents: number) => euros(cents).replace(/\.\d\d$/, '')
const deltaOf = (now: number, before: number, against: string, short: string): SaleNumber['delta'] => {
  if (!before) return null
  const change = ((now - before) / before) * 100
  const words = signed(change)
  return { words: words === 'same' ? `As ${against}` : `${words.replace('.0 %', ' %')} on ${against}`, short: words === 'same' ? `As ${short}` : Math.abs(change) >= 100 ? words.replace(/\.\d %/, ' %') : `${words.replace(/\.\d %/, ' %')} on ${short}`, up: change >= 0 }
}
const orders = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'order' : 'orders'}`
/** Today, yesterday, this month: each against the same time before, so half a day never stands against a whole one. */
export function saleNumbers(sales: TodaySales, clock: string): SaleNumber[] {
  const today = sales.days[sales.days.length - 1].day
  const [, month, day] = today.split('-').map(Number)
  const last = (month + 10) % 12
  const until = Math.min(day, new Date(Date.UTC(2023, last + 1, 0)).getUTCDate())
  const one = (id: string, name: string, at: { sales: number; orders: number }, before: number, against: string, short: string): SaleNumber => ({ id, name, orders: orders(at.orders), value: euros(at.sales), short: whole(at.sales), delta: deltaOf(at.sales, before, against, short) })
  return [
    one('today', 'Today', sales.today, sales.before.today, `last ${weekday(today)}, ${clock}`, weekday(today)),
    one('yesterday', 'Yesterday', sales.yesterday, sales.before.yesterday, `last ${weekday(addDays(today, -1))}`, weekday(addDays(today, -1))),
    one('month', MONTH_NAMES[month - 1], sales.month, sales.before.month, `${until > 1 ? '1–' : ''}${until} ${MONTH_NAMES[last].slice(0, 3)}`, MONTH_NAMES[last].slice(0, 3)),
  ]
}
export const profitWords = (sales: TodaySales) => {
  const month = MONTH_NAMES[Number(sales.days[sales.days.length - 1].day.slice(5, 7)) - 1]
  return { name: `Profit ${month}`, note: sales.profit?.margin == null ? null : `${pct(sales.profit.margin)} of sales`, value: sales.profit ? euros(sales.profit.month) : null }
}
export const bestDay = (days: readonly SalesDay[]): string | null => {
  const best = days.reduce((top, one) => (one.sales > top.sales ? one : top), days[0])
  return best && best.sales > 0 ? `Best day: ${weekday(best.day)} ${dayWords(best.day)}, ${euros(best.sales)}` : null
}

export interface CalendarEntry { id: string; kind: string; from: string; until: string | null; text: string; title: string; detail: string; owner: { label: string; href: string } | null; tone: 'now' | 'late' | null }
export interface CalendarAnswer { today: string; entries: CalendarEntry[]; needs: Array<{ id: string; when: string; what: string; button: { label: string; href?: string }; tone: 'danger' | 'warning' }>; failed: string[] }
export interface DayLine { id: string; when: string; words: string; sub: string; href: string | null; late: boolean }
export const DAYS_SHOWN = 6
const KIND_WORDS: Record<string, string> = { reminder: 'Your reminder', note: 'Your note', event: 'An event' }
/** Late deliveries as one line and each reminder that nobody did, then what BEGINS in the next seven days, the nearest first; what runs already is no news. */
export function nextDays(answer: CalendarAnswer): { lines: DayLine[]; more: number } {
  const end = addDays(answer.today, 6)
  // The Calendar has the late deliveries as one need and each late reminder as its own; both are red there.
  const late = answer.needs.filter((need) => need.id === 'late' || (need.id.startsWith('reminder-') && need.tone === 'danger'))
  const mine = answer.entries.filter((one) => one.from >= answer.today && one.from <= end && one.tone !== 'late')
  // Three "Order now" of one day are one line with the first of them: the others stand in the Calendar.
  const same = (one: CalendarEntry) => mine.filter((other) => other.from === one.from && other.kind === one.kind)
  const coming = mine.filter((one) => same(one)[0] === one).map((one): DayLine => ({ id: one.id, when: one.from === answer.today ? 'Today' : `${weekday(one.from)} ${dayWords(one.from)}`, words: same(one).length > 1 ? `${one.title}, and ${same(one).length - 1} more` : one.title, sub: one.detail || (one.text === one.title ? KIND_WORDS[one.kind] ?? '' : one.text), href: one.owner?.href ?? '/marketing/calendar', late: false }))
  const lines: DayLine[] = [...late.map((need): DayLine => ({ id: need.id, when: 'Late', words: need.when, sub: need.what, href: need.button.href ?? '/marketing/calendar', late: true })), ...coming]
  return { lines: lines.slice(0, DAYS_SHOWN), more: Math.max(0, lines.length - DAYS_SHOWN) }
}

export interface HistoryRow { id: string; kind: string; at: string; title: string; detail: string; href: string | null; changes: Array<{ label: string; from: string | null; to: string | null; currency?: string | null }>; who: { kind: string; name: string }; undo: { done?: boolean } }
export const changeWords = (row: HistoryRow): string => {
  const [first, ...rest] = row.changes
  if (!first) return row.detail
  const value = (text: string | null) => (text === null ? 'empty' : first.currency && Number.isFinite(Number(text)) ? ownMoney(Math.round(Number(text) * 100), first.currency) : text)
  const step = first.from || first.to ? `${first.label}: ${value(first.from)} → ${value(first.to)}` : first.label
  return `${step}${rest.length ? ` and ${rest.length} more` : ''}`
}

export interface HappenedLine { id: string; at: string; title: string; words: string; who: string; href: string | null }
/** A price changed on 36 sizes is one thing that happened: the same step by the same person within a quarter of an hour is one line. */
export function happenedLines(rows: readonly HistoryRow[], most = 8): HappenedLine[] {
  const groups: HistoryRow[][] = []
  for (const row of rows) {
    const last = groups[groups.length - 1], same = last?.[last.length - 1]
    if (same && same.kind === row.kind && same.who.name === row.who.name && same.changes[0]?.label === row.changes[0]?.label && Date.parse(same.at) - Date.parse(row.at) < 15 * 60_000) last.push(row)
    else groups.push([row])
  }
  return groups.slice(0, most).map(([first, ...rest]) => {
    const others = new Set(rest.map((row) => row.title).filter((title) => title !== first.title)).size
    return { id: first.id, at: first.at, title: others ? `${first.title} and ${others} more` : first.title, words: rest.length ? `${first.changes[0]?.label ?? 'Changed'}, ${rest.length + 1} times` : changeWords(first), who: first.who.name, href: others ? '/settings/history' : first.href }
  })
}

/** The parts of the page as the person set them; the list of work can move, but never goes away by a slip: "Customise" brings all back. */
export const shownParts = (layout: TodayLayout | null): TodayPart[] => {
  const order = layout ? [...layout.order, ...TODAY_PARTS.filter((part) => !layout.order.includes(part))] : [...TODAY_PARTS]
  return order.filter((part) => !layout?.hidden.includes(part))
}
