import { describe, expect, it } from 'vitest'
import { measuresWait } from './order-gate'

describe('what the measures of a waiting order wait for', () => {
  it('our review while one unit is still to look at; the customer once we asked for more of every one that is open', () => {
    expect(measuresWait([])).toBeNull()
    expect(measuresWait(['CONFIRMED', 'CONFIRMED'])).toBeNull()
    expect(measuresWait(['WAITING'])).toBe('MEASUREMENTS')
    expect(measuresWait(['NEED_MORE', 'WAITING'])).toBe('MEASUREMENTS')
    expect(measuresWait(['NEED_MORE', 'CONFIRMED'])).toBe('MORE_MEASURES')
    // A profile this read cannot find is never "the customer's turn".
    expect(measuresWait(['NEED_MORE', null])).toBe('MEASUREMENTS')
  })
})
