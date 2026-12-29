/**
 * A budget or a place that somebody changed in the last days (services/advertising/money-pages/just-moved.ts): the numbers of the page are
 * of the days before it. So the page does not tick the same step a second time by itself: it puts it last and says who and when. Pure.
 */
import { whenWords } from '../../campaigns/_manager/format'
import type { MoverKind } from '../../rules-automation/budget/_data/board'
import { euro } from './format'

export const JUST_MOVED_DAYS = 3
/** The amounts are absent for a person who may not see money. */
export interface JustMoved { at: string; way: 'up' | 'down'; kind: MoverKind; name: string | null; fromCents?: number; toCents?: number; fromPct?: number; toPct?: number; /** The place, when it is another one than the line speaks of. */ place?: string; /** So many bids went down, and the place did not go up: the press was stopped halfway. */ bids?: number; /** The place goes up with them and is not at the shop yet. */ coming?: true }

const BY: Readonly<Record<MoverKind, (name: string | null) => string>> = {
  you: (n) => (n ? `by ${n}` : 'by a person'), rule: (n) => (n ? `by the rule “${n}”` : 'by a rule'), schedule: (n) => (n ? `by the schedule “${n}”` : 'by a budget schedule'), plan: (n) => (n ? `by the hourly plan “${n}”` : 'by an hourly plan'),
  manager: () => 'by the Budget Manager', pool: () => 'by a shared budget', brain: () => 'by the Brain', claude: () => 'by Claude', other: () => 'by Nexus',
}
/** "Raised yesterday by Kim, €10 → €13: the numbers do not show it yet" */
export function justMovedWords(m: JustMoved, currency: string | null, now = new Date()): string {
  const day = whenWords(m.at, now).replace(/ \d\d:\d\d$/, ''), what = m.fromCents != null && m.toCents != null ? `, ${euro(m.fromCents, currency)} → ${euro(m.toCents, currency)}` : m.fromPct != null && m.toPct != null ? `, +${m.fromPct}% → +${m.toPct}%` : ''
  if (m.bids != null) return `${m.bids} ${m.bids === 1 ? 'bid' : 'bids'} went down ${day} ${BY[m.kind](m.name)}, ${m.coming ? 'the place is on its way' : 'the place stayed'}: the numbers do not show it yet`
  return `${m.place ? `${m.place} was ${m.way === 'up' ? 'raised' : 'lowered'}` : m.way === 'up' ? 'Raised' : 'Lowered'} ${day} ${BY[m.kind](m.name)}${what}: the numbers do not show it yet`
}
/** "3 of them were changed in the last 3 days: they stand at the end, without a tick." '' for none. `more`: beside a number that does not count them. */
export const movedCount = (n: number, more = false): string => (n > 0 ? `${n} ${more ? 'more' : 'of them'} ${n === 1 ? 'was' : 'were'} changed in the last ${JUST_MOVED_DAYS} days: ${n === 1 ? 'it stands' : 'they stand'} at the end, without a tick.` : '')
