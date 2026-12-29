/**
 * "There is a new version of this page": an open page asks the server now and then which version it serves (`/floor/version`: small, public, never kept;
 * one web serves every view). Another one than the page was made with is asked a second time before anything is said: while servers change, an old
 * and a new one answer in turns. Nothing reloads by itself here; the line of the page says it (lib/i18n/WordsLine.tsx) and a person presses. The floor
 * has its own watch (floor/queue/update.ts), which takes a new version by itself when nothing can be lost.
 */
export const VERSION_AT = '/floor/version'
const EVERY_MS = 5 * 60_000
/** Back at a page that was left: asked again, but not at every glance. */
const GLANCE_MS = 60_000
const TWICE_MS = 20_000

export async function askVersion(): Promise<string | null> {
  try {
    const answer = await fetch(VERSION_AT, { cache: 'no-store', credentials: 'same-origin' })
    const body = answer.ok ? ((await answer.json()) as { version?: unknown }) : null
    return typeof body?.version === 'string' && body.version !== '' ? body.version : null
  } catch {
    return null
  }
}

export interface VersionWatch {
  /** Asks now. `sure`: a part of the old page did not load, so one answer is enough. */
  look(sure?: boolean): Promise<void>
  /** The page is looked at again. */
  glance(): void
  stop(): void
}

interface WatchOptions {
  readonly running: string
  readonly ask?: () => Promise<string | null>
  /** Nobody looks at the page: it asks nothing, and at once when somebody comes back (`glance`). */
  readonly hidden?: () => boolean
  readonly say: (isNew: boolean) => void
}

export function watchVersion({ running, ask = askVersion, hidden = () => false, say }: WatchOptions): VersionWatch {
  let other: string | null = null
  let last = Date.now()
  let busy = false
  let again: ReturnType<typeof setTimeout> | undefined
  const look = async (sure = false): Promise<void> => {
    if (busy) return
    busy = true
    last = Date.now()
    const now = await ask()
    busy = false
    if (now === null || now === 'dev') return
    if (now === running) {
      other = null
      say(false)
      return
    }
    if (sure || other === now) return say(true)
    other = now
    clearTimeout(again)
    again = setTimeout(() => void look(), TWICE_MS)
  }
  const timer = setInterval(() => (hidden() ? undefined : void look()), EVERY_MS)
  return {
    look,
    glance: () => {
      if (Date.now() - last >= GLANCE_MS) void look()
    },
    stop: () => {
      clearInterval(timer)
      clearTimeout(again)
    },
  }
}

/** A part of a page that says itself that its program did not come (lib/ahead/later-part.tsx) tells it so: nobody else hears of the miss. */
export const PART_GONE = 'fw:part-gone'
/** What a browser says when a part of the page's programs is not on the server any more. */
export const partMissing = (problem: unknown): boolean => /ChunkLoadError|Loading (CSS )?chunk|dynamically imported module|Importing a module script failed/i.test(problem instanceof Error ? `${problem.name} ${problem.message}` : String(problem))
