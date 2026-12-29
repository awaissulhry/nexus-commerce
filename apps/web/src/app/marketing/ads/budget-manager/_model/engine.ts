/** What the two helpers of a month may do now, and what they would do at their next look, in the words of the page. Pure. */
import type { AdsLookDoes, AdsMonthAnswer, AdsMonthEngineState, AdsNextLook, AdsNextLookMarket } from '@nexus/shared/ads-month'
import { euro, euro0, many } from '../../_parts/money/format'
import { shopOf } from './month'

type Tone = 'positive' | 'info' | 'danger' | 'warning'
/** The word of the line on top, what it means, and its colour. */
export const ENGINE: Readonly<Record<AdsMonthEngineState, readonly [string, string, Tone]>> = {
  on: ['Works for real', 'The helpers change budgets and bids at Amazon, every 30 minutes.', 'positive'],
  ask: ['Waits: you are on Ask me', 'The main switch is on Ask me. The two helpers cannot ask, so they start nothing new. They only give back the bids they had put low.', 'warning'],
  test: ['Only a test', 'The helpers work every 30 minutes, but the changes stay in Nexus. Nothing goes to Amazon.', 'info'],
  watch: ['Only watches', 'It counts and notes, and changes nothing. Set it to Auto in the Control room.', 'info'],
  stopped: ['Everything is stopped', 'When a limit is reached, bids still go very low, and Brands are still paused. Budgets, and what should come back, wait until you press Start.', 'danger'],
  off: ['Off', 'The server does not start the helpers. “Keep the pace” and “Stop at the limit” do nothing now.', 'danger'],
  unknown: ['Not known', 'Nexus could not read if the helpers work. The numbers on this page are good.', 'warning'],
}
/** "Day 24 of 31. 23 full days are counted, a day is a UTC day. Last look 14:00." */
export function daysWords(m: Pick<AdsMonthAnswer, 'done' | 'days'>, last: string | null): string {
  return `Day ${Math.min(m.days, m.done + 1)} of ${m.days}. ${m.done ? `${many(m.done, 'full day')} ${m.done === 1 ? 'is' : 'are'} counted` : 'No day is over yet'}, a day is a UTC day.${last ? ` Last look ${last}.` : ''}`
}

export const DOES: Readonly<Record<AdsLookDoes, readonly [string, 'positive' | 'info' | 'danger' | 'neutral' | 'warning']>> = {
  down: ['Down', 'positive'], up: ['Up', 'info'], refused: ['Not sent', 'danger'], closed: ['Closed', 'neutral'], brain: ['Not its turn', 'info'], person: ['Waits for you', 'warning'], same: ['Stays', 'neutral'],
}
export interface LookCount { down: number; up: number; refused: number; stops: number; back: number; /** Campaigns that are paused at the limit. */ pauses: number }
/** Of the markets that are looked at. */
export function countLook(look: AdsNextLook, places: ReadonlySet<string>): LookCount {
  const mine = look.markets.filter((m) => places.has(m.place)), of = (d: AdsLookDoes) => mine.reduce((a, m) => a + m.lines.filter((l) => l.does === d).length, 0)
  return { down: of('down'), up: of('up'), refused: of('refused'), stops: mine.filter((m) => m.stops > 0).length, back: mine.filter((m) => m.givesBack > 0).length, pauses: mine.reduce((a, m) => a + (m.pauses ?? 0), 0) }
}
/** The parts of "Next look 14:30: 3 budgets go down, 2 campaigns will be paused": only what there is. */
export function lookParts(c: LookCount): Array<[number, string]> {
  const one = (n: number, a: string, b: string): Array<[number, string]> => (n ? [[n, n === 1 ? a : b]] : [])
  return [...one(c.down, 'budget goes down', 'budgets go down'), ...one(c.up, c.down ? 'goes up' : 'budget goes up', c.down ? 'go up' : 'budgets go up'), ...one(c.refused, 'change is not sent', 'changes are not sent'), ...one(c.stops, 'market stops', 'markets stop'),
    ...one(c.pauses, 'campaign will be paused', 'campaigns will be paused'), ...one(c.back, 'market gets its bids back', 'markets get their bids back')]
}
export const nothingToDo = (c: LookCount): boolean => !c.down && !c.up && !c.refused && !c.stops && !c.back && !c.pauses

/** What the helper does in one market, in one sentence. */
export function marketSays(m: AdsNextLookMarket | null, name: string, channel: string, over: number | null): string {
  const who = `${shopOf(channel)} ${name}`
  if (channel !== 'AMAZON') return `“Keep the pace” is not on ${shopOf(channel)}. At its limit only Nexus stops.`
  if (m?.noWrite) return `Nexus may only read ${who}: it does nothing there.`
  if (!m || !m.paceOn) return `“Keep the pace” is Off for ${who}. ${m?.stops ? '' : 'Nothing happens there.'}`.trim()
  if (m.acts) return `${who} would go ${over != null && over > 0 ? `${euro0(over, m.currency)} ` : ''}over. ${euro0(m.leftCents, m.currency)} are left for ${many(m.daysLeft, 'day')}: ${euro(m.todayCents, m.currency)} a day for all campaigns.`
  return `${who} fits. “Keep the pace” acts only when a month would go over.`
}
