/** The Calendar in words and in places on a grid. Pure (`model.vitest.test.ts`). Days are ISO days and are counted in UTC, so that no clock change moves one. */
import type { AdsCalClash, AdsCalDate, AdsCalKind, AdsCalReady } from '@nexus/shared/ads-calendar'
import { listOf, plural } from '../../_today/values'
import { marketName } from '../../_where/whereModel'
import { count, dayWords } from '../../campaigns/_manager/format'

export const ADS = '/marketing/ads', DAY = 86_400_000
export const at = (day: string): number => Date.parse(`${day}T00:00:00Z`), iso = (t: number): string => new Date(t).toISOString().slice(0, 10), plus = (day: string, n: number): string => iso(at(day) + n * DAY), monday = (day: string): string => plus(day, -((new Date(at(day)).getUTCDay() + 6) % 7))
export const KIND: Readonly<Record<AdsCalKind, { many: string; one: string }>> = { sale: { many: 'Sales', one: 'Sale' }, season: { many: 'Seasons', one: 'Season' }, goods: { many: 'Goods', one: 'Goods' }, plan: { many: 'Plans', one: 'Plan' }, trouble: { many: 'Nothing to sell', one: 'Nothing to sell' } }
export const spanWords = (d: Pick<AdsCalDate, 'from' | 'to'>): string => (d.from === d.to ? dayWords(d.from) : `${dayWords(d.from)} to ${dayWords(d.to)}`)
export const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const longDay = (day: string): string => `${Number(day.slice(8))} ${LONG[Number(day.slice(5, 7)) - 1]}`

/** What a date says under its name. */
export function saysOf(d: AdsCalDate): string {
  const where = d.markets?.length ? listOf(d.markets.map((m) => marketName(m))) : null
  if (d.kind === 'goods') return `${count(d.n)} ${d.n === 1 ? 'piece lands' : 'pieces land'}`
  if (d.kind === 'trouble') return d.note ? `Sold out until new goods land on ${dayWords(d.note)}` : 'No delivery is planned'
  if (d.id.startsWith('budget:')) return `Budget plan, ${plural(d.n ?? 0, 'campaign')}${d.up ? ', more money' : ''}${d.off ? '. It is off' : ''}`
  if (d.id.startsWith('special:')) return `Special days of an hourly plan, ${plural(d.n ?? 0, 'campaign')}${d.off ? '. They are off' : ''}`
  if (d.note === 'law') return `${where}. The law fixes these days`
  return [where ?? 'All markets', d.off ? 'switched off' : null, d.lift !== null && d.lift > 1 ? `Commerce orders for ${d.lift}× the normal week` : null].filter(Boolean).join('. ')
}
/** The page a date belongs to; null: it opens its own window. */
export function hrefOf(d: AdsCalDate): string | null {
  const id = d.id.slice(d.id.indexOf(':') + 1), p = d.products[0]
  if (d.id.startsWith('budget:')) return `${ADS}/rules-automation/budget?view=schedules&open=${encodeURIComponent(id)}`
  if (d.id.startsWith('special:')) return d.note ? `${ADS}/rules-automation/dayparting?open=${encodeURIComponent(d.note)}&tab=special` : null
  return (d.kind === 'goods' || d.kind === 'trouble') && p ? `${ADS}/products/${encodeURIComponent(p.id)}?tab=stock` : null
}

export interface Placed { d: AdsCalDate; from: number; to: number; lane: number; cut: boolean; more: boolean }
/** The dates of one week (its Monday), each on a lane of its own where two meet. What lasts longer than eight weeks is a season, and stands in the year only. */
export function weekOf(dates: readonly AdsCalDate[], start: string): { placed: Placed[]; lanes: number } {
  const end = plus(start, 6), here = dates.filter((d) => d.from <= end && d.to >= start && at(d.to) - at(d.from) < 56 * DAY).sort((a, b) => Number(a.from === a.to) - Number(b.from === b.to) || a.from.localeCompare(b.from) || a.id.localeCompare(b.id)), lanes: boolean[][] = []
  const placed = here.map((d): Placed => {
    const from = Math.max(0, Math.round((at(d.from) - at(start)) / DAY)), to = Math.min(6, Math.round((at(d.to) - at(start)) / DAY)); let lane = lanes.findIndex((l) => !l.slice(from, to + 1).some(Boolean)); if (lane < 0) { lane = lanes.length; lanes.push([]) }
    for (let i = from; i <= to; i++) lanes[lane]![i] = true; return { d, from, to, lane, cut: d.from < start, more: d.to > end }
  })
  return { placed, lanes: lanes.length }
}
/** The list: week by week from today on, a date once, in the week it begins (or this one, when it runs). */
export function agendaOf(dates: readonly AdsCalDate[], from: string, days: number): Array<{ week: string; dates: AdsCalDate[] }> {
  const until = plus(from, days), by = new Map<string, AdsCalDate[]>()
  for (const d of [...dates].filter((x) => x.to >= from && x.from <= until).sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name))) { const w = monday(d.from < from ? from : d.from); by.set(w, [...(by.get(w) ?? []), d]) }
  return [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([week, list]) => ({ week, dates: list }))
}
export const weekName = (week: string, today: string): string => (week === monday(today) ? 'This week' : week === plus(monday(today), 7) ? 'Next week' : `Week of ${longDay(week)}`)
/** Where a day stands in the year, in percent. */
export const placeIn = (day: string, from: string, to: string): number => Math.min(100, Math.max(0, ((at(day) - at(from)) / (at(to) - at(from))) * 100))

