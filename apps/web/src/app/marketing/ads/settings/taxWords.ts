/** The switches "take the tax out of what ads may cost" as a page draws them: rows and words, no reading and no press. Pure (`taxSwitch.vitest.test.ts`). */
import { adsMarketName } from '@nexus/shared/ads-places'
import type { AdsTaxLine, AdsTaxLook, AdsTaxMarketLook, AdsTaxMover, AdsTaxShop, AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import { percent, whenCap } from '../campaigns/_manager/format'

export const shopName = (s: AdsTaxShop) => (s === 'EBAY' ? 'eBay' : 'Amazon')
/** "On since 26 Dec, 10:12, by Ann" · "Off. Ann switched it off on …" · "Off. Nobody has switched it on yet". */
export function sinceWords(s: AdsTaxSwitch): string {
  if (s.on) return `On since ${whenCap(s.since!)}${s.by ? `, by ${s.by}` : ''}.`
  return s.last ? `Off. ${s.last.by} switched it off: ${whenCap(s.last.at)}.` : 'Off. Nobody has switched it on yet.'
}
/** What holds in a market once the switch is on. */
export function marketHolds(m: AdsTaxMarketLook, to: 'on' | 'off'): string {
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
export function lineRow(x: AdsTaxLine, to: 'on' | 'off'): { now: string; next: string } | null {
  const { withTax, withoutTax } = x.limitTax ?? {}
  if (withTax === undefined || withoutTax === undefined) return null
  return to === 'on' ? { now: percent(withTax, 0), next: percent(withoutTax, 0) } : { now: percent(withoutTax, 0), next: percent(withTax, 0) }
}
/** The title over the ten: they move, or they would once their market is proven. */
export const mostTitle = (l: AdsTaxLook): string => {
  const n = l.to === 'off' ? l.counts.up : l.counts.down, what = l.shop === 'EBAY' ? 'listings' : 'products'
  if (!n) return 'These would change most, once their market is proven'
  return n > l.most.length ? `The ${l.most.length} ${what} that change most, of ${n}` : `The ${what} that change`
}
export const loweredTitle = (l: NonNullable<AdsTaxLook['lowered']>): string => (l.count > l.lines.length ? `Rates that rules lowered since the switch is on, the first ${l.lines.length} of ${l.count}` : 'Rates that rules lowered since the switch is on')
