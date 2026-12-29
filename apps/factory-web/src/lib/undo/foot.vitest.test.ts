import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buttonsOf, seenOn, standOf, type Seen } from './foot'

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

  it('over the foot of a drawer that lies on a phone\'s page: the drawer is as high as the page, its foot has the buttons', () => {
    const part = (names: string, position: string, top: number, bottom: number) => ({
      style: { position, bottom: position === 'static' ? 'auto' : '0px' },
      closest: () => null,
      matches: (name: string) => names === name,
      getBoundingClientRect: () => ({ top, bottom, left: 0, right: 390, width: 390, height: bottom - top }),
    })
    const seenWith = (parts: readonly ReturnType<typeof part>[]) =>
      seenOn({
        documentElement: { clientWidth: 390 },
        defaultView: { innerHeight: 844, getComputedStyle: (one: ReturnType<typeof part>) => one.style },
        querySelector: () => null,
        querySelectorAll: () => [],
        elementsFromPoint: (_: number, y: number) => parts.filter((one) => y >= one.getBoundingClientRect().top && y < one.getBoundingClientRect().bottom),
      } as unknown as Document)
    const drawer = part('.nds-drawer-dock', 'fixed', 56, 844)
    expect(standOf(seenWith([drawer]))).toEqual({ at: 'foot', off: 0, side: 0 })
    expect(standOf(seenWith([part('.nds-drawer-f', 'static', 791, 844), drawer]))).toEqual({ at: 'foot', off: 53, side: 0 })
    expect(standOf(seenWith([part('.fw-list', 'static', 791, 844)]))).toEqual({ at: 'foot', off: 0, side: 0 })
  })

  it('looks for bars only in the room it has: the box of the chat is no bar of the page', () => {
    const asked: [number, number][] = []
    standOf(page({ chat: { left: 1070, whole: false, headEnds: 130 }, barsBegin: (left, right) => (asked.push([left, right]), 900) }))
    expect(asked).toEqual([[0, 1070]])
  })

  it('under the head of a chat that takes the page, or leaves too little of it', () => {
    expect(standOf(phone({ chat: { left: 0, whole: true, headEnds: 134 } }))).toEqual({ at: 'top', off: 134, side: 0 })
    // Pulled so wide that no message fits beside it: inside the chat, never across its edge.
    expect(standOf(page({ width: 768, chat: { left: 8, whole: false, headEnds: 134 } }))).toEqual({ at: 'top', off: 134, side: 0, start: 8 })
    expect(standOf(page({ width: 860, chat: { left: 239, whole: false, headEnds: 134 } }))).toEqual({ at: 'top', off: 134, side: 0, start: 239 })
  })

  it('over the buttons of an open window, whatever is under it; a small window in the middle of the page is not in the way', () => {
    const chat = { left: 0, whole: true, headEnds: 134 }
    expect(standOf(phone({ window: { buttons: { top: 714, bottom: 844 } }, chat, barsBegin: () => 787 }))).toEqual({ at: 'foot', off: 130, side: 0 })
    expect(standOf(page({ window: { buttons: { top: 560, bottom: 620 } } }))).toEqual({ at: 'foot', off: 0, side: 0 })
    expect(standOf(phone({ window: { buttons: null }, chat }))).toEqual({ at: 'foot', off: 0, side: 0 })
  })

  it('never on the Undo of a message that stands in the window, also where the window has no buttons at its foot', () => {
    const box = (top: number, bottom: number) => ({ getBoundingClientRect: () => ({ top, bottom, width: bottom > top ? 390 : 0, height: bottom - top }) })
    const windowWith = (parts: Record<string, ReturnType<typeof box>>) => ({
      querySelectorAll: (names: string) => names.split(', ').flatMap((name) => parts[name] ?? []),
    }) as unknown as Parameters<typeof buttonsOf>[0]
    const both = buttonsOf(windowWith({ '.nds-modal-f': box(714, 844), '.fw-undo-window': box(620, 714) }))
    expect(both).toEqual({ top: 620, bottom: 844 })
    expect(standOf(phone({ window: { buttons: both } }))).toEqual({ at: 'foot', off: 224, side: 0 })
    expect(buttonsOf(windowWith({ '.fw-undo-window': box(750, 844) }))).toEqual({ top: 750, bottom: 844 })
    expect(buttonsOf(windowWith({ '.nds-modal-f': box(714, 844), '.fw-undo-window': box(0, 0) }))).toEqual({ top: 714, bottom: 844 })
    expect(buttonsOf(windowWith({}))).toBeNull()
  })

  it('never past the middle of the page', () => {
    expect(standOf(phone({ barsBegin: () => 100 })).off).toBe(422)
    expect(standOf(phone({ chat: { left: 0, whole: true, headEnds: 700 } })).off).toBe(422)
  })

  it('the stylesheet reads what was measured, and asks nothing of the page itself', () => {
    const css = readFileSync(new URL('../../shell/base.css', import.meta.url), 'utf8')
    for (const at of ['foot', 'top']) expect(css).toContain(`.nds-toasts.nds-toasts[data-stands='${at}'] {`)
    expect(css).toContain('inset-inline-start: calc(var(--nds-space-12) + var(--fw-msg-start, 0px));')
    expect(css).toContain('inset-inline-end: calc(var(--nds-space-12) + var(--fw-msg-side, 0px));')
    expect(css).not.toMatch(/body:has\(/)
  })
})
