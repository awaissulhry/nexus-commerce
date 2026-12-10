/** Outbound v2 — the ONE key hint of a grid page (R-7): its words, the sheet `?` and the pager glyph. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { keyHintWords } from './keyHintWords'
import { GridKeyHint } from './GridKeyHint'
import { gridShortcutHints } from '../hooks/gridShortcuts'

const hints = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'j', label: 'Next row' }, { keyLabel: '1–4', label: 'Tabs' }]
const words = 'Keys: / Search · j Next row · 1–4 Tabs'

describe('key hint words', () => {
  it('"Keys: <key> <label> · …"', () => {
    expect(keyHintWords(hints)).toBe(words)
    expect(keyHintWords([])).toBe('')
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
    expect(html).toMatch(/^<span class="info" tabindex="0" aria-label="Keys: \/ Search · j Next row · 1–4 Tabs">/)
  })
  it('draws nothing without a hint', () => {
    expect(renderToStaticMarkup(h(GridKeyHint, { hints: [], placement: 'sheet' }))).toBe('')
  })
})
