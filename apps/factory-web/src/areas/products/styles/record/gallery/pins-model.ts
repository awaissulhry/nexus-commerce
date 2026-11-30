import { CALLOUT_TEXT_MAX, CALLOUTS_MAX, nextCalloutNumber, shareOf, type Callout } from '@nexus/factory-domain/product/images/rules'

/**
 * owr-s4-7 (round 38 "Pins on the picture", prototype techpack.js techPinWin + techPinAdd/Move/Out/Back; brief § 7.4) — the pins of a
 * picture, pure. A pin is a callout of the picture (factory-domain product/images: x and y a share of the picture, "0".."1"); a pin
 * taken out is KEPT in the list (`out: true` + `outAt`), "Put back" drops both. The window works in percent (0–100) of the picture.
 *
 * The NUMBER of a pin is the stored one (`n`): the tech pack PDF prints `n` on the paper, so the screen shows the same number — a
 * pin taken out keeps its number, a new pin takes one after the highest of all (the prototype numbered by place; the paper wins).
 *
 * A NEW pin is a local draft until it has words: the database keeps a callout only with 1–500 characters (server note owr-s4-7s, risk
 * 7), so a wordless draft is never sent; the window says "It is kept when it has words."
 */

/** The design's limits: 20 pins in place on one picture (techPinAdd), the words a pin takes (the field's maxlength), a warning over 7. */
export const PINS_PER_PICTURE = 20
export const PIN_WORDS_MAX = 80
export const PINS_WARN = 7
/** A pin stays inside the picture (techClamp). */
export const PIN_MIN = 3
export const PIN_MAX = 97

export interface Pin {
  /** The pin's own key in the window (its number). */
  key: string
  n: number
  /** Percent of the picture's width and height (0–100, one decimal). */
  x: number
  y: number
  /** The words as typed now. */
  text: string
  /** The words the picture keeps (empty for a draft). */
  stored: string
  out: boolean
  outAt: string | null
  /** Never sent: a new pin with no words yet. */
  draft: boolean
}

export const pinKey = (n: number): string => `pin-${n}`

/** A share "0.4213" as percent with one decimal (42.1). */
export const percentOf = (share: string): number => {
  const value = Math.round(Number(share) * 1000) / 10
  return Number.isFinite(value) ? value : 50
}

/** Percent clamped inside the picture and rounded to 0.1 (techClamp). */
export const clampPin = (value: number): number => Math.max(PIN_MIN, Math.min(PIN_MAX, Math.round(value * 10) / 10))

/** The picture's callouts as pins, in number order (those taken out too). */
export function pinsOf(callouts: readonly Callout[]): Pin[] {
  return [...callouts]
    .sort((a, b) => a.n - b.n)
    .map((callout) => ({ key: pinKey(callout.n), n: callout.n, x: percentOf(callout.x), y: percentOf(callout.y), text: callout.text, stored: callout.text, out: callout.out === true, outAt: callout.out === true ? (callout.outAt ?? null) : null, draft: false }))
}

export const livePins = (pins: readonly Pin[]): Pin[] => pins.filter((pin) => !pin.out)
export const outPins = (pins: readonly Pin[]): Pin[] => pins.filter((pin) => pin.out)

export type PinRefusal = 'pins.say.full' | 'pins.say.fullAll' | 'pins.say.fullBack'

/** A new pin at a place (percent): nudged off a pin already there (+5 % each way, as the prototype), never past the limits. */
export function addPin(pins: readonly Pin[], x = 50, y = 50): { pins: Pin[]; added: Pin } | { refused: PinRefusal } {
  const live = livePins(pins)
  if (live.length >= PINS_PER_PICTURE) return { refused: 'pins.say.full' }
  if (pins.length >= CALLOUTS_MAX) return { refused: 'pins.say.fullAll' }
  let px = clampPin(x)
  let py = clampPin(y)
  while (live.some((pin) => Math.abs(pin.x - px) < 3 && Math.abs(pin.y - py) < 3)) {
    px = clampPin(px + 5)
    py = clampPin(py + 5)
    if (px >= PIN_MAX && py >= PIN_MAX) break
  }
  const n = nextCalloutNumber(pins)
  const added: Pin = { key: pinKey(n), n, x: px, y: py, text: '', stored: '', out: false, outAt: null, draft: true }
  return { pins: [...pins, added], added }
}

