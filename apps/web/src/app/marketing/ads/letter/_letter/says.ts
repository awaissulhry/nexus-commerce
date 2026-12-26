/** The sentences of the Monday letter. Written by code from the numbers, so that no word says more than they do. Pure (`says.vitest.test.ts`). */
import type { AdsOverviewProfit } from '@nexus/shared/ads-overview'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import type { AdsProductFacts } from '@nexus/shared/ads-products'
import { listOf, plural } from '../../_today/values'
import { count, dayWords, money } from '../../campaigns/_manager/format'

export interface Move { id: string; name: string; sales: number; before: number; currency: string | null }
const DAY = 86_400_000
export const plusDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
/** Percent against the week before; null: nothing to compare with. */
export const pctOf = (now: number, before: number): number | null => (before > 0 ? ((now - before) / before) * 100 : null)

/** The profit of the week and of the week before, in the currency that has most of it. Null: a day is not known. */
export function profitOf(p: AdsOverviewProfit | null, monday: string): { currency: string; now: number; before: number | null; days: Array<{ date: string; cents: number }> } | null {
  if (!p || p.knownPct === null || p.knownPct < 80) return null
  const week = p.days.filter((d) => d.date >= monday && d.date <= plusDays(monday, 6)), first = p.days.filter((d) => d.date < monday && d.date >= plusDays(monday, -7)), sums = new Map<string, number>()
  for (const d of week) for (const s of d.sums) if (s.profitCents != null) sums.set(s.currency, (sums.get(s.currency) ?? 0) + s.profitCents)
  const currency = [...sums].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0]?.[0]; if (!currency) return null
  const all = (days: typeof week): number | null => { const v = days.flatMap((d) => d.sums.filter((s) => s.currency === currency).map((s) => s.profitCents)); return v.length === 7 && v.every((x) => x != null) ? (v as number[]).reduce((a, b) => a + b, 0) : null }
  const now = all(week); return now === null ? null : { currency, now, before: all(first), days: week.map((d) => ({ date: d.date, cents: d.sums.find((s) => s.currency === currency)?.profitCents ?? 0 })) }
}
/** The one line on top. */
export function headline(profit: ReturnType<typeof profitOf>, cost: string | null, blind = false): string {
  if (blind) return 'The money of this week is hidden from you.'
  if (profit) return profit.now < 0 ? `The week lost ${money(-profit.now, profit.currency, true)}.` : `${profit.before !== null && profit.now > profit.before * 1.05 ? 'A good week: ' : ''}${money(profit.now, profit.currency, true)} stayed with you.`
  return cost ? `The ads cost ${cost}.` : 'No ads ran in this week.'
}
export function lead(profit: ReturnType<typeof profitOf>, moves: { up: readonly Move[]; down: readonly Move[] } | null, facts: readonly AdsProductFacts[] | null, hidden = false): string {
  const out: string[] = []
  if (profit && profit.before !== null) { const d = profit.now - profit.before; out.push(Math.abs(d) < 100 ? 'That is the same as the week before.' : `That is ${money(Math.abs(d), profit.currency, true)} ${d > 0 ? 'more' : 'less'} than the week before.`) } else if (!profit && !hidden) out.push('Nexus cannot say what stayed with you: the cost or the fees of too many sales are not known.')
  const top = moves?.up[0]; if (top) out.push(`${top.name} brought most of what came on top.`)
  const gone = (facts ?? []).filter((f) => f.steps.some((s) => s.kind === 'sold_out')).length, sizes = (facts ?? []).filter((f) => f.steps.some((s) => s.kind === 'sizes')).length
  if (gone || sizes) out.push(`Now ${listOf([gone ? `${plural(gone, 'product')} ${gone === 1 ? 'is' : 'are'} sold out` : '', sizes ? `${plural(sizes, 'product')} ${sizes === 1 ? 'misses' : 'miss'} main sizes` : ''].filter(Boolean))}.`)
  return out.join(' ')
}
/** Ads cost by currency, the largest first: "€140 + £12". Null: none. */
export const costOf = (s: AdsPlacesSummary | null): string | null => { const c = (s?.total.numbers.cost ?? []).filter((x) => (x.spendCents ?? 0) > 0); return c.length ? c.map((x) => money(x.spendCents, x.currency, true)).join(' + ') : null }
/** The biggest moves both ways, each a plain sentence. */
export function changesOf(m: { up: readonly Move[]; down: readonly Move[] } | null, facts: readonly AdsProductFacts[] | null): Array<{ id: string; pct: number | null; title: string; says: string; down: boolean }> {
  const by = new Map((facts ?? []).map((f) => [f.id, f])), line = (x: Move, down: boolean) => {
    const s = by.get(x.id)?.steps ?? [], gone = s.find((k) => k.kind === 'sizes'), say = !down ? '' : s.some((k) => k.kind === 'sold_out') ? ' It is sold out now.' : gone ? ` ${gone.what}: main sizes are gone now.` : ''
    return { id: x.id, pct: pctOf(x.sales, x.before), down, title: `${x.name} sold ${down ? 'less' : 'more'}`, says: `${money(x.sales, x.currency, true)} from ads, ${money(x.before, x.currency, true)} the week before.${say}` }
  }
  return [...(m?.up ?? []).slice(0, 2).map((x) => line(x, false)), ...(m?.down ?? []).slice(0, 2).map((x) => line(x, true))]
}
/** What Nexus knows of the next two weeks: goods that land, and stock that ends before. */
export function comes(facts: readonly AdsProductFacts[] | null, names: ReadonlyMap<string, string>, today: string): Array<{ day: string; id: string; title: string; says: string }> {
  const until = plusDays(today, 14), out: ReturnType<typeof comes> = []
  for (const f of facts ?? []) {
    const name = names.get(f.id); if (!name || !f.stock) continue
    const n = f.stock.next, end = f.stock.units > 0 && f.stock.days !== null ? plusDays(today, f.stock.days) : null
    if (end && end <= until && (!n || n.day > end)) out.push({ day: end, id: f.id, title: `${name} ends`, says: n ? `The next ${count(n.units)} come on ${dayWords(n.day)}` : 'No delivery is planned' })
    if (n && n.day >= today && n.day <= until) out.push({ day: n.day, id: f.id, title: `${name}, ${plural(n.units, 'piece')}`, says: f.stock.units <= 0 ? 'It is sold out until then' : 'New goods land' })
  }
  return out.sort((a, b) => a.day.localeCompare(b.day)).slice(0, 5)
}
