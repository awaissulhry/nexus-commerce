/**
 * ds-controls PR-D (2026-12-19; the Owner: "make sure it is all fixed") — the five options the Factory composed by hand
 * (.claude/DS-GAPS.md, PR-C's OPEN lines): RadioCard `leading` + `markAt="end"`, FilterChip `checked`, ToolbarButton
 * `size="lg"`, Toggle `size="floor"`, IconPicker `icons`. Each is opt-in: without it a part draws what it drew before.
 * Node renders no layout: the markup and the stylesheet's rules.
 */
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FilterChip } from './FilterChip'
import { IconPicker, iconPickerStep } from './IconPicker'
import { RadioCard } from './RadioCard'
import { Toggle } from './Toggle'
import { ToolbarButton } from './ToolbarButton'

const css = readFileSync(new URL('../styles/primitives.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const render = (el: unknown) => renderToStaticMarkup(el as never)
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The declarations of the rule whose selector list is exactly `selector`. */
const rule = (selector: string) => {
  const m = new RegExp(`(?:^|\\})\\s*${esc(selector)}\\s*\\{([^}]*)\\}`).exec(css)
  if (!m) throw new Error(`no rule ${selector}`)
  return m[1]
}

describe('RadioCard — the choice card (`leading`, `markAt="end"`)', () => {
  it('without them: the radio first, no new class (as before)', () => {
    expect(render(h(RadioCard, { name: 'k', value: 'a', title: 'A' }))).toBe('<label class="nds-radiocard"><input type="radio" name="k" value="a"/><span class="rc-body"><span class="rc-title">A</span></span></label>')
  })

  it('the markup is the design\'s order: the tile, the words, the figure, the radio last', () => {
    const html = render(h(RadioCard, { name: 'k', value: 'a', title: 'A', description: 'd', selected: true, checked: true, onChange: () => undefined, markAt: 'end', leading: h('i', null, 'T'), aside: '€5', className: 'x' }))
    expect(html).toBe('<label class="nds-radiocard on mark-end lead x"><span class="rc-lead"><i>T</i></span><span class="rc-body"><span class="rc-title">A</span><span class="rc-desc">d</span></span><span class="rc-aside">€5</span><input type="radio" name="k" checked="" value="a"/></label>')
  })

  it('a tile alone keeps the radio first; the radio at the end alone needs no tile', () => {
    expect(render(h(RadioCard, { name: 'k', title: 'A', leading: 'T' }))).toBe('<label class="nds-radiocard lead"><input type="radio" name="k"/><span class="rc-lead">T</span><span class="rc-body"><span class="rc-title">A</span></span></label>')
    expect(render(h(RadioCard, { name: 'k', title: 'A', markAt: 'end' }))).toBe('<label class="nds-radiocard mark-end"><span class="rc-body"><span class="rc-title">A</span></span><input type="radio" name="k"/></label>')
  })

  it('the tile and the end radio sit on the card\'s middle, the words take the room; nothing moves by `order`', () => {
    expect(rule('.nds-radiocard > .rc-lead')).toMatch(/flex: none;\s*align-self: center;/)
    expect(rule('.nds-radiocard:is(.lead, .mark-end) .rc-body')).toMatch(/flex: 1;\s*min-width: 0;/)
    expect(rule('.nds-radiocard.mark-end > input')).toMatch(/^\s*align-self: center;\s*margin-block: 0;\s*$/)
    expect(css).not.toMatch(/\.nds-radiocard[^{]*\{[^}]*\border:/)
  })
})

describe('FilterChip — a tick drawn as a chip (`checked`)', () => {
  it('without it: the toggle button with aria-pressed (as before)', () => {
    expect(render(h(FilterChip, { pressed: true, children: 'x' }))).toBe('<button type="button" class="nds-fchip" aria-pressed="true"><span class="t">x</span></button>')
  })

  it('with it: the checkbox role and aria-checked, never aria-pressed (even when `pressed` is passed); still a button', () => {
    expect(render(h(FilterChip, { checked: false, 'aria-describedby': 'h', children: 'Ask' }))).toBe('<button type="button" class="nds-fchip" role="checkbox" aria-checked="false" aria-describedby="h"><span class="t">Ask</span></button>')
    const on = render(h(FilterChip, { checked: true, pressed: false, children: 'Ask' }))
    expect(on).toContain('role="checkbox" aria-checked="true"')
    expect(on).not.toContain('aria-pressed')
  })

  it('the engaged look is keyed on either state, the mouse over an engaged chip changes nothing', () => {
    expect(rule(".nds-fchip:is([aria-pressed='true'], [aria-checked='true'])")).toMatch(/background: var\(--nds-fchip-on-bg\);\s*border-color: var\(--nds-fchip-on-border\);\s*color: var\(--nds-fchip-on-fg\);/)
    expect(rule(".nds-fchip:is([aria-pressed='true'], [aria-checked='true']) .c")).toContain('color: var(--nds-fchip-on-fg);')
    // one `:not()` list keeps the rule at (0,4,0), as before, so a page's own (0,4,0) hover rule after it still wins
    expect(css).toContain(".nds-fchip:hover:not(:disabled):not([aria-pressed='true'], [aria-checked='true']) {")
  })
})

describe('ToolbarButton — 36 px (`size="lg"`)', () => {
  it('the class only with the size; md and sm as before', () => {
    expect(render(h(ToolbarButton, { icon: 'i', label: 'Bell', tooltip: false }))).toBe('<button type="button" aria-label="Bell" class="nds-tbtn">i</button>')
    expect(render(h(ToolbarButton, { icon: 'i', label: 'Bell', tooltip: false, size: 'lg', className: 'x' }))).toBe('<button type="button" aria-label="Bell" class="nds-tbtn lg x">i</button>')
  })

  it('is 36 × 36 with the 8 px corner, after the boxed rule (so a boxed one keeps the corner too)', () => {
    expect(rule('.nds-tbtn.lg')).toMatch(/^\s*width: 36px;\s*height: 36px;\s*border-radius: var\(--nds-radius-lg\);\s*$/)
    expect(css.indexOf('.nds-tbtn.lg {')).toBeGreaterThan(css.indexOf('.nds-tbtn.boxed {'))
  })
})

describe('Toggle — the floor size (`size="floor"`)', () => {
  it('a switch with the floor class; the other sizes as before', () => {
    expect(render(h(Toggle, { checked: true }))).toBe('<button type="button" role="switch" aria-checked="true" class="nds-toggle on"></button>')
    expect(render(h(Toggle, { checked: false, size: 'floor', 'aria-labelledby': 'w' }))).toBe('<button type="button" role="switch" aria-checked="false" class="nds-toggle floor" aria-labelledby="w"></button>')
  })

  it('a 56 × 32 track, a 26 px knob 3 px in that travels to the end, a 48 px target, the density\'s ring', () => {
    expect(rule('.nds-toggle.floor')).toMatch(/width: 56px; height: 32px;/)
    expect(rule('.nds-toggle.floor::after')).toMatch(/top: 3px; left: 3px; width: 26px; height: 26px;/)
    // 56 − 26 − 2 × 3 = 24
    expect(rule('.nds-toggle.floor.on::after')).toMatch(/transform: translateX\(24px\);/)
    const hit = rule('.nds-toggle.floor::before')
    expect(hit).toMatch(/width: max\(100%, var\(--nds-space-48\)\);/)
    expect(hit).toMatch(/height: var\(--nds-space-48\);/)
    expect(rule('.nds-toggle.floor:focus-visible')).toMatch(/outline-width: var\(--nds-density-focus-w\);\s*outline-offset: var\(--nds-density-focus-offset\);/)
  })
})

describe('IconPicker — an app\'s own icon set (`icons`)', () => {
  const icons = [
    { id: 'power', icon: h('svg', { 'data-i': 'power' }), label: 'No power' },
    { id: 'droplet', icon: h('svg', { 'data-i': 'droplet' }), label: 'Oil leak' },
  ]
  const radios = (html: string) => html.match(/<button[^>]*>/g) ?? []

  it('without it: the tag glyphs, every option a Tab stop (as before)', () => {
    const html = render(h(IconPicker, { value: 'star', onChange: () => undefined }))
    expect(radios(html)).toHaveLength(25)
    expect(html).not.toContain('tabindex')
    expect(html).toContain('aria-label="Star"')
  })

  it('"No icon" and the app\'s icons in order, each named by its words (name and tooltip), the picked one checked', () => {
    const html = render(h(IconPicker, { value: 'droplet', onChange: () => undefined, ariaLabel: 'Symptom icon', labels: { none: 'Nessuna icona' }, icons, noneIcon: h('svg', { 'data-i': 'none' }) }))
    expect(html).toMatch(/^<div role="radiogroup" aria-label="Symptom icon" class="nds-iconpick">/)
    const all = radios(html)
    expect(all.map((b) => /aria-label="([^"]+)"/.exec(b)?.[1])).toEqual(['Nessuna icona', 'No power', 'Oil leak'])
    expect(all.map((b) => /title="([^"]+)"/.exec(b)?.[1])).toEqual(['Nessuna icona', 'No power', 'Oil leak'])
    expect(all.map((b) => /aria-checked="(\w+)"/.exec(b)?.[1])).toEqual(['false', 'false', 'true'])
    expect(all.filter((b) => b.includes('class="nds-iconpick-opt on"'))).toHaveLength(1)
    expect(html).toContain('<span aria-hidden="true" class="nds-iconpick-own"><svg data-i="none"></svg></span>')
    expect(html).not.toContain('nds-tag-glyph') // no tag glyph when the app draws "No icon"
  })

  it('ONE Tab stop: the picked option, else the first; an id the set does not know checks nothing', () => {
    const stops = (value: string | null) => radios(render(h(IconPicker, { value, onChange: () => undefined, icons }))).map((b) => /tabindex="(-?\d)"/.exec(b)?.[1])
    expect(stops('droplet')).toEqual(['-1', '-1', '0'])
    expect(stops(null)).toEqual(['0', '-1', '-1'])
    const unknown = render(h(IconPicker, { value: 'gone', onChange: () => undefined, icons }))
    expect(radios(unknown).map((b) => /tabindex="(-?\d)"/.exec(b)?.[1])).toEqual(['0', '-1', '-1'])
    expect(unknown).not.toContain('aria-checked="true"')
  })

  it('the arrows move and pick (wrapping), Home / End go to the ends, other keys do nothing', () => {
    expect(iconPickerStep('ArrowRight', 0, 3)).toBe(1)
    expect(iconPickerStep('ArrowDown', 2, 3)).toBe(0)
    expect(iconPickerStep('ArrowLeft', 0, 3)).toBe(2)
    expect(iconPickerStep('ArrowUp', 1, 3)).toBe(0)
    expect(iconPickerStep('Home', 2, 3)).toBe(0)
    expect(iconPickerStep('End', 0, 3)).toBe(2)
    expect(iconPickerStep('Enter', 1, 3)).toBeNull()
    expect(iconPickerStep('Tab', 1, 3)).toBeNull()
  })

  it('a `color` tints the app\'s icons as it tints the tag glyphs; switched off, every option is', () => {
    const html = render(h(IconPicker, { value: null, onChange: () => undefined, icons, color: 'var(--nds-danger)', disabled: true }))
    expect(html.match(/style="color:var\(--nds-danger\)"/g)).toHaveLength(3)
    expect(radios(html).every((b) => b.includes('disabled=""'))).toBe(true)
    expect(rule('.nds-iconpick-own')).toContain('color: var(--nds-text-2);')
    expect(rule('.nds-iconpick-opt.on .nds-iconpick-own')).toContain('color: var(--nds-text);')
  })
})
