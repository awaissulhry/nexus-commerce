import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * FR-3 (fix round 2026-12-21, R1 #1; the look of 12-19, an order with "Mark as not read" at 720 px, Italian): from 720 px an order's band
 * (`is-two-rows`) let its buttons wrap freely, and the ⋯ — the LAST item — dropped alone to a third line. Now, as on the phone
 * (owr-s1-10), the ⋯ keeps the end of the buttons' FIRST line: the actions box keeps 44 px + 8 px free at its right end and the ⋯ stands
 * there. Written, not run (Owner rule: checks at the end). The screen check (IT, 720 and 1024 px) is the lead's end look.
 */

const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8')

/** The body of the `@media <query> {` block whose head is exactly `head`. */
function block(head: string): string {
  const start = css.indexOf(`${head} {`)
  expect(start, head).toBeGreaterThan(-1)
  let depth = 0
  for (let at = css.indexOf('{', start); at < css.length; at += 1) {
    if (css[at] === '{') depth += 1
    else if (css[at] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(start, at + 1)
    }
  }
  return ''
}

describe('R1 #1 — the order band’s ⋯ from 720 px', () => {
  const wide = block('@media (min-width: 720px)')
  const phone = block('@media (max-width: 719px)')

  it('the rule is inside the 720 px block: the actions box keeps the ⋯’s 44 px + 8 px free at its right end', () => {
    expect(wide).toMatch(/\.fw-pband\.is-two-rows \.fw-pband-actions:not\(\.is-more-only\):has\(> \.fw-pmore\) \{\s*position: relative;\s*padding-right: calc\(44px \+ var\(--nds-space-8\)\);\s*\}/)
  })

  it('the ⋯ stands there, at the top right: the end of the buttons’ FIRST line, never alone on a line under them', () => {
    expect(wide).toMatch(/\.fw-pband\.is-two-rows \.fw-pband-actions:not\(\.is-more-only\) > \.fw-pmore \{\s*position: absolute;\s*top: 0;\s*right: 0;\s*margin-left: 0;\s*\}/)
  })

  it('the buttons still wrap among themselves at the right (the band of N17 is unchanged otherwise)', () => {
    expect(wide).toMatch(/\.fw-pband\.is-two-rows \.fw-pband-actions \{\s*flex-wrap: wrap;\s*justify-content: flex-end;\s*\}/)
  })

  it('the phone keeps its own rule, the one this copies (owr-s1-10)', () => {
    expect(phone).toMatch(/\.fw-pband-actions:not\(\.is-more-only\):has\(> \.fw-pmore\) \{\s*position: relative;\s*padding-right: calc\(44px \+ var\(--nds-space-8\)\);\s*\}/)
    expect(phone).toMatch(/\.fw-pband-actions:not\(\.is-more-only\) > \.fw-pmore \{\s*position: absolute;\s*top: 0;\s*right: 0;\s*margin-left: 0;\s*\}/)
  })

  it('the ⋯ is the band’s last item and a Menu with the class fw-pmore (what the rule names)', () => {
    const view = readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<Menu className="fw-pmore" align="right"')
    expect(view).toContain("twoRows ? 'is-two-rows' : ''")
  })
})
