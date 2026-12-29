import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { focusHome, heldNow } from './focus-stays'

interface Look { name?: string; tag?: string; there?: boolean; off?: boolean; auto?: boolean; hidden?: boolean }
const part = ({ name = '', tag = 'BUTTON', there = true, off = false, auto = false, hidden = false }: Look) =>
  ({
    tagName: tag, isConnected: there, tabIndex: 0, textContent: name,
    getAttribute: () => null,
    matches: (asked: string) => (asked === ':disabled' ? off : asked.includes('autofocus') ? auto : false),
    closest: () => null,
    getClientRects: () => (hidden ? [] : [1]),
  }) as unknown as HTMLElement
const windowOf = (parts: HTMLElement[]) => ({ querySelectorAll: () => parts }) as unknown as HTMLElement

describe('the focus stays in an open window', () => {
  it('the X was held while the window read, and is drawn anew: the new X has the focus', () => {
    const [old, date, close] = [part({ name: 'Close', there: false }), part({ tag: 'INPUT' }), part({ name: 'Close' })]
    expect(focusHome({ last: old, dialog: windowOf([date, close]), only: true, there: new Set() })).toBe(close)
  })
  it('forty lines with "Remove", one taken out: never another line; the window itself', () => {
    const lines = [part({ name: 'Remove' }), part({ name: 'Remove' })]
    const held = heldNow(lines[1]!, windowOf([part({ name: 'Close' }), ...lines]))
    expect(held.only).toBe(false)
    // Of two lines one is left: it is the only one now, but it was not when the other took the focus.
    const left = windowOf([part({ name: 'Close' }), lines[0]!])
    expect(focusHome({ last: part({ name: 'Remove', there: false }), dialog: left, only: held.only, there: new Set() })).toBe(left)
    // It was the only one, and two say so now.
    const two = windowOf(lines)
    expect(focusHome({ last: part({ name: 'Remove', there: false }), dialog: two, only: true, there: new Set() })).toBe(two)
  })
  it('a field that is gone while somebody types, or a line with a name of its own: the window, never its first part', () => {
    const dialog = windowOf([part({ name: 'Close' }), part({ name: 'Note', auto: true }), part({ tag: 'INPUT' })])
    expect(focusHome({ last: part({ tag: 'INPUT', there: false }), dialog, only: false, there: new Set() })).toBe(dialog)
    expect(focusHome({ last: part({ name: 'Remove line 5', there: false }), dialog, only: true, there: new Set() })).toBe(dialog)
  })
  it('lines named by their number: line 6 is "Remove line 5" once line 5 is out, and is not pressed', () => {
    const lines = [part({ name: 'Remove line 5' }), part({ name: 'Remove line 6' })]
    const held = heldNow(lines[0]!, windowOf(lines))
    const renamed = Object.assign(lines[1]!, { textContent: 'Remove line 5' })
    const dialog = windowOf([renamed])
    expect(held.only).toBe(true)
    expect(focusHome({ ...held, last: part({ name: 'Remove line 5', there: false }), dialog })).toBe(dialog)
  })
  it('the same part, but switched off or out of sight: the window', () => {
    const gone = part({ name: 'Save', there: false })
    for (const now of [part({ name: 'Save', off: true }), part({ name: 'Save', hidden: true })]) {
      const dialog = windowOf([now])
      expect(focusHome({ last: gone, dialog, only: true, there: new Set() })).toBe(dialog)
    }
  })
  it('switched off while a press runs: the window itself, so Esc and Tab go on; a part that can hold it keeps it', () => {
    const dialog = windowOf([part({ name: 'Close' })])
    expect(focusHome({ last: part({ name: 'Save', off: true }), dialog, only: true, there: new Set() })).toBe(dialog)
    expect(focusHome({ last: part({ name: 'Save' }), dialog, only: true, there: new Set() })).toBeNull()
  })
  it('every kind of window has it', () => {
    const source = readFileSync(join(__dirname, 'ds-parts.tsx'), 'utf8')
    expect(source.match(/useFocusStays\(/g)).toHaveLength(source.match(/^ {2}useBackClosesWindow\(/gm)!.length)
  })
})
