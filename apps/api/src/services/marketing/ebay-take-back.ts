/**
 * "Take back" of a yes to a question on eBay (ebay-ads-automation.service.ts). eBay takes a yes at once, so there is no "Stop": this is
 * the only way back. A question knows what stood there when the RULE asked; the yes keeps what stood there when it was SAID, and what it
 * did (`appliedResult.did`). So the way back
 *   · puts back the value of the yes (asked at 6%, set to 12% by somebody, yes to 8%: back to 12%);
 *   · writes over nothing that Nexus knows was changed after the yes: it says what stands there now and, when it is known, who set it.
 *     A change at eBay itself is known after the next reading (ebay-ads-entity-sync.service.ts), not before;
 *   · takes away only the ads that the yes started, and starts only an ad that the yes took out.
 * A yes from before this was kept goes back to the value of its question, under the same check. The lists say the same number as the
 * button sends (`stoodAt`).
 */
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import prisma from '../../db.js'
import { LIMIT_COLUMNS, limitFields } from '../ads-core/ebay-margin.js'
import { openTax } from '../ads-core/market-tax.js'
import { changedSinceSaid } from '../advertising/yes-shown.js'
import { whoSet } from '../advertising/who-set.js'
import * as writes from './ebay-ads-write.service.js'

type Rate = number | null
/** What a yes did, by listing or by keyword. An empty one did nothing. A `was` of null was not known. No `set` (an older yes): it is not compared. */
export interface Did {
  rates?: Record<string, { was: Rate; set?: number }>
  keyword?: { id: string; bidCents?: { was: Rate; set: number }; status?: { was: string; set: string } }
  /** The ads it started, with the rate they began with; null: eBay or its campaign says the rate, or it is not known, so it is not compared. An ad that was there already is none of them. */
  started?: Record<string, Rate>
  /** The ads it took out, with the rate they had. */
  stopped?: Record<string, Rate>
}
export interface Question { kind: string; entityRef: unknown; proposedAction: unknown; appliedResult?: unknown; decidedAt?: Date | null }
interface Ref { campaignId: string; listingId?: string; keywordId?: string }
type Ctx = Parameters<typeof writes.setAdRates>[0]

/** It was not taken back, and nothing was sent. `since`: somebody changed it after the yes. */
export class NotTakenBack extends Error { constructor(words: string, readonly since = false) { super(words) } }
const NOTHING = 'This yes changed nothing at eBay, so there is nothing to take back.', NOT_KNOWN = 'Nexus does not know what stood there before this yes, so it cannot put it back. Set it by hand.'

/**
 * The rate that each ad of these listings has in this campaign; a listing without an ad is not in it. An ad without a rate of its own has
 * the one of its campaign, as the rules count it; null: eBay says it by itself, or nobody knows it.
 */
export async function ratesOf(campaignId: string, listingIds: readonly string[]): Promise<Map<string, Rate>> {
  const ads = await prisma.ebayAd.findMany({ where: { campaignId, listingId: { in: [...listingIds] } }, select: { listingId: true, bidPercentage: true, campaign: { select: { bidPercentage: true, adRateStrategy: true } } } })
  return new Map(ads.map((a) => { const v = a.bidPercentage ?? (a.campaign.adRateStrategy === 'DYNAMIC' ? null : a.campaign.bidPercentage); return [a.listingId!, v == null ? null : Number(v)] }))
}
/** Why the write service passed over listings that have an ad here already; `ended`: how many of these ads eBay does not show any more. Pure. */
export function notStartedWords(n: number, ended: number): { alone: string; behind: string } {
  const one = n === 1, which = ended === n ? 'ended ' : ''
  return {
    alone: `${one ? 'This listing' : `These ${n} listings`} still ${one ? 'has its' : 'have their'} ${which}ad${one ? '' : 's'} in this campaign${which ? `, and Nexus cannot start ${one ? 'that one' : 'those'} again yet` : ''}. eBay was not asked.`,
    behind: `${n} not started: ${one ? 'it still has its' : 'they still have their'} ${which}ad${one ? '' : 's'} in this campaign`,
  }
}
/**
 * Starts ads, and says which of them it did start: a listing that has one here already, also an ended one, is passed over by the write
 * service, which calls that done. `no`: nothing at all was started, and why.
 */
