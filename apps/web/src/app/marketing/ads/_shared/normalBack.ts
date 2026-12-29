/**
 * "Taken back", and the bid in the list is still another one: only the normal bid went back. The bid in force belongs to an hour of a plan, a time window of a
 * schedule or a stop, and that one sets it (`normalBack` in the answer of an undo). Whoever may not see money reads the same without the number.
 */
import { formatMoney } from '../_shell/adsMarkets'

interface Waits { plan: number; /** An hour with a fixed bid: the plan's next look sets the same one again. */ fixed: number; schedule: number; stop: number; normalBidCents: number | null; currency: string | null }
const REST: Readonly<Record<'plan' | 'fixed' | 'schedule' | 'stop', readonly [one: string, many: string]>> = {
  plan: ['This hour’s own bid stays until the plan looks again, at most 15 minutes', 'The own bids of this hour stay until the plan looks again, at most 15 minutes'],
  fixed: ['This hour has a fixed bid: it stays until the hour ends', 'This hour has fixed bids: they stay until the hour ends'],
  schedule: ['The bid of this time window stays until the window ends', 'The bids of this time window stay until the window ends'],
  stop: ['A stop holds it low now: it comes back when the stop ends', 'A stop holds them low now: they come back when the stop ends'],
}
/** Not all of them wait for the same: how many wait for what. */
const SOME: Readonly<Record<keyof typeof REST, (n: number) => string>> = {
  plan: (n) => `${n === 1 ? '1 keeps the bid' : `${n} keep the bids`} of this hour until the plan looks again, at most 15 minutes`,
  fixed: (n) => `${n === 1 ? '1 keeps the fixed bid' : `${n} keep the fixed bids`} of this hour until the hour ends`,
  schedule: (n) => `${n === 1 ? '1 keeps the bid' : `${n} keep the bids`} of this time window until the window ends`,
  stop: (n) => (n === 1 ? '1 is held low by a stop: it comes back when the stop ends' : `${n} are held low by a stop: they come back when the stop ends`),
}
const read = (body: unknown): Waits | null => {
  const w = (body as { normalBack?: Partial<Record<keyof Waits, unknown>> } | null)?.normalBack, n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0)
  return w ? { plan: n(w.plan), fixed: n(w.fixed), schedule: n(w.schedule), stop: n(w.stop), normalBidCents: typeof w.normalBidCents === 'number' ? w.normalBidCents : null, currency: typeof w.currency === 'string' ? w.currency : null } : null
}
/** A person set the number that was in force already: nothing was sent, and it is their normal bid from now on. Null: that is not what the answer says. */
export function normalNowWords(answer: unknown, currency: string | null | undefined): string | null {
  const n = (answer as { becameNormal?: { bidCents?: unknown } | null } | null)?.becameNormal
  return !n ? null : typeof n.bidCents === 'number' && currency ? `Your normal bid is ${formatMoney(n.bidCents / 100, currency, 2)} now` : 'It is your normal bid now'
}
/** In an hour with bids of its own it is their normal bid already: who set it, when that is known. Null: the answer does not say so. */
export function alreadyWords(answer: unknown, currency: string | null | undefined): string | null {
  const n = (answer as { alreadyNormal?: { bidCents?: unknown; by?: unknown } | null } | null)?.alreadyNormal
  return !n ? null : `It is ${typeof n.bidCents === 'number' && currency ? formatMoney(n.bidCents / 100, currency, 2) : 'like this'} already${typeof n.by === 'string' && n.by ? `, set by ${n.by}` : ''}`
}
const KINDS = ['plan', 'fixed', 'schedule', 'stop'] as const, count = (w: Waits) => KINDS.reduce((n, k) => n + w[k], 0)
/** `more`: others went back too, and those are on their way. */
function say(w: Waits, more: boolean): string {
  const all = count(w), first = more ? `For ${all} ${all === 1 ? 'bid' : 'bids'} the normal bid is the old one again` : all > 1 ? 'Your normal bids are the old ones again' : w.normalBidCents != null && w.currency ? `Your normal bid is ${formatMoney(w.normalBidCents / 100, w.currency, 2)} again` : 'Your normal bid is the old one again'
  return [first, ...KINDS.flatMap((k) => (!w[k] ? [] : w[k] < all ? [SOME[k](w[k])] : [REST[k][all === 1 ? 0 : 1]]))].join('. ')
}
/** One sentence or two, without the last full stop; null: the old value itself is on its way. Of `went` changes, when that is known. Pure. */
export function normalBackWords(body: unknown): string | null {
  const w = read(body), all = w ? count(w) : 0, went = (body as { reversed?: unknown } | null)?.reversed
  // Two changes of one bid go back as one: that is still "your normal bid".
  return w && all ? say(w, typeof went === 'number' && went > all && all > 1) : null
}
/** The same of several undos at once, for a page that shows no line of each. Pure. */
export function normalBackOfAll(bodies: readonly unknown[]): string | null {
  if (bodies.length === 1) return normalBackWords(bodies[0])
  const held = bodies.flatMap((b) => { const w = read(b); return w && count(w) ? [w] : [] }), of = (k: (typeof KINDS)[number]) => held.reduce((n, w) => n + w[k], 0)
  return held.length ? say({ plan: of('plan'), fixed: of('fixed'), schedule: of('schedule'), stop: of('stop'), normalBidCents: null, currency: null }, bodies.length > held.length) : null
}
