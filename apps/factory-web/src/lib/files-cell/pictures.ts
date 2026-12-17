/**
 * Session 2 PR 4 — the small pictures of a grid's files, asked in turns and each kept as long as the page stays. An address of the store
 * lives 60 seconds: a picture's bytes are read once and kept in the browser, so a row scrolled out and back still has it. The host's
 * record answers many files in one call (`/files/previews`); a file it says nothing about is one the reader may not open: its sign stays.
 */

/** One file's answer: where its small picture is now; `later`: ask again (the call's addresses were spent); `never`: it will have none. */
export interface PictureAnswer {
  readonly fileId: string
  readonly address: { readonly url: string; readonly expiresAt: string } | null
  readonly later?: boolean
  readonly never?: boolean
}

/** One call answers eight addresses at most (the server's own limit): no more is asked in one, so none waits for another turn. */
export const PICTURES_A_CALL = 8
/** Small pictures are asked for this many files at most: the rest show their sign, and open by a press. */
export const PICTURES_MAX = 60
/** Asked again after: an address that was spent, a picture that is not made yet (it is made just after the file came). */
export const AGAIN_MS = { later: 1_000, notMade: 60_000 } as const
const TURNS_MAX = 5

export interface PictureReader {
  /** The files a row shows now: each is asked once. */
  readonly want: (fileIds: readonly string[]) => void
  readonly stop: () => void
}

export function pictureReader(input: {
  readonly ask: (fileIds: readonly string[]) => Promise<readonly PictureAnswer[]>
  /** The picture's bytes, as an address of this browser. */
  readonly open: (address: NonNullable<PictureAnswer['address']>) => Promise<string>
  readonly onPicture: (fileId: string, src: string) => void
  readonly perCall?: number
  readonly wait?: (run: () => void, ms: number) => void
}): PictureReader {
  const { ask, open, onPicture, perCall = PICTURES_A_CALL } = input
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const wait =
    input.wait ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        run()
      }, ms)
      timers.add(timer)
    })
  const asked = new Set<string>()
  let stopped = false
  const turn = (fileIds: readonly string[], turns: number) => {
    if (stopped || fileIds.length === 0) return
    for (let at = 0; at < fileIds.length; at += perCall) {
      void ask(fileIds.slice(at, at + perCall))
        .then((answers) => {
          if (stopped) return
          for (const answer of answers)
            if (answer.address)
              void open(answer.address)
                .then((src) => onPicture(answer.fileId, src))
                .catch(() => undefined) // its sign stays
          if (turns >= TURNS_MAX) return
          const later = answers.filter((answer) => !answer.address && answer.later).map((answer) => answer.fileId)
          const notMade = answers.filter((answer) => !answer.address && !answer.later && !answer.never).map((answer) => answer.fileId)
          if (later.length > 0) wait(() => turn(later, turns + 1), AGAIN_MS.later)
          if (notMade.length > 0) wait(() => turn(notMade, turns + 1), AGAIN_MS.notMade)
        })
        .catch(() => undefined) // their signs stay
    }
  }
  return {
    want: (fileIds) => {
      const now = [...new Set(fileIds)].filter((id) => !asked.has(id)).slice(0, Math.max(0, PICTURES_MAX - asked.size))
      for (const id of now) asked.add(id)
      turn(now, 1)
    },
    stop: () => {
      stopped = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
  }
}
