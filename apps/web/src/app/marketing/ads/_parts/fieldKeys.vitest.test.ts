/** A box in a cell keeps its own keys; Enter goes into it and Esc back to the cell. */
import { describe, expect, it, vi } from 'vitest'
import { boxKeys, fieldKeys } from './fieldKeys'

const cell = (box: { focus: () => void; select: () => void } | null) => { const c = { tagName: 'DIV', classList: { contains: (k: string) => k === 'ag-cell' }, querySelector: () => box, focus: vi.fn(), closest: () => c }; return c }
const press = (key: string, target: unknown) => { const preventDefault = vi.fn(); return { taken: fieldKeys({ event: { type: 'keydown', key, target, preventDefault } as never }), preventDefault } }
describe('fieldKeys', () => {
  it('every key pressed in a box is the box’s: the grid does not tick the row or leave', () => {
    const input = { tagName: 'INPUT', closest: () => cell(null) }
    expect(['a', 'Tab', 'ArrowLeft', 'Enter'].map((k) => press(k, input).taken)).toEqual([true, true, true, true])
  })
  it('Esc in the box goes back to the cell', () => { const c = cell(null); press('Escape', { tagName: 'INPUT', closest: () => c }); expect(c.focus).toHaveBeenCalledOnce() })
  it('Enter on the cell goes into its box, and picks what is in it', () => {
    const box = { focus: vi.fn(), select: vi.fn() }, r = press('Enter', cell(box))
    expect([r.taken, box.focus.mock.calls.length, box.select.mock.calls.length, r.preventDefault.mock.calls.length]).toEqual([true, 1, 1, 1])
  })
  it('a cell without a box, and any other key on a cell, stay with the grid', () => expect([press('Enter', cell(null)).taken, press('ArrowRight', cell({ focus: vi.fn(), select: vi.fn() })).taken]).toEqual([false, false]))
})
describe('the keys of every list', () => {
  const taken = (type: string, key: string) => boxKeys({ event: { type: 'keydown', key, target: { tagName: 'INPUT', type, closest: () => cell(null) }, preventDefault: vi.fn() } as never })
  it('Ctrl+A and the arrows stay in a box to type in', () => expect([taken('text', 'a'), taken('text', 'ArrowRight')]).toEqual([true, true]))
  it('a tick and a switch keep the keys of the table', () => expect([taken('checkbox', 'ArrowDown'), taken('checkbox', 'Enter')]).toEqual([false, false]))
})
