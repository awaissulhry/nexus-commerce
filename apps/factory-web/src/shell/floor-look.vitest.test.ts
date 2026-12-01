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

describe('owr-b-32 32.1 — the floor’s Done in dark: the design’s dark green with white words', () => {
  const DONE = ":root.dark[data-density='floor'] .nds-floor-btn.success"
  const CHIP = ":root.dark[data-density='floor'] .nds-floor-btn.success .fw-bk-nx"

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

  it('ONE rule on the floor in dark: the button the emerald solid, its edge too, its words white', () => {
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

  it('the floor in dark only (light keeps the DS green), DS tokens only', () => {
    expect(DONE.startsWith(":root.dark[data-density='floor'] ")).toBe(true)
    expect(css).not.toContain(":root[data-density='floor'] .nds-floor-btn.success {")
    expect(ruleOf(DONE)).not.toMatch(RAW)
    expect(ruleOf(CHIP)).not.toMatch(RAW)
  })
})
