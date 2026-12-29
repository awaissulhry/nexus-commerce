/**
 * PageHeader `phoneCompact` (Outbound fix batch V): on a phone the header is the title and one actions row.
 */
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PageHeader } from './PageHeader'

const patterns = readFileSync(new URL('../styles/patterns.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('PageHeader phoneCompact', () => {
  it('marks the header and gives a text title its words; left out, nothing changes', () => {
    const compact = render(h(PageHeader, { title: 'Warehouse routing', eyebrow: 'Outbound', subtitle: 'Sub', phoneCompact: true }))
    expect(compact).toMatch(/^<div class="nds-pagehdr phone-compact">/)
    expect(compact).toContain('<h1 title="Warehouse routing">Warehouse routing</h1>')
    // Every part is still in the markup (a screen reader and desktop keep them); the phone rule hides them.
    expect(compact).toContain('class="eyebrow"')
    expect(compact).toContain('class="sub"')
    const plain = render(h(PageHeader, { title: 'Removals' }))
    expect(plain).toMatch(/^<div class="nds-pagehdr"><div class="nds-pagehdr-words"><h1>Removals<\/h1>/)
  })

  it('on a phone: no eyebrow or subtitle, a one-line title with an ellipsis, one sideways-scrolling actions row', () => {
    const phone = patterns.slice(patterns.indexOf('.nds-pagehdr.phone-compact {') - 40)
    const block = phone.slice(0, phone.indexOf('@media (min-width: 761px)'))
    expect(block).toContain('@media (max-width: 760px)')
    expect(block).toMatch(/\.nds-pagehdr\.phone-compact \.eyebrow,\s*\.nds-pagehdr\.phone-compact \.sub \{\s*display: none;/)
    expect(block).toMatch(/\.nds-pagehdr\.phone-compact h1 \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/)
    expect(block).toMatch(/\.nds-pagehdr\.phone-compact > \.nds-pagehdr-actions \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/)
  })
})
