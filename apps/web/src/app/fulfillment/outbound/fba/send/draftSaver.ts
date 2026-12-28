/**
 * Saves a draft of a send as the person types. One rule: a change that is not saved is never forgotten.
 *
 *   A change stays "unsaved" until the server said yes to it. A save that failed is tried again with the next change and before
 *   Amazon is asked, and `flush` answers true only when the server has everything the person sees. (Before, a failed save was
 *   dropped: the screen showed 30 units, and "Get Amazon's price" asked Amazon for the old 50.)
 *   Each draft has its own unsaved change: what one draft could not save never goes into another one.
 *   One write after the other: an older one that is slow never lands on top of a newer one.
 *
 * No React here: FbaDraftEditor.tsx draws what `tell` says.
 */
import type { FbaDraftUpdateRequest } from '@nexus/shared/fba-send'

export type SaveState = { state: 'idle' | 'saving' | 'saved' } | {
  state: 'error'; message: string; code: string | null
  /** The change waits here and `flush` writes it again; false = nothing waits (a refused From or To). */
  waits: boolean
}
export type SaveAnswer = { ok: true } | { ok: false; message: string; code: string | null }

export interface DraftSaverOptions {
  /** One write; it may throw (no network). */
  write: (planId: string, change: FbaDraftUpdateRequest) => Promise<SaveAnswer>
  tell: (planId: string, state: SaveState) => void
  /** How long after the last change the save starts by itself. */
  delayMs: number
}

export type DraftSaver = ReturnType<typeof draftSaver>

export function draftSaver({ write, tell, delayMs }: DraftSaverOptions) {
  const unsaved = new Map<string, FbaDraftUpdateRequest>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let line: Promise<unknown> = Promise.resolve()

  const inLine = <T>(work: () => Promise<T>): Promise<T> => {
    const run = line.then(work)
    line = run.catch(() => undefined)
    return run
  }
  /** No answer is a save that is not known to have worked: it is written again, and the same write twice changes nothing. */
  const put = async (planId: string, change: FbaDraftUpdateRequest): Promise<SaveAnswer> => {
    try { return await write(planId, change) } catch (e) { return { ok: false, message: e instanceof Error ? e.message : String(e), code: null } }
  }
  const stop = (planId: string) => {
    const timer = timers.get(planId)
    if (timer) clearTimeout(timer)
    timers.delete(planId)
  }

  const forget = (planId: string) => {
    stop(planId)
    unsaved.delete(planId)
  }

  /** Saves what is not saved yet, now. True = the server has everything. */
  const flush = async (planId: string): Promise<boolean> => {
    stop(planId)
    if (!unsaved.has(planId)) return true
    return inLine(async () => {
      for (let change = unsaved.get(planId); change; change = unsaved.get(planId)) {
        stop(planId)
        tell(planId, { state: 'saving' })
        const answer = await put(planId, change)
        if (!answer.ok) { tell(planId, { state: 'error', message: answer.message, code: answer.code, waits: true }); return false }
        // Typed on while this one was saved: that one goes too, before anybody hears "saved".
        if (unsaved.get(planId) === change) { unsaved.delete(planId); tell(planId, { state: 'saved' }) }
      }
      return true
    })
  }

  return {
    flush,
    /** The person typed: saved a moment after the last change. */
    change(planId: string, change: FbaDraftUpdateRequest) {
      unsaved.set(planId, change)
      stop(planId)
      timers.set(planId, setTimeout(() => { void flush(planId) }, delayMs))
    },
    /** Saved at once (a SKU added or removed). */
    save(planId: string, change: FbaDraftUpdateRequest): Promise<boolean> {
      unsaved.set(planId, change)
      return flush(planId)
    },
    /** Another From or To: only after everything typed is saved, and not kept when it is refused (the screen still shows the old one). */
    async move(planId: string, change: Pick<FbaDraftUpdateRequest, 'from' | 'market'>): Promise<boolean> {
      if (!(await flush(planId))) return false
      return inLine(async () => {
        tell(planId, { state: 'saving' })
        const answer = await put(planId, change)
        tell(planId, answer.ok ? { state: 'saved' } : { state: 'error', message: answer.message, code: answer.code, waits: false })
        return answer.ok
      })
    },
    /** Before the draft is read from the server again: what waits is tried once more, then the server's numbers count. */
    async settle(planId: string): Promise<void> {
      await flush(planId)
      forget(planId)
    },
    /** Before a delete: no save starts by itself, and none is on its way. What is unsaved stays unsaved. */
    async hold(planId: string): Promise<void> {
      stop(planId)
      await line
    },
    forget,
  }
}
