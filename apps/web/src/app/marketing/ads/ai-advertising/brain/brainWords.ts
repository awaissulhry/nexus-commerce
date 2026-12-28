/** Nexus Brain in words: its parts, what works alone, what holds a part, and the bodies its buttons send. Pure (`brainWords.vitest.test.ts`). */
import { ADS_BRAIN_LEVEL, ADS_BRAIN_MORE, ADS_BRAIN_PARTS, type AdsBrainPageAnswer, type AdsBrainMore, type AdsBrainPart, type AdsBrainPartNow, type AdsBrainProduct, type AdsBrainStep } from '@nexus/shared/ads-brain'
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

export const placeOf = (p: Pick<AdsBrainProduct, 'name' | 'market'>): string => `${p.name}, ${adsMarketName(p.market)}`
/** Something a press works on: its name stands in the line that says what happened. */
export interface Doing { id: string; name: string }
/** One part of one product, for the list of what works alone and for what a press just did. */
export interface PartRow extends Doing { product: AdsBrainProduct; part: Part; now: AdsBrainPartNow }
export const rowOf = (product: AdsBrainProduct, part: Part): PartRow => ({ id: `${product.id}:${part}`, name: `${PART[part].name}, ${placeOf(product)}`, product, part, now: product.parts[part] })
/** What the Brain does alone right now, whatever is only set. */
export const aloneOf = (products: readonly AdsBrainProduct[]): PartRow[] => products.flatMap((p) => ALL_PARTS.filter((x) => p.parts[x].does === 'AUTO').map((x) => rowOf(p, x)))
/** Set on Auto, and held now: it goes on alone the moment what holds it is gone. */
export const heldAlone = (products: readonly AdsBrainProduct[]): PartRow[] => products.flatMap((p) => ALL_PARTS.filter((x) => p.parts[x].step === 'AUTO' && p.parts[x].does !== 'AUTO' && p.parts[x].held !== null).map((x) => rowOf(p, x)))
export function heldWords(n: AdsBrainPartNow): string | null {
  return n.held === 'stopped' ? (n.stop?.everywhere ? 'Stopped for every product' : 'Stopped') : n.held === 'locked' ? 'You locked it' : n.held === 'left_out' ? 'Left out by you' : n.held === 'server' ? 'The server lets it only watch' : null
}

// ── what the buttons send ───────────────────────────────────────────────────

export const stepBody = (r: Pick<PartRow, 'product' | 'part'>, to: AdsBrainStep) => ({ op: 'set-level' as const, productId: r.product.productId, market: r.product.market, lever: r.part, level: ADS_BRAIN_LEVEL[to], why: 'Set on the page Nexus Brain', approve: true as const })
/** A stop works at once, without the seconds of a normal change: the Brain writes nothing there from now on. */
export const stopBody = (r: Pick<PartRow, 'product' | 'part'>) => ({ op: 'kill' as const, productId: r.product.productId, market: r.product.market, lever: r.part, why: 'Stopped on the page Nexus Brain' })
const AGAIN = { op: 'end' as const, why: 'Started again on the page Nexus Brain', approve: true as const }
/** May this line start it again? Only when the stop is its own: a stop for every product starts again for all of them, and has its own window. */
export const ownStop = (n: AdsBrainPartNow): boolean => n.held === 'stopped' && !n.stop?.everywhere
/** Ends the stop of this product, and of no other. */
export const startBody = (r: Pick<PartRow, 'product' | 'part'>) => ({ ...AGAIN, lever: r.part, productId: r.product.productId, market: r.product.market })
/** A stop that holds for every product, of one market or of all. */
export interface EveryStop extends Doing { part: Part; market: string | null; by: string; at: string }
export const everyStops = (stops: AdsBrainPageAnswer['stops']): EveryStop[] => stops.map((s) => ({ id: `every:${s.part}:${s.market ?? ''}`, name: `${PART[s.part].name}, ${s.market ? `every product in ${adsMarketName(s.market)}` : 'every product'}`, part: s.part, market: s.market, by: s.by, at: s.at }))
export const startEveryBody = (s: Pick<EveryStop, 'part' | 'market'>) => ({ ...AGAIN, lever: s.part, ...(s.market ? { market: s.market } : {}) })
/** After a start of what is ticked (`on`): another stop for every product may hold this one still. Null: nothing does. */
export const otherStop = (r: PartRow, s: EveryStop, stops: readonly EveryStop[], on: ReadonlySet<string>): EveryStop | null => stops.find((x) => x.id !== s.id && x.part === s.part && !on.has(x.id) && (!x.market || x.market === r.product.market)) ?? null
/** Every product that starts again with it, and the step each one goes on at: who works alone first. One that has a stop of its own too stays stopped. */
export const reachedBy = (products: readonly AdsBrainProduct[], s: Pick<EveryStop, 'part' | 'market'>): PartRow[] => {
  const order: readonly AdsBrainStep[] = ['AUTO', 'ASK', 'WATCH', 'OFF']
  return products.filter((p) => p.parts[s.part].stop?.everywhere && (!s.market || p.market === s.market)).map((p) => rowOf(p, s.part)).sort((a, b) => order.indexOf(a.now.step) - order.indexOf(b.now.step) || a.name.localeCompare(b.name))
}

