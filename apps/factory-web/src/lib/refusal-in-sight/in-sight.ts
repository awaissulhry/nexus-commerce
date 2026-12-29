/**
 * A refusal in a window is seen by who pressed. A window can be longer than the screen, and the page writes why it says no at one fixed
 * place, at the head or at the foot of it: the person saw a button that did nothing. One rule for every window: the words of a refusal that
 * come with a press come into sight. What this file knows of the page are plain numbers, so the rule can be tested without a browser.
 */
export interface Stretch {
  readonly top: number
  readonly bottom: number
}

/** Enough of it is seen to be read: all of it, or, where it is higher than its room, as much as the room holds. */
export function inSight(words: Stretch, room: Stretch): boolean {
  const seen = Math.min(words.bottom, room.bottom) - Math.max(words.top, room.top)
  return seen >= Math.min(words.bottom - words.top, room.bottom - room.top) - 1
}

/** How far the room is to roll so that the words stand in it, the shortest way; higher than the room: their beginning. 0: they are seen. */
export function rollFor(words: Stretch, room: Stretch): number {
  if (inSight(words, room)) return 0
  const higher = words.bottom - words.top > room.bottom - room.top
  return words.top < room.top || higher ? words.top - room.top : words.bottom - room.bottom
}

/** An answer that takes longer than this is no surprise any more: the person has looked elsewhere. */
export const WAITS_MS = 30_000

/**
 * Whether the person waits for an answer: the last thing they did was a press. While they type a field may say what is wrong with it, and the
 * window must not move away from under their hands; nor once they roll it themselves, nor a second time for one press.
 */
export class LastPress {
  private at: number | null = null

  pressed(now: number): void {
    this.at = now
  }
  /** They typed, rolled, or pressed something that asks for no answer; or the answer was shown. */
  forget(): void {
    this.at = null
  }
  waits(now: number): boolean {
    return this.at !== null && now - this.at <= WAITS_MS
  }
}
