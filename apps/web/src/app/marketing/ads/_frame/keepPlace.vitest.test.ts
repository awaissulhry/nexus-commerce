import { describe, expect, it } from 'vitest'
import { roomUnder, wasPulled } from './keepPlace'

describe('a page that gets shorter stays where it is', () => {
  it('needs as much room under it as is missing, and none when it is long enough', () => {
    expect([roomUnder(524, 844, 1297), roomUnder(453, 844, 1297), roomUnder(100, 844, 1200)]).toEqual([71, 0, 0])
  })
  it('needs none at the top, also when the page is shorter than the window', () => {
    expect(roomUnder(0, 844, 697)).toBe(0)
  })
  it('never shows a person a page of nothing', () => {
    expect([roomUnder(800, 844, 1200), roomUnder(5000, 844, 1200)]).toEqual([444, 0])
  })
  it('knows the pull of the browser from a person who scrolls', () => {
    const before = { at: 524, height: 1737 }
    expect(wasPulled({ at: 453, height: 1297 }, before, 844)).toBe(true)
    expect(wasPulled({ at: 453, height: 1737 }, before, 844)).toBe(false)
    expect(wasPulled({ at: 200, height: 1297 }, before, 844)).toBe(false)
    expect(wasPulled({ at: 524, height: 1500 }, before, 844)).toBe(false)
  })
})
