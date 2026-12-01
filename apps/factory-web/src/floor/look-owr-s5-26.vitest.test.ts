import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s5-26 — the floor's look round 7 leftovers (look/S5.md rows named per block; look7-A's findings). Written, run at the end (Owner
 * rule "checks only at the end"). Made-up codes only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`). */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}

describe('step 1 — the chat\'s Find box typed in: a white pill with a blue edge, no ring, no glow (S5-3b (3); P v2.css:691 `.cd-q:focus-within`)', () => {
  const css = src('./chat/chat.css')

  it('the focused box: the blue edge on white, and the DS field\'s outline + glow taken off', () => {
    const rule = ruleOf(css, '.fw-fchat .nds-field.fw-fchat-q:focus-within')
    expect(rule).toContain('border-color: var(--nds-primary);')
    expect(rule).toContain('background: var(--nds-surface);')
    expect(rule).toContain('outline: none;')
    expect(rule).toContain('box-shadow: none;')
    // Never a ring of its own (P `.cd-q input{outline:0}`): the input inside draws none either.
    expect(rule).not.toMatch(/outline: \d/)
    expect(ruleOf(css, '.fw-fchat .nds-field.fw-fchat-q > input:focus-visible')).toContain('outline: none;')
  })

  it('the rule is one class above the DS field\'s own focus (it wins whatever the load order)', () => {
    const ds = src('../../../../packages/ui/src/styles/primitives.css')
    // The DS draws its ring on `.nds-field:focus-within` (0,2,0); the chat's rule is (0,4,0).
    expect(ruleOf(ds, '.nds-field:focus-within')).toContain('box-shadow: var(--nds-focus-ring);')
    expect(css).toContain('.fw-fchat .nds-field.fw-fchat-q:focus-within {')
  })

  it('BASE\'s floor ring still leaves the chat\'s own boxes out', () => {
    expect(src('../shell/base.css')).toContain(":root[data-density='floor'] :is(.nds-field:focus-within, .nds-textarea:focus):not(.fw-fchat *) {")
  })
})
