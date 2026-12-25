import { describe, expect, it } from 'vitest'
import type { PendingEdit } from './inventoryEditor.logic'
import { StockSteps, type Typed } from './stockSteps'

const typed = (cells: Record<string, number>): Typed => ({ pending: new Map(Object.entries(cells).map(([k, value]): [string, PendingEdit] => [k, { value, seen: 8 }])), cases: new Map() })
const values = (t: Typed | null) => (t ? Object.fromEntries([...t.pending].map(([k, e]) => [k, e.value])) : null)

describe('Undo and Redo of the stock window', () => {
  it('🔴 "Set 3 selected" goes back in one press, and comes again with Redo', () => {
    const steps = new StockSteps(), before = typed({ S: 9 }), after = typed({ S: 0, M: 0, L: 0 })
    steps.begin(before)
    steps.end(after)
    expect(steps.size).toEqual({ undo: 1, redo: 0 })
    expect(values(steps.undo(after))).toEqual({ S: 9 })
    expect(steps.size).toEqual({ undo: 0, redo: 1 })
    expect(values(steps.redo(before))).toEqual({ S: 0, M: 0, L: 0 })
  })
  it('🔴 a paste of many cells is one step: only its first cell opens it', () => {
    const steps = new StockSteps()
    steps.begin(typed({}))
    steps.begin(typed({ S: 1 }))
    steps.begin(typed({ S: 1, M: 2 }))
    steps.end(typed({ S: 1, M: 2, L: 3 }))
    expect(steps.size.undo).toBe(1)
    expect(values(steps.undo(typed({ S: 1, M: 2, L: 3 })))).toEqual({})
  })
  it('a press that changed nothing is no step, and keeps Redo', () => {
    const steps = new StockSteps(), one = typed({ S: 1 })
    steps.begin(typed({})); steps.end(one)
    steps.undo(one)
    steps.begin(typed({})); steps.end(typed({}))
    expect(steps.size).toEqual({ undo: 0, redo: 1 })
  })
  it('a new change after Undo ends the way forward; Apply and another product forget all', () => {
    const steps = new StockSteps()
    steps.begin(typed({})); steps.end(typed({ S: 1 }))
    steps.undo(typed({ S: 1 }))
    steps.begin(typed({})); steps.end(typed({ M: 2 }))
    expect(steps.size).toEqual({ undo: 1, redo: 0 })
    steps.forget()
    expect(steps.size).toEqual({ undo: 0, redo: 0 })
    expect(steps.undo(typed({}))).toBeNull()
  })
})
