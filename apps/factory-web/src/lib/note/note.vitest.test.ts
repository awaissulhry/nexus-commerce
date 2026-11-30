import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Landmark, Lock, Tag } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { Note } from './Note'

/**
 * owr-b-13 13.2 (look S4 K1) — the design's NOTE (prototype css/base.css:196-206, css/v2.css:613, :762, :1348; markup js/sheet.js:235 /
 * :266): a tinted panel, the icon, ONE paragraph (the bold first sentence, the rest), the door a ghost button inline after the words.
 * Static markup: the part needs no DS Modal, no provider, no state.
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')
const draw = (props: Parameters<typeof Note>[0]): string => renderToStaticMarkup(createElement(Note, props))

describe('owr-b-13 13.2 — the note', () => {
  it('ONE paragraph: the icon (decoration), the bold first sentence, a space, the rest, a space, the door as a ghost LINK', () => {
    const html = draw({
      icon: createElement(Lock),
      lead: 'Only people who may see prices open this page.',
      children: 'A price fills itself from the prices agreed for the year.',
      door: { label: 'Agreed prices 2027', href: '/w/demo/finance/agreed-prices', icon: createElement(Tag) },
    })
    expect(html).toMatch(/^<div class="fw-note is-info has-door" role="note"><span class="fw-note-ic" aria-hidden="true"><svg[^>]*>[\s\S]*?<\/svg><\/span><div class="fw-note-body">/)
    expect(html).toContain('<span class="fw-note-lead">Only people who may see prices open this page.</span> A price fills itself from the prices agreed for the year. <a')
    const link = html.match(/<a [^>]*>/)?.[0] ?? ''
    expect(link).toContain('class="nds-btn ghost fw-note-door"')
    expect(link).toContain('href="/w/demo/finance/agreed-prices"')
    expect(html).toMatch(/<span class="fw-note-door-ic" aria-hidden="true"><svg[^>]*>[\s\S]*?<\/svg><\/span><span>Agreed prices 2027<\/span><\/a><\/div><\/div>$/)
    // one body: no second line, no bar, no Banner
    expect(html).not.toContain('nds-banner')
    expect(html.match(/<div/g)).toHaveLength(2)
  })

  it('a door that acts is a ghost BUTTON', () => {
    const html = draw({ icon: createElement(Tag), children: 'Your order takes the price of its quantity by itself.', door: { label: 'Prices', onClick: () => {}, icon: createElement(Landmark) } })
    expect(html).toContain('<button type="button" class="nds-btn ghost fw-note-door">')
    expect(html).toContain('<span>Prices</span></button>')
  })

  it('no door: no button, the icon keeps the top (no has-door); no lead: the words only', () => {
    const html = draw({ tone: 'warn', icon: createElement(Lock), children: 'You read this basket.' })
    expect(html).toContain('class="fw-note is-warn" role="note"')
    expect(html).toContain('<div class="fw-note-body">You read this basket.</div>')
    expect(html).not.toContain('nds-btn')
  })

  it('the design’s four tones', () => {
    for (const tone of ['info', 'warn', 'stop', 'ok'] as const) expect(draw({ tone, icon: createElement(Lock), children: 'x' })).toContain(`class="fw-note is-${tone}"`)
  })

  it('the design’s values, DS tokens only, no raw colour', () => {
    const css = uncommented(source('./note.css'))
    expect(css).toMatch(/\.fw-note \{[^}]*display: flex;[^}]*gap: var\(--nds-space-10\);[^}]*align-items: flex-start;[^}]*padding: var\(--nds-space-10\) var\(--nds-space-12\);[^}]*border: 1px solid;[^}]*border-radius: var\(--nds-radius-xl\);[^}]*font-size: var\(--nds-font-size-base\);[^}]*line-height: 1\.4;/)
    expect(css).toMatch(/\[data-density='comfortable'\] \.fw-note \{\s*font-size: var\(--nds-font-size-md-minus\);/)
    expect(css).toMatch(/\.fw-note\.has-door \{\s*align-items: center;/)
    expect(css).toMatch(/\.fw-note-ic > svg \{\s*width: 18px;\s*height: 18px;/)
    expect(css).toMatch(/\.fw-note\.is-info \{\s*background: var\(--nds-primary-soft\);\s*border-color: transparent;\s*color: var\(--nds-text\);/)
    expect(css).toMatch(/\.fw-note\.is-warn \{\s*background: var\(--nds-warning-soft\);\s*border-color: var\(--nds-warning-border\);\s*color: var\(--nds-warning-text\);/)
    expect(css).toMatch(/\.fw-note\.is-ok \{\s*background: var\(--nds-success-soft\);\s*border-color: transparent;\s*color: var\(--nds-text\);/)
    // the door: transparent, the text colour, the density's size (30 / 44 high), its hover
    expect(css).toMatch(/\.fw-note \.fw-note-door\.nds-btn \{[^}]*min-height: var\(--nds-density-control-h\);[^}]*padding: 0 var\(--nds-density-pad-x\);[^}]*border-color: transparent;[^}]*background: transparent;[^}]*color: var\(--nds-text\);[^}]*font-size: var\(--nds-density-font-label\);/)
    expect(css).toMatch(/\.fw-note \.fw-note-door\.nds-btn:hover \{\s*background: var\(--nds-surface-hover\);/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('the density tokens are the design’s sizes: office 30 / 11 / 12.5, portal 44 / 16 / 14 (base.css:48-49)', () => {
    const tokens = source('../../../../../packages/ui/src/styles/tokens.css')
    expect(tokens).toContain('--nds-control-h-md: 30px;')
    expect(tokens).toMatch(/\[data-density='comfortable'\] \{[^}]*--nds-density-control-h: 44px;[^}]*--nds-density-pad-x: var\(--nds-space-16\);/)
  })
})
