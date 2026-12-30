/** The switches "take the tax out of what ads may cost" as a page draws them: rows and words, no reading and no press. Pure (`taxSwitch.vitest.test.ts`). */
import { adsMarketName } from '@nexus/shared/ads-places'
import { taxSaysNow, taxStands, type AdsTaxLine, type AdsTaxLook, type AdsTaxLoss, type AdsTaxMarketLook, type AdsTaxMover, type AdsTaxPressed, type AdsTaxShop, type AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import { count, percent, whenCap } from '../campaigns/_manager/format'

export const shopName = (s: AdsTaxShop) => (s === 'EBAY' ? 'eBay' : 'Amazon')
/** "On since 26 Dec, 10:12, by Ann" · "Off: it changes nothing now. Ann switched it off: …" · "… Nobody has switched it on yet". */
export function sinceWords(s: AdsTaxSwitch): string {
  if (s.on) return `On since ${whenCap(s.since!)}${s.by ? `, by ${s.by}` : ''}.`
  return `Off: it changes nothing now. ${s.last ? `${s.last.by} switched it off: ${whenCap(s.last.at)}.` : 'Nobody has switched it on yet.'}`
}
/** The line after a press. On, but no market is ready: it must not say that Nexus counts without the tax now, nor that nothing changes while the profit does. */
export const doneTitle = (s: Pick<AdsTaxSwitch, 'shop' | 'on' | 'markets'>): string => `${shopName(s.shop)}: ${!s.on ? 'counts with the tax again' : s.markets.some((m) => m.state === 'works') ? 'counts without the tax now' : `switched on, but ${taxStands(s)}`}`
/** Under that line: only what the row beside the switch does not say already. */
export const doneSays = (p: Pick<AdsTaxPressed, 'says' | 'switch'>): string[] => taxSaysNow(p.says, p.switch.markets).filter((w) => !p.switch.says.includes(w))
/** What holds in a market once the switch is on. */
export function marketHolds(m: AdsTaxMarketLook, to: 'on' | 'off'): string {
  if (m.already) return 'Counts without the tax already'
  if (m.state === 'waits') return 'Keeps the number of today already: it was not ready when this was switched on'
  if (m.state === 'not_proven') return 'Keeps the number of today: not proven yet that Amazon counts ad sales there without the tax'
  if (m.state === 'no_rate') return 'Keeps the number of today: the tax rate is not known'
  return `${percent(m.taxPct, m.taxPct !== null && m.taxPct % 1 ? 1 : 0)} tax ${to === 'on' ? 'goes out of the number' : 'comes back into the number'}`
}
export const marketRows = (l: AdsTaxLook) => l.markets.map((m) => ({ id: m.market, market: adsMarketName(m.market), down: m.down, up: m.up, same: m.same, holds: marketHolds(m, l.to) }))
const KIND: Readonly<Record<AdsTaxMover['kind'], string>> = { rule: 'Rule', plan: 'Plan', brain: 'Bids for', rate_search: 'Search for the best rate' }
export function moverRow(m: AdsTaxMover): { name: string; under: string; how: string; tone: 'info' | 'neutral' | 'warning' } {
  return {
    name: m.name, under: `${m.kind === 'brain' ? `${KIND.brain} ${m.campaigns} ${m.campaigns === 1 ? 'campaign' : 'campaigns'}` : KIND[m.kind]}${m.lifts ? '. It can raise a rate up to the limit in one step' : ''}`,
    how: m.mode === 'stopped' ? 'Stands still now' : m.mode === 'ask' ? 'Asks you first' : 'Alone', tone: m.mode === 'auto' ? (m.lifts ? 'warning' : 'info') : 'neutral',
  }
}
/** One of the ten: its number now and after the press; null for a person who may not see it. */
export function lineRow(x: Pick<AdsTaxLine, 'limitTax'>, to: 'on' | 'off'): { now: string; next: string } | null {
  const { withTax, withoutTax } = x.limitTax ?? {}
  if (withTax === undefined || withoutTax === undefined) return null
  return to === 'on' ? { now: percent(withTax, 0), next: percent(withoutTax, 0) } : { now: percent(withoutTax, 0), next: percent(withTax, 0) }
}
/** The title over the ten: they move, or they would once their market is proven. */
export const mostTitle = (l: AdsTaxLook): string => {
  const n = l.to === 'off' ? l.counts.up : l.counts.down, what = l.shop === 'EBAY' ? 'listings' : 'products'
  if (!n) return 'These would change most, once their market is proven'
  return n > l.most.length ? `The ${l.most.length} ${what} that change most, of ${count(n)}` : `The ${what} that change`
}
/** The ad groups that a loss pulls down: they move, or they would once their market is proven. */
export function lossTitle(l: Pick<AdsTaxLook, 'to' | 'counts'>, x: NonNullable<AdsTaxLook['losses']>): string {
  const n = x.count, one = n === 1, moves = l.to === 'off' || l.counts.down > 0, way = l.to === 'off' ? 'up' : 'down'
  return `${one ? 'One ad group' : `${count(n)} ad groups`} ${moves ? (one ? 'goes' : 'go') : 'would go'} ${way} because of a loss${moves ? '' : `, once ${one ? 'its' : 'their'} market is proven`}${n > x.lines.length ? `. The ${x.lines.length} that move most` : ''}`
}
export const lossNote = (to: 'on' | 'off'): string => `Products in one ad group share one number. ${to === 'on' ? 'When one of them loses money, today that loss does not count. After this it does, so ads may cost less there.' : 'When one of them loses money, that loss does not count any more after this, so ads may cost more there.'}`
export const groupName = (x: Pick<AdsTaxLoss, 'campaign' | 'group'>): string => (x.campaign === x.group ? x.group : `${x.campaign} · ${x.group}`)
/** "Lamp a (L-a) and Lamp b (L-b) lose money". */
export function losesNames(x: Pick<AdsTaxLoss, 'products' | 'more'>): string {
  const list = [...x.products.map((p) => (p.code && p.code !== p.name ? `${p.name} (${p.code})` : p.name)), ...(x.more ? [`${x.more} more`] : [])]
  return `${list.length < 2 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`} ${x.products.length + x.more > 1 ? 'lose' : 'loses'} money`
}
/** So many of them stand in the window at first. */
export const FIRST_LINES = 25
export const loweredTitle = (l: NonNullable<AdsTaxLook['lowered']>): string => (l.count === 1 ? 'One rate that a rule lowered while this was on' : `${count(l.count)} rates that rules lowered while this was on`)