export async function startAds(ctx: Ctx, campaignId: string, items: Array<{ listingId: string; ratePct?: number }>) {
  const there = await ratesOf(campaignId, items.map((i) => i.listingId)), answer = await writes.promoteListings(ctx, { campaignId, items })
  const mine = answer.results.filter((r) => r.ok && r.key && !there.has(r.key)).map((r) => r.key), now = await ratesOf(campaignId, mine)
  const started: Record<string, Rate> = Object.fromEntries(mine.map((id) => [id, now.get(id) ?? null])), bad = answer.results.find((r) => !r.ok)
  const passed = [...there.keys()], ended = passed.length ? await prisma.ebayAd.count({ where: { campaignId, listingId: { in: passed }, status: 'STALE' } }) : 0, says = notStartedWords(passed.length, ended)
  return { answer, started, left: passed.length ? says.behind : null, no: mine.length ? null : `Not started. ${passed.length ? says.alone : bad?.blocked ?? bad?.error ?? 'eBay gave no reason.'}` }
}

const number = (v: unknown): number => Number(String(v ?? '').replace(/[€%\s]/g, '').replace(',', '.'))
/** What a yes did: as it was kept, else as the question says it. Null: this kind has no way back. Pure. */
export function didOf(p: Question): Did | null {
  const kept = (p.appliedResult as { did?: Did } | null)?.did
  if (kept) return kept
  const ref = p.entityRef as Ref, { to, inverse: i = {} } = (p.proposedAction ?? {}) as { to?: unknown; inverse?: Record<string, unknown> }
  if (i.type === 'set_rate' && ref.listingId) return { rates: { [ref.listingId]: { was: Number(i.ratePct), set: number(to) } } }
  if (i.type === 'discovery_rates') return { rates: Object.fromEntries(Object.entries((i.rates ?? {}) as Record<string, Rate>).map(([id, was]) => [id, { was }])) }
  if (i.type === 'keyword_bid' && ref.keywordId) return { keyword: { id: ref.keywordId, bidCents: { was: Number(i.bidCents), set: Math.round(number(to) * 100) } } }
  if (i.type === 'keyword_status' && ref.keywordId) return { keyword: { id: ref.keywordId, status: { was: String(i.status), set: String(to) } } }
  if (i.type === 'promote' && ref.listingId) return { stopped: { [ref.listingId]: i.ratePct == null ? null : Number(i.ratePct) } }
  // "Start this ad again" asks only about ads that have a row here still, and the write service passes over each of them: it started none.
  if (i.type === 'remove_ad') return { started: {} }
  if (i.type === 'remove_ads') return { started: Object.fromEntries(((i.listingIds as string[] | undefined) ?? []).filter(Boolean).map((id) => [id, null])) }
  return null
}

/**
 * What stood there when the yes was said, in the words of a question ("12%", "€0.80"): that is what "Take back" sends, so a list of answered
 * questions says this one and not the value of the question. Null: the question says it right, or it was not answered with a yes. Pure.
 */
export function stoodAt(p: Question & { status: string }): string | null {
  const did = p.status === 'APPLIED' || p.status === 'ROLLED_BACK' ? (p.appliedResult as { did?: Did } | null)?.did : null
  if (did?.keyword) return did.keyword.bidCents ? (did.keyword.bidCents.was == null ? 'not known' : `€${(did.keyword.bidCents.was / 100).toFixed(2)}`) : did.keyword.status!.was
  if (!did?.rates) return null
  const was = Object.values(did.rates).flatMap((r) => (r.was == null ? [] : [r.was])), low = Math.min(...was), high = Math.max(...was)
  return !was.length ? 'not known' : low === high ? `${low}%` : `${low}% to ${high}%`
}

/** A question as a page reads it: with a yes it says what stood there at the yes (`stoodAt`); how that is kept (`did`) stays on the server. Pure. */
export function asSaid<P extends Question & { status: string }>(p: P): P {
  const at = stoodAt(p), { did: _did, ...result } = (p.appliedResult ?? {}) as { did?: Did }
  return { ...p, ...(at ? { proposedAction: { ...(p.proposedAction as object), from: at } } : {}), ...(p.appliedResult ? { appliedResult: result } : {}) }
}

