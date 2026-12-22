/**
 * owr-s1-4 step 4.1 (design § 5t, § 5y R42 rule 1 "the page keeps its room"; prototype chat.js `chatRoom`, `chatSetW` :246-256, css
 * v2.css `.chatdock` + the @container rules) — how wide the panel is and where it sits:
 *   - from 1,240 px BESIDE the page; the drag stops where the page would go under 600 px (the rail strip keeps its room);
 *   - 720–1,239 px OVER the page (under the top bar), the chosen width, at most the screen; the edge works;
 *   - under 720 px the full width, no edge.
 * 320–760 px, 400 by default, ← +24 / → −24 on the edge, double click = 400. The width is remembered per person on this device
 * (`factory.chat.width.<personId>`); storage that throws or is closed forgets quietly. Pure: no React, no DOM.
 */
export const CHAT_MIN = 320
export const CHAT_MAX = 760
export const CHAT_DEFAULT = 400
export const PAGE_MIN = 600
export const OVER_BELOW = 1240
export const PHONE_BELOW = 720
export const KEY_STEP = 24

/** The big view needs this much window: the list, a chat you can read, and the facts. */
export const BIG_FROM = 1180

/** `big`: the list, the chat and its facts side by side, in the page's place (a person's own choice, ./use-chat-panel.ts). */
export type ChatLayout = 'beside' | 'over' | 'phone' | 'big'

export const layoutOf = (viewport: number, big = false): ChatLayout => (big && viewport >= BIG_FROM ? 'big' : viewport < PHONE_BELOW ? 'phone' : viewport < OVER_BELOW ? 'over' : 'beside')

/** The room the panel may take beside the page: the body less the rail strip less the page's 600 px. */
export function roomOf({ body, padStart }: { readonly body: number; readonly padStart: number }): number {
  return body - padStart - PAGE_MIN
}

/** The width to draw: over the page only 320–760; beside it also no wider than the room (never under 320). */
export function clampWidth(want: number, room: number, overlay: boolean): number {
  const asked = Number.isFinite(want) ? want : CHAT_DEFAULT
  if (overlay) return Math.round(Math.max(CHAT_MIN, Math.min(CHAT_MAX, asked)))
  return Math.round(Math.max(CHAT_MIN, Math.min(CHAT_MAX, Math.max(CHAT_MIN, room), asked)))
}

/** ← makes it wider (the edge is on the start side), → narrower; any other key: none. */
export function stepOf(key: string): number {
  return key === 'ArrowLeft' ? KEY_STEP : key === 'ArrowRight' ? -KEY_STEP : 0
}

export const widthKey = (personId: string): string => `factory.chat.width.${personId}`

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

export const bigKey = (personId: string): string => `factory.chat.big.${personId}`
/** Whether this person last had the chat big on this device. */
export function readBig(storage: Storage | null | undefined, personId: string | null): boolean {
  if (!storage || !personId) return false
  try {
    return storage.getItem(bigKey(personId)) === '1'
  } catch {
    return false
  }
}
export function keepBig(storage: Storage | null | undefined, personId: string | null, big: boolean): void {
  if (!storage || !personId) return
  try {
    storage.setItem(bigKey(personId), big ? '1' : '0')
  } catch {
    // Only a convenience of this device.
  }
}

/** The person's width on this device, or null (none kept, a closed storage, a value out of 320–760). */
export function readWidth(storage: Storage | null | undefined, personId: string | null): number | null {
  if (!storage || !personId) return null
  try {
    const value = Number(storage.getItem(widthKey(personId)))
    return Number.isFinite(value) && value >= CHAT_MIN && value <= CHAT_MAX ? Math.round(value) : null
  } catch {
    return null
  }
}

export function keepWidth(storage: Storage | null | undefined, personId: string | null, width: number): void {
  if (!storage || !personId) return
  try {
    storage.setItem(widthKey(personId), String(Math.round(width)))
  } catch {
    // Only a convenience of this device.
  }
}

/** The page's storage, or null where there is none or it throws on reading (a private window, a server render). */
export function deviceStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}
