import { describe, expect, it } from 'vitest'
import { gridDensity } from '@/design-system/tokens/grid'
import { rowHeightWithTop } from './pinnedRow'

const at = (rowPinned: string | null) => rowHeightWithTop('two-line')({ node: { rowPinned } })

describe('a row that the page puts on top of its list', () => {
  it('has the room of the other rows, so its second line is whole and the grid does not wait for it', () => {
    expect(at('top')).toBe(gridDensity.cozy.rowTwoLine)
    expect(at('top')).toBe(at(null))
  })
  it('the line of the sums stays as low as the head', () => { expect(at('bottom')).toBe(gridDensity.cozy.header) })
  it('is the same function each time: a new one would set up the grid again', () => { expect(rowHeightWithTop('two-line')).toBe(rowHeightWithTop('two-line')) })
})
