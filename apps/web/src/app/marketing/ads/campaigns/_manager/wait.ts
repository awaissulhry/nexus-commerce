/**
 * How long a change by hand can be stopped before the shop gets it. THE ONE PLACE: the question to the server, every word on
 * the screen and the clock of the button "Stop" come from here. To make it shorter, change `WAIT_SECONDS` (and what `HELD`
 * asks of the server).
 */
export const WAIT_SECONDS = 300

/** What a write asks, so that it waits and can be stopped. */
export const HELD = { applyImmediately: false } as const
/** A stop (sleep, pause, archive) waits for nobody. */
export const AT_ONCE = { applyImmediately: true } as const

export const waitWords = (seconds = WAIT_SECONDS): string => (seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : `${seconds} seconds`)
/** "You can stop it for 5 minutes." */
export const stopSays = (n = 1): string => `You can stop ${n === 1 ? 'it' : 'them'} for ${waitWords()}.`
/** The same time in the middle of a sentence: "Amazon gets it after 5 minutes, so you can stop it." */
export const waitsSays = (shop: string): string => `${shop} gets it after ${waitWords()}, so you can stop it.`

/** How long the server can put an Amazon change back, kind by kind. All others a person sets again by hand. */
const BACK_FOR: Partial<Record<string, string>> = { budget: '7 days', places: '7 days', bid: '24 hours' }
/** "You can take it back for 24 hours." '' when nothing here can go back. */
export function backSays(kinds: readonly string[]): string {
  const known = [...new Set(kinds)].filter((k) => BACK_FOR[k]), times = [...new Set(known.map((k) => BACK_FOR[k]!))]
  if (!times.length) return ''
  return times.length === 1 ? `You can take ${kinds.length === 1 ? 'it' : 'them'} back for ${times[0]}.` : 'A bid can go back for 24 hours, a budget and the places for 7 days.'
}
