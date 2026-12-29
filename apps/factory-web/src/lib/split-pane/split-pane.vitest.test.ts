import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { escCloses, LIST_SHARE, PANE_SHARE, paneWidth, SPLIT_FROM, splitLayout } from './model'
import { SplitPane } from './SplitPane'

/** B-TH-212 — SplitPane: the list and its record side by side from 1024 px (35 : 65), one at a time below; Esc closes the pane. */

describe('SplitPane', () => {
  it('both side by side on a wide screen, one at a time on a narrow one, the list alone with nothing open', () => {
    expect(splitLayout(1440, true)).toBe('split')
    expect(splitLayout(SPLIT_FROM, true)).toBe('split')
    expect(splitLayout(375, true)).toBe('pane')
    expect(splitLayout(1920, false)).toBe('list')
    expect(LIST_SHARE + PANE_SHARE).toBe(100)
  })

  it('the pane is about 65 % of the width (design kit §2: ~838 at 1440, ~1150 at 1920)', () => {
    expect(paneWidth(1374)).toBe(883)
    expect(paneWidth(1854)).toBe(1195)
    expect(paneWidth(375)).toBe(375)
  })

  it('Esc closes the pane, never while typing or in a dialog', () => {
    expect(escCloses({ tagName: 'DIV', inDialog: false })).toBe(true)
    expect(escCloses({ tagName: 'TEXTAREA', inDialog: false })).toBe(false)
    expect(escCloses({ tagName: 'BUTTON', inDialog: true })).toBe(false)
    expect(escCloses({ tagName: 'DIV', isContentEditable: true, inDialog: false })).toBe(false)
  })

  it('draws the list alone, or the list and a named pane with a way back', () => {
    const alone = renderToStaticMarkup(createElement(SplitPane, { list: 'LIST', pane: null, labels: { pane: 'Reading pane', close: 'Back' } }))
    expect(alone).toBe('<div class="fw-split"><div class="fw-split-list">LIST</div></div>')
    const open = renderToStaticMarkup(createElement(SplitPane, { list: 'LIST', pane: 'PANE', labels: { pane: 'Reading pane', close: 'Back' }, onClose: () => undefined }))
    expect(open).toContain('class="fw-split is-open"')
    expect(open).toContain('<section class="fw-split-pane" aria-label="Reading pane">')
    expect(open).toContain('Back')
    expect(open).toContain('PANE')
  })

  it('on a narrow screen the record a press opened comes to the top, and the list stands where it was left when it is closed', () => {
    const part = readFileSync(new URL('./SplitPane.tsx', import.meta.url), 'utf8')
    expect(part).toContain("pane.scrollIntoView({ block: 'start' })")
    expect(part).toContain('was.roller.scrollTop = was.top')
    // The keyboard goes with the eye, and back.
    expect(part).toContain('pane.focus({ preventScroll: true })')
    expect(part).toContain('was.from.focus({ preventScroll: true })')
    // Beside each other nothing moves, nor for a record that opened by itself.
    expect(part).toMatch(/performance\.now\(\) - was\.at > PRESS_MS \|\| getComputedStyle\(list\)\.display !== 'none'/)
  })
})
