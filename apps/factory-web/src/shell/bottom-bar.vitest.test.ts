import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-32 32.10 (S1's asks 2026-12-01 00:51) — the phone's bottom bar as the design draws it: the open page's tab in the primary (words +
 * icon), no accent line over it (prototype css/base.css:211-214 `.bottombar button[aria-current="page"]{color:var(--nds-primary)}`). The DS
 * draws a 3 px bar over the open tab (packages/ui BottomBar/bottom-bar.css). jsdom draws no pseudo-element: the rule is read as text.
 * Written, run at the end (Owner rule).
 */
const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8')
const ds = (path: string): string => readFileSync(new URL(`../../../../packages/ui/src/${path}`, import.meta.url), 'utf8')
const SELECTOR = `:where([data-fw-door='office'], [data-fw-door='portal']) .nds-bottombar .nds-bottombar-tab.on::before`

const ruleOf = (selector: string): string | null => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at))
}

describe('owr-b-32 32.10 — the bottom bar’s open tab: the primary words and icon, no accent line', () => {
  it('why: the DS draws a 3 px bar over the open tab, and already paints its words and icon in the primary', () => {
    const bar = ds('components/BottomBar/bottom-bar.css')
    expect(bar).toMatch(/\.nds-bottombar-tab::before \{[^}]*height: 3px;/)
    expect(bar).toContain('.nds-bottombar-tab.on::before { background: var(--nds-brand-accent, var(--nds-primary)); }')
    expect(bar).toContain('.nds-bottombar-tab.on { color: var(--nds-primary);')
  })

  it('ONE rule in the root kit file: the open tab’s bar is clear — and nothing else', () => {
    const rule = ruleOf(SELECTOR)
    expect(rule).not.toBeNull()
    expect(rule).toContain('background: transparent;')
    expect(rule!.match(/^\s+[-\w]+:/gm)).toHaveLength(1)
  })

  it('one step heavier than the DS rule (its sheet comes with the component, so it may load after this file)', () => {
    expect(ds('components/BottomBar/BottomBar.tsx')).toContain("import './bottom-bar.css'")
    expect(SELECTOR.endsWith(' .nds-bottombar .nds-bottombar-tab.on::before')).toBe(true)
  })

  it('the office AND the portal, never the floor (its own bar)', () => {
    expect(SELECTOR).toContain("[data-fw-door='office']")
    expect(SELECTOR).toContain("[data-fw-door='portal']")
    expect(SELECTOR).not.toContain('floor')
  })
})
