import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../parts/testing'
import { PartnerComposer, type PartnerComposerModel, type PartnerDesigner } from './view/PartnerComposer'

/**
 * ds-controls 2026-12-19 (PR-C; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — the portal's
 * "Ask <name>, factory designer" chip is the DS FilterChip (it was a hand-made chip). It keeps its rule (F-CP-156, walk L3): a checkbox
 * (a `<button>` with the checkbox's role, so Space and Enter press it), focusable, held = a lock, `aria-disabled` and why — never
 * `disabled`. Made-up names only.
 */

const DESIGNER: PartnerDesigner = { ask: 'Ask Dora Campione, factory designer', on: false, hint: 'Dora Campione gets your message at once.', held: null, completes: false }
const model = (designer: Partial<PartnerDesigner> = {}): PartnerComposerModel => ({ value: '', busy: false, held: null, designer: { ...DESIGNER, ...designer } })
const chipOf = (html: string) => /<button type="button" class="nds-fchip[^"]*"[^>]*>[\s\S]*?<\/button>/.exec(html)?.[0] ?? ''

describe('the designer chip is the DS FilterChip, still a checkbox', () => {
  it('free: the DS chip with the checkbox role, unticked; a real button (Space presses it), never disabled, no Tab stop removed', () => {
    const chip = chipOf(render(createElement(PartnerComposer, { model: model() })))
    expect(chip).toMatch(/^<button type="button" class="nds-fchip fw-rtp-designer" role="checkbox" aria-checked="false" aria-describedby="[^"]+">/)
    expect(chip).not.toContain('aria-pressed')
    expect(chip).not.toMatch(/\sdisabled=""/)
    expect(chip).not.toContain('tabindex')
    expect(chip).toContain('lucide-at-sign')
    expect(chip).toContain('Ask Dora Campione, factory designer')
    expect(chip).not.toContain('fw-rt-cx-chip')
  })

  it('ticked: aria-checked true and the tick; held: the lock, aria-disabled and is-held (focusable), the tick off', () => {
    const on = chipOf(render(createElement(PartnerComposer, { model: model({ on: true }) })))
    expect(on).toContain('role="checkbox" aria-checked="true"')
    expect(on).toContain('lucide-check')
    const held = chipOf(render(createElement(PartnerComposer, { model: model({ on: true, held: 'Asking the designer is off on this order.' }) })))
    expect(held).toContain('class="nds-fchip fw-rtp-designer is-held" role="checkbox" aria-checked="false" aria-disabled="true"')
    expect(held).toContain('lucide-lock')
    expect(held).not.toMatch(/\sdisabled=""/)
  })

  it('the DS chip\'s own checkbox mode draws the engaged look on aria-checked (PR-D); partner.css keeps only the held chip\'s still hover', () => {
    const css = readFileSync(new URL('./partner.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toContain('aria-checked')
    expect(css).not.toContain('--nds-fchip-on-')
    expect(css).toMatch(/\.nds-fchip\.fw-rtp-designer\.is-held:hover \{\s*background: var\(--nds-surface\);\s*border-color: var\(--nds-border\);\s*\}/)
    const ds = readFileSync(new URL('../../../../../../packages/ui/src/styles/primitives.css', import.meta.url), 'utf8')
    expect(ds).toMatch(/\.nds-fchip:is\(\[aria-pressed='true'\], \[aria-checked='true'\]\) \{\s*background: var\(--nds-fchip-on-bg\);\s*border-color: var\(--nds-fchip-on-border\);\s*color: var\(--nds-fchip-on-fg\);\s*\}/)
    // (0,4,0), as before: the held chip's own hover rule above (0,4,0, loaded later) still wins
    expect(ds).toContain(".nds-fchip:hover:not(:disabled):not([aria-pressed='true'], [aria-checked='true']) {")
    const view = readFileSync(new URL('./view/PartnerComposer.tsx', import.meta.url), 'utf8')
    expect(view).toContain("import { FilterChip, Textarea, Tooltip } from '@nexus/ui/primitives'")
    expect(view).toMatch(/<FilterChip\s+checked=\{on\}/)
    expect(view).not.toMatch(/role="checkbox"/)
    expect(view).not.toMatch(/<button\s+type="button"\s+role="checkbox"/)
  })
})
