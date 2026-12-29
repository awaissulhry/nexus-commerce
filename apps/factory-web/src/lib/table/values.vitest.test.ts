import { describe, expect, it } from 'vitest'
import * as real from '@nexus/ui/grid'
import * as own from './values'

describe('what stands beside the table in the design system', () => {
  it('says the same here', () => {
    expect(own.numericColumn).toEqual(real.numericColumn)
    for (const tone of ['group', 'dim', null, undefined] as const) expect(own.rowToneClass(tone)).toBe(real.rowToneClass(tone))
  })
})
