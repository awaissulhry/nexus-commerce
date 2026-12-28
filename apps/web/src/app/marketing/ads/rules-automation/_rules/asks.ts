/**
 * Everything that waits for a yes on a page, as lines of one table: here the questions of the Amazon rules that change bids
 * (`waitingModel.ts` reads them) and of the eBay rules; a page whose numbers are no bids brings its own (`AskBox`). Pure.
 *
 * A number of your own replaces the one Nexus asks for (the server then sends yours, and does not count that yes on the way
 * to Auto). A question on a campaign of the Brain is an idea for the Brain. A line that cannot get a yes says why; a no
 * always can.
 */
import { currencyOf, money, relWords } from '../bid/_shared/format'
import { plainText } from '../bid/_shared/plain'
import { keywordSaid, matchWord as bidMatch, MAX_BID_CENTS, MIN_BID_CENTS, parseBid } from '../bid/bids/bidsModel'
import { GATE_MEANS, type WaitingAsk } from './waitingModel'
import type { EbayProposal } from './ebayRules'
import { NEEDS_MONEY } from '../../_shared/whole'
import { ebayShown, type Changed, type EbayShown, type Shown } from '../../_shared/shown'

/** The number of a line when it is no bid (a budget, the % of a place): in `nowCents` and `nextCents` stands that number. */
export interface AskBox {
  /** What it is, for a person who cannot see the box: "New budget of …". */
  what: string
  before?: string; after?: string
  /** The most letters its box takes. */
  most: number
  /** The number as it stands in the box, and as it is said. */
  text: (v: number) => string
  say: (v: number) => string
  /** What the person typed; NaN: no number, null: nothing. */
  read: (t: string) => number | null
  /** Why this number cannot be sent. */
  wrong: (v: number | null) => string | null
  /** What the yes changes. */
  means: (from: number | null, to: number | null) => string
}

export interface AskLine {
  /** The object of the server's answer that it is from (_shared/waitingList.ts). */
  read?: object
  id: string
  /** The keyword it is about, by the id the list of keywords knows; null when it is something else. */
  target: string | null
  /** The rule that asks. */
  group: string
  ebay: boolean
  name: string
  /** The name is a link; the line under it, when it is not the campaign and the ad group. */
  href?: string; sub?: string
  match: string | null
  box?: AskBox
  campaign: { name: string; href: string | null } | null
  adGroup: { name: string; href: string | null } | null
  why: string
  /** "Asked 2 h ago, ends in 2 d". */
  age: string
  now: string
  next: string
  nowCents: number | null
  nextCents: number | null
  currency: string
  /** May the person write a number of their own? eBay's route takes a yes or a no, not a number. */
  own: boolean
  brain: boolean
  held: string | null
  /** Before the place: "To". */
  to?: string
  /** What a yes does, when it is not a new bid. */
  effect?: string
  /** What stands on the page, sent back with a yes; `seen`: the one of a question of eBay, in its words. */
  shown?: Shown
  seen?: EbayShown
  /** One yes sends more than this line shows. */
  also?: { tag: string; lines: readonly string[] }
}

export function amazonLine(a: WaitingAsk, group: string, target: string | null = null): AskLine {
  return {
    ...(a.read ? { read: a.read } : {}), id: a.id, target, group, ebay: false, name: keywordSaid(a.keyword), match: a.match ? bidMatch(a.match) : null,
    campaign: a.campaign ? { name: a.campaign.name, href: a.campaign.href ?? null } : null, adGroup: a.adGroup ? { name: a.adGroup.name, href: a.adGroup.href ?? null } : null,
    why: plainText(a.reason), age: plainText(`Asked ${a.age}${a.expires ? `, ends ${a.expires}` : ''}`), now: a.now, next: a.next, nowCents: a.nowCents, nextCents: a.nextCents,
    currency: currencyOf(a.market), own: a.nextCents != null && !a.held, brain: a.gate === 'brain', held: a.held,
    shown: { now: a.nowCents, next: a.nextCents, stamp: a.stamp },
  }
}
export const BRAIN_MEANS = GATE_MEANS.brain

