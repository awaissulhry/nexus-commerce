import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flashRows } from './flash-rows'

describe('a row somebody else changed flashes', () => {
  afterEach(() => void vi.useRealTimers())

  it('but never while a person types: any redraw ends the open editor and writes what is half typed; it waits until the cell is closed', () => {
    vi.useFakeTimers()
    const redrawRows = vi.fn()
    const rows: Record<string, unknown> = { a: { rowIndex: 0 }, b: { rowIndex: 1 } }
    const listeners = new Set<() => void>()
    const state = { typing: true, gone: false }
    const api = { isDestroyed: () => state.gone, getRowNode: (key: string) => rows[key], getEditingCells: () => (state.typing ? [{ rowIndex: 1 }] : []), redrawRows, addEventListener: (_: string, listener: () => void) => void listeners.add(listener), removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener) } as never
    const close = (again: boolean) => {
      state.typing = again
      for (const listener of [...listeners]) listener()
      vi.runAllTimers()
    }
    flashRows(api, ['a', 'not on the page'])
    expect(redrawRows).not.toHaveBeenCalled()
    // Closed, and opened again on words that were not taken: it waits on.
    close(true)
    expect([redrawRows.mock.calls.length, listeners.size]).toEqual([0, 1])
    close(false)
    expect(redrawRows.mock.calls).toEqual([[{ rowNodes: [rows.a] }]])
    expect(listeners.size).toBe(0)
    flashRows(api, ['a', 'b'])
    expect(redrawRows).toHaveBeenLastCalledWith({ rowNodes: [rows.a, rows.b] })
    state.gone = true
    flashRows(api, ['a'])
    expect(redrawRows).toHaveBeenCalledTimes(2)
  })

  it('all three sheets go through it', () => {
    for (const path of ['prices-sheet/view/PricesSheet.tsx', 'orders-sheet/view/OrdersSheet.tsx', 'returns-grid/view/ReturnsGridView.tsx']) {
      const text = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
      expect(text, path).toContain('flashRows(api, ')
      expect(text, path).not.toContain('redrawRows(')
    }
  })
})
