/**
 * How long a change by hand can be stopped before the shop gets it. THE ONE PLACE: the question to the server, every word on
 * the screen and the clock of the button "Stop" come from here.
 *
 * The server says in each answer until when that change can be stopped (`stopUntil`); no time means it went at once. A stop
 * (sleep, pause, archive), the places and everything of eBay go at once.
 */
import type { Step } from './changes'

export const WAIT_SECONDS = 20
/** What Nexus writes after a yes to a rule waits longer: that is the server's time for its own changes. */
export const RULE_WAIT_SECONDS = 300

/** What a write asks, so that it waits the time of a person and can be stopped. */
export const HELD = { stopWindow: 'person' } as const
/** A stop (sleep, pause, archive) waits for nobody. */
export const AT_ONCE = { applyImmediately: true } as const

/**
 * The server's time as a moment of this browser's clock. The answer came just now, so a time that is over or longer than the
 * wait means that the two clocks differ: then the whole wait counts from now, and a late "Stop" is answered in words.
 */
export function stopAtOf(stopUntil: unknown, now = Date.now()): number | undefined {
  const until = typeof stopUntil === 'string' ? Date.parse(stopUntil) : NaN
  if (!Number.isFinite(until)) return undefined
  return until > now && until - now <= WAIT_SECONDS * 1000 ? until : now + WAIT_SECONDS * 1000
}
export const secondsLeft = (at: number, now: number): number => Math.max(0, Math.ceil((at - now) / 1000))

export const waitWords = (seconds = WAIT_SECONDS): string => (seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : seconds === 1 ? '1 second' : `${seconds} seconds`)
/** "You can stop it for 20 seconds." With `all`: only some of them can still be stopped. */
export const stopSays = (n = 1, seconds = WAIT_SECONDS, all = n): string => `You can stop ${n < all ? `${n} of them` : n === 1 ? 'it' : 'them'} for ${waitWords(seconds)}.`

/** Before the click: what waits, and what goes at once. '' when nothing goes to a shop. */
export function goesSays(steps: ReadonlyArray<Pick<Step, 'to' | 'kind' | 'stops'> & { line: Pick<Step['line'], 'channel'> }>): string {
  const shop = steps.filter((s) => s.to === 'shop'), amazon = shop.filter((s) => s.line.channel !== 'EBAY'), ebay = shop.length > amazon.length
  if (!shop.length) return ''
  if (!amazon.length) return 'eBay gets it at once.'
  const stops = amazon.some((s) => s.stops), places = amazon.some((s) => s.kind === 'places' && !s.stops), waits = amazon.some((s) => !s.stops && s.kind !== 'places')
  const now = [stops && 'a stop', places && 'the places', ebay && 'eBay’s changes'].filter((x): x is string => !!x)
  if (!waits) return now.length > 1 ? 'It goes at once.' : stops ? 'A stop goes at once.' : 'The places go to Amazon at once.'
  const list = now.length > 1 ? `${now.slice(0, -1).join(', ')} and ${now.at(-1)}` : now[0]
  return `Amazon gets it after ${waitWords()}, so you can stop it.${list ? ` ${list.charAt(0).toUpperCase()}${list.slice(1)} ${now.length === 1 && stops ? 'goes' : 'go'} at once.` : ''}`
}

/** How long the server can put an Amazon change back, kind by kind. All others a person sets again by hand. */
const BACK_FOR: Partial<Record<string, string>> = { budget: '7 days', places: '7 days', bid: '24 hours' }
/** "You can take it back for 24 hours." '' when nothing here can go back. */
export function backSays(kinds: readonly string[]): string {
  const known = [...new Set(kinds)].filter((k) => BACK_FOR[k]), times = [...new Set(known.map((k) => BACK_FOR[k]!))]
  if (!times.length) return ''
  return times.length === 1 ? `You can take ${kinds.length === 1 ? 'it' : 'them'} back for ${times[0]}.` : 'A bid can go back for 24 hours, a budget and the places for 7 days.'
}
