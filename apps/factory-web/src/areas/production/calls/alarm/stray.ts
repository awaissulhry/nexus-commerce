/**
 * The page "Someone is hurt" opens by itself, over whatever a person is doing. What their hands were doing is no answer: the Enter of a search,
 * a space, a click that was on its way would say "I am coming" for somebody who never read it, and every phone would fall silent (pure; the
 * listeners: ./use-stray.ts).
 *
 *   a key      none in the first two seconds, and none until the keys have paused: whoever types on and on is still in their own words. After
 *              that the keys move about the page, and Enter and space press only a button the person moved to themselves. A key held down never
 *              counts. A letter never does either, nothing behind the page hears it, and after it the keys must pause anew
 *   Escape     closes the page, once the keys count; it answers nothing
 *   a click    counts at once, but not one whose press began before the page stood there, or in the same moment: nobody reads and aims so fast
 */
export const KEYS_WAIT_MS = 2_000
export const KEYS_PAUSE_MS = 1_000
export const AIM_MS = 400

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
}

export const handsAt = (openedAt: number): Hands => ({ openedAt, lastKeyAt: openedAt, keysCount: false, moved: false, pressed: false })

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
  if (!counts) return { hands: { ...hands, lastKeyAt: at }, takes: false }
  const now = { ...hands, keysCount: true }
  if (repeat) return { hands: now, takes: false }
  if (PRESSES.has(key)) return { hands: now, takes: now.moved }
  if (MOVES.has(key)) return { hands: key === 'Tab' ? { ...now, moved: true } : now, takes: true }
  // A letter: they are in their own words again, wherever the cursor stands. The keys must pause anew.
  return { hands: { ...now, lastKeyAt: at, keysCount: false, moved: false }, takes: false }
}

/** The pointer goes down on the page. */
export const pointerDown = (hands: Hands, at: number): Hands => (at - hands.openedAt < AIM_MS ? hands : { ...hands, moved: true, pressed: true })

/** A click arrives. `byPointer`: not one that a key or a screen reader makes (those are judged by their key, or are meant). */
export const clickCounts = (hands: Hands, byPointer: boolean): boolean => !byPointer || hands.pressed