// ── limits ─────────────────────────────────────────────────────────────

/** The numbers of a product that a person sets here, with the bounds of the server. */
export interface Setting { key: string; label: string; hint: string; min: number; max: number; unit?: string }
export const SETTINGS: readonly Setting[] = [
  { key: 'negativesPerDay', label: 'Blocked words a day, at most', hint: 'The rest waits for the next day', min: 0, max: 200 },
  { key: 'harvestPerDay', label: 'New keywords a day, at most', hint: 'The best ones first', min: 0, max: 100 },
  { key: 'newCampaignsPerWeek', label: 'New campaigns a week, at most', hint: 'Each one still asks you', min: 0, max: 20 },
  { key: 'skcMax', label: 'Campaigns of one word, at most', hint: 'For all words of this product', min: 0, max: 200 },
  { key: 'firstBudgetPctOfEnvelope', label: 'First budget of a new campaign', hint: 'Of the money of the product for a day', min: 1, max: 100, unit: '%' },
  { key: 'paceTargetPct', label: 'How much of the month money it aims at', hint: 'The rest is kept as a reserve', min: 10, max: 100, unit: '%' },
  { key: 'negativesShadowDays', label: 'Days it only watches first', hint: 'Before it may block a word', min: 0, max: 90, unit: 'days' },
  { key: 'pauseMinDays', label: 'Shortest stop that is a pause', hint: 'A shorter one works with very low bids', min: 3, max: 60, unit: 'days' },
]
/** What a person wrote, or why it is not a number that fits. */
export function numberFor(s: Setting, text: string): { n: number } | { error: string } {
  const n = Number(text.trim())
  return text.trim() && Number.isInteger(n) && n >= s.min && n <= s.max ? { n } : { error: `A whole number from ${s.min} to ${s.max}` }
}
export const settingBody = (p: Pick<AdsBrainProduct, 'productId' | 'market'>, key: string, value: number | boolean) => ({ op: 'set-value' as const, productId: p.productId, market: p.market, key, value, why: 'Set on the page Nexus Brain', approve: true as const })

// ── locks ──────────────────────────────────────────────────────────────

export type LockKind = 'term' | 'hourCell' | 'lane' | 'campaign'
const LANE: Readonly<Record<string, string>> = { TOP_OF_SEARCH: 'Top of search', PRODUCT_PAGE: 'Product pages', REST_OF_SEARCH: 'Rest of search' }
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** "term:red lamp", "hourCell:d1h14", "lane:TOP_OF_SEARCH" in words. */
export function lockWords(ref: string): string {
  const at = ref.indexOf(':'), kind = ref.slice(0, at), what = ref.slice(at + 1), hour = /^d([0-6])h(\d{1,2})$/.exec(what)
  if (kind === 'term') return `“${what}”`
  if (kind === 'lane') return LANE[what] ?? 'A place'
  if (kind === 'hourCell' && hour) return `${DAY[Number(hour[1])]}, ${hour[2]!.padStart(2, '0')}:00`
  return kind === 'adGroup' ? 'An ad group' : kind === 'target' ? 'A keyword' : 'A value'
}
/** A word is held in two parts: it is never blocked and never made a keyword. An hour and a place are held in one. */
export function lockBodies(p: Pick<AdsBrainProduct, 'productId' | 'market'>, op: 'lock' | 'unlock', kind: LockKind, what: string): Array<Record<string, unknown>> {
  const base = { op, productId: p.productId, market: p.market, why: op === 'lock' ? 'Locked on the page Nexus Brain' : 'Unlocked on the page Nexus Brain', approve: true }
  if (kind === 'campaign') return [{ ...base, lever: 'bids', campaignId: what }]
  if (kind === 'term') return ['negatives', 'harvest'].map((lever) => ({ ...base, lever, ref: `term:${what.trim().toLowerCase().replace(/\s+/g, ' ')}` }))
  return [{ ...base, lever: kind === 'lane' ? 'placements' : 'hours', ref: `${kind}:${what}` }]
}
/** Who else stands at a campaign: three names, and how many more. */
export const othersWords = (names: readonly string[]): string | null => (!names.length ? null : `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`)
