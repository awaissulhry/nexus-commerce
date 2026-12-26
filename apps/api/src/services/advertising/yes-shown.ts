/**
 * A yes sends what the person saw, or nothing. A question is a rule of change ("+20%"), and the server counted it again from the value
 * of that moment: the page showed 0.35 → 0.42, somebody set 1.50, and the yes sent 1.80. So a yes says what stood on the page, and the
 * server compares it, exactly, with what it is about to do:
 *
 *   numbers   a bid, a start bid, a budget in cents of the market's money, a place in percent: what it is now, and what the rule's own
 *             dry run would write now. Also when the person writes a number of their own: what is sent is theirs, but they judged it
 *             against the value they saw, as everywhere in the Ad Manager ("changed since you looked").
 *   stamp     everything of the card that is no single number: what it is about, and each thing it would make. A look of the rule
 *             writes the same card anew, so a yes to three searches could have done forty.
 *
 * An amount of money is never in the stamp of a person who may not see money: it could be guessed from it. Such a stamp says so
 * itself (`n`), and is compared without the amounts; the pages give no yes to a number that nobody can see.
 *
 * A yes without `shown` (a page that was open before this, Claude, a team rule) is judged as before.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

export interface Shown { now?: number | null; next?: number | null; stamp?: string | null }
export type ShownUnit = 'bid' | 'budget' | 'place'
/** What the server would do now, when that is not what the page showed. Numbers: in the unit of the page. `stamp`: of the card as it is now. */
export interface Changed { unit: ShownUnit | null; now: number | null; next: number | null; stamp: string }
/** The one value a yes writes, and where it stands. */
export interface OneNumber { unit: ShownUnit; now: number; next: number; at: { entity: 'AD_TARGET' | 'AD_GROUP' | 'CAMPAIGN'; id: string; lane?: string } }

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {}), list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []), text = (v: unknown): string => (v == null ? '' : String(v))
const BID = new Set(['bid_apply', 'bid_down', 'bid_up']), BUDGET = new Set(['budget_apply', 'adjust_ad_budget', 'set_daily_budget'])

/** From a dry run: what it is now and what it would be. Null: this kind has no single number, or it would write nothing. Pure. */
export function numberOf(action: Obj, live: { ok: boolean; output?: unknown }): OneNumber | null {
  const out = obj(live.output), type = text(action.type), pair = /(-?\d+(?:\.\d+)?)[^\d-]*→[^\d-]*(-?\d+(?:\.\d+)?)/.exec(text(out.wouldChange))
  if (!live.ok || out.skipped != null || !pair) return null
  const now = Number(pair[1]), next = Number(pair[2])
  if (BID.has(type)) { const group = out.target === 'ad_group', id = text(out.adTargetId ?? out.id); return id ? { unit: 'bid', now, next, at: { entity: group ? 'AD_GROUP' : 'AD_TARGET', id } } : null }
  const id = text(out.campaignId ?? action.campaignId)
  if (!id) return null
  if (BUDGET.has(type)) return { unit: 'budget', now: Math.round(now * 100), next: Math.round(next * 100), at: { entity: 'CAMPAIGN', id } }
  return type === 'placement_apply' ? { unit: 'place', now, next, at: { entity: 'CAMPAIGN', id, lane: text(out.placement ?? action.placement ?? 'PLACEMENT_TOP') } } : null
}

/** Each thing a card would make, one word each; `money`: with the bid it begins with. Pure. */
export function makesOf(proposed: unknown, money: boolean): string[] {
  const a = obj(proposed), bid = (o: Obj) => (money && o.bidEur != null ? `@${text(o.bidEur)}` : '')
  return [
    ...list(a.items).filter((i) => i.step !== 'refused').map((i) => [i.kind, i.query, i.externalAdGroupId, i.step].map(text).join('|') + bid(i)),
    ...list(a.outcomes).filter((o) => o.wouldCreate === true).map((o) => [o.adGroupId, o.matchType, o.level, o.handover === true ? 'handover' : ''].map(text).join('|') + bid(o)),
  ].sort()
}
interface Card { entityType: string; entityId: string; proposedAction: unknown }
/** What a card is about, as one short word. Pure. */
export function stampOf(card: Card, money: boolean): string {
  const a = obj(card.proposedAction), amounts = money ? [a.value, a.percent, a.bidEur, a.graduationBidEur, a.budgetEur, a.targetAcos] : []
  const says = [card.entityType, card.entityId, a.type, a.op, a.placement, a.percentage, a.target, a.adGroupId, a.externalAdGroupId, a.externalCampaignId, a.scope, a.itemCount, a.wouldNegateIn, ...amounts].map(text)
  return `${money ? 'm' : 'n'}.${createHash('sha256').update(JSON.stringify([says, makesOf(a, money)])).digest('base64url').slice(0, 22)}`
}

