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
/** The page's own mark beside a field says that the last write did not go. */
export const notTaken = (mark: { readonly state: string } | null | undefined): boolean => mark?.state === 'failed' || mark?.state === 'refused' || mark?.state === 'unknown'

export interface HalfTyped {
  readonly text: string
  /** What the field said when the typing began. */
  readonly began: string
  /** The cursor was in it. */
  readonly inside: boolean
  /** The person was told that somebody else changed it: only Enter (or their own next key) writes it. */
  readonly waits: boolean
  /** What the person wrote last themselves: it may still be on its way back. */
  readonly wrote?: string | undefined
  /** It was refused, and nothing was typed since. */
  readonly asked?: boolean
}

export interface FieldHand {
  /** The field may show what the server says now. */
  free(): boolean
  began(): string
  inside(): boolean
  waits(): boolean
  /** It was refused, and nothing was typed since: going through the field asks nobody again, Enter does. */
  asked(): boolean
  typed(): boolean
  wrote(): string | undefined
  /** The cursor came into the field; `says`: what the server says, in the field's words. */
  enters(says: string): void
  /** A key changed the words. */
  types(says: string): void
  /** Enter, or the cursor left. `words`: what is typed, as the server would say it. */
  ends(how: 'enter' | 'leave', words: string, says: string): FieldEnd
  /** It has the cursor no more, and nobody ended it: its row was scrolled away while the person went elsewhere. */
  leaves(): void
  /** The server (or the page) did not take it: it stays typed. What the server says by now the person was not told: the press began it from what it said then. */
  refused(): void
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
  let asked = half?.asked ?? false
  const begin = (from: string) => {
    began = from
    cells.began(CELL, from)
  }
  let wrote = half?.wrote
  /** What the field showed when this typing began: typed again, nothing is meant. Not known: anything typed is meant. */
  let showed: string | undefined = began
  /** The own words that were sent last, and what the server said then. The field shows them, whatever the server still says. */
  let own: { readonly words: string; readonly was: string } | undefined
  /** The cursor never left the field since they were sent. */
  let stayed = false
  /** They are on their way: what the server still says is what they replace, so typing just that is meant: back again. */
  const onTheWay = (says: string) => own !== undefined && own.was === says && own.words !== says
  if (half) cells.began(CELL, half.began)
  if (wrote !== undefined) cells.knows(CELL, wrote)
  return {
    free: () => !inside && !typed,
    began: () => began,
    inside: () => inside,
    waits: () => waits,
    asked: () => asked,
    typed: () => typed,
    wrote: () => wrote,
    enters: (from) => {
      if (!inside && !typed) begin(from)
      inside = true
    },
    types: (from) => {
      // The own words arrived under the cursor: from here on, those are what one changes.
      if (!typed && (!inside || own?.words === from)) begin(from)
      if (!typed) showed = own && (stayed || onTheWay(from)) ? own.words : began
      typed = true
      waits = asked = false
    },
    ends: (how, words, now) => {
      if (how === 'leave') inside = stayed = false
      if (!typed) return 'shows'
      if (waits && how === 'leave') return 'waits'
      const { changed } = cells.ended(CELL, now)
      // Nothing is meant by it: it says what it said, or what the server says already.
      if ((words === now || words === showed) && !onTheWay(now)) {
        typed = waits = asked = false
        begin(now)
        return 'same'
      }
      if (changed) {
        begin(now)
        showed = now
        waits = true
        asked = false
        return 'told'
      }
      if (asked && how === 'leave') {
        begin(now)
        return 'waits'
      }
      typed = waits = asked = false
      cells.knows(CELL, words)
      wrote = words
      own = { words, was: now }
      stayed = inside
      begin(now)
      return 'write'
    },
    refused: () => {
      // It may have arrived all the same, when only the answer was lost: whatever is typed now is meant, also what the server still says (`own`).
      showed = undefined
      typed = asked = true
    },
    leaves: () => {
      inside = stayed = false
    },
    letsGo: (from) => {
      typed = waits = asked = false
      begin(from)
    },
  }
}
