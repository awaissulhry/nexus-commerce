import { describe, expect, it } from 'vitest'
import { steadyRoom } from './steadyCounts'

describe('the room of a count in a tab', () => {
  it('grows with the count and is held when the count gets shorter', () => {
    expect(steadyRoom(0, 31)).toEqual({ most: 31, hold: null })
    expect(steadyRoom(31, 38)).toEqual({ most: 38, hold: null })
    expect(steadyRoom(38, 24)).toEqual({ most: 38, hold: 38 })
  })
  it('does not hold the same count for a part of a point', () => {
    expect(steadyRoom(38.2, 38)).toEqual({ most: 38.2, hold: null })
  })
})
