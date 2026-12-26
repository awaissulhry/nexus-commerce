import { describe, expect, it, vi } from 'vitest'
import { letGoOfHidden } from './letGoOfHidden'

const grid = (ticked: Array<[string, boolean]>) => ({
  getSelectedNodes: () => ticked.map(([id, displayed]) => ({ id, displayed })),
  setNodesSelected: vi.fn(),
})

describe('ticks of rows that a search hides', () => {
  it('🔴 they go, and the ones in sight stay', () => {
    const api = grid([['S', true], ['M', false], ['L', false]])
    expect(letGoOfHidden(api)).toBe(2)
    expect(api.setNodesSelected).toHaveBeenCalledExactlyOnceWith({ nodes: [{ id: 'M', displayed: false }, { id: 'L', displayed: false }], newValue: false })
  })
  it('nothing hidden is ticked: the grid is left alone, so a redraw never starts a loop', () => {
    const api = grid([['S', true]])
    expect(letGoOfHidden(api)).toBe(0)
    expect(api.setNodesSelected).not.toHaveBeenCalled()
  })
})
