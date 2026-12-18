import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * PR-5 E2 (next round 2026-12-18, R4 item 2) — the order's five steps beside the small picture: at 900 px "In produzione" ran into
 * "Spedito". Each step had `min-width: 0` (narrower than its word) and its word `nowrap` (it could not wrap), on both doors. Now, one rule
 * per door: a step is never narrower than its longest word, and its word wraps between words, never inside one.
 */

const office = readFileSync(new URL('./flow-parts.css', import.meta.url), 'utf8')
const portal = readFileSync(new URL('../../../../../../portal/customer/orders/view/overview/look.css', import.meta.url), 'utf8')

/** The body of the first rule written exactly for `selector` (outside any other rule's body). */
function ruleOf(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
}

describe('PR-5 E2 — the step words fit their steps, office and portal', () => {
  for (const [door, css, step, label] of [
    ['office', office, '.fw-flow-lifeline > li', '.fw-flow-lifeline-lab'],
    ['portal', portal, '.fw-plk-life li', '.fw-plk-lab'],
  ] as const) {
    it(`${door}: a step is never narrower than its longest word (min-content, never 0)`, () => {
      const rule = ruleOf(css, step)
      expect(rule).toMatch(/min-width:\s*min-content/)
      expect(rule).not.toMatch(/min-width:\s*0\b/)
    })
    it(`${door}: the step's word wraps between words, never inside one`, () => {
      const rule = ruleOf(css, label)
      expect(rule).not.toMatch(/nowrap/)
      expect(rule).toMatch(/white-space:\s*normal/)
      expect(rule).toMatch(/overflow-wrap:\s*normal/)
      expect(rule).not.toMatch(/overflow-wrap:\s*anywhere|word-break/)
    })
  }

  it('no other rule makes a step word nowrap again', () => {
    expect(office.match(/\.fw-flow-lifeline-lab \{[^}]*nowrap/g)).toBeNull()
    expect(portal.match(/\.fw-plk-lab \{[^}]*nowrap/g)).toBeNull()
  })
})
