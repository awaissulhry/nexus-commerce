/**
 * "Correct" opens one window from two places: the Undo bar after a Done (that report), and "Done today" on the home (the list). The floor
 * app mounts the window once (CorrectHost) and stands here.
 */
export type CorrectWhat = { readonly scanId: string | null }

let host: ((what: CorrectWhat) => void) | null = null

export const correctDoor = {
  stand(open: (what: CorrectWhat) => void): () => void {
    host = open
    return () => {
      if (host === open) host = null
    }
  },
  open(what: CorrectWhat): void {
    host?.(what)
  },
}
