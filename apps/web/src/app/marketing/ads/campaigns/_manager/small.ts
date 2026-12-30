/**
 * Changes of what lies under a campaign: the bid of a keyword, the start bid of an ad group, on and off, who sets a bid, a
 * name. The same steps as `changes.ts`, so the same sending, stopping and taking back. Pure (`changes.vitest.test.ts`).
 */
import { keywordWords, refusedLow } from './levels'
import type { AdsManagerAdLine, AdsManagerBid, AdsManagerGroupLine, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { shopHeldWhy, type Plan, type Req, type Step } from './changes'
import { money, unitsOf } from './format'
import { highestOf, outsideShop } from './lowest'
import { NEEDS_MONEY } from '../../_shared/whole'
import { AT_ONCE, HELD } from '../../_parts/stopTime'

export type SmallLine = AdsManagerGroupLine | AdsManagerKeywordLine | AdsManagerAdLine
export type RunTo = 'on' | 'pause' | 'archive'
export type BidHow = 'set' | 'up' | 'down'
export const SMALL_WORDS: Record<SmallLine['level'], { one: string; many: string }> = { groups: { one: 'ad group', many: 'ad groups' }, keywords: { one: 'keyword', many: 'keywords' }, ads: { one: 'ad', many: 'ads' } }
const PATH: Record<SmallLine['level'], string> = { groups: 'ad-groups', keywords: 'ad-targets', ads: 'product-ads' }
const A = '/api/advertising', E = '/api/ebay-ads'
const ebay = (l: SmallLine) => l.channel === 'EBAY'
const stepOf = (l: SmallLine, kind: Step['kind'], now: string, next: string, req: Req, more: Partial<Step> = {}): Plan => ({ state: 'change', step: { id: `${kind}:${l.key}`, kind, line: l.level === 'keywords' ? { ...l, name: keywordWords(l.name) } : l, now, next, to: 'shop', req, ...more } })

export const bidOf = (l: SmallLine) => (l.level === 'groups' ? l.startBid : l.level === 'keywords' ? l.bid : null)
/** A new bid for it waits for the end of a stop. `low` of the same line: where Amazon refused the old bid no stop is left, and a new one goes at once. */
export const bidWaits = (b: AdsManagerBid | null | undefined, low?: object | null): boolean => !refusedLow(low) && (b?.lowNowCents != null || b?.waits === true)
/** The title over bids whose new ones wait, before the press; null: none waits. */
export function bidsWait(lines: readonly SmallLine[]): string | null {
  const all = lines.flatMap((l) => (bidWaits(bidOf(l), l.level === 'ads' ? null : l.low) ? [bidOf(l)!] : [])), n = all.length
  return !n ? null : all.some((b) => b.waits) ? `${n === 1 ? '1 new bid waits' : `${n} new bids wait`} for the end of a stop` : n === 1 ? '1 bid is held very low now' : `${n} bids are held very low now`
}
/** The bid a person asks for, in the smallest unit; never under the 2 cents a shop takes. */
export function nextBid(now: number, how: BidHow, value: number, currency: string | null): number {
  const raw = how === 'set' ? value * unitsOf(currency ?? 'EUR') : now * (1 + (how === 'up' ? value : -value) / 100)
  return Math.max(2, Math.round(raw))
}
/** Past the lowest or the highest bid the person set for the campaign: they are asked before it is sent. */
export function bidPast(l: { currency?: string | null; bidLimits?: { minBidCents?: number | null; maxBidCents?: number | null } }, cents: number): string | undefined {
  const { minBidCents: min, maxBidCents: max } = l.bidLimits ?? {}
  if (max != null && cents > max) return `${money(cents, l.currency)} is over your highest bid, ${money(max, l.currency)}`
  if (min != null && cents < min) return `${money(cents, l.currency)} is under your lowest bid, ${money(min, l.currency)}`
  return undefined
}
export function bidPlan(l: SmallLine, cents: number): Plan {
  const bid = bidOf(l), was = bid?.bidCents, now = money(was, l.currency)
  const why = shopHeldWhy(l) ?? (!bid ? 'It has no bid of its own' : was === undefined ? NEEDS_MONEY : ebay(l) && l.level === 'groups' ? 'eBay: the start bid is changed on the page of the campaign' : null)
  if (why || was === undefined) return { state: 'out', now, why: why ?? NEEDS_MONEY }
  if (cents === was) return { state: 'same', now }
  const most = highestOf(l, 'bid')
  if (most != null && cents > most) return { state: 'out', now, why: outsideShop(l, 'bid', cents)! }
  const note = l.level === 'keywords' && refusedLow(l.low) ? `Low now (${money(bid!.lowNowCents, l.currency)}), and no stop is on: your new bid goes at once` : bid!.lowNowCents != null ? `Held low now (${money(bid!.lowNowCents, l.currency)}). Your new bid waits, and comes when the stop ends` : bid!.waits && cents > was ? 'A stop is on. Your new bid waits, and comes when it ends' : `${cents > was ? '+' : '−'}${money(Math.abs(cents - was), l.currency)} for a click`
  const next = money(cents, l.currency), past = l.level === 'ads' ? undefined : bidPast(l, cents)
  if (l.level === 'groups') return stepOf(l, 'bid', now, next, { method: 'PATCH', path: `${A}/ad-groups/${encodeURIComponent(l.id)}`, body: { defaultBidCents: cents, ...HELD, reason: 'Ad Manager' } }, { note, past })
  if (ebay(l)) {
    const update = (bidCents: number): Req => ({ method: 'POST', path: `${E}/campaigns/${encodeURIComponent(l.campaign.id)}/keywords/update`, body: { updates: [{ keywordId: l.id, bidCents }] } })
    return stepOf(l, 'bid', now, next, update(cents), { note, many: `ebay:${l.campaign.id}`, back: update(was) })
  }
  return stepOf(l, 'bid', now, next, { method: 'POST', path: `${A}/ad-targets/bulk-bid`, body: { entries: [{ adTargetId: l.id, bidCents: cents }], ...HELD, reason: 'Ad Manager' } }, { note, past, many: 'bids' })
}

const RUN_WORDS: Record<RunTo, string> = { on: 'On', pause: 'Paused', archive: 'Archived' }
const STATUS: Record<RunTo, string> = { on: 'ENABLED', pause: 'PAUSED', archive: 'ARCHIVED' }
/** On, pause, archive. `release`: the person ends their own lock "kept off". */
export function runPlan(l: SmallLine, to: RunTo, o: { release?: boolean } = {}): Plan {
  const now = l.status === 'on' ? 'On' : l.status === 'sleeping' ? 'On, bid very low' : l.status === 'paused' ? 'Paused' : l.status === 'archived' ? 'Archived' : 'Ended'
  const why = shopHeldWhy(l) ?? (l.status === 'archived' || l.status === 'ended' ? 'It is over for ever' : null)
  if (why) return { state: 'out', now, why }
  if (l.level === 'keywords' && l.keptOff && to === 'on' && !o.release) return { state: 'out', now, why: 'You keep it off. Turn it on by itself, with the question' }
  if ((to === 'on' && l.status !== 'paused') || (to === 'pause' && l.status === 'paused')) return { state: 'same', now }
  if (ebay(l)) {
    if (l.level !== 'keywords' || to === 'archive') return { state: 'out', now, why: l.level === 'ads' && to === 'archive' ? 'Take it out of the ads on the page of the campaign' : 'eBay has no such switch here' }
    const update = (status: string): Req => ({ method: 'POST', path: `${E}/campaigns/${encodeURIComponent(l.campaign.id)}/keywords/update`, body: { updates: [{ keywordId: l.id, status }] } })
    return stepOf(l, 'run', now, RUN_WORDS[to], update(to === 'on' ? 'ACTIVE' : 'PAUSED'), { stops: to !== 'on', many: `ebay:${l.campaign.id}:${to}`, back: update(to === 'on' ? 'PAUSED' : 'ACTIVE') })
  }
  return stepOf(l, 'run', now, RUN_WORDS[to], { method: 'PATCH', path: `${A}/${PATH[l.level]}/${encodeURIComponent(l.id)}`, body: { status: STATUS[to], ...(to === 'on' ? HELD : AT_ONCE), reason: 'Ad Manager', ...(o.release ? { releaseKeptPaused: true } : {}) } }, { stops: to !== 'on' })
}
/** "Only I set it" and "Let Nexus set it": Nexus keeps it, no shop hears of it. */
export function modePlan(l: AdsManagerKeywordLine, mode: 'MANUAL' | 'AUTO'): Plan {
  const now = l.setBy?.kind === 'person' ? 'You set it' : 'Nexus may set it'
  if (ebay(l)) return { state: 'out', now, why: 'eBay has no such lock for one keyword' }
  const why = shopHeldWhy(l)
  if (why) return { state: 'out', now, why }
  const req = (m: string): Req => ({ method: 'POST', path: `${A}/bids/${encodeURIComponent(l.id)}/mode`, body: { mode: m } })
  return stepOf(l, 'mode', now, mode === 'MANUAL' ? 'Only you set it' : 'Nexus may set it', req(mode), { to: 'nexus', back: req(mode === 'MANUAL' ? 'AUTO' : 'MANUAL') })
}
export function namePlan(l: AdsManagerGroupLine, name: string): Plan {
  const why = shopHeldWhy(l) ?? (ebay(l) ? 'eBay: the name is changed at eBay' : null)
  if (why) return { state: 'out', now: l.name, why }
  if (!name.trim() || name.trim() === l.name) return { state: 'same', now: l.name }
  return stepOf(l, 'name', l.name, name.trim(), { method: 'PATCH', path: `${A}/ad-groups/${encodeURIComponent(l.id)}`, body: { name: name.trim(), ...HELD, reason: 'Ad Manager' } })
}

/** A search can be a product number: an ad on another product's page. Amazon takes it as a product, never as a word. */
export const isProductNumber = (text: string): boolean => /^(b0[a-z0-9]{8}|\d{9}[\dx])$/i.test(text.trim())
