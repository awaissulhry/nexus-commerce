/**
 * Messages › Settings, "Answers from Nexus go out" — the words of each line and of the window before "On", without React. The server decides what
 * may be pressed and counts the numbers (`WayView`, `WayAsk`).
 */
import type { WayView } from '@nexus/shared/messages'
import { dateWords } from '../../_lib/timeWords'

/** "On since 29 Dec 2026, by Anna": the state in one line. */
export function wayState(way: WayView): { words: string; tone: 'on' | 'off' | 'stopped' } {
  const who = way.person ? `, by ${way.person}` : ''
  if (way.isOn && way.held) return { words: 'On, but nothing goes out', tone: 'stopped' }
  if (way.isOn) return { words: way.by === 'SERVER' ? 'On, set on the server' : way.at ? `On since ${dateWords(way.at)}${who}` : 'On', tone: 'on' }
  return { words: way.at ? `Off since ${dateWords(way.at)}${who}` : 'Off', tone: 'off' }
}
/** The mark beside the name: the own shop is not one channel. */
export const markOf = (way: WayView['way']): string => (way === 'EMAIL' ? 'SHOPIFY' : way)
/** "eBay buyers", "buyers of your own shop". */
export const buyersOf = (way: Pick<WayView, 'way' | 'name'>): string => (way.way === 'EMAIL' ? 'buyers of your own shop' : `${way.name} buyers`)
/** What is said after a press. */
export function pressedWords(way: Pick<WayView, 'way' | 'name' | 'isOn'>, back: number): string {
  const name = way.way === 'EMAIL' ? 'Your own shop' : way.name
  const drafts = back === 0 ? '' : back === 1 ? ' 1 message that had not left is a draft again.' : ` ${back} messages that had not left are drafts again.`
  return way.isOn ? `${name} is on. What you send in a chat now goes to the buyer.${drafts}` : `${name} is off. Nothing goes to ${buyersOf(way)} any more.${drafts}`
}
export const summaryOfWays = (ways: readonly WayView[]): string => {
  const on = ways.filter((way) => way.isOn && !way.held).length
  return on === 0 ? 'All off. No answer goes to a buyer.' : `${on} of ${ways.length} on`
}
