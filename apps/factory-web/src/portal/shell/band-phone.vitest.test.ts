import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s1-7 step 7.5 (the re-shoot finding of 2026-11-30, walks 40 and 109; prototype v2.css:1373 `@container dev (max-width:719px){
 * .band{position:static} }`): on a phone (under 720 px) the portal band scrolls away with the page — no sticky, no fixed position;
 * from 720 px it keeps today's sticky place under the top bar (the prototype's base.css:115). Written, not run (Owner rule).
 */

const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8')

/** The body of the first `@media (max-width: 719px)` block (the phone's rules). */
function phoneBlock(): string {
  const start = css.indexOf('@media (max-width: 719px) {')
  expect(start).toBeGreaterThan(-1)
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

describe('owr-s1-7 step 7.5 — the portal band on the phone', () => {
  it('under 720 px the band is static: it scrolls away with the page (never sticky, never fixed)', () => {
    const phone = phoneBlock()
    expect(phone).toMatch(/\.fw-pband \{\s*position: static;\s*\}/)
    expect(phone).not.toMatch(/\.fw-pband \{[^}]*position: (sticky|fixed)/)
  })
  it('from 720 px the band keeps its sticky place (today’s, the prototype’s PC)', () => {
    expect(css).toMatch(/\.fw-pband \{\s*position: sticky;\s*top: 0;/)
  })
})
