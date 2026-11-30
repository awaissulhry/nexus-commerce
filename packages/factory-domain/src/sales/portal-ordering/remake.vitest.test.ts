import { describe, expect, it } from 'vitest'
import { remakeNumberOf } from './remake'

/** owr-s2-2 P4: "Remake of order N" in a draft's subject, English and Italian (written, run at the end run). */
describe('remakeNumberOf', () => {
  it('reads the number a subject names as a remake', () => {
    expect(remakeNumberOf('Remake of order 13')).toBe(13)
    expect(remakeNumberOf('remake of your order #7 — new season')).toBe(7)
    expect(remakeNumberOf('Team suits, remake of order no. 21')).toBe(21)
    expect(remakeNumberOf("Rifacimento dell'ordine 13")).toBe(13)
    expect(remakeNumberOf('rifacimento ordine n. 4')).toBe(4)
  })

  it('nothing else: no number, another phrase, zero, an empty subject', () => {
    expect(remakeNumberOf('Remake of order')).toBeNull()
    expect(remakeNumberOf('Order 13 for the team')).toBeNull()
    expect(remakeNumberOf('Remake of order 0')).toBeNull()
    expect(remakeNumberOf('')).toBeNull()
    expect(remakeNumberOf(null)).toBeNull()
  })
})
