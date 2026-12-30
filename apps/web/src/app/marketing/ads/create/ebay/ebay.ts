/**
 * A new campaign at eBay: General (a part of the price, only when it sells), Priority with the person's words, Priority where
 * eBay picks. What the form holds, what a rate means, what holds the start, and what is sent (`ebay-ads/builder/launch`). Pure.
 */
import { EBAY_TEST_ONLY, type AdsMaker } from '@nexus/shared/ads-makers'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { limitsFrom, type Limits } from '../../_shared/leaves'
import { money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import { currencyOf } from '../../rules-automation/bid/_shared/format'
import type { Made, MadeLine } from '../_makers/launch'
import { amount, bidWhy, dayWhy, LEAST_BID, type Block, type Stop, type Word } from '../_makers/plans'

export type Kind = 'general' | 'priority' | 'smart'
export type Tpl = 'margin' | 'clear' | 'hero' | 'defend'
export const MAKER_OF: Readonly<Record<Kind, AdsMaker>> = { general: 'ebay-general', priority: 'ebay-priority', smart: 'ebay-smart' }
/** The ready starts. `goal`: the word of the server; `part`: of what a sale earns; `noCost`: the rate where Nexus knows no cost. */
export const TPL: Readonly<Record<Tpl, { goal: string; name: string; what: string; part: string; noCost: number; days: number | null; packs: string[] }>> = {
  margin: { goal: 'catch_all', name: 'Protect the margin', what: 'eBay margin', part: '70', noCost: 5, days: null, packs: ['Fee % creep-down (CPS)', 'Click bleeder — remove ad (CPS)', 'Rate above break-even — repair (CPS)', 'Restock re-promote (CPS)'] },
  clear: { goal: 'clearance', name: 'Clear the stock', what: 'eBay clear stock', part: '100', noCost: 12, days: 30, packs: ['Click bleeder — remove ad (CPS)'] },
  hero: { goal: 'hero', name: 'Push the best', what: 'eBay best ones', part: '100', noCost: 5, days: null, packs: ['Keyword bleeder — pause (CPC)', 'Keyword bid-down on thin CTR (CPC)'] },
  defend: { goal: 'defend', name: 'Defend my place', what: 'eBay defend', part: '100', noCost: 5, days: null, packs: ['Keyword bleeder — pause (CPC)'] },
}
export const tplOf = (v: string | null, kind: Kind): Tpl | null => { const t = (v && ({ catch_all: 'margin', clearance: 'clear' } as Record<string, Tpl>)[v]) || (v as Tpl | null); return t && t in TPL && (kind === 'general' ? t === 'margin' || t === 'clear' : kind === 'priority' && (t === 'hero' || t === 'defend')) ? t : null }
/** The rules that can come along, by the name the server knows them by. They only propose. */
export const PACKS: Readonly<Record<Kind, ReadonlyArray<{ key: string; title: string; says: string }>>> = {
  general: [
    { key: 'Fee % creep-down (CPS)', title: 'The rate goes down when it costs too much', says: 'Over 20% of the sales in 14 days: rate 10% lower, never under 2%. Waits 3 days.' }, { key: 'Click bleeder — remove ad (CPS)', title: 'Take out clicks without a sale', says: '30 clicks in 30 days and no sale: the listing leaves the campaign.' },
    { key: 'Rate above break-even — repair (CPS)', title: 'Rate over what a sale earns', says: 'It goes down to 80% of what a sale earns.' }, { key: 'Restock re-promote (CPS)', title: 'Back in stock, back in the ads', says: 'A listing with stock again is shown again.' },
  ],
  priority: [{ key: 'Keyword bleeder — pause (CPC)', title: 'Clicks, but no sale', says: '20 clicks in 30 days and no sale: the keyword is paused.' }, { key: 'Keyword bid-down on thin CTR (CPC)', title: 'Seen, but almost no clicks', says: '1,000 views in 14 days and under 2 clicks: bid 20% lower.' }],
  smart: [],
}

export interface Listing {
  itemId: string; title: string | null; priceCents: number | null; quantity: number | null; imageUrl: string | null; productId: string | null; productName: string | null
  /** The product with all its sizes. */
  family?: { id: string; name: string } | null
  /** What a sale earns before ads, as a part of the price: a rate over it loses money. null: no cost is known. */
  breakEvenPct: number | null
  breakEvenTax?: AdsTaxPair
  /** Why it is not known: `MISSING_RATE` is a cost without an exchange rate for the money of the listing. */
  economicsStatus?: string | null
  trailingSales30dCents: number
  conflict: { campaignId: string; campaignName: string; currentRatePct: number | null } | null
}
export interface RuleLine { brands: string; kind: string; from: string; to: string }
export interface Group { id: string; name: string; bid: string; words: Word[]; blocks: Block[] }
export interface EbayForm {
  market: string; name: string; ownName: boolean; from: string; to: string; tpl: Tpl | null
  by: 'hand' | 'rule'; rules: RuleLine[]; join: boolean; one: string
  way: 'own' | 'dyn'; cap: string; part: string; same: string; rates: Record<string, string>
  got: string[]; moves: string[]; why: string; ack: boolean
  find: boolean; ladder: { from: string; to: string; step: string; days: string }
  groups: Group[]; into: string; day: string; click: string; packs: string[]
}
export const emptyGroup = (id: string, name: string): Group => ({ id, name, bid: '0.30', words: [], blocks: [] })
export function ebayStart(kind: Kind, tpl: Tpl | null = null, today = new Date()): EbayForm {
  const t = tpl && TPL[tpl], end = t?.days ? new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + t.days)).toISOString().slice(0, 10) : ''
  return {
    market: '', name: '', ownName: false, from: '', to: end, tpl, by: tpl === 'margin' ? 'rule' : 'hand', rules: [], join: tpl === 'margin', one: tpl === 'margin' ? '5' : '', way: 'own', cap: '10', part: t?.part ?? '70', same: '', rates: {}, got: [], moves: [], why: '', ack: false,
    find: false, ladder: { from: '2', to: '8', step: '1', days: '7' }, groups: [emptyGroup('g1', 'Main')], into: 'g1', day: '5.00', click: '0.40', packs: t?.packs ?? PACKS[kind].slice(0, 1).map((p) => p.key),
  }
}

