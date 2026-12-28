/**
 * Ideas for keywords, from what the business has: the searches its products were sold by, then pairs and threes of words out of
 * their titles. Nobody else's numbers are in it, and an idea says where it comes from. Pure.
 */
import { money } from '../../campaigns/_manager/format'

export interface Idea { text: string; from: string; /** The bid Nexus would start with; null: it knows none. */ bidCents: number | null }
/** One keyword of `GET /ai-goals/suggest`. `of`: its numbers are of these products, or of the whole account. */
export interface WireIdea { text: string; orders: number; clicks: number; salesCents?: number; suggestedBidCents?: number | null }

const SMALL = new Set('da di per con del della il la le lo un una uno e in su the for with and set pz und mit für der die das de des les et pour avec y para'.split(' '))
/** Words of the brand say nothing new: they are left out of the ideas from a title. */
export function fromTitles(titles: readonly string[], brands: readonly string[] = [], most = 24): string[] {
  const skip = new Set(brands.flatMap((b) => b.toLowerCase().split(/\s+/)).filter(Boolean)), out = new Set<string>()
  for (const t of [...new Set(titles)].slice(0, 10)) {
    const w = t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((x) => x.length > 2 && !SMALL.has(x) && !skip.has(x) && !/^\d+$/.test(x))
    for (const n of [2, 3]) for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '))
  }
  return [...out].slice(0, most)
}
/** The server tells a search once for each ad group it sold in. For a person it is one idea, with all of its numbers. */
export function oneEach<T extends WireIdea>(list: readonly T[]): T[] {
  const by = new Map<string, T>()
  for (const k of list) { const key = k.text.trim().toLowerCase(), had = by.get(key); by.set(key, had ? { ...had, orders: had.orders + k.orders, clicks: had.clicks + k.clicks, ...(had.salesCents == null && k.salesCents == null ? {} : { salesCents: (had.salesCents ?? 0) + (k.salesCents ?? 0) }), suggestedBidCents: had.suggestedBidCents ?? k.suggestedBidCents } : k) }
  return [...by.values()].sort((a, b) => b.orders - a.orders)
}
export function ideasOf(own: readonly WireIdea[], ofAccount: boolean, titles: readonly string[], currency: string): Idea[] {
  const sold = oneEach(own).map((k): Idea => ({ text: k.text, bidCents: k.suggestedBidCents ?? null, from: `${k.orders > 0 ? `Sold ${k.orders} ${k.orders === 1 ? 'time' : 'times'}` : `${k.clicks} clicks, no sale`}${ofAccount ? ' in your other ads' : ''}${k.salesCents ? `, ${money(k.salesCents, currency, true)}` : ''}` }))
  const have = new Set(sold.map((i) => i.text.toLowerCase()))
  return [...sold, ...fromTitles(titles).filter((t) => !have.has(t)).map((text): Idea => ({ text, bidCents: null, from: 'From your title' }))]
}
