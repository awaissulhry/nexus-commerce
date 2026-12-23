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
 *              keyboard goes away as the page opens, and the next taps of a person who types land where the answer is: so after one
 *              somewhere else the hands must pause for a second. Who presses the same place again wants to come: that counts after a moment, and
 *              after three seconds at once. A click without a press (a screen reader makes it, and its
 *              keys jump from button to button) counts with the keys, after two seconds
 *   the rest   "Close here", "Open the call" and the × count only when the hands paused for a second, however long the page stands there: nobody
 *              hammers to close, and who types on with a phone's keyboard also taps the suggested words over it. Closed that way, nothing on
 *              the screen says any more that somebody is hurt
 *   elsewhere  the time runs only while the page can be seen, and back at this window the keys begin anew
 *
 * What did not count is said on the page (`said`): whoever wants to come and presses must not get silence.
 *
 * After an answer the page goes, and what the hands were still doing would land on whatever lies there: a menu takes the call's own window away before
 * anybody read it, and in that window stands "I cannot come". So for a moment after it nothing gets a tap or a key (Rest).
 */
export const KEYS_WAIT_MS = 2_000
export const KEYS_PAUSE_MS = 1_000
export const AIM_MS = 1_000
export const PRESS_PAUSE_MS = 600
/** After this every press on the same place counts: whoever hammers on the button wants to come. */
export const PRESS_LIMIT_MS = 3_000

/** After an answer nothing gets a tap or a key for so long, and then until the hands have paused (PRESS_PAUSE_MS), so long at most. */
export const REST_MS = 1_500
export const REST_LIMIT_MS = 3_000

export interface Rest {
  readonly from: number
  /** The last tap or key. */
  readonly lastAt: number
}
export const restAt = (at: number): Rest => ({ from: at, lastAt: at })

/** A tap or a key after an answer: does nobody get it? `help`: it lies on the number to call, and that one waits for nobody's hands. */
export const restEats = (rest: Rest, at: number, help = false): boolean => at < (help ? rest.from + REST_MS : restEnds(rest))

/** When taps and keys count again, if no other one comes. */
export const restEnds = (rest: Rest): number => Math.max(rest.from + REST_MS, Math.min(rest.lastAt + PRESS_PAUSE_MS, rest.from + REST_LIMIT_MS))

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
  /** The last press, wherever it went down. */
  readonly lastDown: (Place & { readonly at: number }) | null
  /** Something did not count: the page says how to answer. */
  readonly said: boolean
}

export const handsAt = (openedAt: number): Hands => ({ openedAt, lastKeyAt: openedAt, keysCount: false, moved: false, pressed: false, lastDown: null, said: false })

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

/** Where a finger or the mouse went down. */
export interface Place {
  readonly x: number
  readonly y: number
}
/** As far as a finger wanders that presses the same button again. */
const SAME_PLACE_PX = 40
const samePlace = (one: Place, two: Place): boolean => Math.hypot(one.x - two.x, one.y - two.y) <= SAME_PLACE_PX

/** The pointer goes down on the page. `helps`: on "I am coming" or on the number to call; everything else asks for a pause of the hands first. */
export function pointerDown(hands: Hands, at: number, helps: boolean, place: Place = { x: 0, y: 0 }): Hands {
  const stands = at - hands.openedAt
  const last = hands.lastDown
  const again = helps && last !== null && samePlace(last, place)
  const goesOn = last !== null && !(again && stands >= PRESS_LIMIT_MS) && at - last.at < (again ? PRESS_PAUSE_MS : KEYS_PAUSE_MS)
  const now = { ...hands, lastDown: { at, ...place } }
  return stands < AIM_MS || goesOn ? { ...now, pressed: false, said: true } : { ...now, moved: true, pressed: true }
}

/** A click arrives. `byPointer`: not one that a key or a screen reader makes. */
export const clickCounts = (hands: Hands, byPointer: boolean, at: number): boolean => (byPointer ? hands.pressed : at - hands.openedAt >= KEYS_WAIT_MS)

/** The person comes back to this window: what they typed in another one goes on for a moment, and the cursor may stand on an answer. */
export const backAtTheKeys = (hands: Hands, at: number): Hands => ({ ...hands, lastKeyAt: at, keysCount: false, moved: false })

const HELD: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'])

/**
 * A key of the browser or the machine (copy, reload, another tab): it stays theirs and is no answer. Not Ctrl K, which opens our own search:
 * that would stand over the person who is hurt. Not Enter and space, whatever is held with them: they press.
 */
export function ofTheBrowser({ key, ctrlKey, metaKey, altKey }: { readonly key: string; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly altKey: boolean }): boolean {
  if (PRESSES.has(key)) return false
  if ((ctrlKey || metaKey) && !altKey && key.toLowerCase() === 'k') return false
  return ctrlKey || metaKey || altKey || HELD.has(key) || /^F\d+$/.test(key)
}
