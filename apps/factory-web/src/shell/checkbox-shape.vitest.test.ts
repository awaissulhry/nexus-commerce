import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * N19 (the Owner, 2026-12-17: "the checkbox's shape is deformed or differs from the design system … consistent across the whole
 * platform") — ONE rule gives every Factory grid's row tick box the DS Checkbox's corner. Before, the DS grid token was radius-sm
 * (6 px on a 16 px box: it read as a circle) beside the head's DS Checkbox (radius-xs, 3 px), and only two style sheets corrected it.
 * jsdom draws no AG box: the rule is read as text.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url))
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const ds = (path: string): string => readFileSync(new URL(`../../../../packages/ui/src/${path}`, import.meta.url), 'utf8')
const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? cssFiles(path) : name.endsWith('.css') ? [path] : []
  })

describe('N19 — one checkbox shape for every Factory grid', () => {
  it('why: the DS grid token is radius-sm, the DS Checkbox radius-xs (the two disagree in the DS itself)', () => {
    expect(ds('styles/tokens.css')).toMatch(/--nds-grid-checkbox-radius:\s*var\(--nds-radius-sm\)/)
    expect(ds('styles/primitives.css')).toMatch(/border-radius:\s*var\(--nds-radius-xs\)/)
  })

  it('shell/base.css sets the grid box to the DS Checkbox corner on html:root (wins whatever the import order), for every door', () => {
    const css = read('shell/base.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/html:root \{\s*--nds-grid-checkbox-radius: var\(--nds-radius-xs\);\s*\}/)
    // the root layout of every door loads base.css after the DS tokens
    const layout = read('app/layout.tsx')
    expect(layout.indexOf("import '../shell/base.css'")).toBeGreaterThan(layout.indexOf("import '@nexus/ui/styles/tokens.css'"))
  })

  it('no other Factory style sheet sets the token (one place, no local fix per page)', () => {
    const setters = cssFiles(SRC)
      .filter((path) => /--nds-grid-checkbox-radius\s*:/.test(readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')))
      .map((path) => relative(SRC, path))
    expect(setters).toEqual(['shell/base.css'])
  })
})
