/** Outbound v2 — the ONE key hint of a grid page (R-7): its words, the sheet `?` and the pager glyph. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { keyHintShown, keyHintWords } from './keyHintWords'
import { GridKeyHint } from './GridKeyHint'
import { gridShortcutHints } from '../hooks/gridShortcuts'

const hints = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'j', label: 'Next row' }, { keyLabel: '1–4', label: 'Tabs' }]
const words = 'Keys: / Search · j Next row · 1–4 Tabs'

describe('key hint words', () => {
  it('"Keys: <key> <label> · …"', () => {
    expect(keyHintWords(hints)).toBe(words)
    expect(keyHintWords([])).toBe('')
  })
  it('leaves out a held key: no held key is listed as working', () => {
    expect(keyHintWords([...hints, { keyLabel: 'c', label: 'Create shipment', disabled: true }])).toBe(words)
    expect(keyHintWords([{ keyLabel: 'c', label: 'Create shipment', disabled: true }])).toBe('')
    expect(keyHintWords(gridShortcutHints([{ key: 'c', label: 'Create shipment', disabled: 'No carrier yet' }]))).toBe('')
  })
  it('the sheet ?: a click pins, Esc or a second click closes until the next hover or focus', () => {
    const at = (o: Partial<Parameters<typeof keyHintShown>[0]>) => keyHintShown({ hover: false, focus: false, pinned: false, dismissed: false, ...o })
    expect(at({})).toBe(false)
    expect(at({ focus: true })).toBe(true)
    expect(at({ hover: true })).toBe(true)
    expect(at({ pinned: true })).toBe(true)
    // Esc / second click: unpinned and dismissed while the button keeps focus and the pointer.
    expect(at({ focus: true, hover: true, dismissed: true })).toBe(false)
  })
  it('takes the grid shortcuts as they are', () => {
    const fromGrid = gridShortcutHints([{ key: 'Enter', label: 'Open the order' }])
    expect(keyHintWords(fromGrid)).toMatch(/^Keys: \S+ Open the order$/)
  })
})

describe('GridKeyHint — markup', () => {
  it('sheet: the round ? in the footer note slot, closed, named for a screen reader', () => {
    const html = renderToStaticMarkup(h(GridKeyHint, { hints, placement: 'sheet' }))
    expect(html).toContain('class="nds-grid-sheet-noteslot"')
    expect(html).toMatch(/<button[^>]*class="nds-btn quiet xs nds-grid-sheet-help"/)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('aria-label="Show the keyboard shortcuts"')
    expect(html).toContain('>?</button>')
  })
  it('pager: the info glyph, focusable, the words as its name', () => {
    const html = renderToStaticMarkup(h(GridKeyHint, { hints, placement: 'pager' }))
    expect(html).toMatch(/^<span><span class="info nds-infotip" tabindex="0" aria-label="Keys: \/ Search · j Next row · 1–4 Tabs">/)
  })
  it('draws nothing without a hint', () => {
    expect(renderToStaticMarkup(h(GridKeyHint, { hints: [], placement: 'sheet' }))).toBe('')
  })
})
