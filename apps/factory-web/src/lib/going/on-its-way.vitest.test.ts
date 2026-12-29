import { describe, expect, it } from 'vitest'
import { answered, arrived, GIVE_UP_MS, goes, HERE, PRESS_MS, SETTLE_MS, WORDS_MS, wordsFor } from './on-its-way'

const LIST = '/w/SCA/sales/orders'
const TODAY = '/w/SCA/home/today'
const pressed = goes(HERE, { at: 1_000, address: LIST, to: TODAY, pressedAt: 990 })

describe('another page is on its way', () => {
  it('begins with a request for a page after a press of the person, never by itself', () => {
    expect(pressed).toEqual({ kind: 'going', from: LIST, to: TODAY, since: 1_000, answeredAt: null })
    expect(goes(HERE, { at: 5_000, address: LIST, to: TODAY, pressedAt: null })).toBe(HERE)
    expect(goes(HERE, { at: 5_000, address: LIST, to: TODAY, pressedAt: 5_000 - PRESS_MS - 1 })).toBe(HERE)
    // The page reads itself anew after a "Save": its button says so itself.
    expect(goes(HERE, { at: 5_000, address: LIST, to: LIST, pressedAt: 4_990 })).toBe(HERE)
  })
  it('ends when the page stands here, or a moment after an answer that changed no address, or at the very end', () => {
    expect(arrived(pressed, { at: 1_500, address: LIST, stands: true, online: true })).toBe(pressed)
    expect(arrived(pressed, { at: 1_500, address: TODAY, stands: true, online: true })).toBe(HERE)
    const read = answered(pressed, TODAY, 2_000)
    expect(arrived(read, { at: 2_000 + SETTLE_MS - 1, address: LIST, stands: true, online: true })).toBe(read)
    expect(arrived(read, { at: 2_000 + SETTLE_MS, address: LIST, stands: true, online: true })).toBe(HERE)
    expect(arrived(pressed, { at: 1_000 + GIVE_UP_MS, address: LIST, stands: true, online: true })).toBe(HERE)
    expect(answered(HERE, TODAY, 1)).toBe(HERE)
  })
  it('the address alone is no page: it stays while the page is empty, for its program is still on the way', () => {
    expect(arrived(pressed, { at: 1_500, address: TODAY, stands: false, online: true })).toBe(pressed)
    expect(arrived(pressed, { at: 1_000 + GIVE_UP_MS, address: TODAY, stands: false, online: true })).toBe(HERE)
  })
  it('the answer of a page that was pressed before does not end the one that is on its way', () => {
    const other = goes(pressed, { at: 1_600, address: LIST, to: '/w/SCA/people', pressedAt: 1_590 })
    expect(other).toMatchObject({ to: '/w/SCA/people', since: 1_600 })
    expect(answered(other, TODAY, 1_900)).toBe(other)
  })
  it('has words when it takes long, and at once without a network', () => {
    expect(wordsFor(HERE, { at: 9, online: false, floor: false })).toBe('none')
    expect(wordsFor(pressed, { at: 1_010, online: true, floor: false })).toBe('none')
    expect(wordsFor(pressed, { at: 1_000 + WORDS_MS, online: true, floor: false })).toBe('opening')
    expect(wordsFor(pressed, { at: 1_010, online: false, floor: false })).toBe('offline')
    // The floor says it itself, with the number to call.
    for (const online of [true, false]) expect(wordsFor(pressed, { at: 1_000 + WORDS_MS, online, floor: true })).toBe('none')
    expect(wordsFor(answered(pressed, TODAY, 1_400), { at: 1_500, online: false, floor: false })).toBe('none')
  })
  it('without a network it stays until Next asks again and the page comes', () => {
    // Next asks again by itself, long after the press.
    const waited = arrived(pressed, { at: 1_000 + 2 * GIVE_UP_MS, address: LIST, stands: true, online: false })
    expect(waited).toEqual({ ...pressed, since: 1_000 + 2 * GIVE_UP_MS })
    // The first look when it is back: the page is not here yet, and the line goes on.
    expect(arrived(waited, { at: 1_060 + 2 * GIVE_UP_MS, address: LIST, stands: true, online: true })).toBe(waited)
    const again = goes(pressed, { at: 20_000, address: LIST, to: TODAY, pressedAt: 990 })
    expect(again).toBe(pressed)
    expect(arrived(answered(again, TODAY, 20_400), { at: 20_450, address: TODAY, stands: true, online: true })).toBe(HERE)
  })
})
