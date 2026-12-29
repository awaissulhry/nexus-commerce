import { describe, expect, it } from 'vitest'
import { stepOfWindow } from './footStays'

describe('the button of a window stays where it was pressed', () => {
  it('🔴 red words moved the button 36 px down: the window goes up by as much', () => {
    expect(stepOfWindow(600, 636, 164)).toBe(-36)
  })
  it('the words go again at the next press: the window goes back down', () => {
    expect(stepOfWindow(600, 564, 200)).toBe(36)
  })
  it('🔴 the head never leaves the screen: it goes up as far as there is room, and comes back when it went too far', () => {
    expect(stepOfWindow(760, 803, 20)).toBe(-8)
    expect(stepOfWindow(760, 752, -29)).toBe(41)
  })
  it('a sheet that fills a phone, and less than a pixel: nothing', () => {
    expect(stepOfWindow(790, 790, 0, 0)).toBe(0)
    expect(stepOfWindow(600, 600.4, 200)).toBe(0)
  })
})
