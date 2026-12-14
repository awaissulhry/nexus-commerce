/**
 * Outbound v2 (2026-12-11) DS parts: `Button touch` and `Input touch` (44 px on a phone or a floor screen), `.inline`
 * winning over `.xs` (a word in a sentence never takes the dense tier's box), and the :focus-visible ring on a modal's
 * Close and a detail's tab panel.
 */
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Button } from './Button'
import { InfoTip } from './InfoTip'
import { Input } from './Input'
import { Select } from './Select'

const css = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const primitives = css('../styles/primitives.css')
const components = css('../styles/components.css')
const patterns = css('../styles/patterns.css')
const at = (sheet: string, selector: string) => sheet.indexOf(`\n${selector} {`)

describe('touch size', () => {
  it('Button touch adds the touch class; left out, nothing changes', () => {
    expect(render(h(Button, { touch: true, size: 'sm' }, 'Try again'))).toMatch(/class="nds-btn sm touch"/)
    expect(render(h(Button, { size: 'sm' }, 'Try again'))).toMatch(/class="nds-btn sm"/)
  })
  it('Input touch marks the field', () => {
    expect(render(h(Input, { touch: true, 'aria-label': 'Weight' }))).toMatch(/class="nds-field touch"/)
    expect(render(h(Input, { 'aria-label': 'Weight' }))).toMatch(/class="nds-field"/)
  })
  it('Select touch marks the select\'s box', () => {
    expect(render(h(Select, { touch: true, size: 'sm', 'aria-label': 'Sort' }))).toMatch(/class="nds-select sm touch"/)
    expect(render(h(Select, { size: 'sm', 'aria-label': 'Sort' }))).toMatch(/class="nds-select sm"/)
  })
  it('Select touch is at least 44 px and stands after the sm tier that pins 28 px', () => {
    expect(primitives).toMatch(/\n\.nds-select\.touch select \{\s*height: auto;\s*min-height: 44px;\s*\}/)
    expect(primitives.indexOf('\n.nds-select.sm select')).toBeGreaterThan(0)
    expect(primitives.indexOf('\n.nds-select.sm select')).toBeLessThan(at(primitives, '.nds-select.touch select'))
  })
  it('is at least 44 px whatever the tier (min-height beats sm\'s pinned height), and an icon button is 44 wide', () => {
    expect(primitives).toMatch(/\n\.nds-btn\.touch \{\s*height: auto;\s*min-height: 44px;\s*\}/)
    expect(primitives).toMatch(/\n\.nds-btn\.icon\.touch \{\s*min-width: 44px;\s*\}/)
    expect(primitives).toMatch(/\n\.nds-field\.touch \{\s*height: auto;\s*min-height: 44px;\s*\}/)
  })
})

describe('inline beats xs', () => {
  it('.nds-btn.xs stands before .nds-btn.inline, so `xs inline` keeps no padding and the sentence\'s font', () => {
    expect(at(primitives, '.nds-btn.xs')).toBeGreaterThan(0)
    expect(at(primitives, '.nds-btn.xs')).toBeLessThan(at(primitives, '.nds-btn.inline'))
    expect(at(primitives, '.nds-btn.touch')).toBeLessThan(at(primitives, '.nds-btn.inline'))
  })
})

describe('focus ring on Close and on a detail tab panel', () => {
  it('is a real 2 px outline in the primary, never the shadow-valued --nds-focus-ring', () => {
    expect(components).toMatch(/\n\.nds-modal-x:focus-visible \{\s*outline: 2px solid var\(--nds-primary\);/)
    expect(components).toMatch(/\n\.nds-detail-body\[role='tabpanel'\]:focus-visible \{\s*outline: 2px solid var\(--nds-primary\);/)
    expect(components).not.toMatch(/outline:[^;]*--nds-focus-ring/)
  })
})

describe('InfoTip: the standard 2 px ring and a 44 px phone hit area (fix batch V, R-V5)', () => {
  it('marks its icon nds-infotip; a wrapped control keeps its own focus and gets no class', () => {
    expect(render(h(InfoTip, { tip: 'Why' }))).toMatch(/^<span class="info nds-infotip" tabindex="0" aria-label="Why"/)
    expect(render(h(InfoTip, { tip: 'Why' }, h('button', null, 'x')))).toMatch(/^<span class="h10-tipwrap">/)
  })
  it('rings 2 px in the primary, in the same rule as the crumbs', () => {
    const rule = patterns.slice(patterns.indexOf('\n.nds-breadcrumbs a:focus-visible,'))
    expect(rule.slice(0, rule.indexOf('}'))).toMatch(/\.nds-infotip:focus-visible,[\s\S]*outline: 2px solid var\(--nds-primary\);/)
  })
  it('gets the centred 44 px hit box on a phone', () => {
    expect(patterns).toMatch(/\.nds-phone-touch \.nds-infotip::before \{\s*content: '';[^}]*height: 44px;/)
  })
})
