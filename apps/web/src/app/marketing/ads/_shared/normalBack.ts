/**
 * "Taken back", and the bid in the list is still another one: only the normal bid went back. The bid in force belongs to an hour of a plan, a time window of a
 * schedule or a stop, and that one sets it (`normalBack` in the answer of an undo). Whoever may not see money reads the same without the number.
 */
import { formatMoney } from '../_shell/adsMarkets'

interface Waits { plan: number; schedule: number; stop: number; normalBidCents: number | null; currency: string | null }
const REST: Readonly<Record<'plan' | 'schedule' | 'stop', readonly [one: string, many: string]>> = {
  plan: ['This hour’s own bid stays until the plan looks again, at most 15 minutes', 'The own bids of this hour stay until the plan looks again, at most 15 minutes'],
  schedule: ['The bid of this time window stays until the window ends', 'The bids of this time window stay until the window ends'],
  stop: ['A stop holds it low now: it comes back when the stop ends', 'A stop holds them low now: they come back when the stop ends'],
}
const read = (body: unknown): Waits | null => {
  const w = (body as { normalBack?: Partial<Record<keyof Waits, unknown>> } | null)?.normalBack, n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0)
  return w ? { plan: n(w.plan), schedule: n(w.schedule), stop: n(w.stop), normalBidCents: typeof w.normalBidCents === 'number' ? w.normalBidCents : null, currency: typeof w.currency === 'string' ? w.currency : null } : null
}
/** One sentence or two, without the last full stop; null: the old value itself is on its way. Of `went` changes, when that is known. Pure. */
export function normalBackWords(body: unknown): string | null {
  const w = read(body), all = w ? w.plan + w.schedule + w.stop : 0
  if (!w || !all) return null
  const went = (body as { reversed?: unknown }).reversed, some = typeof went === 'number' && went > all && all > 1
  const first = all === 1 ? (w.normalBidCents != null && w.currency ? `Your normal bid is ${formatMoney(w.normalBidCents / 100, w.currency, 2)} again` : 'Your normal bid is the old one again') : some ? `For ${all} bids the normal bid is the old one again` : 'Your normal bids are the old ones again'
  return [first, ...(['plan', 'schedule', 'stop'] as const).flatMap((k) => (w[k] ? [REST[k][w[k] === 1 && all === 1 ? 0 : 1]] : []))].join('. ')
}
