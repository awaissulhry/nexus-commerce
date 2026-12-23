import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-32 (look S5 look4; shared-asks 2026-12-01 00:47) — the floor's looks that point at BASE's shared parts, as floor-scoped rules in
 * the root kit file (packages/ui is frozen, D8). jsdom resolves no custom property chain and no `:has()`: the rules are read as text,
 * beside the DS rules they answer. Written, run at the end (Owner rule "checks only at the end").
 */
const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8')
const ds = (path: string): string => readFileSync(new URL(`../../../../packages/ui/src/${path}`, import.meta.url), 'utf8')

/** The declarations of the rule whose selector is exactly `selector` (the first one, in or out of a @media). */
const ruleOf = (selector: string): string | null => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at))
}
/** The rule of `selector` inside the @media `media` (its first one there). */
const mediaRuleOf = (media: string, selector: string): string | null => {
  const at = css.indexOf(`${media} {`)
  if (at < 0) return null
  const from = css.indexOf(`${selector} {`, at)
  if (from < 0) return null
  return css.slice(from, css.indexOf('}', from))
}
const RAW = /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i

describe('owr-b-32 32.1 — the floor’s Done: the design’s one green with white words, in light and dark', () => {
  const DONE = ":root[data-density='floor'] .nds-floor-btn.success"
  const CHIP = ":root[data-density='floor'] .nds-floor-btn.success .fw-bk-nx"

  it('why: the DS success button reads the strong success step and the inverse text — a light mint with dark words in dark', () => {
    expect(ds('floor/floor.css')).toMatch(/\.nds-floor-btn\.success \{\s*background: var\(--nds-success-strong\);\s*border-color: var\(--nds-success-strong\);\s*color: var\(--nds-text-inverse\);/)
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-success-strong: #6ee7a8;')
    expect(tokens).toContain('--nds-text-inverse: #14223a;')
  })

  it('the DS token that IS the design’s green (#047857, v2.css:334), one value in light and dark; white is --nds-white', () => {
    const tokens = ds('styles/tokens.css')
    expect(tokens.match(/--nds-grid-tone-emerald-solid: #047857;/g)).toHaveLength(2)
    expect(tokens).toContain('--nds-white: #ffffff;')
  })

  it('ONE rule on the floor, light and dark: the button the emerald solid, its edge too, its words white', () => {
    const rule = ruleOf(DONE)
    expect(rule).not.toBeNull()
    expect(rule).toContain('background: var(--nds-grid-tone-emerald-solid);')
    expect(rule).toContain('border-color: var(--nds-grid-tone-emerald-solid);')
    expect(rule).toContain('color: var(--nds-white);')
  })

  it('the next department’s chip on it: white, the department’s solid words (v2.css:331 `.bigbtn .nx`)', () => {
    const rule = ruleOf(CHIP)
    expect(rule).not.toBeNull()
    expect(rule).toContain('background: var(--nds-white);')
    expect(rule).toContain('color: var(--fw-dept-solid, var(--fw-dept-fg));')
  })

  // the base lead (look S5): the design's green is ONE value in both themes (v2.css:334, never restated in dark); the DS light green
  // (#15803d) differs too — so the rule holds in light and dark, never a dark-only copy
  it('the floor in light AND dark (one rule, no dark-only copy), DS tokens only', () => {
    expect(DONE.startsWith(":root[data-density='floor'] ")).toBe(true)
    expect(css).not.toContain(":root.dark[data-density='floor'] .nds-floor-btn.success")
    expect(ruleOf(DONE)).not.toMatch(RAW)
    expect(ruleOf(CHIP)).not.toMatch(RAW)
  })
})

describe('owr-b-32 32.2 — the floor field’s focus ring: the design’s thin blue ring', () => {
  const RING = ":root[data-density='floor'] :is(.nds-field:focus-within, .nds-textarea:focus):not(.fw-fchat *)"
  const DARK = ":root.dark[data-density='floor'] :is(.nds-field:focus-within, .nds-textarea:focus):not(.fw-fchat *)"

  it('why: the DS field rings in the text colour with a primary edge and a glow (navy in light, white in dark)', () => {
    expect(ds('styles/primitives.css')).toMatch(/\.nds-field:focus-within \{\s*outline: 2px solid var\(--nds-text\);\s*outline-offset: 1px;\s*border-color: var\(--nds-primary\);\s*box-shadow: var\(--nds-focus-ring\);/)
    expect(ds('styles/primitives.css')).toMatch(/\.nds-textarea:focus \{\s*border-color: var\(--nds-primary\);\s*box-shadow: var\(--nds-focus-ring\);/)
  })

  it('the DS tokens hold the design’s two ring colours: --nds-info #1f6fde, dark --nds-text-link #9cc2f3 (base.css:64-65)', () => {
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-blue-600: #1f6fde;')
    expect(tokens).toContain('--nds-info: var(--nds-blue-600);')
    expect(tokens).toContain('--nds-text-link: #9cc2f3;')
  })

  it('ONE rule on the floor: 2 px solid info, 2 px outside, the edge as at rest, no glow; in dark the light blue', () => {
    const rule = ruleOf(RING)
    expect(rule).not.toBeNull()
    expect(rule).toContain('outline: 2px solid var(--nds-info);')
    expect(rule).toContain('outline-offset: 2px;')
    expect(rule).toContain('border-color: var(--nds-border);')
    expect(rule).toContain('box-shadow: none;')
    const dark = ruleOf(DARK)
    expect(dark).not.toBeNull()
    expect(dark).toContain('outline-color: var(--nds-text-link);')
    expect(dark!.match(/^\s+[-\w]+:/gm)).toHaveLength(1)
  })

  it('the floor only, never the floor chat’s own boxes (S5’s), DS tokens only', () => {
    expect(RING.startsWith(":root[data-density='floor'] ")).toBe(true)
    expect(RING).toContain(':not(.fw-fchat *)')
    expect(ruleOf(RING)).not.toMatch(RAW)
    expect(ruleOf(DARK)).not.toMatch(RAW)
  })
})

describe('owr-b-32 32.3 — the floor window’s foot: the design’s grey band', () => {
  const FOOT = '.nds-backdrop > .nds-modal.fw-floor-dialog > .nds-modal-f'

  it('why: the DS foot is the window’s white, 12 / 18 px, gap 8; the grey is the DS’s own raised surface (#f7f9fb, the design’s)', () => {
    expect(ds('styles/components.css')).toMatch(/\.nds-modal-f \{\s*flex-shrink: 0;\s*flex-wrap: wrap;\s*display: flex;\s*align-items: center;\s*justify-content: flex-end;\s*gap: 8px;\s*padding: 12px 18px;\s*\}/)
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-grey-25: #f7f9fb;')
    expect(tokens).toContain('--nds-surface-raised: var(--nds-grey-25);')
  })

  it('every floor window’s foot: the raised surface, 14 / 20 px, gap 10 (v2.css:851); 12 px above and below on a phone (v2.css:1396)', () => {
    const rule = ruleOf(FOOT)
    expect(rule).not.toBeNull()
    expect(rule).toContain('background: var(--nds-surface-raised);')
    expect(rule).toContain('padding: 14px 20px;')
    expect(rule).toContain('gap: 10px;')
    expect(rule).not.toMatch(RAW)
    expect(mediaRuleOf('@media (max-width: 719px)', FOOT)).toContain('padding-block: 12px;')
  })

  it('the floor’s window only: the office and portal frame leaves the floor window out by name', () => {
    expect(FOOT).toContain('.fw-floor-dialog')
    expect(readFileSync(new URL('../lib/window-shell/window-frame.css', import.meta.url), 'utf8')).toContain(":not(.full, .fw-floor-dialog, .nds-moresheet)")
  })
})

describe('owr-b-32 32.4 — the floor window’s head and paddings: the design’s numbers', () => {
  const WINDOW = '.nds-backdrop > .nds-modal.fw-floor-dialog'

  it('why: the DS head is 16 / 18 / 12 px with the title nudged, the body 12 / 18 px, no edge; the phone sheet pulls the × 8 px in', () => {
    const components = ds('styles/components.css')
    expect(components).toMatch(/\.nds-modal-h \{\s*flex-shrink: 0;\s*display: flex;\s*align-items: flex-start;\s*justify-content: space-between;\s*gap: 12px;\s*padding: 16px 18px 12px;/)
    expect(components).toContain('margin-top: calc((var(--nds-control-h-sm) - 1lh) / 2);')
    expect(components).toMatch(/\.nds-modal-b \{[^}]*padding: 12px 18px;/)
    expect(ds('components/modalSheet.css')).toMatch(/\.nds-backdrop\.sheet > \.nds-modal \.nds-modal-x \{\s*width: 44px;\s*height: 44px;\s*margin: -8px -8px -8px 0;/)
  })

  it('the window’s 1 px subtle edge (v2.css:848); the head 16 / 20 px, centred, gap 12, the title not nudged, the × not pulled (v2.css:849, base.css:220)', () => {
    expect(ruleOf('.nds-modal.fw-floor-dialog')).toContain('border: 1px solid var(--nds-border-subtle);')
    const head = ruleOf(`${WINDOW} > .nds-modal-h`)
    expect(head).not.toBeNull()
    expect(head).toContain('padding: 16px 20px;')
    expect(head).toContain('align-items: center;')
    expect(head).toContain('gap: 12px;')
    expect(ruleOf(`${WINDOW} > .nds-modal-h .t`)).toContain('margin-top: 0;')
    expect(ruleOf(`${WINDOW} > .nds-modal-h .nds-modal-x`)).toContain('margin: 0;')
  })

  it('the body 18 / 20 px (v2.css:851); with no foot no line at the window’s end; the phone sheet no bottom edge (v2.css:860)', () => {
    expect(ruleOf(`${WINDOW} > .nds-modal-b`)).toContain('padding: 18px 20px;')
    expect(ruleOf(`${WINDOW} > .nds-modal-b:last-child`)).toContain('border-bottom: 0;')
    const at = css.indexOf('.nds-backdrop.sheet > .nds-modal.fw-floor-dialog {')
    // It stands in a phone block: one opens before it and does not end in between.
    const before = css.slice(0, at)
    const opens = before.lastIndexOf('@media (max-width: 719px) {')
    expect(opens).toBeGreaterThan(-1)
    expect(before.slice(opens)).not.toContain('\n}')
    expect(css.slice(at, css.indexOf('}', at))).toContain('border-bottom: 0;')
  })

  it('S5’s window rules stay theirs (the title 20 px, the 48 px ×): this kit sets no size on them; DS tokens only', () => {
    const floor = readFileSync(new URL('../floor/floor.css', import.meta.url), 'utf8')
    expect(floor).toContain('.nds-modal.fw-floor-dialog .nds-modal-h .t {\n  font-size: 20px;')
    expect(ruleOf(`${WINDOW} > .nds-modal-h .nds-modal-x`)).not.toMatch(/width|height/)
    expect(ruleOf(`${WINDOW} > .nds-modal-h .t`)).not.toMatch(/font-size/)
    for (const selector of ['.nds-modal.fw-floor-dialog', `${WINDOW} > .nds-modal-h`, `${WINDOW} > .nds-modal-b`]) expect(ruleOf(selector), selector).not.toMatch(RAW)
  })
})

// owr-b-34 (S5 look7): the floor windows' scrim blurred 3 px, as every window of the design (v2.css:609); the office / portal rule stays theirs
describe('owr-b-34 — the floor windows\' scrim: blurred 3 px', () => {
  it('ONE floor-scoped rule on the backdrop of a floor window; no colour', () => {
    const rule = ruleOf(":root[data-density='floor'] .nds-backdrop:has(> .nds-modal.fw-floor-dialog)")
    expect(rule).not.toBeNull()
    expect(rule).toContain('backdrop-filter: blur(3px);')
    expect(rule).toContain('-webkit-backdrop-filter: blur(3px);')
    expect(rule).not.toMatch(RAW)
  })
})

