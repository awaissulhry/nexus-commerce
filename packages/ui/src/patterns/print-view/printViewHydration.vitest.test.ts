import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { printedLine } from './printViewModel'

/**
 * owr-gh-s2-hydration (factory glitch hunt 2026-12-07, row SWF-418: React #418 "text" on a print page). The printed line says
 * "now": the server writes it, the browser writes it again at hydration, and when the minute turns in between the two differ.
 * The `<p>` that holds it carries `suppressHydrationWarning`, so React keeps the server's text and throws nothing. It works one
 * level deep: `printedLine` must stay plain text, written straight inside that `<p>`. No DOM here (environment node, and
 * renderToStaticMarkup drops the attribute): the line is pinned in the source.
 */
describe('PrintView — the printed time never throws a hydration error', () => {
  it('the printed line carries suppressHydrationWarning on the element that holds its text', () => {
    const source = readFileSync(new URL('./PrintView.tsx', import.meta.url), 'utf8')
    expect(source).toContain('{printed && <p className="nds-printview-meta" suppressHydrationWarning>{printed}</p>}')
  })

  it('printedLine is plain text (the attribute reaches only the element’s own text)', () => {
    expect(typeof printedLine('7 Dec 2026, 22:06', 'Otto Owner')).toBe('string')
  })
})