// ── markets, names ───────────────────────────────────────────────────────────

export const MARKETS = ['IT', 'DE', 'FR', 'ES', 'GB'] as const
export const siteOf = (m: string): string => `EBAY_${m}`
export const marketFrom = (v: string | null | undefined): string => { const m = (v ?? '').toUpperCase().replace(/^EBAY_/, '').replace(/^UK$/, 'GB'); return (MARKETS as readonly string[]).includes(m) ? m : '' }
export const NO_PRIORITY = 'eBay has no Priority campaigns in Spain'
const HUB: Readonly<Record<string, string>> = { IT: 'ebay.it', DE: 'ebay.de', FR: 'ebay.fr', ES: 'ebay.es', GB: 'ebay.co.uk' }
export const hubOf = (m: string): string => `www.${HUB[m] ?? 'ebay.com'}/sh/mkt/marketing/campaigns`
/** Where eBay gives ideas for the rate and the bids of a campaign. */
export const GIVES_IDEAS = new Set(['DE', 'GB'])
export const currencyAt = (m: string): string => currencyOf(m)
const WHAT: Readonly<Record<Kind, string>> = { general: 'eBay General', priority: 'eBay keywords', smart: 'eBay picks' }
/** "Alfa glove | IT | eBay General 012": the product when there is one, and the number the server counts. eBay takes 80 letters. */
export function nameIdea(kind: Kind, f: Pick<EbayForm, 'market' | 'tpl' | 'by'>, products: ReadonlyArray<string | null>, suggested: string | null): string {
  const one = [...new Set(products.filter((p): p is string => !!p))], n = /-(\d+)$/.exec(suggested ?? '')?.[1], tail = ` | ${f.market} | ${f.tpl ? TPL[f.tpl].what : WHAT[kind]}${n ? ` ${n}` : ''}`
  return `${(f.by === 'hand' && one.length === 1 ? one[0]! : f.by === 'rule' ? 'By a rule' : one.length ? `${one.length} products` : 'New').slice(0, 80 - tail.length).trim()}${tail}`
}

