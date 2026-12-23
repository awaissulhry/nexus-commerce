import { describe, expect, it } from 'vitest'
import { keepPlace } from './keep-place'
import { groundRests } from './window-ground'

describe('the dark ground of a window', () => {
  it('rests after a press on a call’s card and after a card went; then it closes the window as before', () => {
    expect([groundRests(5_000, 4_999, false), groundRests(5_000, 5_000, false)]).toEqual([true, false])
  })
  it('never closes a window in which somebody typed or picked', () => {
    expect(groundRests(0, 99_999, true)).toBe(true)
  })
})

describe('what stands in the window keeps its place when a card comes', () => {
  const still = { canScroll: 0, canScrollBack: 0, up: 0, room: 0 }
  it('a long window: its own scrolling takes the card’s height; back when the card goes', () => {
    expect(keepPlace({ ...still, by: 200, canScroll: 500 })).toEqual({ scroll: 200, up: 0, rest: 0 })
    expect(keepPlace({ ...still, by: -200, canScrollBack: 240 })).toMatchObject({ scroll: -200, up: 0, rest: 0 })
  })
  it('a short window in the middle: it grows upwards, and comes down again', () => {
    expect(keepPlace({ ...still, by: 110, room: 180 })).toEqual({ scroll: 0, up: -110, rest: 0 })
    expect(keepPlace({ ...still, by: -110, up: -110 })).toMatchObject({ up: 0, rest: 0 })
  })
  it('both, and what is left moves: a press in that moment takes nothing', () => {
    expect(keepPlace({ ...still, by: 200, canScroll: 50, room: 100 })).toEqual({ scroll: 50, up: -100, rest: 50 })
    expect(keepPlace({ ...still, by: 80, canScroll: 500, room: 60 })).toEqual({ scroll: 20, up: -60, rest: 0 })
    expect(keepPlace({ ...still, by: -150, canScrollBack: 50, up: -100 })).toMatchObject({ scroll: -50, up: 0, rest: 0 })
  })
})
