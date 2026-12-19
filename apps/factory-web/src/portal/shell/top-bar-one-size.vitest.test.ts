import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * ds-controls 2026-12-19 (PR-C; H-C E1; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — the portal
 * top bar had two button sizes: the eye and the bell (DS ToolbarButtons, 28 × 28) between Chat and the person button (36 high). Now ONE
 * size, written once (`--fw-ptop-btn`, the design's `.ptop .tbtn` 36, prototype base.css:89) and read by all four; the eye and the bell
 * stay DS ToolbarButtons (their look, hover, pressed state and focus ring the DS's), only their box grows. CSS pins (no browser here).
 */

const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const ruleOf = (selector: string) => {
  const at = css.indexOf(`${selector} {`)
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1)
}

describe('the portal top bar — one button size', () => {
  it('the size is written once on the bar', () => {
    expect(ruleOf('.fw-ptop')).toContain('--fw-ptop-btn: 36px;')
    expect(css.match(/--fw-ptop-btn:/g)).toHaveLength(1)
  })

  it('the eye and the bell (the DS ToolbarButtons in the bar) are 36 × 36 with the design\'s 8 px corner', () => {
    const rule = ruleOf('.fw-ptop .fw-ptop-utility .nds-tbtn')
    expect(rule).toContain('width: var(--fw-ptop-btn);')
    expect(rule).toContain('height: var(--fw-ptop-btn);')
    expect(rule).toContain('border-radius: var(--nds-radius-lg);')
    // only the box: the DS keeps the colours, the hover, the pressed state and the focus ring
    expect(rule).not.toMatch(/color|background|outline|border:/)
  })

  it('Chat and the person button read the same size; no other height in the bar\'s buttons', () => {
    for (const selector of ['.fw-ptop .fw-ptop-chat.nds-btn', '.fw-pmenu > .nds-btn']) {
      const rule = ruleOf(selector)
      expect(rule, selector).toContain('height: var(--fw-ptop-btn);')
      expect(rule, selector).toContain('min-height: var(--fw-ptop-btn);')
      expect(rule, selector).not.toContain('36px')
    }
  })
})
