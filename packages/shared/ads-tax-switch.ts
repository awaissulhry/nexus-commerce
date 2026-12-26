/**
 * ads-tax-switch.ts — the two switches "take the sales tax out of what a sale leaves for ads", one for Amazon and one for eBay
 * (GET and POST /api/advertising/automation/tax-out). The API answers with these types and the web reads them; the words here are
 * the same on both sides.
 *
 *   off   every market counts with the number of today, the tax in it
 *   on    a market counts without the tax, where its tax rate is known and, on Amazon, where it is proven what Amazon's ads reports
 *         count as sales. Every other market keeps the number of today, and the switch says which ones and why.
 *
 * A money key with `?` is not there for a person who may not see that money.
 */
import { adsMarketName, type AdsTaxPair } from './ads-places.js'
import { channelLabel } from './channel-label.js'

export const ADS_TAX_SHOPS = ['AMAZON', 'EBAY'] as const
export type AdsTaxShop = (typeof ADS_TAX_SHOPS)[number]
/** `works`: with the switch on, the number without tax holds there. */
export type AdsTaxMarketState = 'works' | 'not_proven' | 'no_rate'
export interface AdsTaxMarket { market: string; state: AdsTaxMarketState; /** The sales tax there: 22 = 22 %; null: not known. */ taxPct: number | null }

export interface AdsTaxSwitch {
  shop: AdsTaxShop
  on: boolean
  /** Since when, and who switched it on; null while it is off. */
  since: string | null
  by: string | null
  /** The last press, on or off. null: nobody ever pressed it. */
  last: { on: boolean; at: string; by: string } | null
  markets: AdsTaxMarket[]
  says: string[]
}

/** Something that takes this number by itself. `ask`: it asks a person first. `stopped`: it stands still now. */
export interface AdsTaxMover { kind: 'rule' | 'plan' | 'brain' | 'rate_search'; id: string | null; name: string; mode: 'auto' | 'ask' | 'stopped'; /** The Brain: the campaigns it bids for. */ campaigns?: number }
export interface AdsTaxLine {
  id: string
  name: string
  /** The SKU, or eBay's item number. */
  code: string
  market: string
  /** What a sale leaves for ads, percent points: with the tax in it and without. */
  limitTax?: AdsTaxPair
  /** eBay: the highest rate it pays now, and the lowest one that the first look can set because of the tax. */
  ratePct?: number | null
  firstRatePct?: number | null
}
/** What changes at the first look, before a person presses. */
export interface AdsTaxLook {
  shop: AdsTaxShop
  to: 'on' | 'off'
  /** Goes back with the press: the switch turns on only for what the person saw. */
  seen: string
  markets: AdsTaxMarket[]
  movers: AdsTaxMover[]
  counts: {
    /** Products (eBay: listings) with an ad whose number becomes a lower one, and how many of them leave nothing for ads then. */
    lower: number
    toZero: number
    /** The same, in markets that keep the number of today. */
    waits: number
    /** eBay: ads whose rate is over the limit of today, and over the one without tax. */
    ratesOverToday?: number
    ratesOverThen?: number
  }
  /** The ten that change most. */
  most: AdsTaxLine[]
  /** eBay, `to: 'off'`: the rates that rules lowered since the switch is on. They stay down. */
  lowered?: { count: number; lines: Array<{ id: string; item: string; name: string; fromPct?: number; toPct?: number; at: string }> }
  says: string[]
}
export interface AdsTaxPressed {
  ok: true
  /** false: it stood like this already. */
  changed: boolean
  switch: AdsTaxSwitch
  says: string[]
}

const and = (list: readonly string[]): string => (list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)
const WHY: Readonly<Record<Exclude<AdsTaxMarketState, 'works'>, string>> = {
  not_proven: 'not proven yet that Amazon counts ad sales there without the tax',
  no_rate: 'the tax rate is not known',
}

/** What the switch says of itself: which markets keep the number of today, and why. */
export function taxSwitchSays(s: Pick<AdsTaxSwitch, 'shop' | 'on' | 'markets'>): string[] {
  const shop = channelLabel(s.shop), works = s.markets.filter((m) => m.state === 'works')
  const start = !s.on ? 'Switched on now, ' : works.length ? 'On, but ' : 'On, but nothing changes yet: '
  return (['not_proven', 'no_rate'] as const).flatMap((state) => {
    const kept = s.markets.filter((m) => m.state === state)
    if (!kept.length) return []
    const names = and(kept.map((m) => `${shop} ${adsMarketName(m.market)}`)), many = kept.length > 1
    return [`${start}${names} ${s.on ? (many ? 'keep' : 'keeps') : 'would keep'} the number of today: ${WHY[state]}.`]
  })
}

/** What "off again" does, in true words: the way down is not the way up. */
export function taxOffSays(shop: AdsTaxShop, /** null: how many could not be read. */ lowered: number | null = 0): string[] {
  if (shop === 'AMAZON') return ['Nexus counts with the tax in it again from its next look.', 'Bids do not jump back. They climb in steps, at most a quarter at a time, and only where the ads sell well enough.']
  return [
    'The limits are the ones of today again at once.',
    lowered ? `Rates do not climb back by themselves. ${lowered === 1 ? '1 rate' : `${lowered} rates`} went down since the switch is on, and ${lowered === 1 ? 'it stays' : 'they stay'} down until you take ${lowered === 1 ? 'it' : 'them'} back.` : lowered === null ? 'Rates do not climb back by themselves. What rules lowered stands in the change log.' : 'Rates do not climb back by themselves. No rule has lowered one since the switch is on.',
  ]
}
