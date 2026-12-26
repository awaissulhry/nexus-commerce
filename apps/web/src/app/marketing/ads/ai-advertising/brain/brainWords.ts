/** Nexus Brain in words: its parts, what works alone, what holds a part, and the bodies its buttons send. Pure (`brainWords.vitest.test.ts`). */
import { ADS_BRAIN_LEVEL, ADS_BRAIN_MORE, ADS_BRAIN_PARTS, type AdsBrainMore, type AdsBrainPart, type AdsBrainPartNow, type AdsBrainProduct, type AdsBrainStep } from '@nexus/shared/ads-brain'
import { adsMarketName } from '@nexus/shared/ads-places'

export type Part = AdsBrainPart | AdsBrainMore
export const ALL_PARTS: readonly Part[] = [...ADS_BRAIN_PARTS, ...ADS_BRAIN_MORE]
/** `why`: why a step is closed. */
export const PART: Readonly<Record<Part, { name: string; short: string; says: string; does: string; why?: string }>> = {
  bids: { name: 'Bids', short: 'Bids', says: 'The price of each click, every 15 minutes', does: 'sets the bids', why: 'For bids the Brain can only watch, or do it alone' },
  budgets: { name: 'Budgets', short: 'Budgets', says: 'The budget of each campaign, for each day', does: 'moves the budgets' },
  negatives: { name: 'Blocked words', short: 'Blocking', says: 'Blocks searches that only cost money', does: 'blocks searches' },
  harvest: { name: 'Harvest', short: 'Harvest', says: 'Makes good searches a keyword of their own', does: 'makes new keywords' },
  state: { name: 'On and off', short: 'On and off', says: 'Pauses a campaign for some days and starts it again, at most 3 a day', does: 'pauses campaigns and starts them again' },
  hours: { name: 'Hourly plan', short: 'Hourly plan', says: 'Paints the week again when buyers change', does: 'paints the hourly plan', why: 'You always say yes to a painted week' },
  placements: { name: 'Placements', short: 'Placements', says: 'Top of search, product pages', does: 'moves the places', why: 'The Brain can only watch placements today' },
  structure: { name: 'New campaigns', short: 'New ones', says: 'Builds a campaign, splits a shared one', does: 'builds campaigns', why: 'You always say yes to a new campaign' },
  portfolioCap: { name: 'Month limit of the portfolio', short: 'Month limit', says: 'The most the portfolio may spend in a month, at Amazon', does: 'sets the month limit of the portfolio' },
  adGroupBids: { name: 'First bid of an ad group', short: 'First bid', says: 'The bid a new keyword starts with', does: 'sets the first bid', why: 'The Brain can only watch it today' },
  biddingStrategy: { name: 'Bidding type', short: 'Bidding type', says: 'Your rule: Amazon may only lower a bid', does: 'switches the bidding type', why: 'Your rule is “down only”: the Brain may not get more here' },
  offAmazon: { name: 'Ads outside Amazon', short: 'Outside', says: 'Nexus tells you when they cost too much. Only you can stop them, at Amazon', does: 'looks at ads outside Amazon', why: 'Only you can stop them, at Amazon' },
}
export const STEP: Readonly<Record<AdsBrainStep, string>> = { OFF: 'Off', WATCH: 'Watch', ASK: 'Ask me', AUTO: 'Auto' }
const HIGH: Readonly<Record<AdsBrainStep, number>> = { OFF: 0, WATCH: 1, ASK: 2, AUTO: 3 }
export const isMore = (from: AdsBrainStep, to: AdsBrainStep): boolean => HIGH[to] > HIGH[from]
/** Why a part may not go to a step on this page; null: it may. The bidding type may only get less here. */
export function closedOf(part: Part, now: AdsBrainPartNow, to: AdsBrainStep): string | null {
  if (to === now.step) return null
  if (!now.may.includes(to)) return PART[part].why ?? 'The server does not take this step today'
  return part === 'biddingStrategy' && isMore(now.step, to) ? PART.biddingStrategy.why! : null
}

/** One part of one product, for the list of what works alone and for what a press just did. */
export interface PartRow { id: string; product: AdsBrainProduct; part: Part; now: AdsBrainPartNow }
export const rowOf = (product: AdsBrainProduct, part: Part): PartRow => ({ id: `${product.id}:${part}`, product, part, now: product.parts[part] })
export const placeOf = (p: Pick<AdsBrainProduct, 'name' | 'market'>): string => `${p.name}, ${adsMarketName(p.market)}`
/** What the Brain does alone right now, whatever is only set. */
export const aloneOf = (products: readonly AdsBrainProduct[]): PartRow[] => products.flatMap((p) => ALL_PARTS.filter((x) => p.parts[x].does === 'AUTO').map((x) => rowOf(p, x)))
/** Set on Auto, and held now: it goes on alone the moment what holds it is gone. */
export const heldAlone = (products: readonly AdsBrainProduct[]): PartRow[] => products.flatMap((p) => ALL_PARTS.filter((x) => p.parts[x].step === 'AUTO' && p.parts[x].does !== 'AUTO' && p.parts[x].held !== null).map((x) => rowOf(p, x)))
export function heldWords(n: AdsBrainPartNow): string | null {
  return n.held === 'stopped' ? 'Stopped' : n.held === 'locked' ? 'You locked it' : n.held === 'left_out' ? 'Left out by you' : n.held === 'server' ? 'The server lets it only watch' : null
}

// ── what the buttons send ───────────────────────────────────────────────────

export const stepBody = (r: Pick<PartRow, 'product' | 'part'>, to: AdsBrainStep) => ({ op: 'set-level' as const, productId: r.product.productId, market: r.product.market, lever: r.part, level: ADS_BRAIN_LEVEL[to], why: 'Set on the page Nexus Brain', approve: true as const })
/** A stop works at once, without the seconds of a normal change: the Brain writes nothing there from now on. */
export const stopBody = (r: Pick<PartRow, 'product' | 'part'>) => ({ op: 'kill' as const, productId: r.product.productId, market: r.product.market, lever: r.part, why: 'Stopped on the page Nexus Brain' })
/** Ends the stop that holds here: the one of this product, or the one of every product. */
export function startBody(r: PartRow) {
  const s = r.now.stop
  return { op: 'end' as const, lever: r.part, why: 'Started again on the page Nexus Brain', approve: true as const, ...(s?.everywhere ? (s.market ? { market: s.market } : {}) : { productId: r.product.productId, market: r.product.market }) }
}
