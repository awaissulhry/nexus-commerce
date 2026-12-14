import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { Heatmap } from './Heatmap'
import { firstHeatCell, heatCellWords, heatKey, heatLabelWidth, heatMax, heatMove, heatStep, isHeatMarked, isHeatPressable } from './heatmapModel'

describe('marks', () => {
  it('keys a cell as row:col and finds it in the marked set', () => {
    expect(heatKey(2, 14)).toBe('2:14')
    const marked = new Set(['0:9', '2:14'])
    expect(isHeatMarked(marked, 2, 14)).toBe(true)
    expect(isHeatMarked(marked, 14, 2)).toBe(false)
    expect(isHeatMarked(undefined, 0, 9)).toBe(false)
  })
})

describe('scale', () => {
  it('ignores nulls and never goes under 1', () => {
    expect(heatMax([[null, 3], [8, null]])).toBe(8)
    expect(heatMax([[null, 0]])).toBe(1)
  })
  it('steps from 1 (zero) to 5 (the largest) in equal fifths, clamped', () => {
    expect(heatStep(0, 10)).toBe(1)
    expect(heatStep(1.9, 10)).toBe(1)
    expect(heatStep(2, 10)).toBe(2)
    expect(heatStep(5, 10)).toBe(3)
    expect(heatStep(7.9, 10)).toBe(4)
    expect(heatStep(8, 10)).toBe(5)
    expect(heatStep(10, 10)).toBe(5)
    expect(heatStep(20, 10)).toBe(5)
    expect(heatStep(-3, 10)).toBe(1)
    expect(heatStep(5, 0)).toBe(1)
  })
})

describe('heatCellWords', () => {
  it('names the row, the column and the value', () => {
    expect(heatCellWords('Mon', '14:00', 12)).toBe('Mon · 14:00: 12')
    expect(heatCellWords('Fit', '', 9)).toBe('Fit: 9')
    expect(heatCellWords('Mon', '14:00', 0.31, v => `${Math.round(v * 100)}% reviewed`)).toBe('Mon · 14:00: 31% reviewed')
  })
  it('says the empty label for a cell with no measurement', () => {
    expect(heatCellWords('Sun', '03:00', null)).toBe('Sun · 03:00: no data')
    expect(heatCellWords('Sun', '03:00', null, undefined, 'none sent')).toBe('Sun · 03:00: none sent')
  })
})

describe('label width and pressable cells (Reviews Insights)', () => {
  it('keeps the label column between 24 and 240 px, 36 when none is named', () => {
    expect(heatLabelWidth(undefined)).toBe(36)
    expect(heatLabelWidth(null)).toBe(36)
    expect(heatLabelWidth(Number.NaN)).toBe(36)
    expect(heatLabelWidth(120)).toBe(120)
    expect(heatLabelWidth(119.6)).toBe(120)
    expect(heatLabelWidth(4)).toBe(24)
    expect(heatLabelWidth(900)).toBe(240)
  })

  it('presses only a measured cell, and lands Tab on the first one', () => {
    expect(isHeatPressable(0)).toBe(true)
    expect(isHeatPressable(3)).toBe(true)
    expect(isHeatPressable(null)).toBe(false)
    expect(firstHeatCell([[null, null], [null, 2]])).toEqual({ row: 1, col: 1 })
    expect(firstHeatCell([[null]])).toBeNull()
  })

  it('moves with the arrows to the nearest measured cell, and stays at an edge', () => {
    const data = [
      [1, null, 3],
      [null, 5, null],
      [7, null, 9],
    ]
    expect(heatMove(data, 0, 0, 'ArrowRight')).toEqual({ row: 0, col: 2 })
    expect(heatMove(data, 0, 2, 'ArrowRight')).toBeNull()
    expect(heatMove(data, 0, 2, 'ArrowLeft')).toEqual({ row: 0, col: 0 })
    expect(heatMove(data, 0, 0, 'ArrowDown')).toEqual({ row: 2, col: 0 })
    expect(heatMove(data, 2, 0, 'ArrowUp')).toEqual({ row: 0, col: 0 })
    expect(heatMove(data, 1, 1, 'ArrowUp')).toBeNull()
    expect(heatMove(data, 2, 2, 'Home')).toEqual({ row: 2, col: 0 })
    expect(heatMove(data, 2, 0, 'End')).toEqual({ row: 2, col: 2 })
    expect(heatMove(data, 2, 2, 'End')).toBeNull()
    expect(heatMove(data, 0, 0, 'Enter')).toBeNull()
  })
})

describe('render: steps and tones from the data-viz palette (D1)', () => {
  it('a measured cell takes a step class, a null stays hatched, and no literal colour is written', () => {
    const html = render(h(Heatmap, { data: [[0, 5, 10, null]], rowLabels: ['Mon'] }))
    expect(html).toContain('class="nds-heat-cell s1"')
    expect(html).toContain('class="nds-heat-cell s3"')
    expect(html).toContain('class="nds-heat-cell s5"')
    expect(html).toContain('class="nds-heat-cell is-empty"')
    expect(html).not.toContain('rgba(')
    expect(html).not.toContain('style="background')
  })
  it('cellTone paints a status tone instead of the step; undefined keeps the step; a null is not asked', () => {
    const asked: Array<number | null> = []
    const html = render(
      h(Heatmap, {
        data: [[2, 8, null]],
        rowLabels: ['SKU'],
        cellTone: (_r: number, _c: number, v: number) => {
          asked.push(v)
          return v > 5 ? 'bad' : undefined
        },
      }),
    )
    expect(asked).toEqual([2, 8])
    expect(html).toContain('class="nds-heat-cell" data-tone="bad"')
    expect(html).toContain('class="nds-heat-cell s2"')
  })
  it('a pressable cell keeps its tone', () => {
    const html = render(h(Heatmap, { data: [[3]], rowLabels: ['A'], onCellClick: () => {}, label: 'Map', cellTone: () => 'good' as const }))
    expect(html).toContain('class="nds-heat-cell is-button" data-tone="good"')
  })
  it('the stylesheet maps every step and tone to its --nds-viz role, and the file is a client module', () => {
    const css = readFileSync(new URL('../styles/components.css', import.meta.url), 'utf8')
    for (let n = 1; n <= 5; n++) expect(css).toContain(`.nds-heat-cell.s${n} { background: var(--nds-viz-seq-${n}); }`)
    for (const t of ['good', 'warn', 'bad', 'neutral']) expect(css).toContain(`.nds-heat-cell[data-tone='${t}'] { background: var(--nds-viz-${t}); }`)
    const tsx = readFileSync(new URL('./Heatmap.tsx', import.meta.url), 'utf8')
    expect(tsx.startsWith("'use client'")).toBe(true)
  })
})
