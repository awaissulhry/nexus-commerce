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

const and = (list: readonly string[]): string => (list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)

export const ADS_TAX_SHOPS = ['AMAZON', 'EBAY'] as const
export type AdsTaxShop = (typeof ADS_TAX_SHOPS)[number]
/** `works`: with the switch on, the number without tax holds there. `waits`: the switch is on and the market got ready after the press, so it needs a press of its own. */
export type AdsTaxMarketState = 'works' | 'waits' | 'not_proven' | 'no_rate'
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
/** The answer for Ads settings. `rates`: a currency whose exchange rate is missing or old, and what counts meanwhile; not there while all is well. */
export interface AdsTaxSwitches { shops: AdsTaxSwitch[]; rates?: string[] }

/** Something that takes this number by itself. `ask`: it asks a person first. `stopped`: it stands still now. `lifts` (eBay, before "off"): it can raise a rate up to the limit in one look. */
export interface AdsTaxMover { kind: 'rule' | 'plan' | 'brain' | 'rate_search'; id: string | null; name: string; mode: 'auto' | 'ask' | 'stopped'; /** The Brain: the campaigns it bids for. */ campaigns?: number; lifts?: boolean }
export interface AdsTaxLine {
  id: string
  name: string
  /** The SKU, or eBay's item number. */
  code: string
  market: string
  /** What a sale leaves for ads, percent points: with the tax in it and without. "On" goes from the first to the second, "off" back. */
  limitTax?: AdsTaxPair
  /** eBay: the highest rate it pays now, and the lowest one that the first look can set because of the tax. */
  ratePct?: number | null
  firstRatePct?: number | null
}
/** An ad group whose products share one number, and one of them loses money: today that loss does not count, without the tax it does. */
export interface AdsTaxLoss {
  id: string
  campaign: string
  group: string
  market: string
  /** What a sale leaves for ads there, percent points, before and after. */
  limitTax: AdsTaxPair
  /** The products that lose money, the biggest loss first; `more`: how many beside these. */
  products: Array<{ id: string; name: string; code: string }>
  more: number
}
/** One market of the look: how many products (eBay: listings) with an ad get a lower number, a higher one, or keep theirs. */
export interface AdsTaxMarketLook extends AdsTaxMarket { down: number; up: number; same: number; /** It counts without the tax already, so this press changes nothing there. */ already?: true }
/** What changes at the first look, before a person presses. */
export interface AdsTaxLook {
  shop: AdsTaxShop
  to: 'on' | 'off'
  /** Goes back with the press: the switch moves only for what the person saw. */
  seen: string
  /** "Off" lets ads cost more: it needs a tick and the right to raise. */
  raises: boolean
  /** Only `to: 'off'`: what changes could not be read. The switch can still be turned off, for a person who ticks that. */
  unread?: true
  markets: AdsTaxMarketLook[]
  movers: AdsTaxMover[]
  counts: {
    /** Products (eBay: listings) with an ad whose number goes down, and up; and how many leave nothing for ads after it. */
    down: number
    up: number
    toZero: number
    /** The number without tax is lower, but the market keeps the one of today. */
    waits: number
    /** eBay: ads whose rate is over the limit of today, and over the one after the press. */
    ratesOverNow?: number
    ratesOverThen?: number
  }
  /** The ten that change most. */
  most: AdsTaxLine[]
  /** Amazon: the ad groups that a product with a loss pulls down, the ones that fall most. Not there for a person who may not see margins. */
  losses?: { count: number; lines: AdsTaxLoss[] }
  /** eBay, `to: 'off'`: the rates that rules lowered while the switch was on, this time or an earlier one, and that nobody set since. All of them. */
  lowered?: { count: number; lines: Array<{ id: string; item: string; name: string; fromPct?: number; toPct?: number; at: string }> }
  says: string[]
}
/** The look as a page gets it: with what this person may do. */
export interface AdsTaxLookAnswer {
  look: AdsTaxLook
  /** The right that this person misses for the press; null: they may. `who`: the people who can do it, when this one cannot. */
  needs: 'automation' | 'money' | 'raise' | null
  who: string[]
}
const NEEDS: Readonly<Record<NonNullable<AdsTaxLookAnswer['needs']>, string>> = {
  automation: 'You need the permission to change the automation', money: 'You need the permission to see margins: you must see what you switch', raise: 'To let ads cost more needs the right to raise limits',
}
/** Why the button is closed, and whom to ask; null when it is open. */
export const taxNeedsSays = (a: Pick<AdsTaxLookAnswer, 'needs' | 'who'>): string | null => (a.needs ? `${NEEDS[a.needs]}. ${a.who.length ? `${a.who.length > 1 ? 'These people' : 'This person'} can do it: ${and(a.who)}` : 'Ask the owner of the business'}.` : null)
export interface AdsTaxPressed {
  ok: true
  /** false: it stood like this already. */
  changed: boolean
  switch: AdsTaxSwitch
  says: string[]
}

const WHY: Readonly<Record<Exclude<AdsTaxMarketState, 'works'>, string>> = {
  waits: 'it was not ready when this was switched on, and waits for your yes',
  not_proven: 'not proven yet that Amazon counts ad sales there without the tax',
  no_rate: 'the tax rate is not known. Set it in Insights, on the tab Tax',
}

/**
 * What does not move while no market is ready. The limits wait for the proof, the profit does not: on Amazon every page takes the tax
 * out of it as soon as the switch is on, wherever the tax rate is known. A rate of 0 (the till adds the tax) takes nothing out. For eBay
 * no page shows a profit.
 */
