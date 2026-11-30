/**
 * owr-b-7 (D8, ADD only): the design's extra tones and every tone's solid step are NEW names; nothing that exists changes.
 * The ten column-group tones keep their values and their count (groupTones.vitest.test.ts still holds them to SHEET_TONES).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { cssVars, cssVarsDark } from './css-vars'
import { GROUP_TONES, groupToneVars, groupToneVarsDark } from './groupTones'
import { EXTRA_TONES, NEW_DEPARTMENT_TONES, TONE_NAMES, TONE_SOLIDS, toneStepVars, toneStepVarsDark } from './toneSteps'

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
const mix = (a: number[], b: number[], share: number) => a.map((v, i) => v * share + b[i] * (1 - share))
const tokensCss = readFileSync(fileURLToPath(new URL('../styles/tokens.css', import.meta.url)), 'utf8')

describe('the design\'s tone additions (owr-b-7, D8)', () => {
  it('gives every tone — the ten and the extra ones — the design\'s solid step (prototype css/v2.css --t-solid)', () => {
    expect(TONE_NAMES).toEqual([...Object.keys(GROUP_TONES), ...Object.keys(EXTRA_TONES)])
    expect(TONE_SOLIDS).toMatchObject({
      slate: '#475569', blue: '#1d4ed8', orange: '#c2410c', pink: '#be185d', cyan: '#0e7490', purple: '#7e22ce',
      yellow: '#a16207', emerald: '#047857', red: '#b91c1c', violet: '#6d28d9', indigo: '#4338ca', brown: '#92400e', lime: '#4d7c0f',
    })
  })

  // 7.4: the design's departments 7 · 8 · 9 (design, molding, assembly; prototype prod.js DEPTS) wear indigo · brown · lime.
  it('adds the department tones indigo · brown · lime beside the ten, names exactly so (prototype .t-brown, .t-lime)', () => {
    expect([...NEW_DEPARTMENT_TONES]).toEqual(['indigo', 'brown', 'lime'])
    expect(TONE_NAMES).toHaveLength(13)
    for (const tone of NEW_DEPARTMENT_TONES) expect(Object.keys(GROUP_TONES), tone).not.toContain(tone)
    expect(EXTRA_TONES.brown).toEqual({ bg: '#f5e6d8', fg: '#5b3413', rule: '#d6a877', darkBg: 'color-mix(in srgb, #5b3413 55%, transparent)', darkFg: '#f3d9bf', darkRule: '#92400e' })
    expect(EXTRA_TONES.lime).toEqual({ bg: '#ecfccb', fg: '#365314', rule: '#bef264', darkBg: 'color-mix(in srgb, #365314 50%, transparent)', darkFg: '#d9f99d', darkRule: '#4d7c0f' })
  })

  it('adds indigo on the ten\'s recipe (prototype .t-indigo, light and dark)', () => {
    expect(EXTRA_TONES.indigo).toEqual({ bg: '#e0e7ff', fg: '#312e81', rule: '#a5b4fc', darkBg: 'color-mix(in srgb, #312e81 50%, transparent)', darkFg: '#c7d2fe', darkRule: '#4338ca' })
  })

  it('white words on every solid step read at 4.5:1 or more (AA)', () => {
    for (const [name, solid] of Object.entries(TONE_SOLIDS)) expect(ratio([255, 255, 255], rgb(solid)), name).toBeGreaterThanOrEqual(4.5)
  })

  it('every extra tone reads at 7:1 or more (AAA), light, light hover and dark — the ten\'s bar', () => {
    const HEADER_DARK = rgb('#1f2c3d')
    for (const [name, t] of Object.entries(EXTRA_TONES)) {
      expect(ratio(rgb(t.fg), rgb(t.bg)), `${name} light`).toBeGreaterThanOrEqual(7)
      expect(ratio(rgb(t.fg), mix(rgb(t.bg), rgb(t.rule), 0.82)), `${name} light hover`).toBeGreaterThanOrEqual(7)
      const m = /color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, transparent\)/.exec(t.darkBg)!
      expect(ratio(rgb(t.darkFg), mix(rgb(m[1]), HEADER_DARK, Number(m[2]) / 100)), `${name} dark`).toBeGreaterThanOrEqual(7)
    }
  })

  it('restates every new colour in the dark block; the solid step keeps its value there', () => {
    expect(toneStepVarsDark.map((v) => v.name)).toEqual(toneStepVars.map((v) => v.name))
    const light = new Map(toneStepVars.map((v) => [v.name, v.value]))
    for (const v of toneStepVarsDark.filter((row) => row.name.endsWith('-solid'))) expect(v.value, v.name).toBe(light.get(v.name))
    expect(toneStepVars).toHaveLength(Object.keys(EXTRA_TONES).length * 3 + TONE_NAMES.length)
  })

  it('only adds names: none of them existed before, and the ten keep every token they had', () => {
    const before = new Set([...cssVars, ...cssVarsDark].filter((v) => !toneStepVars.includes(v) && !toneStepVarsDark.includes(v)).map((v) => v.name))
    for (const v of toneStepVars) expect(before.has(v.name), v.name).toBe(false)
    expect(cssVars.filter((v) => groupToneVars.includes(v))).toHaveLength(groupToneVars.length)
    expect(cssVarsDark.filter((v) => groupToneVarsDark.includes(v))).toHaveLength(groupToneVarsDark.length)
  })

  it('is in the generated tokens.css (npm run tokens:gen), light and dark', () => {
    for (const v of toneStepVars) expect(tokensCss, v.name).toContain(`  ${v.name}: ${v.value};`)
    for (const v of toneStepVarsDark) expect(tokensCss, v.name).toContain(`  ${v.name}: ${v.value};`)
  })
})
