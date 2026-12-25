import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { standOf, type Seen } from './foot'

const page = (over: Partial<Seen> = {}): Seen => ({ width: 1470, height: 900, window: null, chat: null, dockLeft: null, barsBegin: () => 900, ...over })
const phone = (over: Partial<Seen> = {}): Seen => page({ width: 390, height: 844, barsBegin: () => 844, ...over })

describe('where a message stands', () => {
  it('at the foot, over the bars that are really there', () => {
    expect(standOf(page())).toEqual({ at: 'foot', off: 0, side: 0 })
    expect(standOf(phone({ barsBegin: () => 787 }))).toEqual({ at: 'foot', off: 57, side: 0 })
    expect(standOf(phone({ barsBegin: () => 690 }))).toEqual({ at: 'foot', off: 154, side: 0 })
  })

  it('beside an open chat, however wide it was pulled, and beside the messages docked at a record', () => {
    expect(standOf(page({ chat: { left: 1070, whole: false, headEnds: 130 } }))).toEqual({ at: 'foot', off: 0, side: 400 })
    expect(standOf(page({ chat: { left: 710, whole: false, headEnds: 130 } }))).toEqual({ at: 'foot', off: 0, side: 760 })
    expect(standOf(page({ dockLeft: 890 }))).toEqual({ at: 'foot', off: 0, side: 580 })
  })

  it('looks for bars only in the room it has: the box of the chat is no bar of the page', () => {
    const asked: [number, number][] = []
    standOf(page({ chat: { left: 1070, whole: false, headEnds: 130 }, barsBegin: (left, right) => (asked.push([left, right]), 900) }))
    expect(asked).toEqual([[0, 1070]])
  })

  it('under the head of a chat that takes the page, or leaves too little of it', () => {
    expect(standOf(phone({ chat: { left: 0, whole: true, headEnds: 134 } }))).toEqual({ at: 'top', off: 134, side: 0 })
    expect(standOf(page({ width: 768, chat: { left: 8, whole: false, headEnds: 134 } }))).toEqual({ at: 'top', off: 134, side: 0 })
  })

  it('over the buttons of an open window, whatever is under it; a small window in the middle of the page is not in the way', () => {
    const chat = { left: 0, whole: true, headEnds: 134 }
    expect(standOf(phone({ window: { buttons: { top: 714, bottom: 844 } }, chat, barsBegin: () => 787 }))).toEqual({ at: 'foot', off: 130, side: 0 })
    expect(standOf(page({ window: { buttons: { top: 560, bottom: 620 } } }))).toEqual({ at: 'foot', off: 0, side: 0 })
    expect(standOf(phone({ window: { buttons: null }, chat }))).toEqual({ at: 'foot', off: 0, side: 0 })
  })

  it('never past the middle of the page', () => {
    expect(standOf(phone({ barsBegin: () => 100 })).off).toBe(422)
    expect(standOf(phone({ chat: { left: 0, whole: true, headEnds: 700 } })).off).toBe(422)
  })

  it('the stylesheet reads what was measured, and asks nothing of the page itself', () => {
    const css = readFileSync(new URL('../../shell/base.css', import.meta.url), 'utf8')
    for (const at of ['foot', 'top']) expect(css).toContain(`.nds-toasts.nds-toasts[data-stands='${at}'] {`)
    expect(css).toContain('left: calc((100% - var(--fw-msg-side, 0px)) / 2);')
    expect(css).not.toMatch(/body:has\(/)
  })
})
