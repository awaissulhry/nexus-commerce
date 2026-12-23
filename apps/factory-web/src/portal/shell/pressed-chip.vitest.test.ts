import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-11 step 11.3 (look S3 C-1, C-5, C-6) — the portal's pressed chip is TEAL as the design draws it (prototype `css/v2.css:693`
 * `.fk[aria-pressed="true"]{background:var(--nds-primary-soft);border-color:var(--nds-primary);color:var(--nds-text)}`, `css/v2.css:697`
 * `.pchip[aria-pressed="true"]`; the portal's primary = the teal of `.brand`, `css/base.css:52-53`), never the DS FilterChip's blue. The DS
 * chip reads `--nds-fchip-on-*` (packages/ui read only); the portal re-points them where its primary is set. jsdom draws no `:has()` and
 * resolves no custom property chain, so the rule is read as text (as owr-b-10's window-accent test reads the accent).
 * owr-b-17 17.1: the office re-points the same three on its own chips (shell/base.css, scoped to `.fw-office`): this pin moved with it.
 */
const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8')
const ds = (path: string): string => readFileSync(new URL(`../../../../../packages/ui/src/${path}`, import.meta.url), 'utf8')
const SELECTORS = `:root[data-fw-door='portal'],\n:root[data-fw-door='portal'] .dark,\n.fw-portal`

/** The declarations of the rule whose selector list is exactly `selectors`. */
const ruleOf = (selectors: string): string | null => {
  const at = css.indexOf(`${selectors} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at))
}

describe('owr-b-11 11.3 — the portal’s pressed chip takes the portal’s primary', () => {
  it('why: the DS chip, pressed, reads --nds-fchip-on-* — blue by default (blue-50 / blue-200 / blue-900)', () => {
    const primitives = ds('styles/primitives.css')
    expect(primitives).toMatch(/\.nds-fchip:is\(\[aria-pressed='true'\], \[aria-checked='true'\]\) \{\s*background: var\(--nds-fchip-on-bg\);\s*border-color: var\(--nds-fchip-on-border\);\s*color: var\(--nds-fchip-on-fg\);/)
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-tonal-bg: var(--nds-blue-50);')
    expect(tokens).toContain('--nds-fchip-on-bg: var(--nds-tonal-bg);')
  })

  it('ONE rule: the root, every `.dark` window, menu or popup, and the frame — the primary’s soft step, the primary, the text colour', () => {
    const rule = ruleOf(SELECTORS)
    expect(rule).not.toBeNull()
    expect(rule).toContain('--nds-fchip-on-bg: var(--nds-primary-soft);')
    expect(rule).toContain('--nds-fchip-on-border: var(--nds-primary);')
    expect(rule).toContain('--nds-fchip-on-fg: var(--nds-text);')
  })

  it('light AND dark: the portal’s primary is the teal on the root and on a dark window (the accent rules it stands beside)', () => {
    expect(ruleOf(`:root[data-fw-door='portal']`)).toContain('--nds-primary: color-mix(in srgb, var(--nds-cyan-700), var(--nds-green-700));')
    expect(ruleOf(`:root[data-fw-door='portal'] .dark,\n.dark[data-fw-door='portal']`)).toContain('--nds-primary-soft: var(--nds-grid-tone-emerald-bg);')
    // the chip rule comes after both, and outweighs the DS's own `.dark` block (0,1,0) on a dark window (0,3,0)
    expect(css.indexOf(SELECTORS)).toBeGreaterThan(css.indexOf(`:root[data-fw-door='portal'] .dark,\n.dark[data-fw-door='portal']`))
  })

  it('no other factory stylesheet re-points the chip but the office kit file (owr-b-17 17.1: the office’s own navy ring, office only)', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url))
    const sheets: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.css') && readFileSync(path, 'utf8').includes('--nds-fchip-on-')) sheets.push(relative(src, path).split('\\').join('/'))
      }
    }
    walk(src)
    expect(sheets.sort()).toEqual(['portal/shell/portal-shell.css', 'shell/base.css'])
  })

  it('DS tokens only: no raw colour in the chip rule', () => {
    expect(ruleOf(SELECTORS)).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})
