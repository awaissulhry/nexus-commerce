/** The page of one product in words. Pure (`one.vitest.test.ts`). */
import { ADS_GOAL_PART } from '@nexus/shared/ads-goal-part'
import type { AdsOverviewProduct } from '@nexus/shared/ads-overview'
import type { AdsPiece } from '@nexus/shared/ads-left'
import type { AdsHappened, AdsProductColour, AdsProductLight, AdsProductPieceAt, AdsStage, AdsStageDoes, AdsStageLine } from '@nexus/shared/ads-products'
import { count, money, percent } from '../../campaigns/_manager/format'
import { marketName } from '../../_where/whereModel'
import { plural } from '../../_today/values'
import { limitsOf, STAGE, type Limits } from '../_list/model'

export const TABS = [{ id: 'plan', label: 'Plan' }, { id: 'sizes', label: 'Sizes and colours' }, { id: 'words', label: 'Words' }, { id: 'money', label: 'Money' }, { id: 'stock', label: 'Stock' }, { id: 'history', label: 'History' }] as const
export type TabId = (typeof TABS)[number]['id']
export const tabOf = (v: string | null): TabId => TABS.find((t) => t.id === v)?.id ?? 'plan'

// ── the plan ──
/** One line of "when does it move on": what must be true, and the number of now. */
export function lineWords(l: AdsStageLine): { says: string; now: string } {
  const at = l.op === 'gte' ? 'At least' : 'At most', days = l.windowDays ? ` in ${l.windowDays} days` : '', none = 'Not known'
  switch (l.metric) {
    case 'daysInPhase': return { says: `${at} ${plural(l.value, 'day')} in this stage`, now: l.now === null ? none : plural(l.now, 'day') }
    case 'adOrders': return { says: `${at} ${plural(l.value, 'order')} from ads${days}`, now: l.now === null ? none : count(l.now) }
    case 'acosToTargetPct': return { says: l.value === 100 ? `The ads keep the goal${days ? `,${days.replace(' in', ' over')}` : ''}` : `The ads take ${at.toLowerCase()} ${l.value}% of what they may${days}`, now: l.now === null ? none : `${Math.round(l.now)}% of it` }
    case 'ordersChangePct': return { says: l.op === 'gte' ? `Orders did not fall more than ${Math.abs(l.value)}%${days}` : `Orders fell ${Math.abs(l.value)}% or more${days}`, now: l.now === null ? none : `${l.now > 0 ? '+' : l.now < 0 ? '−' : ''}${Math.abs(Math.round(l.now))}%` }
    case 'sellableUnits': return { says: `${at} ${plural(l.value, 'piece')} left`, now: l.now === null ? none : count(l.now) }
  }
}
/** What Nexus does in a stage, line by line; the same lines in the window that compares two. */
export function doesLines(d: AdsStageDoes): Array<[string, string]> {
  return [
    ['A search becomes a keyword after', d.keywordAfterOrders === null ? 'Never' : plural(d.keywordAfterOrders, 'order')], ['A search is blocked after', d.blockAfterClicks === null ? 'Never' : `${plural(d.blockAfterClicks, 'click')}, no sale`],
    ['Pay for the top of search', d.topOfSearch === 'on' ? 'Yes' : d.topOfSearch === 'light' ? 'A little' : 'No'], ['Campaigns that look for new words', d.research === 'low' ? 'Lowest bid' : d.research === 'more' ? 'More money' : 'Normal bids'], ['How often Nexus looks for words', d.looks === 'daily' ? 'Every day' : d.looks === 'weekly' ? 'Every week' : 'Never'],
  ]
}
const LIGHT: Record<AdsProductLight['id'], (l: AdsProductLight) => [string, string, string | null]> = {
  stock: (l) => ['In stock', l.n === l.of ? 'All sizes' : `${count(l.n)} of ${plural(l.of ?? 0, 'size')}`, null], buybox: (l) => ['Buy box', l.of ? `Ours for ${count(l.n)} of ${plural(l.of, 'size')}` : 'Amazon did not tell us', null], cost: (l) => ['Cost', l.n === l.of ? 'Known for all sizes' : `Known for ${count(l.n)} of ${plural(l.of ?? 0, 'size')}`, null],
  stars: (l) => ['Stars', l.n === null ? 'No reviews were read' : `${l.n.toFixed(1)} from ${plural(l.of ?? 0, 'review')}`, null], photos: (l) => ['Photos', l.n ? `${plural(l.n, 'photo')}. ${l.of} are good` : 'No photo', '/images'], page: (l) => ['Page at Amazon', l.n === null ? 'Not checked yet' : `${l.n} of 100 points`, null],
}
export const LIGHT_STATE = { ok: 'Fine', look: 'Look', no: 'Stops you', unknown: 'Not known' } as const
export const lightWords = (l: AdsProductLight): { name: string; says: string } => { const [name, says] = LIGHT[l.id](l); return { name, says } }

