import { afterEach, describe, expect, it, vi } from 'vitest'
import { rememberFocus, takeFocusBack } from './focus-again'

const body = {}
let active: unknown = body
const heard = new Map<string, () => void>()
const at = (pathname: string) => {
  vi.stubGlobal('document', { body, get activeElement() { return active } })
  vi.stubGlobal('window', { location: { pathname }, addEventListener: (what: string, hear: () => void) => heard.set(what, hear), removeEventListener: (what: string) => heard.delete(what) })
}
const fieldOf = (name: string) => {
  const input = { tagName: 'INPUT', getAttribute: () => name, focus: (how?: FocusOptions) => void (active = how?.preventScroll ? input : 'the page moved') }
  const button = { tagName: 'BUTTON', focus: (how?: FocusOptions) => void (active = how?.preventScroll ? button : 'the page moved') }
  return { input, button, field: { contains: (one: unknown) => one === input || one === button, querySelector: (css: string) => (css === 'input' ? input : button) } as unknown as Element }
}
afterEach(() => {
  active = body
  heard.clear()
  vi.unstubAllGlobals()
})

describe('a board that is drawn anew for the typed day keeps the cursor in its day', () => {
  it('the text or the calendar button has the focus again, in the field of the same name only', () => {
    at('/dispatch')
    for (const part of ['input', 'button'] as const) {
      const [before, other, after] = [fieldOf('Day'), fieldOf('To'), fieldOf('Day')]
      active = before[part]
      rememberFocus(before.field, active as Element, 0)
      active = body // gone with the field
      takeFocusBack(other.field, 900)
      expect(active).toBe(body)
      takeFocusBack(after.field, 900)
      expect(active).toBe(after[part])
      active = body // once
      takeFocusBack(fieldOf('Day').field, 950)
      expect(active).toBe(body)
    }
  })
  it('not when the person went on: a press, a key or the wheel', () => {
    at('/dispatch')
    for (const what of ['keydown', 'pointerdown', 'wheel']) {
      const [before, after] = [fieldOf('Day'), fieldOf('Day')]
      active = before.input
      rememberFocus(before.field, active as Element, 0)
      active = body
      heard.get(what)!()
      expect(heard.size).toBe(0)
      takeFocusBack(after.field, 10)
      expect(active).toBe(body)
    }
  })
  it('from the frame of its own window, where the focus waits while the field is off', () => {
    at('/tasks')
    const [day, frame] = [fieldOf('Day'), { matches: () => true, contains: (one: unknown) => one === day.field }]
    active = day.button
    rememberFocus(day.field, day.button as never, 0)
    active = frame
    takeFocusBack(day.field, 400)
    expect(active).toBe(day.button)
  })
  it('never from another place, another page, or long after', () => {
    at('/dispatch')
    const [before, after, elsewhere] = [fieldOf('Day'), fieldOf('Day'), { matches: () => false }]
    active = elsewhere
    rememberFocus(before.field, active as Element, 0) // the cursor was not in it
    active = body
    takeFocusBack(after.field, 10)
    expect(active).toBe(body)
    active = before.input
    rememberFocus(before.field, active as Element, 0)
    active = elsewhere // somebody went on
    takeFocusBack(after.field, 10)
    expect(active).toBe(elsewhere)
    active = before.input
    rememberFocus(before.field, active as Element, 0)
    active = body
    takeFocusBack(after.field, 10_001)
    expect(active).toBe(body)
    active = before.input
    rememberFocus(before.field, active as Element, 0)
    active = body
    at('/capacity')
    takeFocusBack(after.field, 10)
    expect(active).toBe(body)
  })
})
