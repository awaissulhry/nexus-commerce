import { describe, expect, it } from 'vitest'
import { rowToneClass } from './NexusGrid'

/** ISR v2 (boards R01 / S13): NexusGrid `rowTone`. */
describe('rowToneClass', () => {
  it('a group header row, a muted row, a plain row', () => {
    expect(rowToneClass('group')).toBe('nds-row-group')
    expect(rowToneClass('dim')).toBe('nds-row-dim')
    expect(rowToneClass(null)).toBeUndefined()
    expect(rowToneClass(undefined)).toBeUndefined()
  })
})
