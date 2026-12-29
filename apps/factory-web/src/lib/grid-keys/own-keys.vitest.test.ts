import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buttonsKeepTheirKeys, pressesItself } from './own-keys'

/** A made-up control: what it is, in the words of a selector. */
const on = (...is: string[]) => ({ closest: () => ({ matches: (selector: string) => selector.split(', ').some((part) => is.includes(part)) }) })

describe('a key on a button inside a cell is the button\'s', () => {
  it('Enter presses a button and a link, Space a button only', () => {
    expect(pressesItself('Enter', on('button'))).toBe(true)
    expect(pressesItself(' ', on('button'))).toBe(true)
    expect(pressesItself('Enter', on('a[href]'))).toBe(true)
    expect(pressesItself(' ', on('a[href]'))).toBe(false)
  })

  it('a box, an arrow, a letter and the cell itself stay the grid\'s', () => {
    expect(pressesItself(' ', on('[role="checkbox"]'))).toBe(false)
    expect(pressesItself('ArrowDown', on('button'))).toBe(false)
    expect(pressesItself('x', on('button'))).toBe(false)
    expect(pressesItself('Enter', { closest: () => null })).toBe(false)
    expect(pressesItself('Enter', null)).toBe(false)
  })

  it('while a cell is typed in they are the grid\'s; every list of ours says so to its columns, unless it has a rule of its own', () => {
    const event = { key: 'Enter', target: on('button') } as unknown as KeyboardEvent
    expect(buttonsKeepTheirKeys({ event, editing: false })).toBe(true)
    expect(buttonsKeepTheirKeys({ event, editing: true })).toBe(false)
    const list = readFileSync(new URL('../grid-fit/FitGrid.tsx', import.meta.url), 'utf8')
    expect(list).toContain('defaultColDef?.suppressKeyboardEvent ? defaultColDef : { ...defaultColDef, suppressKeyboardEvent: buttonsKeepTheirKeys }')
    expect(list).toContain('defaultColDef={everyColumn}')
  })
})
