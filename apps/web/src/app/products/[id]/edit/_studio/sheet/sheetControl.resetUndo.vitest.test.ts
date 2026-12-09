/**
 * bulk-1d — the control's reset (cell menu, Delete → Reset, a bulk "Use base price") joins the undo: each plain reset is
 * recorded (`operation.recordReset`) inside ONE operation, and its save answer goes to that record. A formula cell and a
 * whole list stay out of the history (⌘Z could not put them back as they were).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useSheetControl } from './useSheetControl'

type Row = { rowId: string; values: Record<string, { value: unknown }> }

function control(withRecord = true) {
  const row: Row = { rowId: 'r1', values: { price: { value: 109.99 }, colour: { value: 'Black' }, bullet_1: { value: 'Warm' } } }
  const api = { getRowNode: (id: string) => (id === 'r1' ? { data: row } : undefined) }
  const writer = { beginOperation: vi.fn(), endOperation: vi.fn(), set: vi.fn() }
  const outcome = vi.fn()
  const recordReset = vi.fn(() => outcome)
  const operation = Object.assign(vi.fn((run: () => void) => run()), withRecord ? { recordReset } : {})
  let hook!: ReturnType<typeof useSheetControl<Row>>
  function Host() {
    hook = useSheetControl<Row>({
      getGridApi: () => api as never, writer: writer as never, operation, rowIdOf: (r) => r.rowId, skuOf: () => 'SKU-1',
      offerOf: () => null, columnFacts: () => null, hidesInherited: () => true, removeFormula: async () => ({ ok: true }), say: () => {},
    })
    return null
  }
  renderToStaticMarkup(createElement(Host))
  return { hook, row, writer, operation, recordReset, outcome }
}

describe('useSheetControl — a reset is one ⌘Z step', () => {
  it('records each plain reset in ONE operation and hands its save answer to the record', async () => {
    const { hook, row, writer, operation, recordReset, outcome } = control()
    await hook.reset([
      { rowId: 'r1', colId: 'price', intent: 'reset', formula: false },
      { rowId: 'r1', colId: 'colour', intent: 'reset', formula: false },
    ])
    expect(operation).toHaveBeenCalledTimes(1)
    expect(recordReset.mock.calls).toEqual([
      [{ rowId: 'r1', colId: 'price', intent: 'reset', cell: row.values.price }],
      [{ rowId: 'r1', colId: 'colour', intent: 'reset', cell: row.values.colour }],
    ])
    expect(writer.set).toHaveBeenCalledWith('r1', 'price', null, { row, intent: 'reset', onOutcome: outcome })
    expect(writer.beginOperation).not.toHaveBeenCalled()
  })

  it('a formula cell and a whole list are reset but not recorded', async () => {
    const { hook, row, writer, recordReset } = control()
    await hook.reset([
      { rowId: 'r1', colId: 'price', intent: 'reset', formula: true },
      { rowId: 'r1', colId: 'bullet_1', intent: 'reset-list', formula: false },
    ])
    expect(recordReset).not.toHaveBeenCalled()
    expect(writer.set).toHaveBeenCalledWith('r1', 'price', null, { row, intent: 'reset' })
    expect(writer.set).toHaveBeenCalledWith('r1', 'bullet_1', null, { row, intent: 'reset-list' })
  })

  it('without an undo that records resets, it saves as before: one writer operation', async () => {
    const { hook, writer, operation } = control(false)
    await hook.reset([{ rowId: 'r1', colId: 'price', intent: 'reset', formula: false }])
    expect(operation).not.toHaveBeenCalled()
    expect(writer.beginOperation).toHaveBeenCalledTimes(1)
    expect(writer.endOperation).toHaveBeenCalledTimes(1)
  })
})
