import { describe, expect, it } from 'vitest'

import { editorWish, opensEditor, scrollForEditor } from './editorRoom'

const facts = { cellLeft: 1280, windowWidth: 1440, fixedRight: 364, scrollLeft: 1000, maxScroll: 6000, wish: 572 }

describe('room for a cell editor', () => {
  it('a cell at the right edge moves left by what the editor misses', () => {
    expect(scrollForEditor(facts)).toBe(1000 + (572 - 160))
  })
  it('a cell with room does not move', () => {
    expect(scrollForEditor({ ...facts, cellLeft: 700 })).toBeNull()
  })
  it('never slides under the Product column, and never past the end of the sheet', () => {
    expect(scrollForEditor({ ...facts, windowWidth: 700, cellLeft: 400 })).toBe(1036)
    expect(scrollForEditor({ ...facts, scrollLeft: 5900 })).toBe(6000)
    expect(scrollForEditor({ ...facts, scrollLeft: 6000 })).toBeNull()
  })
  it('text and lists ask for more than a number', () => {
    expect(editorWish({ kind: 'longtext' })).toBeGreaterThan(editorWish({ kind: 'number' }))
    expect(editorWish({ kind: 'text', slotGroup: {} })).toBe(editorWish({ kind: 'longtext' }))
  })
  it('knows the keys that open an editor', () => {
    const key = (k: string, over = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...over })
    for (const k of ['Enter', 'F2', 'a', '7', '=']) expect(opensEditor(key(k))).toBe(true)
    for (const k of ['ArrowRight', 'Tab', 'Escape', ' ', 'Shift']) expect(opensEditor(key(k))).toBe(false)
    expect(opensEditor(key('c', { ctrlKey: true }))).toBe(false)
  })
})
