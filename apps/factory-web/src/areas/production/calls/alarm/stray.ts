/**
 * The page "Someone is hurt" opens by itself, over whatever a person is doing. What their hands were doing is no answer: the Enter of a search,
 * a space, a click that was on its way would say "I am coming" for somebody who never read it, and every phone would fall silent (pure; the
 * listeners: ./use-stray.ts).
 *
 *   a key      none in the first two seconds, and none until the keys have paused: whoever types on and on is still in their own words. After
 *              that the keys move about the page, and Enter and space press only a button the person moved to themselves. A key held down never
 *              counts. A letter never does either, nothing behind the page hears it, and after it the keys must pause anew. Tab answers nothing,
 *              so it never puts the pause back: whoever wants to help and presses it again and again gets there
 *   Escape     closes the page, once the keys count; it answers nothing
 *   a click    not in the first second, nor one whose press began before the page stood there: nobody reads and aims so fast. On a phone the
 *              keyboard goes away as the page opens, and the next taps of a person who types land where the answer is: so after one that did not
 *              count the next must wait a moment too, for three seconds at most
 *
 * What did not count is said on the page (`said`): whoever wants to come and presses must not get silence.
 */
export const KEYS_WAIT_MS = 2_000
export const KEYS_PAUSE_MS = 1_000
export const AIM_MS = 1_000
export const PRESS_PAUSE_MS = 600
/** After this every press counts: whoever hammers on the button wants to come. */
export const PRESS_LIMIT_MS = 3_000

export interface Hands {
  readonly openedAt: number
  /** The last key that was not meant for the page. */
  readonly lastKeyAt: number
  /** The keys count from now on. */
  readonly keysCount: boolean
  /** The person moved to a button of the page, with Tab or with the pointer. */
  readonly moved: boolean
  /** A press of the pointer that began on the page as it stands. */
  readonly pressed: boolean
  /** The last press that did not count. */
  readonly lastPressAt: number | null
  /** Something did not count: the page says how to answer. */
  readonly said: boolean
}

export const handsAt = (openedAt: number): Hands => ({ openedAt, lastKeyAt: openedAt, keysCount: false, moved: false, pressed: false, lastPressAt: null, said: false })

const PRESSES: ReadonlySet<string> = new Set(['Enter', ' ', 'Spacebar'])
const MOVES: ReadonlySet<string> = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Escape'])

export interface Key {
  readonly key: string
  readonly repeat: boolean
  readonly at: number
}

/** A key goes down: does the page take it (true), or was it meant for something else (false: nobody gets it)? */
export function keyDown(hands: Hands, { key, repeat, at }: Key): { readonly hands: Hands; readonly takes: boolean } {
  const counts = hands.keysCount || (!repeat && at - hands.openedAt >= KEYS_WAIT_MS && at - hands.lastKeyAt >= KEYS_PAUSE_MS)
  // Only what could have answered, or was typed, puts the pause back.
  if (!counts) return { hands: { ...hands, said: true, ...(MOVES.has(key) ? {} : { lastKeyAt: at }) }, takes: false }
  const now = { ...hands, keysCount: true }
  if (repeat) return { hands: now, takes: false }
  if (PRESSES.has(key)) return { hands: now.moved ? now : { ...now, said: true }, takes: now.moved }
  if (MOVES.has(key)) return { hands: key === 'Tab' ? { ...now, moved: true } : now, takes: true }
  // A letter: they are in their own words again, wherever the cursor stands. The keys must pause anew.
  return { hands: { ...now, lastKeyAt: at, keysCount: false, moved: false, said: true }, takes: false }
}

/** The pointer goes down on the page. */
export function pointerDown(hands: Hands, at: number): Hands {
  const stands = at - hands.openedAt
  const early = stands < AIM_MS || (stands < PRESS_LIMIT_MS && hands.lastPressAt !== null && at - hands.lastPressAt < PRESS_PAUSE_MS)
  return early ? { ...hands, pressed: false, lastPressAt: at, said: true } : { ...hands, moved: true, pressed: true, lastPressAt: null }
}

/** A click arrives. `byPointer`: not one that a key or a screen reader makes (those are judged by their key, or are meant). */
export const clickCounts = (hands: Hands, byPointer: boolean): boolean => !byPointer || hands.pressed