// ── rates ────────────────────────────────────────────────────────────────────

const round1 = (n: number) => Math.round(n * 10) / 10
/** Two campaigns of General cannot hold one listing: it stays where it is, unless the person moves it. */
export const comesAlong = (f: Pick<EbayForm, 'moves'>, l: Listing): boolean => !l.conflict || f.moves.includes(l.itemId)
/** What a sale of it leaves for ads, both numbers; null: no cost is known. */
export const leavesOf = (l: Pick<Listing, 'breakEvenPct' | 'breakEvenTax'>): Limits | null => limitsFrom(l.breakEvenPct, l.breakEvenTax)
/** It has its cost, but there is no exchange rate for the money of the listing: to add a cost would not help. */
export const noRate = (l: Pick<Listing, 'breakEvenPct' | 'economicsStatus'>): boolean => l.breakEvenPct == null && l.economicsStatus === 'MISSING_RATE'
/** Its rate may still be held back: the server keeps a limit for a listing without an exchange rate, and asks for a reason over it. */
export const mayNeedWhy = (s: Pick<Sum, 'over' | 'blind'>): boolean => s.over.length > 0 || s.blind.some(noRate)
/** The rate of a listing whose limit Nexus does not know. */
const plainRate = (f: Pick<EbayForm, 'tpl'>): number => (f.tpl ? TPL[f.tpl].noCost : 5)
/**
 * Without a rate of its own: the one rate for all, when there is one; else a part of the lower number, or the plain one when Nexus does not know its cost. When only the tax is not known,
 * the plain one or the part of the limit of today, whichever is less: a missing tax rate never makes a rate higher.
 */
export function rateText(f: Pick<EbayForm, 'rates' | 'same' | 'part' | 'tpl'>, l: Listing): string {
  const l1 = leavesOf(l), partOf = (most: number) => Math.min(100, Math.max(2, round1((most * (readNumber(f.part) ?? 0)) / 100)))
  return f.rates[l.itemId] ?? (f.same?.trim() ? f.same : !l1 ? String(plainRate(f)) : l1.safe !== null ? partOf(l1.safe).toFixed(1) : partOf(l1.first) < plainRate(f) ? partOf(l1.first).toFixed(1) : String(plainRate(f)))
}
export const rateWhy = (v: string): string | null => { const n = readNumber(v); return n != null && n >= 2 && n <= 100 ? null : 'From 2 to 100%' }
/** The highest rate this listing can get: its own one, or the limit of eBay's. */
export const worst = (f: EbayForm, l: Listing): number => (f.way === 'dyn' ? readNumber(f.cap) : readNumber(rateText(f, l))) ?? 0
export interface Sum { mine: Listing[]; stays: Listing[]; over: Listing[]; blind: Listing[]; soldCents: number; monthCents: number }
export function sumOf(f: EbayForm, picked: readonly Listing[]): Sum {
  const mine = picked.filter((l) => comesAlong(f, l)), sold = (l: Listing) => l.trailingSales30dCents
  return { mine, stays: picked.filter((l) => !comesAlong(f, l)), over: mine.filter((l) => l.breakEvenPct != null && worst(f, l) > l.breakEvenPct), blind: mine.filter((l) => l.breakEvenPct == null), soldCents: mine.reduce((a, l) => a + sold(l), 0), monthCents: mine.reduce((a, l) => a + Math.round((sold(l) * (readNumber(rateText(f, l)) ?? 0)) / 100), 0) }
}
/** Its steps and days, as the server walks them. */
export function ladderOf(l: EbayForm['ladder']): { steps: number; days: number } | null {
  const [a, b, s, d] = [l.from, l.to, l.step, l.days].map(readNumber)
  return a != null && b != null && s != null && d != null && a >= 2 && b <= 100 && a < b && s > 0 && d >= 1 ? { steps: Math.ceil(round1(b - a) / s) + 1, days: (Math.ceil(round1(b - a) / s) + 1) * Math.round(d) } : null
}

