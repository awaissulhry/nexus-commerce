import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owb-of-lm16b (LOOK MATCH office shell; lead 88's 19:15 fallback; prototype: the area's sub-sidebar stands open beside the page on PC) —
 * from 1280 px of screen the DS WorkspaceSubheader is a docked (`pinned`) column with the band row and the page beside it; narrower,
 * today's subheader with its drawer; the server and the first paint draw today's (no layout guess before the screen is known).
 */

const view = readFileSync(new URL('./view/OfficeShellView.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./office-shell.css', import.meta.url), 'utf8')

describe('owb-of-lm16b: the sub-sidebar docked on PC', () => {
  it('docked from 1280 px; the server and the first paint: not', () => {
    expect(view).toContain("const DOCKED_QUERY = '(min-width: 1280px)'")
    expect(view).toContain('return useSyncExternalStore(subscribeDocked, () => window.matchMedia(DOCKED_QUERY).matches, () => false)')
  })
  it('docked: the pinned subheader first, then the band row and the ONE main; narrower: today\'s subheader with the band in its header', () => {
    const docked = view.slice(view.indexOf('<div className="fw-office-pinrow">'), view.indexOf(') : (', view.indexOf('<div className="fw-office-pinrow">')))
    expect(docked).toContain('<WorkspaceSubheader\n                pinned')
    expect(docked.indexOf('<WorkspaceSubheader')).toBeLessThan(docked.indexOf('fw-office-pinhead'))
    expect(docked).toContain('<div className="fw-office-subheader fw-office-pinhead">{headerRow}</div>')
    expect(docked.match(/<main id="main-content"/g)).toHaveLength(1) // the docked layout's ONE main (the other layout draws its own)
    expect(view).toContain('header={headerRow}')
    expect(view).toContain('const headerRow = band.claimed ? <div ref={band.ref} className="fw-band-slot" />')
  })
  it('the docked row\'s CSS: a row, the column beside, the band row with the subheader\'s band look; tokens only', () => {
    expect(css).toMatch(/\.fw-office-pinrow \{ display: flex;/)
    expect(css).toMatch(/\.fw-office-pinhead \{ background: var\(--nds-surface\); border-bottom: 1px solid var\(--nds-border-subtle\); \}/)
    const mine = css.slice(css.indexOf('owb-of-lm16b'))
    expect(mine).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
  })
})
