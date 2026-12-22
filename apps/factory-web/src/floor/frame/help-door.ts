/**
 * Where the red Help opens. Every page has it in its head; a page that knows more (a basket: which one; the page Help itself: back to its
 * pictures) stands here while it is open and answers the press itself. Nobody stands here: the page Help opens. One page at a time.
 */
let here: (() => void) | null = null

export const helpDoor = {
  /** This page answers Help from now on; the returned call ends it (a page that came after it keeps its own). */
  stand(open: () => void): () => void {
    here = open
    return () => {
      if (here === open) here = null
    }
  },
  /** Help was pressed: true when the open page answered it. */
  open(): boolean {
    if (here === null) return false
    here()
    return true
  },
}
