/**
 * Outbound v2 — the scan box's reader (P1 §2d; lead FIX A ov2/scan). Framework-free, so Node tests drive it with fake
 * timers. `_ui/ScanBox.tsx` feeds it every change of the words and every Enter.
 *
 *   type(words)   a read 150 ms after the last change; a new change aborts the read before it (its answer is dropped)
 *   enter(words)  a scanner types the code and Enter at once, before any answer: the Enter is REMEMBERED and the read
 *                 runs at once (no debounce). On the answer for those words: exactly one match → open it; otherwise
 *                 the words filter the page. An answer already there for the same words decides at once. Words that
 *                 change after the Enter drop it.
 * Only the newest read answers (`seq`): an older one that comes back late is ignored.
 */
import type { ScanHit, ScanScope } from './scan'

export interface ScanAnswer {
  q: string
  list: ScanHit[]
  failed: boolean
}

export interface ScanReaderDeps {
  debounceMs: number
  /** The answer for the words now, or null (too short / cleared). */
  onAnswer(answer: ScanAnswer | null): void
  /** An Enter decided on one match: open it. */
  onOpen(hit: ScanHit): void
  /** An Enter decided on no single match: the words filter the page. */
  onFilter(run: () => void): void
}

export interface ScanReader {
  type(words: string): void
  enter(words: string): void
  dispose(): void
}

export function createScanReader(getScope: () => ScanScope, deps: ScanReaderDeps): ScanReader {
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined
  let pendingEnter: string | null = null
  let last: ScanAnswer | null = null

  const stop = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    controller?.abort()
    controller = undefined
    seq += 1
  }

  const decide = (answer: ScanAnswer) => {
    const only = answer.list.length === 1 ? answer.list[0] : undefined
    if (only) { deps.onOpen(only); return }
    const filter = getScope().filter(answer.q)
    if (filter) deps.onFilter(filter.run)
  }

  const read = (q: string) => {
    stop()
    const id = seq
    const ac = new AbortController()
    controller = ac
    const done = (answer: ScanAnswer) => {
      if (id !== seq) return
      controller = undefined
      last = answer
      deps.onAnswer(answer)
      if (pendingEnter === q) { pendingEnter = null; decide(answer) }
    }
    getScope().find(q, ac.signal).then(
      (list) => { if (!ac.signal.aborted) done({ q, list, failed: false }) },
      () => { if (!ac.signal.aborted) done({ q, list: [], failed: true }) },
    )
  }

  return {
    type(words) {
      const q = words.trim()
      if (pendingEnter !== null && pendingEnter !== q) pendingEnter = null
      if (last && last.q !== q) last = null
      stop()
      if (q.length < getScope().minChars) { last = null; deps.onAnswer(null); return }
      timer = setTimeout(() => { timer = undefined; read(q) }, deps.debounceMs)
    },
    enter(words) {
      const q = words.trim()
      if (last && last.q === q) { decide(last); return }
      if (q.length < getScope().minChars) {
        const filter = getScope().filter(q)
        if (filter) deps.onFilter(filter.run)
        return
      }
      pendingEnter = q
      read(q)
    },
    dispose() {
      stop()
      pendingEnter = null
    },
  }
}