/** A pin moved to a place (percent), clamped inside the picture; the same list when it does not move. */
export function movePin(pins: readonly Pin[], key: string, x: number, y: number): Pin[] {
  const nx = clampPin(x)
  const ny = clampPin(y)
  return pins.map((pin) => (pin.key === key && !pin.out && (pin.x !== nx || pin.y !== ny) ? { ...pin, x: nx, y: ny } : pin))
}

/** One arrow key: a step of 1 %, 5 % with Shift; null for any other key. */
export function arrowStep(key: string, shift: boolean): { dx: number; dy: number } | null {
  const d = shift ? 5 : 1
  if (key === 'ArrowLeft') return { dx: -d, dy: 0 }
  if (key === 'ArrowRight') return { dx: d, dy: 0 }
  if (key === 'ArrowUp') return { dx: 0, dy: -d }
  if (key === 'ArrowDown') return { dx: 0, dy: d }
  return null
}

/** The words of a pin as typed (at most 80 characters, no line break). */
export function setWords(pins: readonly Pin[], key: string, text: string): Pin[] {
  const words = text.replace(/[\r\n\t]+/g, ' ').slice(0, PIN_WORDS_MAX)
  return pins.map((pin) => (pin.key === key ? { ...pin, text: words } : pin))
}

/** On leaving the field: a pin the picture keeps never loses its words (an emptied field takes them back). */
export function settleWords(pins: readonly Pin[], key: string): Pin[] {
  return pins.map((pin) => (pin.key === key && !pin.draft && pin.text.trim() === '' ? { ...pin, text: pin.stored } : pin))
}

/** A pin that is not sent: a draft with no words yet. */
export const isUnsent = (pin: Pin): boolean => pin.draft && pin.text.trim() === ''

/** Take a pin out: kept with the time (`now`, an ISO time with its zone); a draft with no words (never sent) simply goes. */
export function takeOut(pins: readonly Pin[], key: string, now: string): Pin[] {
  return pins.flatMap((pin) => (pin.key !== key ? [pin] : isUnsent(pin) ? [] : [{ ...pin, out: true, outAt: now }]))
}

/** Put a pin back in place (refused at 20 pins in place). */
export function putBack(pins: readonly Pin[], key: string): { pins: Pin[] } | { refused: PinRefusal } {
  if (livePins(pins).length >= PINS_PER_PICTURE) return { refused: 'pins.say.fullBack' }
  return { pins: pins.map((pin) => (pin.key === key ? { ...pin, out: false, outAt: null } : pin)) }
}


/**
 * What ONE PATCH of the picture sends: every pin (those taken out too, kept), in number order, its place as shares with at most 4
 * decimals; a draft with no words is left out; a pin the picture keeps sends its stored words while its field is empty.
 */
export function calloutsToSend(pins: readonly Pin[]): Callout[] {
  return [...pins]
    .filter((pin) => !isUnsent(pin))
    .sort((a, b) => a.n - b.n)
    .map((pin) => ({
      n: pin.n,
      // A pin's place as read is sent as it is (a move clamps it inside the picture, never a send).
      x: shareOf(Math.max(0, Math.min(100, pin.x)) / 100) ?? '0.5',
      y: shareOf(Math.max(0, Math.min(100, pin.y)) / 100) ?? '0.5',
      text: (pin.text.trim() || pin.stored.trim()).slice(0, CALLOUT_TEXT_MAX),
      ...(pin.out ? { out: true as const, outAt: pin.outAt ?? new Date().toISOString() } : {}),
    }))
}

/** Whether two lists send the same thing (no PATCH for a change that changes nothing). */
export const sameCallouts = (a: readonly Callout[], b: readonly Callout[]): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * The window's list after the picture is read again (a PATCH answered): the picture's pins, plus the local drafts it does not know
 * yet, plus the words of the field being typed in (`typing`: its key), so nothing typed is lost under the cursor.
 */
export function mergePins(fresh: readonly Pin[], local: readonly Pin[], typing: string | null): Pin[] {
  const known = new Set(fresh.map((pin) => pin.n))
  const typed = typing ? local.find((pin) => pin.key === typing) : undefined
  const merged = fresh.map((pin) => (typed && pin.key === typed.key ? { ...pin, text: typed.text } : pin))
  return [...merged, ...local.filter((pin) => pin.draft && !known.has(pin.n))].sort((a, b) => a.n - b.n)
}
