import { describe, expect, it } from 'vitest'
import { stepOfWindow } from './footStays'

describe('the foot of a window stays where it was pressed', () => {
  it('🔴 red words of 36 px made the window 72 px higher: it goes up by the 36 px that its foot went down', () => {
    expect(stepOfWindow(600, 636, 164)).toBe(-36)
  })
  it('the words go again at the next press: the window goes back down', () => {
    expect(stepOfWindow(600, 564, 200)).toBe(36)
  })
  it('never over the upper edge of the screen; less than a pixel is nothing', () => {
    expect(stepOfWindow(760, 803, 20)).toBe(-8)
    expect(stepOfWindow(760, 803, 5)).toBe(-0)
    expect(stepOfWindow(600, 600.4, 200)).toBe(0)
  })
})
