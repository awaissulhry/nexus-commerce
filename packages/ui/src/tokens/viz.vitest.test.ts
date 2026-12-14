/**
 * D1 (Outbound visual pass, 2026-12-14) — the data-viz palette `--nds-viz-*`, read from the GENERATED stylesheet (what the
 * browser gets), not from the TypeScript: categorical, sequential steps 3–5 and status marks clear 3:1 (WCAG 1.4.11) on
 * `--nds-surface` and `--nds-surface-sunken` in light and dark; the categorical order is the boards' (kit viz.css Part B
 * §1); the dark block restates every light name. A Vitest, not a pre-push gate (Owner: no new gates).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { viz } from './colors'

const css = readFileSync(fileURLToPath(new URL('../styles/tokens.css', import.meta.url)), 'utf8')

/** The declarations of the first block whose selector starts with `head`. */
function block(head: string): Map<string, string> {
  const start = css.indexOf(`\n${head}`)
  if (start < 0) throw new Error(`no block ${head}`)
  const open = css.indexOf('{', start)
  const close = css.indexOf('\n}', open)
  const out = new Map<string, string>()
  for (const m of css.slice(open + 1, close).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim())
  return out
}
const root = block(':root {')
const dark = block('.dark')

/** A token's value in a theme, following `var()` chains (dark falls back to :root, as the cascade does). */
function resolve(name: string, theme: 'light' | 'dark', depth = 0): string {
  if (depth > 20) throw new Error(`var() loop at ${name}`)
  const raw = (theme === 'dark' ? dark.get(name) : undefined) ?? root.get(name)
  if (raw == null) throw new Error(`${name} is not defined (${theme})`)
  const ref = /^var\((--[\w-]+)\)$/.exec(raw)
  return ref ? resolve(ref[1], theme, depth + 1) : raw.toLowerCase()
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
const ratio = (a: string, b: string) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }

const CAT = [1, 2, 3, 4, 5, 6].map((n) => `--nds-viz-cat-${n}`)
const SEQ = [1, 2, 3, 4, 5].map((n) => `--nds-viz-seq-${n}`)
const STATUS = ['good', 'warn', 'bad', 'neutral'].map((s) => `--nds-viz-${s}`)
const CHROME = ['track', 'grid', 'axis', 'target', 'gap'].map((s) => `--nds-viz-${s}`)
const ALL = [...CAT, ...SEQ, ...STATUS, ...CHROME]
const MARKS = [...CAT, ...SEQ.slice(2), ...STATUS]
const GROUNDS = ['--nds-surface', '--nds-surface-sunken']

describe('--nds-viz-* palette (D1)', () => {
  it('defines every role in :root and restates every one in .dark', () => {
    for (const name of ALL) {
      expect(root.has(name), `${name} in :root`).toBe(true)
      expect(dark.has(name), `${name} in .dark`).toBe(true)
    }
    const lightNames = [...root.keys()].filter((n) => n.startsWith('--nds-viz-') && !n.endsWith('-light'))
    const darkNames = [...dark.keys()].filter((n) => n.startsWith('--nds-viz-') && !n.endsWith('-light'))
    expect(darkNames.sort()).toEqual(lightNames.sort())
  })

  it('keeps the categorical order of the approved boards (kit viz.css Part B §1), light and dark', () => {
    expect(CAT.map((n) => resolve(n, 'light'))).toEqual(['#1f6fde', '#d4581e', '#00866c', '#a87400', '#c8457f', '#5b3fd4'])
    expect(CAT.map((n) => resolve(n, 'dark'))).toEqual(['#4d94f0', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'])
  })

  it('the stylesheet matches the TypeScript twin (tokens/colors.ts `viz`)', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const [slot, hex] of Object.entries(viz[theme])) {
        expect(resolve(`--nds-viz-${slot.replace(/(\d)$/, '-$1')}`, theme)).toBe(hex)
      }
    }
  })

  for (const theme of ['light', 'dark'] as const) {
    it(`${theme}: categorical, sequential 3–5 and status marks clear 3:1 on surface and sunken`, () => {
      const misses: string[] = []
      for (const mark of MARKS) {
        for (const ground of GROUNDS) {
          const r = ratio(resolve(mark, theme), resolve(ground, theme))
          if (r < 3) misses.push(`${mark} on ${ground} = ${r.toFixed(2)}`)
        }
      }
      expect(misses).toEqual([])
    })

    it(`${theme}: the sequential ramp only grows (each step stronger against the surface than the one before)`, () => {
      const steps = SEQ.map((n) => ratio(resolve(n, theme), resolve('--nds-surface', theme)))
      for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1])
    })
  }

  it('the chart chrome aliases semantic roles (grid, axis, target, gap), so it follows the theme', () => {
    expect(root.get('--nds-viz-grid')).toBe('var(--nds-border-subtle)')
    expect(root.get('--nds-viz-axis')).toBe('var(--nds-border-strong)')
    expect(root.get('--nds-viz-target')).toBe('var(--nds-text)')
    expect(root.get('--nds-viz-gap')).toBe('var(--nds-surface)')
    expect(resolve('--nds-viz-gap', 'dark')).toBe(resolve('--nds-surface', 'dark'))
  })
})
