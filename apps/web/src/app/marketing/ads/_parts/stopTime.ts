/**
 * How long a change by hand can be stopped before the shop gets it: the question to the server, the words on the screen and
 * the clock of the button "Stop" come from here, for every page of the ads. Pure. A press, its answer and its stop: `press.ts`.
 *
 * The server says in each answer until when that change can be stopped (`stopUntil`); no time means that it went at once, as
 * everything of eBay does.
 */
import { STOP_WINDOW_SECONDS } from '@nexus/shared/ads-stop-window'

/** A Stop whose answer was lost, or that Nexus could not do: nothing is decided, and the button stays. */
export const STOP_LOST = 'Not stopped: no answer from Nexus. Press Stop again'
export const WAIT_SECONDS = STOP_WINDOW_SECONDS
/** What the Brain is told (a goal, its step in a campaign) and what a page asks to be approved runs after this time. */
export const BRAIN_SECONDS = STOP_WINDOW_SECONDS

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

/** A change that went to the queue, until when it can be stopped, and the press it belongs to: that is stopped as one (`press.ts`). */
export interface Queued { queueId: string; stopAt: number; pressId?: string }
/** After the press: how long it can still be stopped, and after that how long it can go back. `all`: how many went. */
export function wayBackSays(queued: readonly Queued[], all: number, now: number): string {
  const can = queued.filter((q) => q.stopAt > now), it = all === 1 ? 'it' : 'them'
  if (can.length) return stopSays(can.length, secondsLeft(Math.max(...can.map((q) => q.stopAt)), now), all)
  return `${queued.length ? `The time to stop ${it} is over. ` : ''}You can take ${it} back for 24 hours.`
}
