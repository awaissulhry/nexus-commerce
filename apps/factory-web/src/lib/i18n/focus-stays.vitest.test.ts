import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { focusHome } from './focus-stays'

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
    const [close, date] = [part({ name: 'Close' }), part({ tag: 'INPUT' })]
    expect(focusHome(part({ name: 'Close', there: false }), windowOf([date, close]))).toBe(close)
  })
  it('nothing says the same: what the window names, else its first part that can take it, else the window', () => {
    const gone = part({ name: 'Reading…', there: false })
    const [off, hidden, first, named] = [part({ off: true }), part({ hidden: true }), part({ name: 'Date' }), part({ name: 'Note', auto: true })]
    expect(focusHome(gone, windowOf([off, hidden, first, named]))).toBe(named)
    expect(focusHome(gone, windowOf([off, hidden, first]))).toBe(first)
    const empty = windowOf([off, hidden])
    expect(focusHome(gone, empty)).toBe(empty)
  })
  it('switched off while a press runs: the window itself, so Esc and Tab go on; a part that can hold it keeps it', () => {
    const dialog = windowOf([part({ name: 'Close' })])
    expect(focusHome(part({ name: 'Save', off: true }), dialog)).toBe(dialog)
    expect(focusHome(part({ name: 'Save' }), dialog)).toBeNull()
  })
  it('every kind of window has it', () => {
    const source = readFileSync(join(__dirname, 'ds-parts.tsx'), 'utf8')
    expect(source.match(/useFocusStays\(/g)).toHaveLength(source.match(/^ {2}useBackClosesWindow\(/gm)!.length)
  })
})
