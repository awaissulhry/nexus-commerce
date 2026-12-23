import type { CallForMe } from '../calls/api'

/**
 * How big the card of an open call stands: whole, or ONE line at the same place (who, where, "Open"). A card that cannot be made small is
 * answered to get the page back: the person hurt then reads that somebody comes, and nobody does.
 *
 *   whole   when the call arrives, and again at each new ring while nobody at all has said that they come; for as long after a tap on the line
 *   small   as soon as SOMEBODY ELSE said that they come; after half a minute without a press; or by "Make it small"
 *
 * Small says nothing to anybody: it is no answer, nothing goes to the office, and the phone rings as before.
 */
export const WHOLE_MS = 30_000

export interface CallSize {
  /** Since when it stands whole (ms). */
  readonly since: number
  readonly rings: number
  /** What a hand did last; null: nothing since it grew. */
  readonly hand: 'small' | 'open' | null
}
export type CallSizes = Readonly<Record<string, CallSize>>

type Sized = Pick<CallForMe, 'id' | 'rung' | 'escalated' | 'comers' | 'mine' | 'status'>

/** Every time it rang again: by hand, or by itself because nobody came in its minutes. */
export const ringsOf = (call: Pick<Sized, 'rung' | 'escalated'>): number => call.rung + (call.escalated ? 1 : 0)
export const othersCome = (call: Pick<Sized, 'comers' | 'mine' | 'status'>): boolean => call.comers.length > 0 || (!call.mine && call.status === 'ON_THE_WAY')

/** The sizes after a new read of the calls: the same object when nothing changed. */
export function followSizes(sizes: CallSizes, calls: readonly Sized[], now: number): CallSizes {
  let changed = Object.keys(sizes).some((id) => !calls.some((call) => call.id === id))
  const next: Record<string, CallSize> = {}
  for (const call of calls) {
    const known = sizes[call.id]
    const rings = ringsOf(call)
    if (known && known.rings >= rings) {
      next[call.id] = known
      continue
    }
    changed = true
    next[call.id] = known && othersCome(call) ? { ...known, rings } : { since: now, rings, hand: null }
  }
  return changed ? next : sizes
}

export const isSmall = (size: CallSize | undefined, call: Pick<Sized, 'comers' | 'mine' | 'status'>, now: number): boolean =>
  size !== undefined && (size.hand === 'small' || now - size.since >= WHOLE_MS || (size.hand !== 'open' && othersCome(call)))

/** A tap on the line, or an answer on the card: whole for its half minute. "Make it small": a line at once. */
export const sizedBy = (sizes: CallSizes, id: string, hand: 'small' | 'open', now: number): CallSizes => {
  const known = sizes[id]
  return known ? { ...sizes, [id]: { ...known, since: hand === 'open' ? now : known.since, hand } } : sizes
}

/** In how many ms the next whole card gets small by itself; null: none does. */
export function nextSmallIn(sizes: CallSizes, now: number): number | null {
  const left = Object.values(sizes).flatMap((size) => (size.hand !== 'small' && now - size.since < WHOLE_MS ? [size.since + WHOLE_MS - now] : []))
  return left.length > 0 ? Math.min(...left) : null
}