export const clashWords = (c: AdsCalClash): string => `${c.product.name} has nothing to sell from ${dayWords(c.gap.from)}${c.free ? ` until new goods land on ${dayWords(c.free)}` : ', and no delivery is planned'}. But “${c.name}” gives its ads more money on these days.`
type Check = AdsCalReady['checks'][number]
/** Each check: its name, what stands now, and where a person makes it. */
export function checkWords(c: Check, d: Pick<AdsCalDate, 'from' | 'to'>): { name: string; says: string; fix: { label: string; href: string } | null } {
  const part = (what: string) => (c.of === null ? 'Not known' : c.ok ? `All ${what}` : `${c.n} of ${c.of} ${what}`), days = `from=${d.from}&to=${d.to}`
  switch (c.id) {
    case 'stock': return { name: 'Stock', says: part('products have pieces on these days'), fix: { label: 'Look', href: `${ADS}/products?view=stock` } }
    case 'budget': return { name: 'More budget', says: c.n ? (c.ok ? plural(c.n, 'plan') : 'A plan runs, but it gives no more money') : 'No plan yet', fix: { label: 'Make a budget plan…', href: `${ADS}/rules-automation/budget/new-schedule?${days}` } }
    case 'hours': return { name: 'Special hours', says: c.n ? plural(c.n, 'hourly plan') : 'No hourly plan has special days', fix: { label: 'Open the hourly plans', href: `${ADS}/rules-automation/dayparting` } }
    case 'price': return { name: 'A lower price', says: c.ok ? 'It is written down in Commerce' : 'Not in Commerce. Ads work without it too', fix: { label: 'Open Commerce', href: '/fulfillment/replenishment' } }
    case 'cost': return { name: 'Costs', says: part('products have all their costs'), fix: { label: 'Fill in', href: `${ADS}/products?win=cost` } }
    case 'clash': return { name: 'No clash', says: c.ok ? 'No plan gives money to a product that is gone' : c.n === null ? 'Not known' : plural(c.n, 'clash', 'clashes'), fix: null }
  }
}
export const inDays = (d: Pick<AdsCalDate, 'from' | 'to'>, today: string): string => (d.from <= today && d.to >= today ? 'now' : `in ${plural(Math.round((at(d.from) - at(today)) / DAY), 'day')}`)

type Has = (channel: string, market?: string | null) => boolean
/** Is this date one of the chosen places? A date without a market belongs to all of them. A plan by date sets budgets and bids of Amazon only: eBay has none. */
export const isNear = (d: Pick<AdsCalDate, 'kind' | 'markets'>, has: Has): boolean => {
  const shops = d.kind === 'plan' ? ['AMAZON'] : ['AMAZON', 'EBAY']
  return d.markets ? d.markets.some((m) => shops.some((s) => has(s, m))) : d.kind !== 'plan' || has('AMAZON')
}
/** The sale days of the chosen places, each with the checks that mean something there: extra budget and hours are plans of Amazon. */
export function readyFor(ready: readonly AdsCalReady[], near: ReadonlyArray<Pick<AdsCalDate, 'id'>>, amazon: boolean): AdsCalReady[] {
  return ready.filter((r) => near.some((d) => d.id === r.id)).map((r) => (amazon ? r : { ...r, checks: r.checks.filter((c) => c.id !== 'budget' && c.id !== 'hours') }))
}
