import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Pill, Tag } from '@nexus/ui/primitives'
import { BandFlags } from './BandFlags'

/**
 * owr-b-6a (BASE; plan § 3 D12; the owr-b-12 rule of look B-7 (2), prototype v2.css:78 `.flag`: "a 1 px rule in the tone") — the ONE shared
 * part that outlines a record band's status and chips in their own tone. It draws no box (the chips stay the band's own flex items),
 * no words and no button; the ring is an inset shadow in the DS grid tone of the chip's DS tone, light and dark from the tokens.
 */
const css = readFileSync(new URL('./band-flags.css', import.meta.url), 'utf8')

describe('BandFlags — the chips outlined in their own tone', () => {
  it('wraps today\'s DS pills and tags as they are, in ONE span of its class (no words, no button of its own)', () => {
    const html = renderToStaticMarkup(createElement(BandFlags, null, createElement(Pill, { tone: 'success' }, 'Posted'), createElement(Tag, { tone: 'warning' }, 'No DDT')))
    expect(html).toBe('<span class="fw-band-flags"><span class="nds-pill success">Posted</span><span class="nds-tag warning">No DDT</span></span>')
    expect(html).not.toContain('<button')
  })

  it('the wrapper takes no box: `display: contents` (the band\'s gap and wrap unchanged)', () => {
    expect(css).toMatch(/\.fw-band-flags \{\s*display: contents;\s*\}/)
  })

  it('every DS pill and tag inside gets a 1 px INSET rule (the DS chip keeps its size), in the tone of its DS tone', () => {
    expect(css).toContain('.fw-band-flags :is(.nds-tag, .nds-pill) {\n  box-shadow: inset 0 0 0 1px var(--fw-band-flag-rule, var(--nds-border));')
    const tone = (selector: string, token: string) => expect(css, selector).toMatch(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^{]*\\{\\s*--fw-band-flag-rule: var\\(${token}\\);`))
    tone('.fw-band-flags :is(.nds-tag, .nds-pill).neutral', '--nds-grid-tone-slate-rule')
    tone('.fw-band-flags .nds-pill.success', '--nds-grid-tone-blue-rule') // the DS success pill is blue in this theme
    tone('.fw-band-flags .nds-tag.success', '--nds-grid-tone-emerald-rule')
    tone('.fw-band-flags :is(.nds-tag, .nds-pill).warning', '--nds-grid-tone-yellow-rule')
    tone('.fw-band-flags :is(.nds-tag, .nds-pill).danger', '--nds-grid-tone-red-rule')
    expect(css).toMatch(/\.fw-band-flags :is\(\.nds-tag, \.nds-pill\)\.info,\s*\.fw-band-flags \.nds-pill\.success \{\s*--fw-band-flag-rule: var\(--nds-grid-tone-blue-rule\);/)
  })

  it('tokens only: no raw colour, no border (an inset ring), no font or size of its own', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
    expect(rules).not.toMatch(/\bborder\s*:|font-|padding|height|width/)
  })
})
