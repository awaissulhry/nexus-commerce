import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s5-24 — the floor's look round 4 rest (look/S5.md rows named per block). Written, run at the end (Owner rule "checks only at the
 * end"). Made-up codes and names only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('step 2 — Find\'s marked word on YELLOW, as the prototype (S5-3b; P v2.css:694 `.cd-row mark{background:#fde68a}`)', () => {
  const css = src('./chat/chat.css')

  it('the found word: a yellow ground (DS signal yellow + white) with the darkest grey text, round 3 px — in light and dark alike', () => {
    expect(css).toContain('.fw-fchat-hit mark {\n  padding: 0 1px;\n  border-radius: 3px;\n  background: color-mix(in srgb, var(--nds-signal-yellow-dark) 55%, var(--nds-white));\n  color: var(--nds-grey-900);\n}')
  })

  it('never the warning\'s peach, and no raw colour in the chat\'s sheet', () => {
    expect(css).not.toMatch(/\.fw-fchat-hit mark \{[^}]*--nds-warning-soft/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})
