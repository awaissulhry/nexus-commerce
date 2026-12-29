import { begunCells } from './model'

/**
 * One field of a page that shows what the server says and saves itself. The page is read again while somebody types (another person's change, or the
 * person's own save that comes back late), and a field that takes the new value at once puts it under the typing hand: "53" becomes "530", the next key
 * makes it "5301", and Enter writes that. So what stands in a field is never replaced while the cursor is in it or while its words are not written yet, and
 * a change of somebody else is said before it is written over. Which change is somebody else's: ./model.ts, the same rule as in the sheets.
 */

/** What a press or leaving the field means: show what the server says · write it · it was told, nothing is written · it waits for Enter or Esc. */
export type FieldEnd = 'shows' | 'same' | 'write' | 'told' | 'waits'

/** Words that are typed and not written; a field that is drawn anew goes on with them. */
export interface HalfTyped {
  readonly text: string
  /** What the field said when the typing began. */
  readonly began: string
  /** The cursor was in it. */
  readonly inside: boolean
  /** The person was told that somebody else changed it: only Enter (or their own next key) writes it. */
  readonly waits: boolean
}

export interface FieldHand {
  /** The field may show what the server says now. */
  free(): boolean
  began(): string
  inside(): boolean
  waits(): boolean
  typed(): boolean
  /** The cursor came into the field; `says`: what the server says, in the field's words. */
  enters(says: string): void
  /** A key changed the words. */
  types(says: string): void
  /** Enter, or the cursor left. `words`: what is typed, as the server would say it. */
  ends(how: 'enter' | 'leave', words: string, says: string): FieldEnd
  /** The server (or the page) did not take it: it stays typed. */
  refused(says: string): void
  /** Esc: what the server says stands. */
  letsGo(says: string): void
}

const CELL = 'field'

export function fieldHand(says: string, half?: HalfTyped, now?: () => number): FieldHand {
  const cells = begunCells(now)
  let began = half?.began ?? says
  let inside = half?.inside ?? false
  let typed = half !== undefined
  let waits = half?.waits ?? false
  const begin = (from: string) => {
    began = from
    cells.began(CELL, from)
  }
  if (half) cells.began(CELL, half.began)
  return {
    free: () => !inside && !typed,
    began: () => began,
    inside: () => inside,
    waits: () => waits,
    typed: () => typed,
    enters: (from) => {
      if (!inside && !typed) begin(from)
      inside = true
    },
    types: (from) => {
      if (!inside && !typed) begin(from)
      typed = true
      waits = false
    },
    ends: (how, words, now) => {
      if (how === 'leave') inside = false
      if (!typed) return 'shows'
      if (waits && how === 'leave') return 'waits'
      const { changed } = cells.ended(CELL, now)
      // Nothing is meant by it: it says what it said, or what the server says already.
      if (words === now || words === began) {
        typed = waits = false
        begin(now)
        return 'same'
      }
      if (changed) {
        begin(now)
        waits = true
        return 'told'
      }
      typed = waits = false
      cells.knows(CELL, words)
      begin(now)
      return 'write'
    },
    refused: (from) => {
      typed = true
      begin(from)
    },
    letsGo: (from) => {
      typed = waits = false
      begin(from)
    },
  }
}
