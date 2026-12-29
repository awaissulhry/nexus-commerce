/** Air between a box and the edge of the window: the design system keeps the same. */
const EDGE = 8

/** A details box as it stands, and how high its words are now that they came. */
export interface Standing {
  readonly top: number
  /** With all its words, as far as its own limit lets it grow. */
  readonly height: number
  /** The height it was placed with. */
  readonly placed: number
  readonly window: number
  /** A person has pressed, typed or rolled in it. */
  readonly used: boolean
}

/**
 * The design system places a details box once, when it opens. Many boxes only say "Loading…" at that moment: when their words come they are higher, and one that opened
 * above its button hung out of the window with its lower half, one below it stayed small beside a lot of room. So it is placed again.
 * Once somebody uses the box it stays where it is, for nothing may jump under a finger, unless it stands out of the window.
 */
export function placeAgain({ top, height, placed, window, used }: Standing): boolean {
  if (Math.abs(height - placed) < 1) return false
  return !used || top < 0 || top + height > window - EDGE + 1
}
