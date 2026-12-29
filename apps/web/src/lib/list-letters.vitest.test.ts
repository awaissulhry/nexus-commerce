/** 18-14: the same keys in every list. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { keyOfLetter, lettersFor, withLetters } from './list-letters'

const PRODUCTS = [{ keyLabel: '↑ ↓ ← →', label: 'Move' }, { keyLabel: 'Space', label: 'Tick the row' }, { keyLabel: 'r', label: 'Refresh' }]
const ORDERS = [{ keyLabel: 'J K', label: 'move' }, { keyLabel: 'X', label: 'tick the order' }]
const SHEET = [{ keyLabel: 'Enter', label: 'Write' }, { keyLabel: 'Tab', label: 'Next cell' }]

describe('J, K and X in every list', () => {
  it('a list with arrows and Space gets the letters, and says so', () => {
    expect(lettersFor(PRODUCTS)).toEqual({ move: true, tick: true })
    expect(withLetters(PRODUCTS).map((key) => key.keyLabel)).toEqual(['J K ↑ ↓ ← →', 'X Space', 'r'])
  })
  it('a list that ticks but does not name the arrows moves too', () => {
    expect(withLetters([PRODUCTS[1]])).toEqual([{ keyLabel: 'J K ↑ ↓', label: 'move' }, { keyLabel: 'X Space', label: 'Tick the row' }])
  })
  it('a page with letters of its own keeps them: nothing runs twice', () => {
    expect(lettersFor(ORDERS)).toEqual({ move: false, tick: false })
    expect(withLetters(ORDERS)).toEqual(ORDERS)
    expect(lettersFor([PRODUCTS[0], { keyLabel: 'J / K', label: 'next, previous order in the window' }]).move).toBe(true)
  })
  it('never in a sheet, where a letter begins to type, and never for a Space that switches something', () => {
    expect(lettersFor(SHEET)).toEqual({ move: false, tick: false })
    expect(lettersFor([{ keyLabel: 'Space', label: 'Switch on or off' }])).toEqual({ move: false, tick: false })
    expect(lettersFor([])).toEqual({ move: false, tick: false })
  })
  it('each letter is the key the grid knows', () => {
    const all = { move: true, tick: true }
    expect(['j', 'k', 'x', 'q', 'J'].map((letter) => keyOfLetter(letter, all))).toEqual(['ArrowDown', 'ArrowUp', ' ', null, null])
    expect(keyOfLetter('x', { move: true, tick: false })).toBeNull()
  })
  it('the shell carries the listener on every page with chrome', () => {
    const shell = readFileSync(join(__dirname, '../components/layout/AppShell.tsx'), 'utf8')
    expect(shell.match(/<ListLetters \/>/g)).toHaveLength(2)
  })
})
