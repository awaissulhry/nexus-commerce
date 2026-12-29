/** The new bids of "Raise the bid": which keywords can go, the bid Nexus writes first, and why one stays out. Pure (`raise.vitest.test.ts`). */
import type { AdsSearchLine } from '@nexus/shared/ads-insight'
import { money, readNumber } from '../campaigns/_manager/format'

/** The first step a person most likely wants: 15% over the bid of now, never over the limit of the campaign. */
export const firstBid = (l: Pick<AdsSearchLine, 'bidCents' | 'maxCents'>): number | null => (l.bidCents === undefined ? null : Math.max(l.bidCents + 1, Math.min(l.maxCents ?? Infinity, Math.round(l.bidCents * 1.15))))
/** Why this keyword cannot get a new bid from here; null: it can. */
export function outOf(l: Pick<AdsSearchLine, 'state' | 'open' | 'bidCents'>): string | null {
  if (l.bidCents === undefined) return 'You need the permission to see money'
  if (!l.open) return 'Nexus may not change bids in this campaign'
  if (l.state === 'heldLow') return 'The campaign is held low now. Its own bid comes back after that'
  if (l.state === 'sleeps') return 'Its bid was put very low on purpose'
  if (l.state === 'paused') return 'It is paused'
  return l.state === 'archived' ? 'It is archived' : null
}
export interface Typed { cents: number | null; bad: string | null; /** Over the limit a person set for the campaign: it is asked before it goes. */ past: boolean }
/** What a person typed. A raise that is lower is not a raise. */
export function typedBid(text: string, l: Pick<AdsSearchLine, 'bidCents' | 'maxCents'>, currency: string): Typed {
  const n = readNumber(text), cents = n === null ? null : Math.round(n * 100)
  if (cents === null) return { cents: null, bad: 'Type a bid, like 0.45', past: false }
  if (cents > 10_000) return { cents: null, bad: `Type a bid under ${money(10_000, currency)}`, past: false }
  if (cents <= (l.bidCents ?? 0)) return { cents: null, bad: `This is not higher than ${money(l.bidCents ?? 0, currency)}`, past: false }
  return { cents, bad: null, past: l.maxCents != null && cents > l.maxCents }
}
