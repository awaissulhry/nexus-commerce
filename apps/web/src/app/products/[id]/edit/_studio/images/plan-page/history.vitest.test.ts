import { describe, expect, it } from 'vitest'
import { putEntry, takeEntry, type History } from './history'

const empty: History<string> = { undo: [], redo: [] }
describe('Undo and Redo of the Images page', () => {
  it('a message undoes its own edit, also after later edits; pressed twice it undoes once', () => {
    let h = putEntry(putEntry(putEntry(empty, 'edit', 'first'), 'edit', 'second'), 'edit', 'third')
    const own = takeEntry(h, 'undo', 'second')
    expect(own.entry).toBe('second')
    h = own.history
    expect(h.undo).toEqual(['third', 'first'])
    expect(takeEntry(h, 'undo', 'second').entry).toBeNull()
  })
  it('the button undoes the newest; an undone step waits in Redo; a new edit clears Redo', () => {
    let h = putEntry(putEntry(empty, 'edit', 'a'), 'edit', 'b')
    const last = takeEntry(h, 'undo')
    expect(last.entry).toBe('b')
    h = putEntry(last.history, 'undo', 'b-back')
    expect(h).toEqual({ undo: ['a'], redo: ['b-back'] })
    expect(putEntry(h, 'redo', 'b').redo).toEqual(['b-back'])
    expect(putEntry(h, 'edit', 'c')).toEqual({ undo: ['c', 'a'], redo: [] })
  })
})
