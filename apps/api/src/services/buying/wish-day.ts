/**
 * Buying — "We want it by". A day that is over is no wish: no supplier can keep it. One rule for every door that sends an order
 * or saves such a day: the page, the list, the link, the yes of an approver, a file, a robot, Claude.
 *
 * Not for an order the supplier has already: its day may pass while the goods are made or on their way. There only a NEW day is
 * looked at. Days are counted as the business counts them (Rome), like the pages do. Pure.
 */
import { BuyingError } from './buying-error.js'

const ROME = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' })
/** Today in Rome, as days are stored: midnight UTC of that day. (After midnight in Rome the day in UTC is still yesterday.) */
export const today = (now = new Date()): Date => new Date(`${ROME.format(now)}T00:00:00Z`)
/** A stored day is midnight UTC: its own date counts, never the hour. */
const dayOf = (at: Date) => at.toISOString().slice(0, 10)
export const isOver = (at: Date | null | undefined, now = new Date()): boolean => !!at && dayOf(at) < dayOf(today(now))
export const dayWords = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(at)

/** Before an order leaves for the first time, also before a yes is asked for it. */
export function assertDayAhead(number: string, at: Date | null | undefined, now = new Date()): void {
  if (isOver(at, now)) throw new BuyingError('DAY_OVER', `${number} stays here: "We want it by" says ${dayWords(at!)}, and that day is over. Set a new day first.`, 409, { date: dayOf(at!) })
}
/** A day a person, a file or Claude sets. The one that stands there already may stay. */
export function assertNewDay(at: Date | null | undefined, stood: Date | null | undefined = null, now = new Date()): void {
  if (isOver(at, now) && (!stood || dayOf(stood) !== dayOf(at!))) throw new BuyingError('DAY_OVER', `${dayWords(at!)} is over. Set a day from today on.`, 400, { date: dayOf(at!) })
}