// ── the goal ──
export const GOALS = [{ id: 'earn', name: 'Earn', says: 'Keep most of it' }, { id: 'balance', name: 'Balance', says: 'Grow, but always earn' }, { id: 'grow', name: 'Grow', says: 'Sell more, earn later' }] as const
export type GoalId = (typeof GOALS)[number]['id']
/** What the ads may take, as a whole number: never over the part, never under 1. */
export const goalPct = (earns: number, g: GoalId): number => Math.max(1, Math.floor(earns * ADS_GOAL_PART.product[g]))
export const goalOf = (target: number | null, earns: number | null): GoalId | null => (target === null || !earns ? null : GOALS.find((g) => goalPct(earns, g.id) === target)?.id ?? null)

// ── the money of one piece ──
export interface PieceStep { id: string; kind: 'start' | 'step' | 'total'; label: string; amount: number | null; note?: string; tone?: 'good' | 'info' }
export function pieceSteps(at: Pick<AdsProductPieceAt, 'channel' | 'market' | 'piece'>): PieceStep[] {
  const p = at.piece, off = (v: number | null | undefined) => (v == null ? null : -v / 100), shop = at.channel === 'EBAY' ? 'eBay' : 'Amazon', part = (id: string, label: string, v: number | null | undefined, note?: string): PieceStep => ({ id, kind: 'step', label, amount: off(v), ...(v == null ? { note: 'Not known, so it is not taken off' } : note ? { note } : {}) })
  if (p.priceCents === null) return []
  const tax = p.taxCents !== null && p.netCents ? Math.round((p.taxCents / p.netCents) * 1000) / 10 : null
  return [
    { id: 'price', kind: 'start', label: 'Price', amount: p.priceCents / 100, tone: 'info' }, part('tax', 'Tax', p.taxCents, tax ? `${marketName(at.market)}, ${tax}%` : undefined), part('fee', `${shop} fee`, p.feeCents), part('ship', 'Shipping', p.shippingCents), part('back', 'Returns', p.returnsCents), part('cost', 'Our cost', p.costCents),
    ...(p.leftCents === null ? [] : [{ id: 'left', kind: 'total' as const, label: 'Left before ads', amount: p.leftCents / 100, tone: 'good' as const }]),
  ]
}
/** What a sale at this place leaves for ads, both numbers. */
export const leavesAt = (at: Pick<AdsProductPieceAt, 'channel' | 'piece' | 'todayPct' | 'inForce'>): Limits | null => limitsOf({ ...at.piece, todayPct: at.todayPct }, at.channel, at.inForce)
const MISSING: Record<AdsPiece['missing'][number], string> = { price: 'its price', tax: 'the tax of the market', cost: 'its cost', fee: 'the fee of the shop', shipping: 'shipping', returns: 'returns' }
/** Why nobody can say what is left; null when it is said. */
export const whyNotLeft = (p: AdsPiece): string | null => { if (p.leftCents !== null) return null; const m = p.missing.filter((x) => x !== 'shipping' && x !== 'returns').map((x) => MISSING[x]); return `Nexus does not know ${m.length > 1 ? `${m.slice(0, -1).join(', ')} and ${m.at(-1)}` : m[0] ?? 'enough'}.` }
/** The same piece at another price. The tax and the fee follow the price; shipping, returns and cost stay. */
export function tryPrice(at: Pick<AdsProductPieceAt, 'channel' | 'piece' | 'inForce'>, cents: number): { leftCents: number; leaves: Limits } | null {
  const p = at.piece
  if (p.leftCents === null || !p.priceCents || !p.netCents || p.feeCents === null || p.costCents === null || cents <= 0) return null
  const net = Math.round(cents * (p.netCents / p.priceCents)), fee = Math.round(p.feeCents * (cents / p.priceCents)), left = net - fee - p.costCents - (p.shippingCents ?? 0) - (p.returnsCents ?? 0)
  const part = (cash: number, of: number) => Math.max(0, Math.round((cash / of) * 1000) / 10), without = part(left, at.channel === 'EBAY' ? cents : net)
  return { leftCents: left, leaves: limitsOf({ ofNetPct: without, ofPricePct: without, todayPct: part(left + cents - net, cents) }, at.channel, at.inForce)! }
}
/** All sales of Amazon in the days, down to the profit. Null: the cost of too few of them is known. */
export function salesSteps(m: AdsOverviewProduct['sums'][number], gross: number): PieceStep[] | null {
  if (m.profitAfterAdsCents == null || m.productCostCents == null || m.feesCents == null) return null
  const ads = m.ads.find((a) => a.channel === 'AMAZON')?.spendCents ?? 0, rest = gross - m.productCostCents - m.feesCents - ads - m.profitAfterAdsCents
  return [{ id: 's', kind: 'start', label: 'Sales on Amazon', amount: gross / 100, tone: 'info' }, { id: 'c', kind: 'step', label: 'Our cost', amount: -m.productCostCents / 100 }, { id: 'f', kind: 'step', label: 'Fees and shipping', amount: -m.feesCents / 100 }, { id: 'a', kind: 'step', label: 'Ads on Amazon', amount: -ads / 100 }, ...(Math.abs(rest) >= 100 ? [{ id: 'x', kind: 'step' as const, label: 'Sales without a known cost', amount: -rest / 100 }] : []), { id: 'p', kind: 'total', label: 'Profit after ads', amount: m.profitAfterAdsCents / 100, tone: 'good' }]
}

