/**
 * A card that comes into an open window (./CallsHere.tsx) must not move what the finger is about to press: "Quality" would become "Machines".
 * What stands in the window keeps its place on the screen: first the window grows upwards, then its own scrolling takes the rest of the card's height.
 * A sheet at the foot of a phone does not leave the foot: it scrolls. But a window that begins with words ("It cannot be taken back") is not scrolled away from them.
 * What is still left (a window with no room above, that does not scroll) moves; a press in that moment then takes nothing.
 */
export interface Moved {
  /** How far the inside is to be scrolled on (px). */
  readonly scroll: number
  /** How far the window goes up (px, 0 or less). */
  readonly up: number
  /** What moves on the screen all the same. */
  readonly rest: number
}

/** `by`: how far the inside went down (up: less than 0). `canScroll`: how far it can be scrolled on, and back. `room`: over the window. */
export function keepPlace(input: { readonly by: number; readonly canScroll: number; readonly canScrollBack: number; readonly up: number; readonly room: number }): Moved {
  const { by, canScroll, canScrollBack, up, room } = input
  if (by >= 0) {
    const rise = Math.min(by, Math.max(0, room))
    const scroll = Math.min(by - rise, Math.max(0, canScroll))
    return { scroll, up: up - rise, rest: by - scroll - rise }
  }
  // The card went or got small: back the same way, what was scrolled first.
  const back = Math.min(-by, Math.max(0, canScrollBack))
  const down = Math.min(-by - back, -up)
  return { scroll: 0 - back, up: up + down, rest: by + down + back }
}

const insideOf = (dialog: Element): HTMLElement | null => dialog.querySelector<HTMLElement>('.nds-modal-b')
/** Where the inside of a window stands now. */
export const placeOf = (dialog: Element | null): number | null => dialog && (insideOf(dialog)?.firstElementChild?.getBoundingClientRect().top ?? null)

/** The window stands at its first words: they are read before a press, so they stay in sight. A hint over a list to pick from is none, and the keys of a PIN keep their place too. */
export const readsFirst = (inside: Pick<HTMLElement, 'scrollTop' | 'querySelector'>): boolean =>
  inside.scrollTop === 0 && inside.querySelector(':scope > :first-child > p:first-child:not(.fw-floor-muted)') !== null && inside.querySelector('.nds-floor-pin') === null

const EDGE = 8
/** Puts the inside back to where it stood; answers what moved all the same. */
export function putBack(dialog: HTMLElement, stood: number | null): number {
  const inside = insideOf(dialog)
  const stands = placeOf(dialog)
  if (!inside || stands === null || stood === null || Math.abs(stands - stood) < 1) return 0
  const up = Number(dialog.dataset.up ?? 0)
  const { top, bottom } = dialog.getBoundingClientRect()
  const moved = keepPlace({ by: stands - stood, canScroll: readsFirst(inside) ? 0 : inside.scrollHeight - inside.clientHeight - inside.scrollTop, canScrollBack: inside.scrollTop, up, room: bottom >= window.innerHeight - 1 && up === 0 ? 0 : top - EDGE })
  if (moved.scroll !== 0) inside.scrollTop += moved.scroll
  if (moved.up !== up) {
    dialog.dataset.up = String(moved.up)
    dialog.style.translate = moved.up === 0 ? '' : `0 ${moved.up}px`
  }
  return moved.rest
}
