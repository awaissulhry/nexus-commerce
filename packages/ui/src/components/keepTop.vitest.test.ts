import { describe, expect, it } from 'vitest'
import { heldTop, middleTop } from './keepTop'

describe('the upper edge of a window that was used', () => {
  it('begins where the window stood: in the middle, and never over the edge of the screen', () => {
    expect(middleTop(301, 900, 20)).toBe(299.5)
    expect(middleTop(880, 900, 20)).toBe(20)
  })
  it('stays when the window gets shorter or a little longer', () => {
    expect(heldTop(200, 300, 900, 20)).toBe(200)
    expect(heldTop(200, 680, 900, 20)).toBe(200)
  })
  it('goes up only as far as the foot needs, and never over the edge of the screen', () => {
    expect(heldTop(200, 738, 900, 20)).toBe(142)
    expect(heldTop(200, 1200, 900, 20)).toBe(20)
  })
  it('goes up while the keyboard of a phone takes the lower half, and comes back after it', () => {
    expect([844, 480, 844].map((screen) => heldTop(222, 400, screen, 20))).toEqual([222, 60, 222])
  })
})