export const taxMovesProfit = (s: Pick<AdsTaxSwitch, 'shop' | 'markets'>): boolean => s.shop === 'AMAZON' && s.markets.some((m) => (m.taxPct ?? 0) > 0)
export const taxStands = (s: Pick<AdsTaxSwitch, 'shop' | 'markets'>): string => (taxMovesProfit(s) ? 'no bid and no limit changes yet' : 'nothing changes yet')
/** What the switch says of itself: which markets keep the number of today, and why; and what the press does to the profit on the pages. */
export function taxSwitchSays(s: Pick<AdsTaxSwitch, 'shop' | 'on' | 'markets'>): string[] {
  const shop = channelLabel(s.shop), works = s.markets.some((m) => m.state === 'works'), start = `${s.on ? 'On, but ' : 'If you switch it on, '}${works ? '' : `${taxStands(s)}: `}`
  // A market without a known tax rate keeps the tax in its profit.
  const where = s.markets.some((m) => m.taxPct === null) ? ', where the tax rate is known' : '', profit = !taxMovesProfit(s) || (s.on && works) ? []
    : [s.on ? `The profit on the pages is without the tax already${where}.` : `${works ? 'If you switch it on,' : 'But then'} the profit on the pages goes down at once, by the tax in the prices${where}.`]
  return [...(['waits', 'not_proven', 'no_rate'] as const).flatMap((state) => {
    const kept = s.markets.filter((m) => m.state === state)
    if (!kept.length) return []
    const names = and(kept.map((m) => `${shop} ${adsMarketName(m.market)}`)), many = kept.length > 1
    return [`${start}${names} ${many ? 'keep' : 'keeps'} the number of today: ${state === 'waits' && many ? 'they were not ready when this was switched on, and wait for your yes' : WHY[state]}.`]
  }), ...profit]
}

const things = (shop: AdsTaxShop, n: number) => (shop === 'EBAY' ? (n === 1 ? 'listing' : 'listings') : n === 1 ? 'product' : 'products')
const whole = (n: number) => `${Math.round(n)}%`, many = (n: number) => n.toLocaleString('en-GB')
/** The first line of the window: how many numbers move, which way, and the one that moves most. Numbers only for a person who may see them. */
export function taxLookHead(l: Pick<AdsTaxLook, 'shop' | 'to' | 'counts' | 'most' | 'unread'>): string {
  if (l.unread) return 'Ads may cost more again. Nexus could not read how many numbers go up.'
  const n = l.to === 'off' ? l.counts.up : l.counts.down, top = l.most[0], from = l.to === 'off' ? top?.limitTax?.withoutTax : top?.limitTax?.withTax, then = l.to === 'off' ? top?.limitTax?.withTax : top?.limitTax?.withoutTax
  const most = top && from !== undefined && then !== undefined ? `, ${l.to === 'off' ? 'highest rise' : 'biggest fall'}: ${top.name}, ${whole(from)} → ${whole(then)}` : ''
  if (l.to === 'off') return n ? `Ads may cost more again: ${many(n)} ${n === 1 ? 'number goes' : 'numbers go'} up${most}.` : 'No limit goes up now.'
  return n ? `Ads may cost less: ${many(n)} ${things(l.shop, n)} ${n === 1 ? 'gets' : 'get'} a lower number${most}.` : 'No limit goes down now.'
}

/** Only where a limit moved with the switch: with no market ready nothing went down, so nothing has to climb back (`taxSaysNow`). */
const BIDS_BACK = ['Bids do not jump back. They climb in steps, at most a quarter at a time, and only where the ads sell well enough.', 'A goal or a playbook that was started while this was on keeps its lower target. Change it on its own page.']
/** What a page shows of the words for "off again". An answer that could not read the markets keeps all of them. */
export const taxSaysNow = (says: readonly string[], markets: readonly AdsTaxMarket[]): string[] => (!markets.length || markets.some((m) => m.state === 'works') ? [...says] : says.filter((w) => !BIDS_BACK.includes(w)))
/**
 * What "off again" does, in true words: the way down is not the way up. `lifts`: the rules on Auto that set or raise a rate up to the
 * limit; they can do it in one look. `lowered` null: how many could not be read. `profit`: on Amazon it moved with the switch (`taxMovesProfit`).
 */
export function taxOffSays(shop: AdsTaxShop, lowered: number | null = 0, lifts = 0, profit = true): string[] {
  if (shop === 'AMAZON') return ['Nexus counts with the tax in it again from its next look.', ...(profit ? ['The profit on the pages goes up again at once, by the tax in the prices.'] : []), ...BIDS_BACK]
  const one = lowered === 1, stay = lifts ? 'What no rule raises stays down until you take it back.' : `${one ? 'It stays' : 'They stay'} down until you take ${one ? 'it' : 'them'} back.`
  return [
    'The limits are the ones of today again at once.',
    lifts ? `${lifts === 1 ? '1 rule on Auto sets' : `${lifts} rules on Auto set`} rates by the limit: ${lifts === 1 ? 'it' : 'they'} can raise a rate again, up to the limit, in one step.` : 'Rates do not climb back by themselves.',
    lowered === null ? 'What rules lowered stands in the change log.' : lowered ? `${one ? '1 rate' : `${lowered} rates`} went down while this was on. ${stay}` : 'No rule has lowered a rate while this was on.',
  ]
}
