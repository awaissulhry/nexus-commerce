/**
 * ds-controls PR-A (2026-12-19) — PasswordInput (the Factory design's "Password (show/hide)") and the 16 px field text
 * on a phone (iPhone Safari zooms into a field under 16 px). Node renders no layout: the markup and the rules.
 */
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Input } from './Input'
import { PasswordInput } from './PasswordInput'

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const render = (el: unknown) => renderToStaticMarkup(el as never)

describe('PasswordInput', () => {
  it('is the DS Input with a password type, its name and autocomplete kept, and a show toggle inside the border', () => {
    const html = render(h(PasswordInput, { name: 'password', autoComplete: 'current-password', id: 'pw' }))
    expect(html).toMatch(/^<span class="nds-field nds-field-password"><input [^>]*\/><span class="trail"><button /)
    const input = /<input [^>]*>/.exec(html)?.[0] ?? ''
    for (const attr of ['type="password"', 'name="password"', 'autoComplete="current-password"', 'id="pw"', 'autoCapitalize="off"', 'spellCheck="false"']) expect(input, attr).toContain(attr)
    const toggle = /<button[^>]*>/.exec(html)?.[0] ?? ''
    expect(toggle).toContain('type="button"')
    expect(toggle).toContain('aria-label="Show password"')
    expect(toggle).toContain('aria-pressed="false"')
    expect(toggle).toContain('class="nds-tbtn nds-field-reveal"')
    expect(html).not.toContain('role="tooltip"')
  })

  it('speaks the host’s words, follows the size tier and touch, and a switched-off field switches its button off', () => {
    const html = render(h(PasswordInput, { size: 'sm', touch: true, disabled: true, labels: { show: 'Mostra password' } }))
    expect(html).toMatch(/^<span class="nds-field sm touch disabled nds-field-password">/)
    expect(html).toContain('aria-label="Mostra password"')
    expect(html).toContain('class="nds-tbtn sm nds-field-reveal"')
    expect(html).toMatch(/<button type="button" disabled=""/)
    expect(html).not.toContain('Show password')
  })

  it('Input `trailing` is an action after the text, not a shaded mark; without it nothing changes', () => {
    expect(render(h(Input, { 'aria-label': 'Find', trailing: h('b', null, 'x') }))).toBe('<span class="nds-field"><input aria-label="Find"/><span class="trail"><b>x</b></span></span>')
    expect(render(h(Input, { 'aria-label': 'Find', suffix: '%' }))).toBe('<span class="nds-field"><input aria-label="Find"/><span class="ad suf">%</span></span>')
  })

  it('the action draws its own ring inside the field, and is a 44 px target on touch', () => {
    const primitives = read('../styles/primitives.css')
    expect(primitives).toMatch(/\.nds-field:has\(> \.trail :focus\) \{\s*outline: none;/)
    expect(primitives).toMatch(/\.nds-field > \.trail \.nds-tbtn:focus-visible \{\s*outline-offset: -2px;\s*\}/)
    expect(primitives).toMatch(/\.nds-field\.touch > \.trail \.nds-tbtn \{\s*width: 44px;\s*height: auto;\s*\}/)
    expect(read('../styles/patterns.css')).toMatch(/\.nds-phone-touch \.nds-field > \.trail \.nds-tbtn \{\s*width: 44px;\s*height: auto;\s*\}/)
  })
})

describe('field text on a phone', () => {
  it('is at least 16 px in a phone-touch area and on a comfortable page, under the phone breakpoint only', () => {
    const patterns = read('../styles/patterns.css')
    const block = patterns.slice(patterns.indexOf('.nds-phone-touch .nds-btn:not(.inline),'))
    const opened = patterns.lastIndexOf('@media (max-width: 760px) {', patterns.indexOf('.nds-phone-touch .nds-btn:not(.inline),'))
    expect(opened).toBeGreaterThan(-1)
    expect(block).toMatch(/:is\(\.nds-phone-touch, \[data-density='comfortable'\]\) :is\(\.nds-field > input, \.nds-select select, \.nds-textarea, \.nds-taginput-field > input, \.nds-combo-search input, \.nds-nstep > input\) \{\s*font-size: max\(16px, var\(--nds-density-font-body\)\);\s*\}/)
  })
})
