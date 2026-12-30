/**
 * The words of the wait on the pages of the Ad Manager: before a click, what waits and what goes at once; after it, how long the
 * old value can come back. The 20 seconds themselves are in `_parts/stopTime.ts`, a press and its stop in `_parts/press.ts`.
 */
import { waitWords } from '../../_parts/stopTime'
import type { Step } from './changes'

/** Before the click: what waits, and what goes at once. '' when nothing goes to a shop. */
export function goesSays(steps: ReadonlyArray<Pick<Step, 'to' | 'stops' | 'atOnce'> & { line: Pick<Step['line'], 'channel'> }>): string {
  const shop = steps.filter((s) => s.to === 'shop'), amazon = shop.filter((s) => s.line.channel !== 'EBAY'), ebay = shop.length > amazon.length
  if (!shop.length) return ''
  if (!amazon.length) return 'eBay gets it at once.'
  const stops = amazon.some((s) => s.stops), waits = amazon.some((s) => !s.stops && !s.atOnce)
  if (!waits) return ebay || amazon.some((s) => s.atOnce) ? 'It goes at once.' : 'A stop goes at once.'
  const now = [stops && 'a stop', ebay && 'eBay’s changes'].filter((x): x is string => !!x), list = now.join(' and ')
  return `Amazon gets ${shop.length === 1 ? 'it' : 'them'} after ${waitWords()}, so you can stop ${shop.length === 1 ? 'it' : 'them'}.${list ? ` ${list.charAt(0).toUpperCase()}${list.slice(1)} ${now.length === 1 && stops ? 'goes' : 'go'} at once.` : ''}`
}

/** How long the server can put an Amazon change back, kind by kind. All others a person sets again by hand. */
const BACK_FOR: Partial<Record<string, string>> = { budget: '7 days', places: '7 days', bid: '24 hours' }
/** "You can take it back for 24 hours." '' when nothing here can go back. */
export function backSays(kinds: readonly string[]): string {
  const known = [...new Set(kinds)].filter((k) => BACK_FOR[k]), times = [...new Set(known.map((k) => BACK_FOR[k]!))]
  if (!times.length) return ''
  return times.length === 1 ? `You can take ${kinds.length === 1 ? 'it' : 'them'} back for ${times[0]}.` : 'A bid can go back for 24 hours, a budget and the places for 7 days.'
}
