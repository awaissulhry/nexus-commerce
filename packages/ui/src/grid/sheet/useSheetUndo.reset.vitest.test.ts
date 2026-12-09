/**
 * bulk-1d — a reset is a ⌘Z step: "before" is the cell's own value, "after" the inheritance. ⌘Z puts the own value back
 * through the grid (a typed edit); ⌘⇧Z resets again through the scope's `resetCell`, showing what the cell followed when
 * the reset was undone. A reset the server did not store leaves the history.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useSheetUndo, type ResetCellBack } from './useSheetUndo'
import type { SheetInheritValue } from './sheetUndo'

type Cell = { value: unknown; layer?: string; inherited?: boolean; source?: string }

function sheet() {
  const values: Record<string, Cell> = { price: { value: 109.99, layer: 'alias', inherited: false } }
  const data = { values }
  const writes: Array<{ colId: string; value: unknown; source: string }> = []
  const node = { data, setDataValue: (colId: string, value: unknown, source: string) => { writes.push({ colId, value, source }) } }
  const api = {
    isDestroyed: () => false,
    getEditingCells: () => [],
    getRowNode: (id: string) => (id === 'r1' ? node : undefined),
    getColumn: () => ({ getColDef: () => ({}) }),
    getCellValue: ({ colKey }: { colKey: string }) => data.values[colKey]?.value,
  }
  const writer = { beginOperation: vi.fn(), endOperation: vi.fn(), set: vi.fn() }
  const resetCell = vi.fn<ResetCellBack>()
  let undo!: ReturnType<typeof useSheetUndo>
  function Host() {
    undo = useSheetUndo(writer as never, () => api as never, { resetCell })
    return null
  }
  renderToStaticMarkup(createElement(Host))
  return { undo, data, writes, resetCell }
}

const key = (shiftKey = false) => ({ key: 'z', metaKey: true, ctrlKey: false, shiftKey, altKey: false, preventDefault: () => {} }) as unknown as Event
const turn = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('useSheetUndo — a reset is one ⌘Z step', () => {
  it('⌘Z puts the own value back; ⌘⇧Z resets again and shows what the cell followed', async () => {
    const { undo, data, writes, resetCell } = sheet()
    let saved!: (outcome: 'saved') => void
    undo.operation(() => { saved = undo.operation.recordReset!({ rowId: 'r1', colId: 'price', intent: 'reset', cell: data.values.price }) })
    saved('saved')
    await turn()
    // The sheet reads the cell again: it follows the base price now.
    data.values.price = { value: 105, layer: 'master', inherited: true }

    expect(undo.onKeyDown(key())).toBe(true)
    expect(writes).toEqual([{ colId: 'price', value: 109.99, source: 'undo' }])

    expect(undo.onKeyDown(key(true))).toBe(true)
    expect(resetCell).toHaveBeenCalledTimes(1)
    const [rowId, colId, before] = resetCell.mock.calls[0]!
    expect([rowId, colId]).toEqual(['r1', 'price'])
    expect((before as SheetInheritValue).intent).toBe('reset')
    expect((before as SheetInheritValue).value).toBe(105)
    expect((before as SheetInheritValue).cell).toMatchObject({ layer: 'master', inherited: true })
  })

  it('a reset the server refused is no step: ⌘Z has nothing to put back', async () => {
    const { undo, data, writes } = sheet()
    let answer!: (outcome: 'refused') => void
    undo.operation(() => { answer = undo.operation.recordReset!({ rowId: 'r1', colId: 'price', intent: 'reset', cell: data.values.price }) })
    answer('refused')
    await turn()
    undo.onKeyDown(key())
    expect(writes).toEqual([])
    expect(undo.history.canUndo).toBe(false)
  })

  it('resets in one operation are ONE step', async () => {
    const { undo, data, writes } = sheet()
    data.values.sale = { value: 99, layer: 'alias', inherited: false }
    const answers: Array<(o: 'saved') => void> = []
    undo.operation(() => {
      answers.push(undo.operation.recordReset!({ rowId: 'r1', colId: 'price', intent: 'reset', cell: data.values.price }))
      answers.push(undo.operation.recordReset!({ rowId: 'r1', colId: 'sale', intent: 'reset', cell: data.values.sale }))
    })
    for (const a of answers) a('saved')
    await turn()
    undo.onKeyDown(key())
    expect(writes.map((w) => [w.colId, w.value])).toEqual([['price', 109.99], ['sale', 99]])
    expect(undo.history.canUndo).toBe(false)
  })
})