const sameRate = (a: Rate | undefined, b: Rate | undefined) => (a == null || b == null ? a === b : Math.abs(a - b) < 0.05), percent = (v: Rate | undefined) => (v == null ? 'none' : `${v}%`)
/** Refused, with what stands there now. `holds`: does this record of a write say that value? Then its person is the one who set it. */
async function since(ctx: Ctx, p: Question, now: string, holds: (after: Record<string, any>) => boolean | null): Promise<NotTakenBack> {
  const ref = p.entityRef as Ref, campaign = await prisma.ebayCampaign.findUnique({ where: { id: ref.campaignId }, select: { externalCampaignId: true } })
  const later = campaign && p.decidedAt ? await prisma.campaignAction.findMany({ where: { channel: 'EBAY', entityType: 'CAMPAIGN', entityId: campaign.externalCampaignId, createdAt: { gt: p.decidedAt } }, orderBy: { createdAt: 'desc' }, take: 100, select: { userId: true, payloadAfter: true } }) : []
  // The newest write of this value: when it left another one than stands there now, eBay itself was changed, and nobody is named.
  const last = later.map((a) => ({ by: a.userId, holds: holds((a.payloadAfter ?? {}) as Record<string, any>) })).find((a) => a.holds !== null)
  return new NotTakenBack(changedSinceSaid(now, last?.holds ? await whoSet(last.by, ctx.actorUserId) : null), true)
}
const rateHeld = (id: string, now: Rate | undefined) => (after: Record<string, any>) => { const set = after.rates?.[id]; return set == null ? null : sameRate(Number(set), now) }
/** "2 changed since and were not put back", behind what did go back. */
const left = (n: number) => (n ? `; ${n} changed since and ${n === 1 ? 'was' : 'were'} not put back` : '')
const refusedBy = (r: { error?: string | null; blocked?: string | null } | undefined) => new NotTakenBack(r?.blocked ?? r?.error ?? 'failed')

/** Rates that "Take back" puts over what a sale leaves for ads now: how many of how many, and the one that is most over. */
export interface OverAfter { over: number; of: number; ratePct: number; breakEvenAdRatePct: number; breakEvenTax?: AdsTaxPair }
/**
 * Before "Take back": a limit can have come down since the yes (another cost, or the tax went out of it), and a rate that goes back stands
 * over it. It goes back all the same, for a person asks for it, but the window says so first. Null: nothing is over, or no limit is known.
 */
export async function overAfter(p: Question): Promise<OverAfter | null> {
  const did = didOf(p), rates = Object.entries(did?.rates ?? did?.stopped ?? {}).flatMap(([id, r]) => { const was = r !== null && typeof r === 'object' ? r.was : r; return was == null ? [] : [{ id, was }] })
  const campaign = rates.length ? await prisma.ebayCampaign.findUnique({ where: { id: (p.entityRef as Ref).campaignId }, select: { marketplace: true } }) : null
  if (!campaign) return null
  const [rows, tax] = await Promise.all([prisma.ebayListingEconomics.findMany({ where: { marketplace: writes.shortMarket(campaign.marketplace), itemId: { in: rates.map((r) => r.id) } }, select: { itemId: true, ...LIMIT_COLUMNS } }), openTax('EBAY')])
  const by = new Map(rows.map((r) => [r.itemId, limitFields(r, tax)]))
  const over = rates.flatMap(({ id, was }) => { const l = by.get(id); return l?.breakEvenAdRatePct != null && was > l.breakEvenAdRatePct ? [{ was, l: { ...l, breakEvenAdRatePct: l.breakEvenAdRatePct } }] : [] }).sort((a, b) => b.was - b.l.breakEvenAdRatePct - (a.was - a.l.breakEvenAdRatePct))
  return over.length ? { over: over.length, of: rates.length, ratePct: over[0]!.was, ...over[0]!.l } : null
}