const EBAY_KIND: Record<string, string> = { adjust_ad_rate: 'rate', bid_down_keyword: 'bid' }
export const ebayAsksBid = (p: EbayProposal): boolean => p.kind in EBAY_KIND
/** "€0.50" is 50 cents, "6%" is 6; a bare number is cents, or the percent. */
const ebayNumber = (v: unknown): number | null => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; const t = typeof v === 'string' ? v.replace(/[€%\s]/g, '').replace(',', '.') : ''; return !t || !Number.isFinite(Number(t)) ? null : String(v).includes('€') ? Math.round(Number(t) * 100) : Number(t) }
export function ebayLine(p: EbayProposal, group: string, now = Date.now()): AskLine {
  const bid = EBAY_KIND[p.kind] === 'bid', f = p.reasoning?.facts, market = p.entityRef.marketplace?.replace(/^EBAY_/, '') ?? null, currency = currencyOf(market)
  const n = ebayNumber
  const from = n(p.proposedAction.from), to = n(p.proposedAction.to), say = (v: number | null) => (v == null ? '–' : bid ? money(v, currency) : `${v}%`)
  const why = [f?.clicks != null ? `${f.clicks} clicks` : '', f?.soldQty != null ? `${f.soldQty} sold` : ''].filter(Boolean).join(', ')
  return {
    read: p, id: p.id, target: p.entityRef.keywordId ? `ebay:${p.entityRef.keywordId}` : null, group, ebay: true, name: p.entityRef.keywordText ?? (p.entityRef.listingId ? `Listing ${p.entityRef.listingId}` : 'eBay'), match: null,
    campaign: p.entityRef.campaignName ? { name: p.entityRef.campaignName, href: p.entityRef.campaignId ? `/marketing/ads/ebay/campaigns/${encodeURIComponent(p.entityRef.campaignId)}` : null } : null, adGroup: null,
    why: [why, p.reasoning?.windowDays ? `${p.reasoning.windowDays} days` : ''].filter(Boolean).join(', ') || 'Its rule asks', age: plainText(`Asked ${relWords(p.createdAt, now)}${p.expiresAt ? `, ends ${relWords(p.expiresAt, now)}` : ''}. A yes goes to eBay at once`),
    now: say(from), next: say(to), nowCents: bid ? from : null, nextCents: bid ? to : null, currency, own: false, brain: false, held: p.proposedAction.to === null ? NEEDS_MONEY : null,
    seen: ebayShown(p),
  }
}
/** The same line with the numbers of the answer; null: another card, it has to be read again. */
export function lineWith(l: AskLine, c: Changed | { now: string; next: string; stamp?: string } | null | undefined): AskLine | null {
  if (!c) return null
  if (typeof c.now === 'string') {
    const e = c as { now: string; next: string; stamp?: string }, bid = l.nextCents != null, now = ebayNumber(e.now), next = ebayNumber(e.next), say = (v: number | null) => (v == null ? '–' : bid ? money(v, l.currency) : `${v}%`)
    return { ...l, now: say(now), next: say(next), ...(bid ? { nowCents: now, nextCents: next } : {}), seen: { now: e.now, next: e.next, stamp: e.stamp ?? null } }
  }
  const { now, next, stamp } = c as Changed
  const say = (v: number) => (l.box ? l.box.say(v) : money(v, l.currency))
  return now == null || next == null ? null : { ...l, now: say(now), next: say(next), nowCents: now, nextCents: next, shown: { now, next, stamp } }
}

/** What stands in the box: the person's text, or the number Nexus asks for. */
export const boxText = (l: AskLine, text: Readonly<Record<string, string>>): string => text[l.id] ?? (l.nextCents == null ? '' : l.box ? l.box.text(l.nextCents) : (l.nextCents / 100).toFixed(2))
/** The number a yes sends (a bid in cents); null while the typed one cannot be sent. */
export function bidOf(l: AskLine, text: Readonly<Record<string, string>>): number | null {
  if (text[l.id] == null) return l.nextCents
  if (l.box) { const v = l.box.read(text[l.id]!); return l.box.wrong(v) ? null : v }
  const v = parseBid(text[l.id]!)
  return v == null || !Number.isFinite(v) || v < MIN_BID_CENTS || v > MAX_BID_CENTS ? null : v
}
export const boxProblem = (l: AskLine, text: Readonly<Record<string, string>>): string | null =>
  !l.own || text[l.id] == null ? null : l.box ? l.box.wrong(l.box.read(text[l.id]!)) : bidOf(l, text) == null ? `From ${money(MIN_BID_CENTS, l.currency)} to ${money(MAX_BID_CENTS, l.currency)}` : null
export const isOwn = (l: AskLine, text: Readonly<Record<string, string>>): boolean => l.own && text[l.id] != null && bidOf(l, text) !== l.nextCents
/** The number of the person's own, as the answer says it. */
export const ownSaid = (l: AskLine, text: Readonly<Record<string, string>>): string => { const v = bidOf(l, text); return v == null ? '–' : l.box ? l.box.say(v) : money(v, l.currency) }

/** "€0.06 less a click": what the yes changes, for the number in the box. */
export function means(l: AskLine, text: Readonly<Record<string, string>>): string {
  if (l.held) return 'Nothing happens'
  if (l.brain) return 'An idea for the Brain'
  const to = bidOf(l, text)
  if (l.box) return l.box.means(l.nowCents, to)
  if (l.nowCents == null || to == null) return l.nextCents == null && !l.ebay ? 'Changes its state' : '–'
  if (to === l.nowCents) return 'No change'
  return `${money(Math.abs(to - l.nowCents), l.currency)} ${to > l.nowCents ? 'more' : 'less'} a click`
}

export interface AskCount { picked: AskLine[]; can: AskLine[]; shut: number; own: number; brain: number; bad: number }
export function countAsks(shown: readonly AskLine[], yes: ReadonlySet<string>, text: Readonly<Record<string, string>>): AskCount {
  const picked = shown.filter((l) => yes.has(l.id)), can = picked.filter((l) => !l.held)
  return { picked, can, shut: shown.filter((l) => l.held).length, own: can.filter((l) => isOwn(l, text)).length, brain: can.filter((l) => l.brain).length, bad: can.filter((l) => boxProblem(l, text)).length }
}
