/** "Copy what works": what the form holds, what is picked in the tree, the request, and the words of the server in small words. Pure. */
import type { AdsStartAt } from '@nexus/shared/ads-makers'
import { searchOptions } from '@/lib/option-search'
import { money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import type { SourceCampaign, SourceTree } from '../_start/sets'
import type { PlaceFormPart } from '../_makers/common'
import { bidWhy, dayWhy, signed, type Stop } from '../_makers/plans'
import type { Decided, PlanEdits } from './edits'

export type What = 'keywords' | 'negatives' | 'productTargets' | 'autoClauses' | 'bids' | 'budgets' | 'placementBidding'
export const WHAT: ReadonlyArray<{ key: What; label: string }> = [{ key: 'keywords', label: 'Words' }, { key: 'negatives', label: 'Blocked words' }, { key: 'productTargets', label: 'Products aimed at' }, { key: 'autoClauses', label: 'Automatic groups' }, { key: 'bids', label: 'Bids' }, { key: 'budgets', label: 'Budgets' }, { key: 'placementBidding', label: 'Places' }]
export type Mode = 'copy' | 'scale' | 'fixed'
/** `scale`: up or down by so many percent ("-20"). `fixed`: one amount for all. */
export interface How { mode: Mode; value: string }

export interface RateYes { from: string; to: string; rate: number }

export interface CopyForm extends PlaceFormPart {
  /** `group` is the word the copies get; `from` the one it stands for. */
  from: string
  /** The person wrote `from`: it does not follow the names any more. */
  ownFrom: boolean
  fromMarket: string
  /** Ad groups, the smallest thing that can be copied. */
  picked: string[]
  /** A saved set the campaigns were picked by. */
  setId: string | null
  what: Record<What, boolean>
  front: string; behind: string; more: Array<{ from: string; to: string }>
  bids: How; days: How; most: string
  /** Into a market with other money: what is typed (empty: the rate of Nexus), and the yes, which is for these two moneys and this number only. */
  rate: string; rateYes: RateYes | null
  edits: PlanEdits; decided: Decided
  startAt: AdsStartAt
  keepSet: boolean; setName: string
}
export const copyStart = (): CopyForm => ({
  market: '', group: '', portfolio: '', products: [], from: '', ownFrom: false, fromMarket: '', picked: [], setId: null,
  what: { keywords: true, negatives: true, productTargets: true, autoClauses: true, bids: true, budgets: true, placementBidding: true },
  front: '', behind: '', more: [], bids: { mode: 'copy', value: '' }, days: { mode: 'copy', value: '' }, most: '', rate: '', rateYes: null, edits: {}, decided: {}, startAt: 'low', keepSet: false, setName: '',
})

// ── the tree ─────────────────────────────────────────────────────────────────

/** What the copies cannot be: they are built as Sponsored Products. null: it can be copied. */
export const otherKind = (c: Pick<SourceCampaign, 'adProduct'>): 'Brands' | 'Display' | null => (c.adProduct === 'SPONSORED_BRANDS' ? 'Brands' : c.adProduct === 'SPONSORED_DISPLAY' ? 'Display' : null)
const allIn = (tree: SourceTree | null): SourceCampaign[] => (tree?.portfolios ?? []).flatMap((p) => p.campaigns)
/** Of the campaigns that a link or a set names: which stay out, and why. */
export function leftOutWords(tree: SourceTree | null, campaignIds: readonly string[]): string | null {
  const on = new Set(campaignIds), out = allIn(tree).filter((c) => on.has(c.id) && otherKind(c)), names = out.slice(0, 3).map((c) => `“${c.name}”`)
  if (!out.length) return null
  return `${names.length > 1 && out.length <= 3 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(', ')}${out.length > 3 ? ` and ${out.length - 3} more` : ''} ${out.length === 1 ? `is a ${otherKind(out[0]!)} campaign` : 'are Brands or Display campaigns'}. Only Sponsored Products can be copied: make ${out.length === 1 ? 'that one with its' : 'those with their'} own maker.`
}
export interface Picked { campaigns: SourceCampaign[]; groups: string[]; words: number; blocked: number; ads: number; day: number; /** Only a part of a campaign was picked. */ part: boolean }
export function pickedOf(tree: SourceTree | null, ids: readonly string[]): Picked {
  const on = new Set(ids), out: Picked = { campaigns: [], groups: [], words: 0, blocked: 0, ads: 0, day: 0, part: false }
  for (const c of allIn(tree)) {
    if (otherKind(c)) continue
    const mine = c.adGroups.filter((g) => on.has(g.id))
    if (!mine.length) continue
    out.campaigns.push(c); out.day += c.dailyBudget ?? 0
    if (mine.length < c.adGroups.length) out.part = true
    for (const g of mine) { out.groups.push(g.id); out.words += g.positives; out.blocked += g.negatives; out.ads += g.productAds }
  }
  return out
}
export const groupsOf = (tree: SourceTree | null, campaignIds: readonly string[]): string[] => { const on = new Set(campaignIds); return allIn(tree).filter((c) => on.has(c.id) && !otherKind(c)).flatMap((c) => c.adGroups.map((g) => g.id)) }
/** A word can name the portfolio, the campaign, or both. */
export const findIn = (tree: SourceTree, q: string): SourceTree['portfolios'] => (q.trim() ? tree.portfolios.map((p) => ({ ...p, campaigns: searchOptions(q, p.campaigns, (c) => `${p.name} ${c.name}`) })).filter((p) => p.campaigns.length > 0) : tree.portfolios)

// ── names ────────────────────────────────────────────────────────────────────

/** Words that say what a campaign does, never which product it is for. */
const JOBS = new Set('IT DE FR ES UK GB NL SE PL BE IE TR US SP SB SD AUTO MANUAL BROAD PHRASE EXACT BMM PAT DEF CLOSE LOOSE SUBSTITUTE SUBSTITUTES COMPLEMENT COMPLEMENTS BRAND CATEGORY COMPETITOR PRODUCT TARGET TARGETING TARGETS RESEARCH PERFORMANCE ADS AD GROUP CAMPAIGN KEYWORD KEYWORDS KEY SV V1 V2 ALL ASIN ASINS'.split(' '))
/** The word that stands in the most names: this is what has to be another one in the copies. '' when no word is in half of them. */
export function productWord(names: readonly string[]): { word: string; in: number } {
  const seen = new Map<string, { word: string; at: Set<number> }>()
  names.forEach((name, i) => {
    for (const raw of name.split(/[-_|\s"]+/)) {
      const w = raw.replace(/[^\p{L}\p{N}]/gu, ''), k = w.toUpperCase()
      if (w.length < 3 || /^\d+$/.test(w) || JOBS.has(k)) continue
      const s = seen.get(k) ?? { word: w, at: new Set<number>() }; s.at.add(i); seen.set(k, s)
    }
  })
  let best = { word: '', in: 0 }
  for (const s of seen.values()) if (s.at.size > best.in || (s.at.size === best.in && s.word.length > best.word.length)) best = { word: s.word, in: s.at.size }
  return best.in >= Math.max(1, Math.ceil(names.length / 2)) ? best : { word: '', in: 0 }
}
/** Its names, by what is written in the form, before the server has looked. */
export function newNames(names: readonly string[], f: Pick<CopyForm, 'from' | 'group' | 'front' | 'behind' | 'more'>): string[] {
  const swap = (s: string, from: string, to: string) => (from.trim() ? s.replace(new RegExp(from.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), () => to) : s)
  return names.map((n) => `${f.front}${f.more.reduce((a, m) => swap(a, m.from, m.to), swap(n, f.from, f.group.trim() || f.from))}${f.behind}`)
}
export type NameState = 'free' | 'used' | 'twice' | 'same'
export function nameStates(list: ReadonlyArray<{ from: string; to: string }>, live: ReadonlySet<string>): NameState[] {
  const n = new Map<string, number>(), key = (s: string) => s.trim().toLowerCase()
  for (const x of list) n.set(key(x.to), (n.get(key(x.to)) ?? 0) + 1)
  return list.map((x) => (live.has(key(x.to)) ? 'used' : (n.get(key(x.to)) ?? 0) > 1 ? 'twice' : key(x.from) === key(x.to) ? 'same' : 'free'))
}

// ── the request ──────────────────────────────────────────────────────────────

const policy = (h: How, cents: boolean): { mode: Mode; value: number } | undefined => {
  const n = h.mode === 'scale' ? signed(h.value) : readNumber(h.value)
  return h.mode === 'copy' || n == null ? undefined : { mode: h.mode, value: h.mode === 'scale' ? 100 + n : cents ? Math.round(n * 100) : n }
}
/** The rate the person said yes to, for these two moneys. */
export const yesRate = (f: Pick<CopyForm, 'rateYes'>, from: string, to: string): number | null => (f.rateYes && f.rateYes.from === from && f.rateYes.to === to && f.rateYes.rate > 0 ? f.rateYes.rate : null)
/** 100 kr is not €100: an amount that is copied, or moved by a percent, needs a rate. One the person typed does not. */
export const needsRate = (f: Pick<CopyForm, 'bids' | 'days' | 'what'>, from: string, to: string): boolean => !!from && !!to && from !== to && !(f.bids.mode === 'fixed' && f.what.bids && f.days.mode === 'fixed')
export const copyBody = (f: CopyForm, p: Picked, from = '', to = '') => ({
  source: { campaignIds: p.campaigns.map((c) => c.id), adGroupIds: p.groups, marketplace: f.fromMarket }, sourceProductToken: f.from.trim(), productToken: f.group.trim(),
  asins: f.products.map((x) => x.asin || x.sku).filter(Boolean), marketplace: f.market, portfolioId: f.portfolio || undefined, dailyBudgetCapEur: readNumber(f.most) ?? undefined,
  edits: f.edits, acceptSharedTargets: Object.keys(f.decided).filter((k) => f.decided[k] === 'accept').sort(),
  naming: { prefix: f.front, suffix: f.behind, replacements: f.more.filter((m) => m.from.trim()) }, include: f.what, bidPolicy: policy(f.bids, true), budgetPolicy: policy(f.days, false),
  ...(f.setId ? { setId: f.setId } : {}), ...(needsRate(f, from, to) && yesRate(f, from, to) ? { exchangeRate: yesRate(f, from, to)! } : {}),
})
const pctWhy = (v: string): string | null => { const n = signed(v); return n == null || n === 0 ? 'Type a number, for example -20 or 10' : n <= -100 ? 'It has to be over -100' : null }
export const howWhy = (h: How, what: 'bid' | 'day', currency: string): string | null => (h.mode === 'copy' ? null : h.mode === 'scale' ? pctWhy(h.value) : what === 'bid' ? bidWhy(h.value, currency) : dayWhy(h.value, currency))
/** What the page itself can say; the rest is asked from the server (`stopWords`). */
export function copyStops(f: CopyForm, p: Picked, currency: string, from = ''): Stop[] {
  const out: Stop[] = []
  if (!p.campaigns.length) out.push({ id: 'source', step: 'from', words: 'Pick a campaign to copy' })
  if (!f.from.trim() || !f.group.trim()) out.push({ id: 'words', step: 'what', words: 'Say which word becomes which' })
  if (!f.market) out.push({ id: 'market', step: 'to', words: 'Pick a market' })
  if (!f.products.length) out.push({ id: 'products', step: 'to', words: 'No products yet. Add at least one' })
  if (howWhy(f.bids, 'bid', currency)) out.push({ id: 'bids', step: 'to', words: 'The number for the bids is not right' })
  if (howWhy(f.days, 'day', currency)) out.push({ id: 'days', step: 'to', words: 'The number for the budgets is not right' })
  if (f.most.trim() && dayWhy(f.most, currency)) out.push({ id: 'most', step: 'to', words: 'The most a day is not right' })
  if (f.market && needsRate(f, from, currency) && !yesRate(f, from, currency)) out.push({ id: 'money', step: 'to', words: `The old campaigns are in ${from}, and the new ones in ${currency}: say yes to a rate, or type the amounts` })
  if (f.keepSet && !f.setName.trim()) out.push({ id: 'set', step: 'start', words: 'Give the set a name' })
  return out
}

// ── the server says it in its own words ──────────────────────────────────────

const n = (s: string, re: RegExp): number => Number(re.exec(s)?.[1] ?? 0)
const many = (k: number, one: string, more: string) => `${k} ${k === 1 ? one : more}`
/** Why it does not start. `id` says which part of the page repairs it. A sentence nobody knows stands as it is. */
export function stopWords(blocker: string, f: Pick<CopyForm, 'group' | 'most'>, day: number, currency: string): Stop {
  if (/bid against campaigns you already run/i.test(blocker)) { const k = n(blocker, /^(\d+)/); return { id: 'fights', step: 'look', words: `${many(k, 'word is', 'words are')} in your own campaigns already: keep or leave out` } }
  if (/already exist in this marketplace/i.test(blocker)) { const k = n(blocker, /^(\d+)/); return { id: 'names', step: 'what', words: `${many(k, 'name is', 'names are')} used in this market already` } }
  if (/duplicate campaign name/i.test(blocker)) return { id: 'names', step: 'what', words: 'Two copies would have the same name' }
  if (/over the .* cap/i.test(blocker)) return { id: 'over', step: 'start', words: `It would cost ${money(Math.round(day * 100), currency)} a day, over your limit of ${money(Math.round((readNumber(f.most) ?? 0) * 100), currency)}` }
  if (/^other money:/i.test(blocker)) return { id: 'money', step: 'to', words: 'This market has other money: say yes to a rate, or type the amounts' }
  if (/no ASINs supplied/i.test(blocker)) return { id: 'products', step: 'to', words: 'No products yet. Add at least one' }
  if (/no longer in this plan/i.test(blocker)) return { id: 'stale', step: 'look', words: `${many(n(blocker, /^(\d+)/), 'change of yours is', 'changes of yours are')} for something that is not in the copy any more. Take back what you changed` }
  if (/no writable production Amazon Ads connection/i.test(blocker)) return { id: 'closed', step: 'to', words: 'Nexus may not write at Amazon in this market' }
  return { id: `server-${blocker.slice(0, 24)}`, words: blocker }
}
export interface Warn { id: string; words: string; to?: 'before' | 'look' }
/** What is good to know. null: the page says it itself already. */
export function warnWords(w: string, market: string): Warn | null {
  const again = /^(.*) was already replicated in this marketplace on (.+?) \(/.exec(w)
  if (again) return { id: 'again', to: 'before', words: `“${again[1]}” was copied to ${market} already on ${again[2]}. A second set bids against the first.` }
  if (/no write has ever reached Amazon/i.test(w)) return { id: 'first', words: `Nothing was ever sent to Amazon for ${market}. This would be the first: look at one campaign at Amazon afterwards.` }
  if (/also bought by your other products/i.test(w)) return { id: 'shared', words: `${many(n(w, /^(\d+)/), 'word is', 'words are')} bought by your other products too. That is allowed.` }
  if (/auto-targeting clause/i.test(w)) return { id: 'clauses', words: `${many(n(w, /^(\d+)/), 'automatic group is', 'automatic groups are')} not for Sponsored Products and cannot be copied.` }
  if (/will NOT be copied/i.test(w)) return null
  if (/match type Amazon does not accept for negatives/i.test(w)) return { id: 'broadblock', to: 'look', words: `${many(n(w, /^(\d+)/), 'blocked word is', 'blocked words are')} not exact or phrase. Amazon takes no other: they are not made.` }
  if (/word limit/i.test(w)) return { id: 'long', to: 'look', words: `${many(n(w, /^(\d+)/), 'blocked word is', 'blocked words are')} too long for Amazon (more than 4 words for phrase, 10 for exact). They are not made.` }
  if (/ad group\(s\) have no products/i.test(w)) return { id: 'noads', to: 'look', words: `${many(n(w, /^(\d+)/), 'ad group has', 'ad groups have')} no product: made, but shows nothing.` }
  if (/no positive targeting/i.test(w)) return { id: 'inert', to: 'look', words: `${many(n(w, /^(\d+)/), 'campaign aims', 'campaigns aim')} at nothing: made, but can never show.` }
  return { id: `w-${w.slice(0, 24)}`, words: w }
}
/** The bids that are at the lowest now, for example because an hourly plan holds them: a copy takes the bid of this moment. */
export const lowBids = (lines: ReadonlyArray<{ blocks: boolean; bidCents: number | null; out: boolean }>, currency: string): number => { const least = Math.round(0.02 * unitsOf(currency)); return lines.filter((l) => !l.blocks && !l.out && l.bidCents != null && l.bidCents <= least).length }

export type Show = 'all' | 'fight' | 'kw' | 'neg' | 'pat' | 'auto' | 'changed' | 'out'
type OneLine = { text: string; blocks: boolean; kind: string; auto: string | null; changed: boolean; out: boolean; rivals: unknown }
export const isAuto = (l: Pick<OneLine, 'auto' | 'kind'>): boolean => l.auto != null || l.kind === 'AUTO'
export const isWord = (l: Pick<OneLine, 'auto' | 'kind'>): boolean => !isAuto(l) && l.kind === 'KEYWORD'
export const SHOWS: ReadonlyArray<{ id: Show; label: string; is: (l: OneLine) => boolean }> = [
  { id: 'all', label: 'All', is: () => true }, { id: 'fight', label: 'Two want it', is: (l) => !!l.rivals }, { id: 'kw', label: 'Words', is: (l) => isWord(l) && !l.blocks }, { id: 'neg', label: 'Blocked', is: (l) => l.blocks },
  { id: 'pat', label: 'Products', is: (l) => !isWord(l) && !isAuto(l) && !l.blocks }, { id: 'auto', label: 'Automatic', is: (l) => isAuto(l) }, { id: 'changed', label: 'Changed', is: (l) => l.changed }, { id: 'out', label: 'Left out', is: (l) => l.out },
]
const CLAUSE: Readonly<Record<string, string>> = { CLOSE_MATCH: 'Close match', LOOSE_MATCH: 'Loose match', SUBSTITUTES: 'Similar products', COMPLEMENTS: 'Products bought with it' }
export const lineText = (l: Pick<OneLine, 'auto' | 'text'>): string => (l.auto ? CLAUSE[l.auto] ?? l.text : l.text)
