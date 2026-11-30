import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-13 13.1 (look S4 K2) — the success chip is green as the design draws it (prototype css/v2.css:663 `.pst.ok`, css/base.css:151
 * `.pill.ok`: `--pill-ok-bg` / `--pill-ok-fg`, base.css:19 light #dcfce7 / #0b4b28, base.css:40 dark #173a2c / #6ee7a8), never the DS
 * pill's blue. The DS's own success pair holds exactly those values, so the pill's two tokens point there, on the pill itself, in the
 * factory's frames and the windows they open. jsdom resolves no `:has()` and no custom property chain: the rule is read as text.
 */
const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8')
const ds = (path: string): string => readFileSync(new URL(`../../../../packages/ui/src/${path}`, import.meta.url), 'utf8')
const SELECTOR = ':where(:root:has(.fw-office), :root:has(.fw-portal), :root:has(.nds-floor-frame)) .nds-pill.success'

/** The declarations of the rule whose selector is exactly `selector`. */
const ruleOf = (selector: string): string | null => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at))
}

describe('owr-b-13 13.1 — the success chip is green', () => {
  it('why: the DS success pill reads --nds-pill-success-*, blue by default (#094397 on #d2e6fc)', () => {
    expect(ds('styles/primitives.css')).toMatch(/\.nds-pill\.success \{\s*color: var\(--nds-pill-success-fg\);\s*background: var\(--nds-pill-success-bg\);/)
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-pill-success-fg: #094397;')
    expect(tokens).toContain('--nds-pill-success-bg: #d2e6fc;')
  })

  it('the DS success pair IS the design’s green, light and dark (so no raw colour is needed)', () => {
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-green-soft: #dcfce7;')
    expect(tokens).toContain('--nds-success-soft: var(--nds-green-soft);')
    expect(tokens).toContain('--nds-success-text: #0b4b28;')
    expect(tokens).toContain('--nds-success-soft: #173a2c;')
    expect(tokens).toContain('--nds-success-text: var(--nds-success-strong);')
    expect(tokens).toContain('--nds-success-strong: #6ee7a8;')
  })

  it('ONE rule in the root kit file, on the pill, scoped to the office, the portal and the floor: the two tokens point at the success pair', () => {
    const rule = ruleOf(SELECTOR)
    expect(rule).not.toBeNull()
    expect(rule).toContain('--nds-pill-success-fg: var(--nds-success-text);')
    expect(rule).toContain('--nds-pill-success-bg: var(--nds-success-soft);')
    // only the two variables: the DS rule keeps drawing the pill
    expect(rule).not.toMatch(/\b(color|background):/)
  })

  it('the root layout loads the kit file once, after the DS sheets', () => {
    const layout = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8')
    expect(layout.indexOf("import '../shell/base.css'")).toBeGreaterThan(layout.indexOf("import '@nexus/ui/styles/primitives.css'"))
  })

  it('no other factory stylesheet sets the pill tokens (the chat’s bubble keeps reading the DS’s pale blue)', () => {
    const src = fileURLToPath(new URL('../', import.meta.url))
    const sheets: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.css') && /--nds-pill-success-(fg|bg):/.test(readFileSync(path, 'utf8'))) sheets.push(relative(src, path).split('\\').join('/'))
      }
    }
    walk(src)
    expect(sheets).toEqual(['shell/base.css'])
  })
})
