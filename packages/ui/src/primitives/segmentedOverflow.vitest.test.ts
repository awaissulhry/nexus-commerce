/**
 * `SegmentedControl overflow="scroll"` (glitch hunt gh-b-42, V01-P13#2): /admin/documents' five views ran past a phone's
 * edge with no sign of the last one. Opt-in: without the prop the markup is today's; with it the track sits in a frame that
 * holds two pointer-only arrows, and the stylesheet scrolls the track only while an edge is marked (a scroll box clips).
 * The marker and the reveal follow the Tabs strip's rules (`components/tabsScroll.ts`, tested there).
 */
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SegmentedControl } from './SegmentedControl'

const OPTIONS = [
  { value: 'numbers', label: 'Numbers' },
  { value: 'required', label: 'Required documents' },
]
const noop = () => {}
const css = readFileSync(new URL('../styles/primitives.css', import.meta.url), 'utf8')
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`)
  return at < 0 ? null : css.slice(at, css.indexOf('}', at))
}

describe('SegmentedControl overflow', () => {
  it('renders exactly the plain track without the prop', () => {
    const html = renderToStaticMarkup(createElement(SegmentedControl, { ariaLabel: 'Lists', size: 'sm', value: 'numbers', onChange: noop, options: OPTIONS }))
    expect(html).toMatch(/^<div class="nds-seg sm" role="radiogroup" aria-label="Lists">/)
    expect(html).not.toMatch(/nds-seg-scroller|nds-seg-more|scrollable/)
  })

  it('with overflow="scroll": the track in its frame, then two arrows that take no focus and are hidden from readers', () => {
    const html = renderToStaticMarkup(createElement(SegmentedControl, { ariaLabel: 'Lists', size: 'sm', overflow: 'scroll', value: 'numbers', onChange: noop, options: OPTIONS, className: 'x' }))
    expect(html).toMatch(/^<div class="nds-seg-scroller"><div class="nds-seg sm scrollable x" role="radiogroup" aria-label="Lists">/)
    const arrows = [...html.matchAll(/<button type="button" class="nds-seg-more (start|end)" tabindex="-1" aria-hidden="true">/g)].map((m) => m[1])
    expect(arrows).toEqual(['start', 'end'])
    expect(html.match(/role="radio"/g)).toHaveLength(2)
  })

  it('the stylesheet: no scrollbar, a scroll box only while an edge is marked, the arrows only at a marked edge', () => {
    expect(rule('.nds-seg.scrollable')).toMatch(/max-width:\s*100%/)
    expect(rule('.nds-seg.scrollable')).toMatch(/scrollbar-width:\s*none/)
    expect(rule('.nds-seg.scrollable')).not.toMatch(/overflow-x/)
    expect(rule('.nds-seg-scroller:is([data-more-start], [data-more-end]) > .nds-seg.scrollable')).toMatch(/overflow-x:\s*auto/)
    expect(rule('.nds-seg-more')).toMatch(/display:\s*none/)
    expect(css).toMatch(/\.nds-seg-scroller\[data-more-start\] > \.nds-seg-more\.start,\s*\.nds-seg-scroller\[data-more-end\] > \.nds-seg-more\.end \{\s*display: inline-flex;/)
  })
})