/** What a question of eBay is about, as one short word (marketing/ebay-ads-automation.service.ts): a guard writes its question anew at each look (2 listings, then 9). No amount of money in it. Pure. */
export function ebayStamp(p: { kind: string; entityRef: unknown; proposedAction: unknown }): string {
  const r = (p.entityRef ?? {}) as Record<string, unknown>, to = String((p.proposedAction as { to?: unknown } | null)?.to ?? '')
  return createHash('sha256').update(JSON.stringify([p.kind, r.campaignId, r.listingId, r.keywordId, Array.isArray(r.listingIds) ? r.listingIds.map(String).sort() : null, to.includes('€') ? '' : to])).digest('base64url').slice(0, 22)
}

/** "Take back" writes over nothing that was changed after it: the words of both shops. `by`: who set it, when that is known. Pure. */
export const changedSinceSaid = (now: string, by?: string | null): string => `Changed since: now ${now}${by ? `, set by ${by}` : ''}. Undo would overwrite that newer change, so nothing was put back.`

const same = (a: number | null | undefined, b: number) => a != null && Math.round(a) === Math.round(b)
/**
 * Null: it does what the page showed. `card`: the question as it is in the database now; `live`: its dry run of now. `own`: the person
 * wrote the new number themselves. Pure.
 */
export function changedSince(shown: Shown, card: Card, action: Obj, live: { ok: boolean; output?: unknown }, own: boolean): Changed | null {
  const n = numberOf(action, live), money = !shown.stamp?.startsWith('n.'), stamp = stampOf(card, money), out = { unit: n?.unit ?? null, now: n?.now ?? null, next: n?.next ?? null, stamp }
  if (shown.stamp && shown.stamp !== stamp) return out
  if (n) {
    // It stands there already: nothing would be sent, and it is what they said yes to.
    if (!own && n.now === n.next && same(shown.next, n.next)) return null
    if (shown.now != null && !same(shown.now, n.now)) return out
    if (!own && shown.next != null && !same(shown.next, n.next)) return out
    return null
  }
  // What it would make now has to stand on the card: less is right (it is there already), more or another bid is not.
  if (shown.stamp && live.ok && !own) { const known = new Set(makesOf(card.proposedAction, money)); if (known.size && makesOf(live.output, money).some((x) => !known.has(x))) return out }
  return null
}

const WORD: Record<ShownUnit, string> = { bid: 'The bid', budget: 'The budget', place: 'The place' }
/** "The bid is €1.50 now, so this yes would send €1.80. Look again." Pure. */
export function changedWords(c: Changed, currency: string | null, own: boolean): string {
  if (!c.unit || c.now == null || c.next == null) return 'This question asks for something else now: its rule looked again. Nothing was sent. Look at it again.'
  const say = (v: number) => { if (c.unit === 'place') return `${v}%`; try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'EUR' }).format(v / 100) } catch { return (v / 100).toFixed(2) } }
  return own ? `${WORD[c.unit]} is ${say(c.now)} now, not what you saw. Nothing was sent. Look again.` : `${WORD[c.unit]} is ${say(c.now)} now, so this yes would send ${say(c.next)}. Nothing was sent. Look again.`
}
/** The answer for a person who may not see money: it changed, and no amount. A place is no money. Pure. */
export const changedWithoutAmounts = <T extends { changed?: Changed; error?: string }>(out: T, money: boolean): T => (money || !out.changed || out.changed.unit === 'place' ? out
  : { ...out, changed: { ...out.changed, now: null, next: null }, error: 'It changed since you looked. Nothing was sent. Look again.' })
/** From a request: only numbers and a short word. Undefined: the page said nothing about it. */
export function shownIn(v: unknown): Shown | undefined {
  const s = obj(v), num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null), stamp = typeof s.stamp === 'string' && s.stamp.length <= 60 ? s.stamp : null
  return num(s.now) === null && num(s.next) === null && stamp === null ? undefined : { now: num(s.now), next: num(s.next), stamp }
}

const from = new AsyncLocalStorage<OneNumber>()
/** Between the look and the write somebody else may write: the write in `work` is one from this value, or none (compare-and-set). */
export const onlyFrom = <T>(n: OneNumber | null, work: () => Promise<T>): Promise<T> => (n ? from.run(n, work) : work())
/** The value a write of this entity has to start from, in the unit of `OneNumber`; undefined: any. */
export function mustBe(entity: OneNumber['at']['entity'], id: string, unit: ShownUnit): number | undefined {
  const n = from.getStore()
  return n && n.unit === unit && n.at.entity === entity && n.at.id === id ? n.now : undefined
}
/** The one place of the yes has the percent the page showed; else the words. */
export function placeMoved(campaignId: string, now: ReadonlyArray<{ placement: string; percentage: number }>): string | null {
  const n = from.getStore()
  if (!n || n.unit !== 'place' || n.at.id !== campaignId) return null
  const is = now.find((x) => x.placement === n.at.lane)?.percentage ?? 0
  return is === n.now ? null : `The place is ${is}% now, not ${n.now}%.`
}
