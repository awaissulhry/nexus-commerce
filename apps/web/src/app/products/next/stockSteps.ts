/**
 * Undo and Redo of the stock window: what is typed and not applied yet, one step back or forward.
 *
 * Not the grid's own history: it knows only cells changed in the grid, so "Set 12 selected" could not be taken back (2026-12-24),
 * and it forgets all when a search redraws the rows. A step is the typed counts as they stood before ONE press: one cell, a fill, a
 * paste of many cells, or "Set". Going back never writes: only Apply does, and each count keeps the base its person saw.
 */
import type { PendingCases, PendingEdits } from './inventoryEditor.logic'

export interface Typed { pending: PendingEdits; cases: PendingCases }

const LIMIT = 100
const same = (a: Typed, b: Typed): boolean =>
  a.pending.size === b.pending.size && a.cases.size === b.cases.size
  && [...a.pending].every(([key, edit]) => { const other = b.pending.get(key); return other?.value === edit.value && other.seen === edit.seen })
  && [...a.cases].every(([key, count]) => b.cases.get(key) === count)

export class StockSteps {
  private back: Typed[] = []
  private forward: Typed[] = []
  private open: Typed | null = null

  get size(): { undo: number; redo: number } { return { undo: this.back.length, redo: this.forward.length } }
  /** Before a change. While a press is open its other cells belong to the same step. */
  begin(now: Typed): void { this.open ??= now }
  /** After the press. Nothing changed: no step. */
  end(now: Typed): void {
    const before = this.open
    this.open = null
    if (!before || same(before, now)) return
    this.back = [...this.back, before].slice(-LIMIT)
    this.forward = []
  }
  undo(now: Typed): Typed | null {
    const to = this.back.pop() ?? null
    if (to) this.forward.push(now)
    return to
  }
  redo(now: Typed): Typed | null {
    const to = this.forward.pop() ?? null
    if (to) this.back.push(now)
    return to
  }
  /** After an Apply (it has an Undo of its own), or with another product. */
  forget(): void { this.back = []; this.forward = []; this.open = null }
}