// ── the sizes ──
export const LINE = 40
/** Of 100 buyers of this colour so many find their size; null: nothing sold. */
export function servedIn(c: AdsProductColour): number | null { const all = c.sizes.reduce((n, s) => n + (s.sharePct ?? 0), 0); return all > 0 ? Math.round((c.sizes.reduce((n, s) => n + (s.units > 0 ? s.sharePct ?? 0 : 0), 0) / all) * 100) : null }
export const partIn = (c: AdsProductColour): number | null => { const all = c.sizes.map((s) => s.sharePct).filter((x): x is number => x !== null); return all.length ? Math.round(all.reduce((a, b) => a + b, 0)) : null }
export const goneWords = (c: AdsProductColour): string => { const gone = c.sizes.filter((s) => s.units <= 0).map((s) => s.name); return !gone.length ? 'All sizes are there' : gone.length === c.sizes.length ? 'All sizes are gone' : `${gone.slice(0, 3).join(', ')}${gone.length > 3 ? ` and ${gone.length - 3} more` : ''} gone` }

// ── the history ──
export const KIND: Readonly<Record<AdsHappened['kind'], string>> = { ads: 'Ads', price: 'Price', stock: 'Stock', photo: 'Photos', stage: 'Stage' }
const stageName = (v: string | null): string => (v === null ? 'None' : STAGE[v as AdsStage]?.name ?? v)
/** What happened, for all that is no change of the ads (those have the words of the change log). */
export function happenedWords(h: AdsHappened): { what: string; change: string } {
  const many = h.n > 1 ? plural(h.n, 'size') : h.name ?? '', cash = (v: string | null) => (v === null ? 'None' : money(Number(v), h.currency))
  if (h.kind === 'price') return { what: `${h.what === 'sale_start' ? 'A sale started' : h.what === 'sale_end' ? 'A sale ended' : 'New price'}${many ? `, ${many}` : ''}`, change: `${cash(h.before)} → ${cash(h.after)}` }
  if (h.kind === 'stock') return { what: h.what === 'back' ? `Back in stock, ${many}` : `Sold out, ${many}`, change: '–' }
  if (h.kind === 'photo') return { what: h.n > 1 ? `${h.n} changes of the photos` : 'Photos changed', change: '–' }
  return { what: `Stage${h.market ? ` in ${marketName(h.market)}` : ''}`, change: `${stageName(h.before)} → ${stageName(h.after)}` }
}
/** Without the tax only the number with the tax in it is there. No goal is offered from that one; a person may still type a number. */
export const NO_TAX = 'The tax of this market is not known, so Nexus cannot say what an ad may cost'
/** Each ad sale may cost more than it leaves, on the lower number; while the tax is not known, for sure over the higher one. */
export const mayLose = (may: number, l: Limits | null): boolean => l !== null && may > (l.safe ?? l.first)
/** What a goal means for one sale. It is measured against both numbers, and says on which one it stands. */
export function goalLine(may: number, l: Limits | null): string {
  if (!l) return `The ads may cost ${percent(may, 0)} of their sales.`
  const high = Math.max(l.first, l.second ?? l.first), kind = l.second === null ? '' : 'Without the tax, ', cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  if (l.safe === null) return may > high ? `So an ad sale may lose ${percent(may - high, 0)} of its price or more.` : 'As long as the tax is not known, nobody can say what stays with you.'
  if (Math.round(may) === Math.round(l.safe)) return cap(`${kind}an ad sale earns nothing, it only brings buyers.`)
  if (may > high) return `So an ad sale may lose ${percent(may - high, 0)} of its price or more.`
  if (may > l.safe) return `${cap(`${kind}an ad sale may lose up to ${percent(may - l.safe, 0)}`)}.`
  return `${cap(`${kind}at least ${percent(l.safe - may, 0)} of each sale stays with you`)}.`
}
