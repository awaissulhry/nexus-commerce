/** "Add keywords", "Aim at products", "Block words", "Block products": what is picked, and how it is sent. Pure (`one.vitest.test.ts`). */
import type { AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import type { AddResult } from '../../../_shared/adsWrite'
import type { Add } from '../../_manager/adds'
import { count, money, readNumber } from '../../_manager/format'
import { highestOf } from '../../_manager/lowest'
import { MATCH_WORDS } from '../../_manager/levels'
import { isProductNumber } from '../../_manager/small'

export type WordsKind = 'keywords' | 'products' | 'block' | 'block-products'
export type Match = 'exact' | 'phrase' | 'broad' | 'product'
export interface Picked { word: string; match: Match; bid: string }
export interface Into { ebay: boolean; campaignId: string; /** The campaign and the market at Amazon: a block goes there by them. */ shopId: string | null; market: string | null; group: { id: string; shopId?: string | null } | null }

export const blocks = (k: WordsKind) => k === 'block' || k === 'block-products'
export const aimsAtProducts = (k: WordsKind) => k === 'products' || k === 'block-products'
/** The kinds a shop has. eBay: only words. */
export const kindsOf = (ebay: boolean): ReadonlyArray<readonly [WordsKind, string]> => (ebay ? [['keywords', 'Keywords'], ['block', 'Block words']] : [['keywords', 'Keywords'], ['products', 'Products'], ['block', 'Block words'], ['block-products', 'Block products']])
/** A block takes no broad match; a product has none. */
export const matchesOf = (k: WordsKind): readonly Match[] => (aimsAtProducts(k) ? ['product'] : blocks(k) ? ['exact', 'phrase'] : ['exact', 'phrase', 'broad'])
export const lowestBid = (ebay: boolean) => (ebay ? 5 : 2)
/** Why a new bid cannot be sent: under what the shop takes, or over the most Amazon takes in euros. Null = it can. */
export function bidWrong(bid: number, ebay: boolean, currency: string | null): string | null {
  const cents = Math.round(bid * 100)
  if (cents < lowestBid(ebay)) return `The lowest bid is ${money(lowestBid(ebay), currency)}`
  const most = ebay || (currency ?? 'EUR') !== 'EUR' ? null : highestOf({ channel: 'AMAZON', market: 'IT' }, 'bid')
  return most != null && cents > most ? `The highest bid is ${money(most, currency)}` : null
}

/** One line each, or with commas; the same word twice is one. A product is its number. */
export function wordsIn(text: string, kind: WordsKind): string[] {
  const cut = aimsAtProducts(kind) ? /[\s,;]+/ : /[\n;]+/
  return [...new Set(text.split(cut).map((w) => (aimsAtProducts(kind) ? w.trim().toUpperCase() : w.trim().replace(/\s+/g, ' ').toLowerCase())).filter(Boolean))]
}
export const same = (a: Pick<Picked, 'word' | 'match'>, b: Pick<Picked, 'word' | 'match'>) => a.word.toLowerCase() === b.word.toLowerCase() && a.match === b.match
export const plus = (list: readonly Picked[], more: readonly Picked[]): Picked[] => more.reduce<Picked[]>((l, p) => (l.some((x) => same(x, p)) ? l : [...l, p]), [...list])

/** Why this line cannot be sent; null = it can. Said before anything goes to the shop. */
export function wrong(p: Picked, kind: WordsKind, ebay: boolean, currency: string | null): string | null {
  if (aimsAtProducts(kind)) { if (!isProductNumber(p.word)) return 'This is no product number of Amazon (B0…)' } else {
    const n = p.word.split(' ').length
    if (p.word.length > (ebay ? 100 : 80)) return `Longer than ${ebay ? 100 : 80} letters`
    if (n > 10) return 'More than 10 words'
    if (!ebay && kind === 'block' && p.match === 'phrase' && n > 4) return 'A blocked phrase has at most 4 words'
  }
  if (blocks(kind)) return null
  const bid = readNumber(p.bid)
  if (bid == null) return 'Type a bid'
  return bidWrong(bid, ebay, currency)
}

const MATCH = { exact: 'EXACT', phrase: 'PHRASE', broad: 'BROAD', product: 'PRODUCT' } as const
/** Amazon: one request for each line. `whole`: the block holds for the whole campaign. */
export function requestOf(p: Picked, kind: WordsKind, into: Into): Add {
  const bidEur = readNumber(p.bid)
  switch (kind) {
    case 'keywords': return { add: 'keyword', body: { adGroupId: into.group!.id, keywordText: p.word, matchType: MATCH[p.match], bidEur } }
    case 'products': return { add: 'product', body: { adGroupId: into.group!.id, kind: 'PRODUCT', value: p.word, bidEur } }
    case 'block-products': return { add: 'blockProduct', body: { adGroupId: into.group!.id, asin: p.word } }
    case 'block': return { add: 'blockWord', body: { externalCampaignId: into.shopId, ...(into.group ? { externalAdGroupId: into.group.shopId } : {}), keywordText: p.word, matchType: p.match === 'phrase' ? 'NEGATIVE_PHRASE' : 'NEGATIVE_EXACT', scope: into.group ? 'AD_GROUP' : 'CAMPAIGN', marketplace: into.market } }
  }
}
/** eBay takes all lines of an ad group in one request and answers for each. */
export const ebayRequest = (list: readonly Picked[], kind: WordsKind, into: Into): { path: string; body: Record<string, unknown> } => blocks(kind)
  ? { path: `/api/ebay-ads/campaigns/${encodeURIComponent(into.campaignId)}/negatives`, body: { adGroupId: into.group!.id, negatives: list.map((p) => ({ text: p.word, matchType: MATCH[p.match] })) } }
  : { path: `/api/ebay-ads/campaigns/${encodeURIComponent(into.campaignId)}/keywords`, body: { adGroupId: into.group!.id, keywords: list.map((p) => ({ text: p.word, matchType: MATCH[p.match], bidCents: Math.round(readNumber(p.bid)! * 100) })) } }

export interface Idea { word: string; why: string; bidCents?: number | null }
type Found = Pick<AdsManagerSearchLine, 'name' | 'currency' | 'via'> & { numbers: Pick<AdsManagerSearchLine['numbers'], 'clicks' | 'orders' | 'spendCents' | 'cpcCents'> }
/** Searches as ideas. The same search in two ad groups is one idea, with its numbers together; one that sold in any of them is no idea for a block. */
export function searchIdeas(lines: readonly Found[], kind: WordsKind): Idea[] {
  const at = new Map<string, { l: Found; clicks: number; orders: number; spend: number | null }>()
  for (const l of lines) {
    if (isProductNumber(l.name) !== aimsAtProducts(kind)) continue
    const word = aimsAtProducts(kind) ? l.name.toUpperCase() : l.name, was = at.get(word), n = l.numbers
    at.set(word, { l: was?.l ?? l, clicks: (was?.clicks ?? 0) + (n.clicks ?? 0), orders: (was?.orders ?? 0) + (n.orders ?? 0), spend: n.spendCents == null ? was?.spend ?? null : (was?.spend ?? 0) + n.spendCents })
  }
  return [...at].filter(([, x]) => !blocks(kind) || !x.orders).map(([word, { l, clicks, orders, spend }]) => ({
    word, bidCents: spend != null && clicks ? Math.round(spend / clicks) : l.numbers.cpcCents,
    why: blocks(kind) ? `${count(clicks)} ${clicks === 1 ? 'click' : 'clicks'}, no sale${spend == null ? '' : `, ${money(spend, l.currency)}`}` : `${count(orders)} ${orders === 1 ? 'order' : 'orders'}${l.via !== 'other' ? `, came in by ${MATCH_WORDS[l.via] ?? l.via}` : ''}`,
  }))
}

export interface Said { p: Picked; r: AddResult }
/** "3 added at Amazon, 1 saved in Nexus only, 2 refused". */
export function saidWords(said: readonly Said[], shop: string, test: boolean): string {
  const added = said.filter((s) => s.r.added).length, only = said.filter((s) => s.r.savedOnly).length, bad = said.length - added - only
  return [added && (test ? `${added} saved` : `${added} added at ${shop}`), only && `${only} saved in Nexus only`, bad && `${bad} refused`].filter(Boolean).join(', ')
}
