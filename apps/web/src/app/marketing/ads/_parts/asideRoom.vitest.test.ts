import { describe, expect, it } from 'vitest'
import { asideRoom } from './asideRoom'

describe('the panel beside the steps', () => {
  it('ends above the save bar, and above a button that floats higher than it', () => {
    expect(asideRoom({ beside: true, top: 110, bar: 845, float: null })).toBe(723)
    expect(asideRoom({ beside: true, top: 110, bar: 845, float: 828 })).toBe(706)
    expect(asideRoom({ beside: true, top: 110, bar: 760, float: 828 })).toBe(638)
  })
  it('is never a slit, and below the steps it is as high as what it says', () => {
    expect(asideRoom({ beside: true, top: 400, bar: 445, float: null })).toBe(200)
    expect(asideRoom({ beside: false, top: 900, bar: 445, float: 428 })).toBeNull()
  })
})
