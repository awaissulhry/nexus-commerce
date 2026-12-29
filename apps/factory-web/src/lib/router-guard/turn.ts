/**
 * The router looks ahead: for every link that is on the screen it asks for a part of the page behind it (a prefetch), some thirty for the menu, the tabs
 * and the lists of a page. On a slow line they took the way before the page's own questions, and the person waited for pages they had not asked for.
 *
 * Here a look ahead waits for its turn: until nothing that the page itself asked for is on its way, for QUIET_MS, and nothing on it says that it still
 * reads. After AT_MOST_MS it goes all the same: a page that asks for ever (a board that is always anew) does not keep its links slow.
 * What a person presses is no look ahead and never waits.
 */
export const QUIET_MS = 300
export const AT_MOST_MS = 8_000
const LOOK_MS = 100

export interface Turn {
  /** The page asked for something; the answer says when it is here. */
  readonly asked: (answer: Promise<unknown>) => void
  /** Comes when it is the turn of a look ahead. */
  readonly comes: () => Promise<void>
}

export function takeTurns({ now, reads, later }: { readonly now: () => number; /** Something on the page still reads. */ readonly reads: () => boolean; readonly later: (work: () => void, wait: number) => unknown }): Turn {
  let open = 0
  let endedAt = now()
  let waiting: Promise<void> | null = null
  const end = (): void => {
    open -= 1
    endedAt = now()
  }
  const wait = (): Promise<void> =>
    new Promise((go) => {
      const since = now()
      const look = (): void => {
        if (now() - since >= AT_MOST_MS || (open === 0 && now() - endedAt >= QUIET_MS && !reads())) {
          waiting = null
          go()
        } else later(look, LOOK_MS)
      }
      look()
    })
  return {
    asked: (answer) => {
      open += 1
      answer.then(end, end)
    },
    comes: () => (waiting ??= wait()),
  }
}

let ofThePage: Turn | null = null
/** The page's one: the router's guard counts what the page asks (guard.ts), and who brings something for later waits here too (i18n/lists.tsx). */
export const pageTurns = (): Turn => (ofThePage ??= takeTurns({ now: Date.now, reads: () => typeof document !== 'undefined' && pageReads(document), later: (work, wait) => setTimeout(work, wait) }))

/** An answer is here when all of it is: on a slow line a long list comes down for a second after its head. What is no such text (live news, a file) counts
 * until it begins. */
export const wholeOf = (answer: Response): Promise<unknown> | undefined => (/\bjson\b/.test(answer.headers.get('content-type') ?? '') && answer.body ? answer.clone().arrayBuffer() : undefined)

/** What a page asks for itself: its questions and its words. */
export const isOwnQuestion = (address: string): boolean => /^\/(?:api|words)\//.test(address)
export const pageReads = (document: Pick<Document, 'querySelector'>): boolean => document.querySelector('#main-content :is([aria-busy="true"], .nds-skeleton)') !== null
