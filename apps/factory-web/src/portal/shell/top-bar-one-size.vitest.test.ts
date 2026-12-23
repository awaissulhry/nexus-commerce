import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * ds-controls 2026-12-19 (PR-C; H-C E1; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — the portal
 * top bar had two button sizes: the eye and the bell (DS ToolbarButtons, 28 × 28) between Chat and the person button (36 high). Now ONE
 * size (the design's `.ptop .tbtn` 36, prototype base.css:89): Chat and the person button read `--fw-ptop-btn`; PR-D: the eye and the bell
 * are the DS ToolbarButton's own 36 px size (`size="lg"`: 36 × 36, the 8 px corner), so the bar no longer sizes them. CSS pins (no browser).
 */
const view = readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')
const ds = readFileSync(new URL('../../../../../packages/ui/src/styles/primitives.css', import.meta.url), 'utf8')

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

  it('the search of a phone, the eye and the bell (the DS ToolbarButtons in the bar) are the DS\'s 36 × 36 size with the design\'s 8 px corner; the bar sizes no DS button', () => {
    expect(view.match(/<ToolbarButton\s+size="lg"/g)).toHaveLength(3)
    expect(ds).toMatch(/\.nds-tbtn\.lg \{\s*width: 36px;\s*height: 36px;\s*border-radius: var\(--nds-radius-lg\);\s*\}/)
    expect(css).not.toContain('.nds-tbtn')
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
