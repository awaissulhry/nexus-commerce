import { describe, expect, it } from 'vitest'
import { scopeWithout } from './facts'

/** s2-lines-tabs (the brand wall, D7): what a Customer copy says of the release scope. The whole copy: techpack.pg.vitest.test.ts. */
describe('the release scope on a Customer copy', () => {
  const others = new Set(['teal'])
  it('leaves another customer\'s colour out, and never turns a scope of such colours only into "every colourway"', () => {
    expect(scopeWithout({ colourwayIds: ['blk', 'teal'], sizes: ['50'] }, others)).toEqual({ colourwayIds: ['blk'], sizes: ['50'] })
    expect(scopeWithout({ colourwayIds: ['teal'], sizes: [] }, others).colourwayIds).toEqual(['—'])
    const whole = { colourwayIds: [], sizes: [] }
    expect(scopeWithout(whole, others)).toBe(whole)
  })
})
