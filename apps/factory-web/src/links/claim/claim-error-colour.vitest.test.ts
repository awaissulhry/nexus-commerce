import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * ds-controls 2026-12-19 (PR-C; H-A 19, H-C G5; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") —
 * the claim link's step errors ("Pick at least one item that comes back.") were the `--nds-danger` FILL (#e5484d, about 3.9:1 on white:
 * under 4.5:1 for 12 px text, and a different red from the DS field errors on the same page). They take the DS field error's red,
 * `--nds-danger-text` (9.7:1 on white, its own dark value). CSS pin (no browser here).
 */

const css = readFileSync(new URL('./claim.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('the claim link — readable error words', () => {
  it('the error line is the DS field error\'s red; no text on the danger fill', () => {
    expect(css).toMatch(/\.fw-claimlink-error \{\s*margin: 0;\s*color: var\(--nds-danger-text\);/)
    expect(css).not.toMatch(/color: var\(--nds-danger\)/)
  })
})
