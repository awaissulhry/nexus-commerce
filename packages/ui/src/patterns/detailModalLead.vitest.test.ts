/**
 * Outbound order window (plan §9, 2026-12-14): DetailModal `lead` (a block above the tabs) and `fixedHeight` (the window
 * never changes height between tabs), and Tabs `flag` (a tab that holds a blocker). Node has no layout: the markup of
 * the tab and the stylesheet's rules are read.
 */
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Tabs } from '../components/Tabs'

const css = () => readFileSync(new URL('../styles/components.css', import.meta.url), 'utf8')
const src = () => readFileSync(new URL('./DetailModal.tsx', import.meta.url), 'utf8')

describe('Tabs flag', () => {
  it('draws the flag after the count, inside the tab (its words are part of the tab name)', () => {
    const html = render(h(Tabs, {
      ariaLabel: 'Order sections', active: 'overview', onChange: () => {},
      tabs: [{ id: 'overview', label: 'Overview' }, { id: 'parcels', label: 'Parcels', count: 1, flag: h('span', { className: 'nds-tag warning' }, 'On hold') }],
    }))
    expect(html).toMatch(/Parcels<span class="nds-tab-count">1<\/span><span class="nds-tab-flag"><span class="nds-tag warning">On hold<\/span><\/span>/)
    expect(html).not.toMatch(/Overview<span class="nds-tab-flag">/)
  })
})

describe('DetailModal lead + fixedHeight', () => {
  it('the lead sits in the fixed subheader before the tab row', () => {
    expect(src()).toMatch(/const subheader = lead != null \? <>\{lead\}\{tabRow\}<\/> : tabRow/)
  })
  it('fixed: always min(880 px, the viewport) on desktop, the full sheet on a phone; the body keeps no floor of its own', () => {
    expect(css()).toMatch(/\.nds-modal\.detail\.is-fixed \{\s*height: min\(880px, calc\(100dvh - 40px\)\);\s*\}/)
    expect(css()).toMatch(/@media \(max-width: 760px\) \{[\s\S]*\.nds-modal\.detail\.is-fixed \{\s*height: 100%;\s*\}/)
    expect(src()).toMatch(/tallest && !fixedHeight/)
  })
})
