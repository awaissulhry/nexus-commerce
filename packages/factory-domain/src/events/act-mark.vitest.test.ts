import { describe, expect, it } from 'vitest'
import { newId } from '../core/ids'
import { actMark } from './act-mark'

describe('the mark of a request on the live line', () => {
  it('is the same for the same number, 16 signs long, and holds nothing of the number', () => {
    const id = '0190a000-0000-7000-8000-000000000001'
    expect([actMark(id), actMark(id)]).toEqual([actMark(id), expect.stringMatching(/^[0-9a-f]{16}$/)])
    expect(actMark(id)).not.toContain(id.slice(0, 8))
    expect(actMark('')).toHaveLength(16)
  })

  it('two requests of the same moment have two marks', () => {
    const marks = new Set(Array.from({ length: 20_000 }, () => actMark(newId())))
    expect(marks.size).toBe(20_000)
  })
})
