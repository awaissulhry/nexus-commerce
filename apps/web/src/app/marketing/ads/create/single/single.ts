/** One Sponsored Products campaign with every field. What it keeps and what it sends (`campaign-builder/single/launch`). Pure. */
import type { AdsStartAt } from '@nexus/shared/ads-makers'
import { readNumber } from '../../campaigns/_manager/format'
import { ruleHref } from '../../campaigns/_manager/rules'
import type { Checks } from '../_makers/launch'
import { amount, bidWhy, dayWhy, goalStops, noPlaces, placeWhy, startGoal, type BidGoal, type Block, type PlacesPct, type Product, type Stop, type Word } from '../_makers/plans'
import { placeStops, type PlaceFormPart } from '../_makers/common'

export interface OwnRule { id: string; name: string; kind: string; mode: string }
export interface SingleForm extends PlaceFormPart { groupName: string; bid: string; day: string; places: PlacesPct; goal: BidGoal; aim: 'words' | 'products'; words: Word[]; targets: Product[]; blocks: Block[]; blockRule: boolean; rules: OwnRule[]; startAt: AdsStartAt }
export const singleStart = (): SingleForm => ({ market: '', group: '', groupName: '', portfolio: '', products: [], bid: '', day: '', places: noPlaces(), goal: startGoal(), aim: 'words', words: [], targets: [], blocks: [], blockRule: false, rules: [], startAt: 'low' })
export const singleNumbers = (_f: SingleForm, n: { bid?: string; day?: string }): Partial<SingleForm> => ({ ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { day: n.day } : {}) })

const ref = (p: Product) => ({ asin: p.asin || undefined, sku: p.sku || undefined, productId: p.id })
const pct = (v: string): string | undefined => { const n = readNumber(v); return n ? String(n) : undefined }
export const singleBody = (f: SingleForm) => ({
  maker: 'single', startAt: f.startAt, market: f.market, name: f.group.trim(), adGroupName: f.groupName.trim() || undefined, portfolioId: f.portfolio || undefined,
  placementBids: { tos: pct(f.places.top), pdp: pct(f.places.page), ros: pct(f.places.rest) },
  products: f.products.map(ref), budgetEur: amount(f.day), defaultBidEur: amount(f.bid),
  bidConfig: f.goal.ask && f.goal.acos.trim() ? { strategy: 'targetAcos', targetAcos: String(readNumber(f.goal.acos) ?? ''), minBid: f.goal.least.trim(), maxBid: f.goal.most.trim() } : undefined, autoBidAdjust: f.goal.ask,
  targetMode: f.aim === 'words' ? 'keyword' : 'product',
  keywords: f.aim === 'words' ? f.words.map((w) => ({ text: w.text, matchType: w.match, bidEur: amount(w.bid) ?? undefined })) : undefined,
  productTargets: f.aim === 'products' ? f.targets.map(ref) : undefined,
  negKeywords: f.blocks.map((b) => ({ text: b.text, matchType: b.match })),
  addNegativeRule: f.blockRule, attachRuleIds: f.rules.map((r) => r.id),
})
export function singleStops(f: SingleForm, currency: string): Stop[] {
  const out = placeStops(f, 'who', 'Give the campaign a name'), low = bidWhy(f.bid, currency), day = dayWhy(f.day, currency)
  if (low) out.push({ id: 'bid', step: 'money', words: `The start bid is not right. ${low}` })
  if (day) out.push({ id: 'day', step: 'money', words: `The budget is not right. ${day}` })
  out.push(...goalStops(f.goal, currency, 'money'))
  if ([f.places.top, f.places.rest, f.places.page].some(placeWhy)) out.push({ id: 'places', step: 'places', words: 'A place takes a whole number from 0 to 900' })
  if (f.aim === 'words' ? !f.words.length : !f.targets.length) out.push({ id: 'aim', step: 'aim', words: f.aim === 'words' ? 'No words yet. Add at least one' : 'No product to aim at yet. Add at least one' })
  if (f.aim === 'words' && f.words.some((w) => w.bid.trim() && bidWhy(w.bid, currency))) out.push({ id: 'word-bid', step: 'aim', words: 'A keyword has no right bid' })
  return out
}
/** What a click can cost at the best place: the bid and what comes on top of it. null when nothing comes on top. */
export function topClick(f: Pick<SingleForm, 'bid' | 'places'>): { pct: number; bid: number } | null {
  const bid = amount(f.bid), up = Math.max(...[f.places.top, f.places.rest, f.places.page].map((v) => readNumber(v) ?? 0))
  return bid && up > 0 ? { pct: up, bid: bid * (1 + up / 100) } : null
}
/** The words of the server name the only campaign: its name is not needed here. */
export const shortChecks = (c: Checks | null, name: string): Checks | null => (c ? { refusals: c.refusals.map((r) => r.replace(`"${name}": `, '')), warnings: c.warnings.map((r) => r.replace(`"${name}": `, '')) } : null)

// ── rules that are there already ─────────────────────────────────────────────

interface WireRule { id: string; name: string; enabled?: boolean; archivedAt?: string | null; actions?: unknown }
const KIND: ReadonlyArray<[RegExp, string]> = [[/harvest/, 'Searches'], [/placement/, 'Places'], [/budget/, 'Budgets'], [/bid/, 'Bids']]
/** The part of "Rules & automation" where a rule of this kind is opened and changed. */
const PAGE_OF: Readonly<Record<string, string>> = { Bids: 'bid', Budgets: 'budget', Places: 'placement', Searches: 'harvest' }
export const ruleAt = (r: Pick<OwnRule, 'id' | 'kind'>): string => ruleHref({ id: r.id, category: PAGE_OF[r.kind] ?? '' })
/** What moves the campaign without a rule in the list. */
export const noRuleSays = (ask: boolean): string => (ask ? 'Only the bid rule of “Budget and bids” comes along. It asks you first.' : 'No rule yet. Only you change this campaign.')
/** A campaign can join a rule that lists its campaigns or its ad groups; the others look at the whole market by themselves. */
export function joinable(rules: readonly WireRule[], mode: (r: WireRule) => string): OwnRule[] {
  return rules.flatMap((r): OwnRule[] => {
    const a = (Array.isArray(r.actions) ? r.actions : []) as Array<Record<string, unknown>>
    if (r.archivedAt || !a.some((x) => Array.isArray(x.campaignIds) || Array.isArray(x.sources))) return []
    const type = String(a[0]?.type ?? '')
    return [{ id: r.id, name: r.name, kind: KIND.find(([re]) => re.test(type))?.[1] ?? 'Rule', mode: mode(r) }]
  })
}
