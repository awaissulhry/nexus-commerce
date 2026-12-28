/**
 * "Publish products": the ticks a person changed, until the server has them.
 *
 * The server sends the ticks it has, not the ones on the screen. So the changed ticks live with the WINDOW, not with the
 * opened row, and the Publish button waits for them:
 *   - several clicks save once, a short pause after the last one;
 *   - a row that closes saves at once (its change was thrown away before);
 *   - a save that fails is kept, with the ticks the person chose: "Try again" works, also when the row is closed.
 *
 * Pure: no React, no request of its own. `ManyPublishDialog` gives it the request and reads it with useSyncExternalStore.
 */
import { tickKey } from './many'

export type TickState = 'waits' | 'saving' | 'saved' | 'failed'
export interface TickEntry<S> { state: TickState; ids: string[]; error: string | null; answer: S | null }
export type TickView<S> = ReadonlyMap<string, TickEntry<S>>

interface Line<S> extends TickEntry<S> {
  path: string
  /** The ticks the server surely has, as a key; null after a save without a clear answer. */
  known: string | null
  timer: ReturnType<typeof setTimeout> | null
  running: boolean
}

export interface TickSaver<S> {
  /** The person changed the ticks of a row. `known`: what the server had when the row was read. */
  change(id: string, path: string, ids: string[], known: readonly string[]): void
  /** Writes what waits in this row now: the row closes, or "Try again". */
  write(id: string): void
  /** Every row that waits or failed is written now. */
  writeAll(): void
  /** The row was read again: a saved entry is not needed any more, the server's own answer shows. */
  read(id: string): void
  /** Another batch: nothing of the old one counts, also not an answer that is still on its way. */
  clear(): void
  /** A change is not on the server yet: nothing may be sent. */
  open(): boolean
  view(): TickView<S>
  subscribe(hear: () => void): () => void
}

export const TICK_PAUSE_MS = 500
/** The server answered, but with a tick the person took away. */
export const OTHER_TICKS = 'Nexus answered with other ticks than yours.'

export function createTickSaver<S extends { selectedIds: string[] }>(options: {
  post(path: string, ids: string[]): Promise<S>
  /** The ticks stand on the server: read the counts again. The button waits for this too, so its number is the new one. */
  onSaved?(): Promise<unknown> | void
  pause?: number
}): TickSaver<S> {
  const { post, onSaved, pause = TICK_PAUSE_MS } = options
  const lines = new Map<string, Line<S>>()
  const listeners = new Set<() => void>()
  let shown: TickView<S> = new Map()
  const tell = () => {
    shown = new Map([...lines].map(([id, l]): [string, TickEntry<S>] => [id, { state: l.state, ids: l.ids, error: l.error, answer: l.answer }]))
    for (const hear of listeners) hear()
  }

  const run = async (id: string, line: Line<S>) => {
    const ids = line.ids, sent = tickKey(ids)
    const current = () => lines.get(id) === line
    line.running = true; line.state = 'saving'; line.error = null; tell()
    try {
      const answer = await post(line.path, ids)
      if (answer.selectedIds.some(one => !ids.includes(one))) throw new Error(OTHER_TICKS)
      line.known = sent
      if (!current()) return
      if (tickKey(line.ids) === sent) {
        line.answer = answer
        await Promise.resolve(onSaved?.()).catch(() => {})
        if (current() && tickKey(line.ids) === sent) line.state = 'saved'
      }
    } catch (e) {
      // Without a clear answer nobody knows which ticks the server has: the next write always goes out.
      line.known = null; line.answer = null
      if (tickKey(line.ids) === sent) { line.state = 'failed'; line.error = e instanceof Error ? e.message : String(e) }
    } finally {
      line.running = false
      if (current()) {
        // Changed again while the answer was on its way: that change is written next.
        if (tickKey(line.ids) !== sent && !line.timer) write(id)
        else tell()
      }
    }
  }

  const write = (id: string) => {
    const line = lines.get(id)
    if (!line) return
    if (line.timer) { clearTimeout(line.timer); line.timer = null }
    if (line.running || line.state === 'saved') return
    // Ticked and taken away again: the server has it already.
    if (line.known !== null && tickKey(line.ids) === line.known) { line.state = 'saved'; tell(); return }
    void run(id, line)
  }

  return {
    change(id, path, ids, known) {
      const line: Line<S> = lines.get(id) ?? { path, ids, state: 'waits', error: null, answer: null, known: tickKey(known), timer: null, running: false }
      line.path = path; line.ids = ids; line.state = 'waits'; line.error = null; line.answer = null
      if (line.timer) clearTimeout(line.timer)
      line.timer = setTimeout(() => write(id), pause)
      lines.set(id, line)
      tell()
    },
    write,
    writeAll() { for (const id of [...lines.keys()]) write(id) },
    read(id) { if (lines.get(id)?.state === 'saved') { lines.delete(id); tell() } },
    clear() {
      for (const line of lines.values()) if (line.timer) clearTimeout(line.timer)
      lines.clear(); tell()
    },
    open: () => [...lines.values()].some(line => line.state !== 'saved'),
    view: () => shown,
    subscribe(hear) { listeners.add(hear); return () => { listeners.delete(hear) } },
  }
}

/**
 * What holds the Publish button while ticks are not on the server: the words beside it, and the rows "Try again" writes.
 * Null: every tick on the screen is on the server.
 */
export function ticksHeld(ticks: ReadonlyMap<string, { state: TickState; error: string | null }>, rows: readonly { id: string; name: string }[]): { words: string; again: string[] } | null {
  const failed = rows.filter(row => ticks.get(row.id)?.state === 'failed')
  if (failed.length) {
    const names = failed.slice(0, 3).map(row => row.name).join(', ') + (failed.length > 3 ? ` and ${failed.length - 3} more` : '')
    return { words: `Your ticks for ${names} are not saved, so nothing is published. ${ticks.get(failed[0].id)!.error ?? ''}`.trim(), again: failed.map(row => row.id) }
  }
  return rows.some(row => { const state = ticks.get(row.id)?.state; return state === 'waits' || state === 'saving' }) ? { words: 'Saving your ticks…', again: [] } : null
}
