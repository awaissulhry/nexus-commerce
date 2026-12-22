/**
 * Where the red Help opens. Every page has it in its head; a page that knows more (a basket: which one; the page Help itself: back to its
 * pictures) stands here while it is open and answers the press itself. Nobody stands here: the page Help opens. One page at a time.
 */
let here: { readonly open: () => void; readonly above: boolean } | null = null

export const helpDoor = {
  /**
   * This page answers Help from now on; the returned call ends it (a page that came after it keeps its own). `above`: it opens a window of its
   * own, which stands above any window that is open already.
   */
  stand(open: () => void, options: { readonly above?: boolean } = {}): () => void {
    const mine = { open, above: options.above === true }
    here = mine
    return () => {
      if (here === mine) here = null
    }
  },
  /** Help pressed in the head of a window: that window stays under it, or is closed first. */
  fromWindow(close: () => void): boolean {
    if (here?.above !== true) close()
    return helpDoor.open()
  },
  /** Help was pressed: true when the open page answered it. */
  open(): boolean {
    if (here === null) return false
    here.open()
    return true
  },
}