/** Takes back what the yes did, as far as it still stands. Throws when nothing went back. The answer says what did. */
export async function takeBack(ctx: Ctx, p: Question & { id: string }, did: Did): Promise<string> {
  const { campaignId } = p.entityRef as Ref, reason = `rollback of proposal ${p.id}`
  if (did.keyword) {
    const { id, bidCents, status } = did.keyword, k = await prisma.ebayKeyword.findUnique({ where: { id }, select: { bidCents: true, status: true } })
    if (!k) throw new NotTakenBack('This keyword is not in Nexus any more, so nothing was put back.')
    const moved = bidCents ? k.bidCents !== bidCents.set : k.status !== status!.set
    if (moved) throw await since(ctx, p, bidCents ? `bid ${k.bidCents == null ? 'none' : `€${(k.bidCents / 100).toFixed(2)}`}` : `status ${k.status.toLowerCase()}`, (after) => {
      const u = (after.updates as Array<Record<string, unknown>> | undefined)?.find((x) => x.keywordId === id && x[bidCents ? 'bidCents' : 'status'] != null)
      return u ? (bidCents ? u.bidCents === k.bidCents : u.status === k.status) : null
    })
    if (bidCents && bidCents.was == null) throw new NotTakenBack(NOT_KNOWN)
    if (bidCents ? bidCents.was === bidCents.set : status!.was === status!.set) throw new NotTakenBack(NOTHING)
    const r = (await writes.updateKeywords(ctx, campaignId, [{ keywordId: id, ...(bidCents ? { bidCents: bidCents.was! } : { status: status!.was as 'ACTIVE' | 'PAUSED' }) }])).results[0]
    if (!r?.ok) throw refusedBy(r)
    return bidCents ? 'bid restored' : `keyword ${status!.was.toLowerCase()}`
  }
  if (did.rates) {
    const all = Object.entries(did.rates), now = await ratesOf(campaignId, all.map(([id]) => id))
    const moved = all.filter(([id, r]) => r.set !== undefined && !sameRate(now.get(id), r.set)), back = all.filter((x) => !moved.includes(x) && x[1].was != null && x[1].was !== x[1].set)
    if (!back.length) { const [id] = moved[0] ?? []; throw id ? await since(ctx, p, now.has(id) ? `ad rate ${percent(now.get(id))}` : 'no ad for this listing', rateHeld(id, now.get(id))) : new NotTakenBack(all.some(([, r]) => r.was == null) ? NOT_KNOWN : NOTHING) }
    const { results } = await writes.setAdRates(ctx, campaignId, back.map(([listingId, r]) => ({ listingId, ratePct: r.was! })), { reason }), ok = results.filter((r) => r.ok).length
    if (!ok) throw refusedBy(results[0])
    return `${all.length === 1 ? `rate restored to ${back[0]![1].was}%` : `${ok}/${back.length} rate(s) restored`}${left(moved.length)}`
  }
  if (did.stopped) {
    const [one] = Object.entries(did.stopped)
    if (!one) throw new NotTakenBack(NOTHING)
    const [listingId, was] = one, now = await ratesOf(campaignId, [listingId])
    if (now.has(listingId)) throw await since(ctx, p, `an ad with rate ${percent(now.get(listingId))}`, rateHeld(listingId, now.get(listingId)))
    const r = (await writes.promoteListings(ctx, { campaignId, items: [{ listingId, ratePct: was ?? undefined }], override: { reason } })).results[0]
    if (!r?.ok) throw refusedBy(r)
    return 're-promoted'
  }
  const all = Object.entries(did.started ?? {}), now = await ratesOf(campaignId, all.map(([id]) => id))
  if (!all.length) throw new NotTakenBack(NOTHING)
  const moved = all.filter(([id, rate]) => rate !== null && now.has(id) && !sameRate(now.get(id), rate)), back = all.filter((x) => !moved.includes(x) && now.has(x[0]))
  if (!back.length) { const [id] = moved[0] ?? []; throw id ? await since(ctx, p, `ad rate ${percent(now.get(id))}`, rateHeld(id, now.get(id))) : await since(ctx, p, 'no ad', () => null) }
  const { results } = await writes.removeAds(ctx, campaignId, back.map(([id]) => id)), ok = results.filter((r) => r.ok).length
  if (!ok) throw refusedBy(results[0])
  return `${p.kind === 'enroll_catch_all' ? `${ok}/${back.length} enrollment(s) removed` : 'ad removed again'}${left(moved.length)}`
}
