/**
 * The Edit… window's Apply on the bulk sheet: write the changes through the page's `apply` (ONE operation, one save, one
 * ⌘Z — the find-and-replace road) and wait for each cell's own answer from the sheet's save tracker (the marks the cells
 * show: saved, refused with its reason, or no answer). Then the counts of what the save sent (the page's `sent` note).
 *
 * A cell's answer counts only when it is newer than the Apply (`at` ≥ the start), so an older mark on the same cell is
 * never read as this change's answer. A cell with no answer by `timeoutMs` is `unknown`.
 */
import type { CellSaveTracker } from '@/design-system/grid/editors/roundTrip'
import type { SheetCellChange } from '@/design-system/grid/sheet/sheetUndo'
import { answerKey, type CellAnswer, type RunReport } from './catalogueBulkSource'

export const ANSWER_TIMEOUT_MS = 60_000

type Tracker = Pick<CellSaveTracker, 'get' | 'subscribe'>

export function runAndWait(
  changes: readonly SheetCellChange[],
  apply: (changes: SheetCellChange[]) => void,
  tracker: Tracker,
  sendsSince: (startedAt: number) => RunReport['sends'],
  options: { timeoutMs?: number; now?: () => number } = {},
): Promise<RunReport> {
  const now = options.now ?? Date.now
  const startedAt = now()
  const cells = new Map<string, CellAnswer>()
  return new Promise<RunReport>((resolve) => {
    let done = false
    let unsubscribe: () => void = () => undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      if (done) return
      done = true
      unsubscribe()
      if (timer) clearTimeout(timer)
      for (const c of changes) if (!cells.has(answerKey(c.rowId, c.colId))) cells.set(answerKey(c.rowId, c.colId), { state: 'unknown' })
      resolve({ cells, sends: sendsSince(startedAt) })
    }
    const read = () => {
      for (const c of changes) {
        const key = answerKey(c.rowId, c.colId)
        if (cells.has(key)) continue
        const entry = tracker.get(c.rowId, c.colId)
        if (!entry || entry.at < startedAt) continue
        if (entry.state === 'saved') cells.set(key, { state: 'saved' })
        else if (entry.state === 'refused') cells.set(key, { state: 'refused', reason: entry.reason })
        else if (entry.state === 'unknown') cells.set(key, { state: 'unknown' })
      }
      if (cells.size >= new Set(changes.map((c) => answerKey(c.rowId, c.colId))).size) finish()
    }
    unsubscribe = tracker.subscribe(read)
    timer = setTimeout(finish, options.timeoutMs ?? ANSWER_TIMEOUT_MS)
    if (changes.length === 0) { finish(); return }
    apply([...changes])
    read()
  })
}
