/**
 * Simple: a product, a goal, a budget a day, and one press for both shops. Four campaigns at Amazon that work together, one at
 * eBay that costs only when it sells. What the form holds and what the two starts send. Pure.
 */
import { ADS_GOAL_PART, adsGoalPct } from '@nexus/shared/ads-goal-part'
import type { AdsStartAt } from '@nexus/shared/ads-makers'
import { ownStop } from '../../_shared/ownNumber'
import { money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import type { Made } from '../_makers/launch'
import { addWords, amount, dayWhy, launchBody, LEAST_BID, noRules, plan, planStops, typedWords, withStart, type Plan, type Product, type Stop, type Word } from '../_makers/plans'
import type { PlaceFormPart } from '../_makers/common'
import type { Idea } from '../_makers/words'
import { ebayBody, ebayStart, MARKETS, sumOf, type EbayForm, type Listing } from '../ebay/ebay'
import type { GuidedForm } from '../guided/guided'
import { guidedNames, guidedStart } from '../guided/guided'

export type Goal = 'earn' | 'balance' | 'grow'
/** `plain`: the target when no cost is known. */
export const GOALS: ReadonlyArray<{ goal: Goal; title: string; says: string; plain: number }> = [
  { goal: 'earn', title: 'Earn', says: 'Keep most of the profit. Bid only where it pays.', plain: 20 },
  { goal: 'balance', title: 'Balance', says: 'Grow, but always earn on every order.', plain: 30 },
  { goal: 'grow', title: 'Grow', says: 'Sell more. The ads may eat all the profit of an order.', plain: 40 },
]
const goalOf = (g: Goal) => GOALS.find((x) => x.goal === g)!
/** The target ACoS of a goal: a part of what a sale earns before ads (0 to 1), or a plain number when Nexus does not know it. */
export const acosFor = (g: Goal, earns: number | null): number => (earns == null ? goalOf(g).plain : Math.min(100, Math.max(5, adsGoalPct(earns * 100, ADS_GOAL_PART.simple[g]))))
/** What the rules aim at: the goal, or the own number where no goal is offered. null: nothing is typed yet. */
export const targetOf = (f: Pick<SimpleForm, 'goal' | 'acos'>, earns: number | null, noTax: boolean): number | null => (noTax ? readNumber(f.acos) : acosFor(f.goal, earns))
/** With the goals of Amazon closed, a goal that was picked before is closed too: the rate on eBay starts from Balance then, and it can be typed. */
export const sentForm = (f: SimpleForm, closed: boolean): SimpleForm => (closed && f.goal !== 'balance' ? { ...f, goal: 'balance' } : f)
/** "Try the rest": what is made already goes out of the form. The goal stays the one that was sent, also when it was closed. */
export const restOf = (sent: SimpleForm, done: { amazon: boolean; ebay: boolean }): Partial<SimpleForm> => ({ goal: sent.goal, ...(done.amazon ? { amazon: false } : {}), ...(done.ebay ? { ebay: false } : {}) })

/** What each of the four is for, its part of the budget, and its bid beside the start bid. */
export const FOUR: ReadonlyArray<{ id: string; role: string; title: string; kind: Plan['kind']; match: string; share: number; bid: number }> = [
  { id: 'q-auto', role: 'Auto', title: 'Find new searches', kind: 'auto', match: 'Auto', share: 0.34, bid: 0.8 }, { id: 'q-research', role: 'Broad', title: 'Try words', kind: 'keyword', match: 'Broad', share: 0.25, bid: 0.75 },
  { id: 'q-performance', role: 'Exact', title: 'Best words', kind: 'keyword', match: 'Exact', share: 0.25, bid: 1 }, { id: 'q-product-target', role: 'Products', title: 'Pages of others', kind: 'pat', match: 'PAT', share: 0.16, bid: 0.7 },
]
export interface Own { bid?: string; budget?: string }
export interface SimpleForm extends PlaceFormPart {
  /** The person wrote the name; it does not follow the products any more. */
  ownName: boolean
  amazon: boolean; ebay: boolean; goal: Goal
  /** The person's own target and its tick, where the tax of the market is not known and no goal is offered. */
  acos: string; sure: string
  bid: string; day: string
  /** Lines that got a number of their own. */
  own: Record<string, Own>
  /** '' = each listing gets its own rate. */
  rate: string
  ask: boolean; startAt: AdsStartAt
}
export const simpleStart = (): SimpleForm => ({ market: '', group: '', ownName: false, portfolio: '', products: [], amazon: true, ebay: true, goal: 'balance', acos: '', sure: '', bid: '', day: '12', own: {}, rate: '', ask: true, startAt: 'low' })
export const simpleNumbers = (_f: SimpleForm, n: { bid?: string; day?: string }): Partial<SimpleForm> => (n.bid !== undefined ? { bid: n.bid, own: {} } : {})

/** What all the names begin with, or the first one, cut at a word. */
export function nameOf(products: ReadonlyArray<Pick<Product, 'name' | 'sku'>>): string {
  const names = products.map((p) => (p.name || p.sku).replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!names.length) return ''
  const words = names.map((n) => n.split(' ')), same: string[] = []
  for (let i = 0; i < words[0]!.length && words.every((w) => w[i]?.toLowerCase() === words[0]![i]!.toLowerCase()); i++) same.push(words[0]![i]!)
  const tidy = (s: string) => s.replace(/[\s,;:|–-]+$/, ''), all = tidy(same.join(' ')), whole = all.length >= 3 ? all : names[0]!
  if (whole.length <= 40) return tidy(whole)
  return tidy(whole.slice(0, 41).replace(/\s+\S*$/, '') || whole.slice(0, 40))
}
export const ebayName = (f: Pick<SimpleForm, 'group' | 'market'>): string => `${f.group.trim()} | ${f.market} | eBay general`

const five = (ideas: readonly Idea[]): string[] => ideas.slice(0, 5).map((i) => i.text)
/** The four, with their words: five ideas to try, and the name of the product as the first exact word. */
export function simplePlans(f: SimpleForm, ideas: readonly Idea[], currency: string): Plan[] {
  const bid = amount(f.bid), day = amount(f.day), cents = unitsOf(currency), last = FOUR.length - 1, whole = Math.round((day ?? 0) * cents), parts = FOUR.map((x) => Math.round(whole * x.share))
  // The four budgets are the one budget, to the cent.
  parts[last] = whole - parts.slice(0, last).reduce((a, b) => a + b, 0)
  const words = (list: readonly string[], match: Word['match']) => addWords([], list.map((text): Word => ({ text, match, bid: '' })))
  return FOUR.map((x, i) => plan({
    id: x.id, kind: x.kind, match: x.match, name: `${f.group.trim()} | ${f.market} | ${x.role}`, job: x.title,
    bid: f.own[x.id]?.bid ?? (bid ? Math.max(LEAST_BID, Math.round(bid * x.bid * 100) / 100).toFixed(2) : ''), budget: f.own[x.id]?.budget ?? (day ? (parts[i]! / cents).toFixed(2) : ''),
    words: x.id === 'q-research' ? words(five(ideas), 'BROAD') : x.id === 'q-performance' ? words(typedWords(f.group.toLowerCase()).slice(0, 1), 'EXACT') : [],
  }))
}
export const simpleBody = (f: SimpleForm, plans: readonly Plan[], acos: number) => launchBody({ maker: 'simple', market: f.market, group: f.group, portfolioId: f.portfolio, products: f.products, plans, rules: f.ask ? withStart(noRules(), plans) : null, goal: { acos: String(acos), ask: f.ask, least: '', most: '' }, startAt: f.startAt })

// ── eBay ─────────────────────────────────────────────────────────────────────

/** eBay has no site in the other markets of Amazon. */
export const hasEbay = (m: string): boolean => (MARKETS as readonly string[]).includes(m)
/** The listings of the picked products: a listing can stand under a variation or under the family. */
export const listingsOf = (f: Pick<SimpleForm, 'products'>, all: readonly Listing[]): Listing[] => { const ids = new Set(f.products.flatMap((p) => [p.id, ...(p.parentId ? [p.parentId] : [])])); return all.filter((l) => l.productId != null && ids.has(l.productId)) }
const whole = (part: number): string => `${Math.round(part * 100)}%`
/** The same goal is another part on eBay: the page says both, or only the one of eBay. Null: the person wrote the rate. */
export const ebayPart = (f: SimpleForm, earns: number | null): string | null => (f.rate.trim() ? null : `${f.amazon && earns != null ? `On Amazon the ads may take ${whole(ADS_GOAL_PART.simple[f.goal])} of what a sale earns. ` : ''}On eBay the rate is ${whole(ADS_GOAL_PART.simpleEbay[f.goal])} of what each listing earns.`)
export const ebayForm = (f: SimpleForm, mine: readonly Listing[]): EbayForm => ({ ...ebayStart('general'), market: f.market, name: ebayName(f), got: mine.map((l) => l.itemId), part: String(Math.round(ADS_GOAL_PART.simpleEbay[f.goal] * 100)), rates: f.rate.trim() ? Object.fromEntries(mine.map((l) => [l.itemId, f.rate.trim()])) : {}, ack: true, packs: f.ask ? ebayStart('general').packs : [] })
export const simpleEbay = (f: SimpleForm, mine: readonly Listing[]) => ebayBody('general', ebayForm(f, mine), mine)

// ── what holds it ────────────────────────────────────────────────────────────

export interface EbayNow { state: 'reading' | 'ready' | 'notRead'; account: string; mine: readonly Listing[] }
export function simpleStops(f: SimpleForm, plans: readonly Plan[], currency: string, e: EbayNow, noTax = false): Stop[] {
  const out: Stop[] = [], say = (id: string, step: string, words: string) => out.push({ id, step, words })
  if (!f.amazon && !f.ebay) say('shop', 'what', 'Pick Amazon or eBay first')
  if (!f.market) say('market', 'what', 'Pick a market')
  if (!f.products.length) say('products', 'what', 'No products yet. Add at least one')
  else if (!f.group.trim()) say('group', 'build', 'Give it a name')
  // Without rules nothing aims at a target.
  if (f.amazon && f.ask && noTax) { const s = ownStop(f, [5, 100]); if (s) say(s.id, 'goal', s.words) }
  if (f.amazon) { if (dayWhy(f.day, currency) || (amount(f.day) ?? 0) < 4) say('day', 'goal', `Four campaigns need a budget of ${money(4 * unitsOf(currency), currency)} a day or more`); else out.push(...planStops(plans, currency, 'build')) }
  if (f.ebay && f.products.length) {
    const s = sumOf(ebayForm(f, e.mine), e.mine), rate = f.rate.trim() ? readNumber(f.rate) : 2
    if (e.account) say('account', 'what', e.account)
    else if (e.state === 'reading') say('listings', 'what', 'One moment: Nexus is reading your eBay listings')
    else if (e.state === 'notRead') say('listings', 'what', 'Your eBay listings could not be read')
    else if (!e.mine.length) say('listings', 'what', 'These products have no eBay listing here: leave eBay out')
    else if (!s.mine.length) say('listings', 'what', 'Their eBay listings run in other campaigns: leave eBay out')
    if (rate == null || rate < 2 || rate > 100) say('rate', 'build', 'The rate for eBay is a number from 2 to 100')
  }
  return out
}

/** The answers of both shops as one start. Bids are raised and taken back at Amazon: that start is the one the window opens. */
export function together(a: Made | null, e: Made | null, name: string): Made | null {
  const all = [a, e].filter((x): x is Made => !!x)
  return all.length ? { ...(a ?? e)!, name, startId: a?.startId ?? e?.startId ?? null, lines: all.flatMap((m) => m.lines), ids: a?.ids ?? [], readBack: a?.readBack ?? null } : null
}
/** The same start in "Guided", where every name and word can be changed. */
export function toGuided(f: SimpleForm, plans: readonly Plan[], acos: number): GuidedForm {
  const g = guidedStart(), of = (id: string) => plans.find((p) => p.id === id)
  return { ...g, market: f.market, group: f.group, portfolio: f.portfolio, products: f.products, goal: { ...g.goal, acos: String(acos), ask: f.ask }, bid: f.bid, day: '', startAt: f.startAt, plans: guidedNames(f.group, g.plans).map((p) => ({ ...p, bid: of(p.id)?.bid ?? '', budget: of(p.id)?.budget ?? '' })), words: of('q-research')?.words ?? [] }
}
