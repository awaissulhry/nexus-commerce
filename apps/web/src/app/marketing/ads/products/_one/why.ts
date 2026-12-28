/** "Why did it change?" in words. Pure (`why.vitest.test.ts`). */
import type { AdsCause, AdsProductWhy } from '@nexus/shared/ads-products'
import { dayWords, money, percent } from '../../campaigns/_manager/format'
import { plural } from '../../_today/values'
import { ADS, PRODUCTS } from '../_list/model'

export const NAME: Readonly<Record<AdsCause['kind'], string>> = { price: 'Price', stock: 'Stock', photo: 'Photos', bids: 'Bids and budgets', buybox: 'Buy box', visits: 'How often the ads were seen', season: 'The same weeks last year' }
const since = (c: AdsCause): string => (c.since ? ` since ${dayWords(c.since)}` : ''), way = (n: number): string => `${Math.abs(n)}% ${n < 0 ? 'less' : 'more'}`
/** One cause: its headline and what stands behind it. */
export function causeWords(c: AdsCause): { name: string; says: string } {
  if (c.role === 'blind') return { name: NAME[c.kind], says: c.kind === 'season' ? 'It did not sell in these weeks a year ago' : c.kind === 'buybox' ? 'Amazon sent no numbers for these days' : c.kind === 'visits' ? 'There are no numbers of the ads before' : 'Nexus could not read it' }
  const yes = c.role !== 'no'
  switch (c.kind) {
    case 'stock': return !yes ? { name: NAME.stock, says: 'The main sizes were there' } : c.what === 'back' ? { name: 'Sizes are back in stock', says: `In a normal year they make ${c.n} of 100 sales` } : { name: c.what ? `Gone: ${c.what}` : 'Sizes are gone', says: `In a normal year they make ${c.n} of 100 sales${c.since ? `. Gone${since(c)}` : ''}` }
    case 'bids': return c.what === 'low' ? { name: `${plural(c.n ?? 0, 'campaign')} ${c.n === 1 ? 'has' : 'have'} very low bids`, says: `Of ${plural(c.to ?? 0, 'campaign')} that ${c.to === 1 ? 'is' : 'are'} on${since(c)}` } : yes ? { name: (c.to ?? 0) > (c.from ?? 0) ? 'Bids and budgets went up' : 'Bids and budgets went down', says: `${c.to} up, ${c.from} down` } : { name: NAME.bids, says: c.n ? `${plural(c.n, 'change')}, up and down` : 'Nobody changed them' }
    case 'price': return c.to === null || c.from === null ? { name: NAME.price, says: c.since ? 'It changed, but one of the two prices is not known' : 'The same on all days' } : { name: `Price ${money(Math.round(c.from * 100), c.currency)} → ${money(Math.round(c.to * 100), c.currency)}`, says: yes ? `Changed on ${dayWords(c.since!)}` : 'It moved the other way, or only a little' }
    case 'buybox': return yes ? { name: (c.to ?? 0) < (c.from ?? 0) ? 'We lost the buy box' : 'We have the buy box again', says: `Ours ${c.from} of 100 times before, ${c.to} now` } : { name: NAME.buybox, says: `Ours ${c.to} of 100 times, as before` }
    case 'visits': return yes ? { name: `The ads were seen ${way(c.n ?? 0)}`, says: 'Fewer or more people came to the page' } : { name: NAME.visits, says: c.n ? `${way(c.n)}: too little to be it` : 'As often as before' }
    case 'season': return yes ? { name: `Last year the same weeks sold ${way(c.n ?? 0)}`, says: 'So a part of it can be the season' } : { name: NAME.season, says: c.n ? `${way(c.n)}, it does not explain this` : 'No change either' }
    case 'photo': return yes ? { name: 'New photos', says: `Changed on ${dayWords(c.since!)}. Nobody can say what a photo does in a few days` } : { name: 'Photos', says: 'Nobody changed them' }
  }
}
/** Where a person repairs the most likely one; null: there is nothing to press. */
export function repairOf(w: AdsProductWhy): { label: string; href: string } | null {
  const m = w.causes.find((c) => c.role === 'main'), id = encodeURIComponent(w.id)
  if (!m || (w.changePct ?? 0) > 0) return null
  return m.kind === 'bids' ? { label: m.what === 'low' ? 'Give the bids back' : 'Look at its bids', href: m.what === 'low' ? `${ADS}/health` : `${ADS}/campaigns?level=keywords&product=${id}` } : m.kind === 'stock' ? { label: 'Look at its stock', href: `${PRODUCTS}/${id}?tab=stock` } : m.kind === 'price' || m.kind === 'buybox' ? { label: 'Look at the price', href: `/products/${id}` } : m.kind === 'visits' ? { label: 'Look at its campaigns', href: `${ADS}/campaigns?level=campaigns&product=${id}` } : null
}
export const changeWords = (w: AdsProductWhy): string => (w.changePct === null ? 'Nothing sold before' : Math.round(w.changePct) === 0 ? 'No change' : `${w.changePct > 0 ? '+' : '−'}${percent(Math.abs(w.changePct), 0)}`)
