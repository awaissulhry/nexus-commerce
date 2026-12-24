import { describe, expect, it } from 'vitest'
import { fittedWidth } from './fitColumn'

describe('the column that takes what is left', () => {
  const at = { others: 1000, min: 280, mine: false }
  it('fills a wider screen and gives way on a narrower one, down to its least width', () => {
    expect(fittedWidth({ ...at, room: 1840, now: 320 })).toBe(840)
    expect(fittedWidth({ ...at, room: 1358, now: 840 })).toBe(358)
    expect(fittedWidth({ ...at, room: 1100, now: 358 })).toBe(280)
  })
  it('a width the person dragged grows into empty room, and is never taken back', () => {
    expect(fittedWidth({ ...at, room: 1840, now: 320, mine: true })).toBe(840)
    expect(fittedWidth({ ...at, room: 1358, now: 600, mine: true })).toBeNull()
  })
  it('nothing moves when it fits already, or before the grid is measured', () => {
    expect(fittedWidth({ ...at, room: 1358.4, now: 358 })).toBeNull()
    expect(fittedWidth({ ...at, room: 0, now: 358 })).toBeNull()
  })
})