// ── what holds the start ─────────────────────────────────────────────────────

/** eBay's least bid for a word. */
export const LEAST_WORD = 0.05
export const wordWhy = (v: string, currency: string): string | null => bidWhy(v, currency, LEAST_WORD)
const day = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const todayOf = (now = new Date()): string => day(now)
export const nextDay = (now = new Date()): string => day(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
export const daysWhy = (f: Pick<EbayForm, 'from' | 'to'>, today: string): string | null => (f.from && f.from < today ? 'The first day is over' : f.to && f.to <= (f.from || today) ? 'The last day has to be after the first one' : null)
export const ruleSays = (r: RuleLine): boolean => !!(r.brands.trim() || r.kind || r.from.trim() || r.to.trim())
export interface Around { today: string; /** eBay refuses this account; '' when it may. */ account: string; many: boolean; seen: boolean }
export function ebayStops(kind: Kind, f: EbayForm, picked: readonly Listing[], a: Around): Stop[] {
  const cur = currencyAt(f.market), out: Stop[] = [], say = (id: string, step: string, words: string) => out.push({ id, step, words }), rule = kind === 'general' && f.by === 'rule', s = sumOf(f, picked)
  if (a.account) say('account', 'name', a.account)
  if (!f.name.trim()) say('name', 'name', 'Give the campaign a name')
  if (!f.market) say('market', 'name', 'Pick a market')
  if (kind !== 'general' && f.market === 'ES') say('spain', 'name', NO_PRIORITY)
  const days = daysWhy(f, a.today)
  if (days) say('days', 'name', days)
  if (rule) {
    if (!f.rules.length) say('rule', 'which', 'No rule yet: nothing fits')
    else if (f.rules.some((r) => !ruleSays(r))) say('rule', 'which', 'A rule says nothing yet: fill it in, or take it away')
    if (rateWhy(f.one)) say('one', 'rate', 'The rate is a number from 2 to 100')
    if (f.way === 'dyn' && rateWhy(f.cap)) say('cap', 'rate', 'The limit is a number from 2 to 100')
  } else if (kind === 'general') {
    if (!s.mine.length) say('listings', 'listings', picked.length ? 'All picked listings are in other campaigns' : 'No listings yet. Add at least one')
    if (f.way === 'dyn' && rateWhy(f.cap)) say('cap', 'rates', 'The limit is a number from 2 to 100')
    if (f.way === 'own' && s.mine.some((l) => rateWhy(rateText(f, l)))) say('rates', 'rates', 'A rate is not right: from 2 to 100%')
    if (f.way === 'own' && f.find && !ladderOf(f.ladder)) say('ladder', 'rates', 'The rate finder: from 2 up to 100, a step over 0, at least 1 day')
    if (s.blind.length && !f.ack) say('blind', 'rates', `Nexus does not know what a sale of ${s.blind.length === 1 ? '1 listing' : `${s.blind.length} listings`} earns: tick “I know” under the rates`)
  } else {
    if (!picked.length) say('listings', 'listings', 'No listings yet. Add at least one')
    if (dayWhy(f.day, cur)) say('day', 'budget', `eBay takes ${dayWhy(f.day, cur)!.toLowerCase()}`)
    if (kind === 'smart' && bidWhy(f.click, cur)) say('click', 'budget', `The highest price of a click is ${bidWhy(f.click, cur)!.toLowerCase()}`)
    if (kind === 'priority') {
      const empty = f.groups.filter((g) => !g.words.length)
      if (empty.length === f.groups.length) say('words', 'words', 'No words yet. Add at least one')
      else if (empty.length) say('words', 'words', `The group “${empty[0]!.name}” has no words: add some, or take it away`)
      if (f.groups.some((g) => !g.name.trim()) || new Set(f.groups.map((g) => g.name.trim().toLowerCase())).size < f.groups.length) say('groups', 'words', 'Each ad group needs a name of its own')
      if (f.groups.some((g) => wordWhy(g.bid, cur) || g.words.some((w) => w.bid.trim() && wordWhy(w.bid, cur)))) say('bids', 'words', `The lowest bid of a word is ${money(Math.round(LEAST_WORD * unitsOf(cur)), cur)}`)
    }
  }
  if (a.many && !a.seen) say('many', 'start', '25 campaigns run here already: tick “I have seen this”')
  return out
}
/** How ready it is, from 0 to 100, and what would make it better. */
export function readyOf(kind: Kind, f: EbayForm, picked: readonly Listing[], stops: number): { score: number; todo: string[] } {
  const s = sumOf(f, picked), hand = kind === 'general' && f.by === 'hand', todo: string[] = []
  let score = 100
  if (stops) { score -= 40; todo.push('Repair the red lines') }
  if (hand && s.mine.length && s.blind.length) { score -= Math.round((s.blind.length / s.mine.length) * 30); todo.push(s.blind.every(noRate) ? 'An exchange rate is missing' : 'Add the missing cost') }
  if (PACKS[kind].length && !f.packs.length) { score -= 15; todo.push('Take a rule along') }
  if (hand && s.over.length) { score -= 15; todo.push('Bring the rates under what a sale earns') }
  return { score: Math.max(0, score), todo }
}

// ── the request, the answer ──────────────────────────────────────────────────

export const ruleBody = (r: RuleLine) => { const brands = r.brands.split(',').map((b) => b.trim()).filter(Boolean), from = readNumber(r.from), to = readNumber(r.to); return { ...(brands.length ? { brands } : {}), ...(r.kind ? { categoryIds: [r.kind] } : {}), ...(from != null ? { minPrice: from } : {}), ...(to != null ? { maxPrice: to } : {}) } }
export function ebayBody(kind: Kind, f: EbayForm, picked: readonly Listing[]) {
  const cents = (v: string) => Math.round((amount(v) ?? 0) * unitsOf(currencyAt(f.market))), why = f.why.trim(), asks = kind === 'general' && f.by === 'hand' && mayNeedWhy(sumOf(f, picked))
  const base = { goal: f.tpl ? TPL[f.tpl].goal : kind === 'general' ? 'catch_all' : 'hero', name: f.name.trim(), marketplace: siteOf(f.market), startDate: f.from || null, endDate: f.to || null, rulePacks: f.packs.filter((k) => PACKS[kind].some((p) => p.key === k)), ...(asks && why ? { override: { reason: why } } : {}) }
  const go = (l: Listing) => ({ listingId: l.itemId, resolution: l.conflict ? (f.moves.includes(l.itemId) ? 'move' as const : 'skip' as const) : 'include' as const }), dyn = { adRateStrategy: 'DYNAMIC' as const, dynamicCapPct: readNumber(f.cap) }
  if (kind === 'general' && f.by === 'rule') return { ...base, ...(f.way === 'dyn' ? dyn : { adRateStrategy: 'FIXED' as const }), ratePct: readNumber(f.one), items: [], criterion: { autoSelectFutureInventory: f.join, selectionRules: f.rules.map((r) => { const b = ruleBody(r); return { ...b, ...(b.categoryIds ? { categoryScope: 'ITEM' } : {}) } }) } }
  if (kind === 'general') return f.way === 'dyn' ? { ...base, ...dyn, items: picked.map(go) } : { ...base, items: picked.map((l) => ({ ...go(l), ratePct: readNumber(rateText(f, l)) })), ...(f.find ? { rateDiscovery: { floorPct: readNumber(f.ladder.from), capPct: readNumber(f.ladder.to), stepPct: readNumber(f.ladder.step), dwellDays: readNumber(f.ladder.days) } } : {}) }
  const items = picked.map((l) => ({ listingId: l.itemId, resolution: 'include' as const })), pay = { dailyBudgetCents: cents(f.day), items }
  if (kind === 'smart') return { ...base, targetingType: 'SMART' as const, maxCpcCents: cents(f.click), ...pay }
  return {
    ...base, targetingType: 'MANUAL' as const, ...pay, attachAdGroupName: (f.groups.find((g) => g.id === f.into) ?? f.groups[0])?.name.trim(),
    adGroups: f.groups.map((g) => ({ name: g.name.trim(), defaultBidCents: cents(g.bid), keywords: g.words.map((w) => ({ text: w.text, matchType: w.match, bidCents: cents(w.bid.trim() ? w.bid : g.bid) })), negatives: g.blocks.map((b) => ({ text: b.text, matchType: b.match })) })),
  }
}
interface Line { key?: string; listingId?: string; ok?: boolean; blocked?: string | null; error?: string | null; warning?: string | null; /** A listing that was to move: back in its old campaign, or in none. */ now?: 'old' | 'none' }
export interface EbayAnswer { ok?: boolean; error?: string; mode?: string; campaignId?: string; externalCampaignId?: string | null; startId?: string; endDateError?: string | null; /** It has another daily budget at eBay than asked for. */ keeps?: string | null; moveResults?: Line[]; promoteResults?: Line[]; keywordResults?: Line[]; groupResults?: Array<{ name: string; error?: string }> }
/** What eBay did not take of it, each with its reason. */
export function notTaken(a: EbayAnswer, title: (id: string) => string | null): Array<{ what: string; name: string; why: string }> {
  const bad = (what: string, l: Line[] | undefined, name = (k: string) => k) => (l ?? []).filter((r) => r.ok === false).map((r) => ({ what, name: name(r.key ?? r.listingId ?? ''), why: r.blocked ?? r.error ?? 'eBay did not take it' })), listing = (k: string) => title(k) ?? k
  return [...(a.endDateError ? [{ what: 'Last day', name: 'The last day', why: a.endDateError }] : []), ...bad('Move', a.moveResults, listing), ...(a.groupResults ?? []).filter((g) => g.error).map((g) => ({ what: 'Ad group', name: g.name, why: g.error! })), ...bad('Listing', a.promoteResults, listing), ...bad('Keyword', a.keywordResults)]
}
export function ebayMade(a: EbayAnswer, about: { name: string; dayCents: number | null; currency: string }, bad: number): Made {
  const live = a.mode === 'live', none = (a.moveResults ?? []).filter((m) => m.now === 'none').length, line: MadeLine = { key: a.campaignId ?? 'new', name: about.name, channel: 'ebay', state: !live ? 'kept' : bad ? 'part' : 'arrived', says: !live ? EBAY_TEST_ONLY : bad ? `${bad} ${bad === 1 ? 'part was' : 'parts were'} not taken. See the list below${none ? `. ${none} ${none === 1 ? 'listing has' : 'listings have'} no ad now` : ''}${a.keeps ? `. ${a.keeps}` : ''}` : a.keeps ?? '' }
  return { ...about, startId: a.startId ?? null, startAt: 'full', lines: [line], ids: live && a.campaignId ? [a.campaignId] : [], readBack: null }
}

// ── the draft of before ──────────────────────────────────────────────────────

/** The old pages kept a draft in the browser. It is taken over once; what it does not say keeps its start. */
export const oldDraftKey = (kind: Kind, market: string): string => `ebay-builder-draft:${{ general: 'general', priority: 'priority-manual', smart: 'priority-smart' }[kind]}:${siteOf(market)}`
export function fromOld(kind: Kind, text: string | null): EbayForm | null {
  let p: Record<string, any> | null = null // eslint-disable-line @typescript-eslint/no-explicit-any
  try { p = text ? JSON.parse(text) : null } catch { return null }
  if (!p || p.v !== 1) return null
  const start = ebayStart(kind, tplOf(p.template ?? null, kind)), s = (v: unknown, or = '') => (typeof v === 'string' ? v : or), list = (v: unknown): any[] => (Array.isArray(v) ? v : []) // eslint-disable-line @typescript-eslint/no-explicit-any
  const rules = list(p.criterion?.rules).flatMap((r): RuleLine[] => { const base = { brands: list(r.brands).join(', '), from: s(r.minPrice), to: s(r.maxPrice) }, kinds = list(r.categoryIds).map(String); return kinds.length ? kinds.map((k) => ({ ...base, kind: k })) : [{ ...base, kind: '' }] })
  const groups = list(p.adGroups).map((g, i): Group => ({ id: `g${i + 1}`, name: s(g.name, `Group ${i + 1}`), bid: s(g.defaultBidEur, '0.30'), words: list(g.seeds).filter((x) => x.on).map((x) => ({ text: String(x.text), match: x.matchType === 'EXACT' || x.matchType === 'BROAD' ? x.matchType : 'PHRASE', bid: s(x.bidEur) })), blocks: s(g.negativesText).split('\n').map((t) => t.trim()).filter(Boolean).map((t) => ({ text: t, match: g.negMatch === 'PHRASE' ? 'PHRASE' as const : 'EXACT' as const })) }))
  const all = s(p.globalRate), picked = list(p.selected).map(String), resolved = (p.resolutions ?? {}) as Record<string, string>
  return {
    ...start, market: marketFrom(s(p.marketplace)), name: s(p.name), ownName: !!s(p.name).trim(), from: s(p.startDate), to: s(p.endDate), by: p.targetingMode === 'rules' ? 'rule' : 'hand', rules, join: !!p.criterion?.autoSelectFutureInventory, one: s(p.campaignRatePct, start.one), way: p.adRateStrategy === 'DYNAMIC' ? 'dyn' : 'own', cap: s(p.dynamicCapPct, '10'),
    got: picked, moves: picked.filter((id) => resolved[id] === 'move'), same: all, rates: { ...(all ? Object.fromEntries(picked.map((id) => [id, all])) : {}), ...((p.perRate ?? {}) as Record<string, string>) }, ack: list(p.acks).includes('missing-cost'),
    find: !!p.rateDiscovery?.on, ladder: { from: s(p.rateDiscovery?.floorPct, '2'), to: s(p.rateDiscovery?.capPct, '8'), step: s(p.rateDiscovery?.stepPct, '1'), days: s(p.rateDiscovery?.dwellDays, '7') },
    ...(groups.length ? { groups, into: groups.find((g) => g.name === p!.attachGroup)?.id ?? 'g1' } : {}), day: s(p.budgetEur, '5.00'), click: s(p.maxCpcEur, '0.40'), packs: list(p.rulePacks).map(String),
  }
}

// ── the families of the picker ───────────────────────────────────────────────

export interface Family { key: string; name: string; imageUrl: string | null; list: Listing[] }
/** Listings that share a product stand under it: the same thing for sale under several titles. */
export function families(list: readonly Listing[]): Family[] {
  const by = new Map<string, Family>()
  for (const l of list) { const key = l.family?.id ?? l.productId ?? l.itemId, f = by.get(key) ?? { key, name: l.family ? l.family.name : l.productId ? l.productName ?? l.title ?? l.itemId : l.title ?? l.itemId, imageUrl: l.imageUrl, list: [] }; f.list.push(l); f.imageUrl ??= l.imageUrl; by.set(key, f) }
  return [...by.values()].sort((a, b) => b.list.reduce((s, l) => s + l.trailingSales30dCents, 0) - a.list.reduce((s, l) => s + l.trailingSales30dCents, 0) || a.name.localeCompare(b.name))
}
/** The one of a family that sold the most in 30 days; none when nothing sold, or when there is no other. */
export const bestOf = (f: Family): Listing | null => { const top = f.list.reduce((a, l) => (l.trailingSales30dCents > a.trailingSales30dCents ? l : a), f.list[0]!); return f.list.length > 1 && top.trailingSales30dCents > 0 ? top : null }
export const bests = (list: readonly Family[]): Listing[] => list.flatMap((f) => (f.list.length === 1 ? f.list : bestOf(f) ? [bestOf(f)!] : []))
/** Numbers and parts of a title, one on each line. */
export function findTyped(text: string, all: readonly Listing[]): { hit: Listing[]; miss: string[] } {
  const lines = [...new Set(text.split(/[\n,;]/).map((t) => t.trim()).filter(Boolean))], hits = lines.map((t) => all.filter((l) => l.itemId === t || (l.title ?? '').toLowerCase().includes(t.toLowerCase())))
  return { hit: [...new Set(hits.flat())], miss: lines.filter((_, i) => !hits[i]!.length) }
}
export { LEAST_BID }
