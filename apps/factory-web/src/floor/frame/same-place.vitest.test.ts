import { describe, expect, it } from 'vitest'
import { heldFor, SAME_PLACE, type Press, type Standing } from './same-place'

/** Two different acts at one place, one right after the other: the second is not pressed by the same hand's second press. */
const DONE: Press = { x: 110, y: 717, at: 1_000, name: 'Done 4 Stitching' }
const undo = (over: Partial<Standing> = {}): Standing => ({ name: 'Undo', left: 76, top: 709, right: 201, bottom: 765, acts: true, ...over })

describe('what stands where the last press was', () => {
  it('"Done", then "Undo" at the same place: held for three seconds, then free', () => {
    expect(heldFor(DONE, undo(), 1_050)).toBeGreaterThan(0)
    expect(heldFor(DONE, undo(), 2_500)).toBe(1_500)
    expect(heldFor(DONE, undo(), 3_999)).toBe(1)
    expect(heldFor(DONE, undo(), 4_000)).toBe(0)
  })

  it('outside the places where acts are done only a double tap is held (a card opened, then what stands under it)', () => {
    expect(heldFor(DONE, undo({ acts: false }), 1_000 + SAME_PLACE.bounceMs - 1)).toBe(1)
    expect(heldFor(DONE, undo({ acts: false }), 1_000 + SAME_PLACE.bounceMs)).toBe(0)
  })

  it('the same act again, and an act at another place, are never held', () => {
    expect(heldFor({ ...DONE, name: 'Next' }, undo({ name: 'Next' }), 1_050)).toBe(0)
    expect(heldFor(DONE, undo({ left: 209, right: 346 }), 1_050)).toBe(0)
    expect(heldFor(null, undo(), 1_050)).toBe(0)
  })

  it('a hand that keeps pressing does not get through when the time is over: it is free after a short quiet', () => {
    expect(heldFor(DONE, undo(), 4_100, 3_800)).toBe(600)
    expect(heldFor(DONE, undo(), 4_700, 3_800)).toBe(0)
  })
})
