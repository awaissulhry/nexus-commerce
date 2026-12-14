import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DayBars, type DayBarsDay } from './DayBars'
import { dayAt, dayBarsSignedView, dayBarsView, forecastStart, moveDay, tabStop } from './dayBarsModel'
import { DAY_BARS_LABELS } from './DayBarsLabels'

/** Outbound v2 analytics — DayBars: one bar per day on the busiest day's scale, one Tab stop, the day named in words. */
describe('dayBarsView', () => {
  it('scales to the busiest day, gives an empty day a 2 % stub and sums the days', () => {
    const view = dayBarsView([{ id: 'a', value: 3 }, { id: 'b', value: 21 }, { id: 'c', value: 0 }])
    expect(view.bars.map((b) => b.height)).toEqual([14, 100, 2])
    expect([view.busiest, view.total]).toEqual([21, 24])
  })
  it('an empty window draws stubs (no divide by zero); a negative or broken count is 0', () => {
    const view = dayBarsView([{ id: 'a', value: 0 }, { id: 'b', value: -4 }, { id: 'c', value: Number.NaN }])
    expect(view.bars.map((b) => [b.value, b.height])).toEqual([[0, 2], [0, 2], [0, 2]])
    expect([view.busiest, view.total]).toEqual([0, 0])
    expect(dayBarsView([])).toEqual({ bars: [], busiest: 0, total: 0 })
  })
})

describe('the keyboard', () => {
  it('arrows move a day, Home / End go to the ends, other keys are not the chart\'s', () => {
    expect(moveDay(5, 'ArrowLeft', 30)).toBe(4)
    expect(moveDay(0, 'ArrowLeft', 30)).toBe(0)
    expect(moveDay(29, 'ArrowRight', 30)).toBe(29)
    expect(moveDay(5, 'Home', 30)).toBe(0)
    expect(moveDay(5, 'End', 30)).toBe(29)
    expect(moveDay(5, 'Enter', 30)).toBeNull()
    expect(moveDay(0, 'End', 0)).toBeNull()
  })
  it('the Tab stop is the day pointed at, else the last day', () => {
    expect(tabStop(null, 30)).toBe(29)
    expect(tabStop(4, 30)).toBe(4)
    expect(tabStop(40, 30)).toBe(29)
    expect(tabStop(null, 0)).toBe(-1)
  })
})

describe('DayBars', () => {
  const days = [
    { id: '2026-12-08', value: 21, label: 'Yesterday, Tue 8 Dec: 21 shipped' },
    { id: '2026-12-09', value: 7, label: 'Today, Wed 9 Dec: 7 shipped' },
  ]
  it('is a named group of named bars, one of them a Tab stop, with the axis and the idle line', () => {
    const html = render(h(DayBars, { label: 'Shipments per day, 28 shipped', days, start: 'Tue 8 Dec', end: 'Today' }))
    expect(html).toContain('role="group" aria-label="Shipments per day, 28 shipped"')
    expect(html).toContain('aria-label="Yesterday, Tue 8 Dec: 21 shipped"')
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-label="Today, Wed 9 Dec: 7 shipped"[^>]*tabindex="0"/)
    expect(html).toContain('height:100%')
    expect(html).toContain('height:33%')
    expect(html).toContain('<span>Tue 8 Dec</span><span>Today</span>')
    expect(html).toContain('aria-live="polite">Point at a day to see its count.</div>')
  })
  it('takes its words from `labels` and draws no axis without words', () => {
    const html = render(h(DayBars, { label: 'x', days, labels: { idle: 'Punta un giorno.' } }))
    expect(html).toContain('Punta un giorno.')
    expect(html).not.toContain('nds-daybars-axis')
  })
  it('lets the host size the track; no height keeps the stylesheet default', () => {
    expect(render(h(DayBars, { label: 'x', days, height: 160 }))).toContain('style="--nds-daybars-height:160px"')
    expect(render(h(DayBars, { label: 'x', days, height: '8rem' }))).toContain('--nds-daybars-height:8rem')
    expect(render(h(DayBars, { label: 'x', days }))).not.toContain('--nds-daybars-height')
  })
  it('the stylesheet: a ring in the text colour, room for it, the host height', () => {
    const css = readFileSync(new URL('./day-bars.css', import.meta.url), 'utf8')
    expect(css).toContain('outline: 2px solid var(--nds-text)')
    expect(css).toContain('height: var(--nds-daybars-height, 120px)')
    expect(css).toContain('padding: var(--nds-space-8) var(--nds-space-4) var(--nds-space-4)')
    expect(css).not.toMatch(/outline:[^;]*--nds-focus-ring/)
  })
})

/** Outbound visual pass D3 — DayBars `keys` + `parts` (stacked) and `onPick` / `active` (click a day). */
describe('DayBars stacked + pick', () => {
  const keys = [{ id: 'onTime', label: 'On time', tone: 'cat-1' }, { id: 'late', label: 'Late', tone: 'bad' }] as const
  const days: DayBarsDay[] = [
    { id: '2026-12-02', value: 16, label: '2 Dec: 16 shipped, 0 late', parts: { onTime: 16, late: 0 } },
    { id: '2026-12-03', value: 21, label: '3 Dec: 21 shipped, 3 late', parts: { late: 3, onTime: 18 } },
    { id: '2026-12-04', value: 0, label: '4 Dec: 0 shipped, 0 late', parts: {} },
  ]
  it('stacks a day in the keys order, leaves out empty parts, and the shares fill the bar (sum 100)', async () => {
    const { dayBarsParts } = await import('./dayBarsModel')
    const parts = dayBarsParts({ late: 3, onTime: 18, other: 9 }, keys)
    expect(parts.map((p) => [p.id, p.value, p.hatch])).toEqual([['onTime', 18, false], ['late', 3, true]])
    expect(parts.reduce((a, p) => a + p.share, 0)).toBe(100)
    expect(dayBarsParts({ a: 1, b: 1, c: 1 }, [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]).map((p) => p.share)).toEqual([34, 33, 33])
    expect(dayBarsParts({ onTime: 0 }, keys)).toEqual([])
    expect(dayBarsParts(undefined, keys)).toEqual([])
  })
  it('press again clears; the picked day is the Tab stop', async () => {
    const { pickNext } = await import('./dayBarsModel')
    expect(pickNext('a', null)).toBe('a')
    expect(pickNext('a', 'a')).toBeNull()
    expect(pickNext('b', 'a')).toBe('b')
    expect(tabStop(null, 3, 1)).toBe(1)
    expect(tabStop(2, 3, 1)).toBe(2)
    expect(tabStop(null, 3, null)).toBe(2)
  })
  it('draws the key in words, stacked parts with tones, the late part hatched', () => {
    const html = render(h(DayBars, { label: 'Shipped per day', days, keys }))
    expect(html).toContain('<ul class="nds-daybars-key" aria-hidden="true"><li><span class="nds-daybars-swatch" data-tone="cat-1"></span>On time</li><li><span class="nds-daybars-swatch pattern-1" data-tone="bad"></span>Late</li></ul>')
    expect(html).toContain('<span class="nds-daybars-part" data-tone="cat-1" style="--v:18"></span><span class="nds-daybars-part pattern-1" data-tone="bad" style="--v:3"></span>')
    // Without onPick the bars stay pictures, not buttons.
    expect(html).not.toContain('<button')
    expect((html.match(/role="img"/g) ?? []).length).toBe(3)
  })
  it('with onPick: toggle buttons, the picked one pressed and the Tab stop, the track dims the rest', () => {
    const html = render(h(DayBars, { label: 'Shipped per day', days, keys, onPick: () => {}, active: '2026-12-03' }))
    expect((html.match(/<button type="button"/g) ?? []).length).toBe(3)
    expect(html).toContain('class="nds-daybars-track has-pick"')
    expect(html).toMatch(/<button type="button" aria-pressed="true" class="nds-daybars-bar is-stacked" style="height:100%" aria-label="3 Dec: 21 shipped, 3 late" title="3 Dec: 21 shipped, 3 late" tabindex="0"/)
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1)
    expect(html).not.toContain('role="img"')
    const none = render(h(DayBars, { label: 'Shipped per day', days, onPick: () => {}, active: null }))
    expect(none).not.toContain('has-pick')
    expect((none.match(/aria-pressed="false"/g) ?? []).length).toBe(3)
  })
  it('the stylesheet carries the stack, the dimmed rest and the hatch', () => {
    const css = readFileSync(new URL('./day-bars.css', import.meta.url), 'utf8')
    expect(css).toContain('.nds-daybars-track.has-pick .nds-daybars-bar:not([aria-pressed=\'true\'])')
    expect(css).toContain('.nds-daybars-part.pattern-1')
  })
})

describe('touch (R-V5): the whole track is the hit area', () => {
  it('dayAt: the day under a point, clamped to the ends; nothing without days or width', () => {
    expect(dayAt(0, 300, 90)).toBe(0)
    expect(dayAt(150, 300, 90)).toBe(45)
    expect(dayAt(299.9, 300, 90)).toBe(89)
    expect(dayAt(-5, 300, 90)).toBe(0)
    expect(dayAt(400, 300, 90)).toBe(89)
    expect(dayAt(10, 0, 90)).toBeNull()
    expect(dayAt(10, 300, 0)).toBeNull()
  })
  it('the touch words say tap, the pointer words point; the track slides sideways only', () => {
    expect(DAY_BARS_LABELS.idleTouch).toMatch(/^Tap/)
    expect(DAY_BARS_LABELS.idle).toMatch(/^Point/)
    const css = readFileSync(new URL('./day-bars.css', import.meta.url), 'utf8')
    expect(css).toContain('touch-action: pan-y')
  })
})

/** ISR v2 (boards R05 forecast, R12 cash flow, S15 insights) — the "today" marker and signed bars. */
describe('forecastStart (the marker)', () => {
  const ds = [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }, { id: 'd4' }]
  it('the marker stands before day `at`: that day and the later ones are the forecast', () => {
    expect(forecastStart(ds, 'd3')).toBe(2)
    expect(forecastStart(ds, 'd1')).toBe(0)
  })
  it('an `at` not in the days, or none, is no marker and no forecast', () => {
    expect(forecastStart(ds, 'nope')).toBe(-1)
    expect(forecastStart(ds, undefined)).toBe(-1)
    expect(forecastStart([], 'd1')).toBe(-1)
  })
})

describe('dayBarsSignedView', () => {
  it('one scale for both sides: the baseline sits between the highest and the lowest day', () => {
    const v = dayBarsSignedView([{ id: 'a', value: 30 }, { id: 'b', value: -10 }, { id: 'c', value: 15 }])
    expect(v.baseline).toBe(25)
    expect([v.most, v.least, v.total]).toEqual([30, -10, 35])
    expect(v.bars.map((b) => [b.height, b.bottom, b.negative])).toEqual([[75, 25, false], [25, 0, true], [37.5, 25, false]])
  })
  it('all positive: the baseline is the floor, like plain bars', () => {
    const v = dayBarsSignedView([{ id: 'a', value: 4 }, { id: 'b', value: 8 }])
    expect(v.baseline).toBe(0)
    expect(v.bars.map((b) => [b.height, b.bottom])).toEqual([[50, 0], [100, 0]])
  })
  it('all negative: the baseline is the top, the bars hang down from it', () => {
    const v = dayBarsSignedView([{ id: 'a', value: -5 }, { id: 'b', value: -20 }, { id: 'c', value: 0 }])
    expect(v.baseline).toBe(100)
    expect(v.bars.map((b) => [b.height, b.bottom, b.negative])).toEqual([[25, 75, true], [100, 0, true], [2, 98, false]])
  })
  it('zeros: stubs on the baseline; all zero (or broken) draws stubs on the floor, no divide by zero', () => {
    const mixed = dayBarsSignedView([{ id: 'a', value: 10 }, { id: 'b', value: 0 }, { id: 'c', value: -10 }])
    expect(mixed.bars[1]).toEqual({ id: 'b', value: 0, height: 2, bottom: 50, negative: false })
    const none = dayBarsSignedView([{ id: 'a', value: 0 }, { id: 'b', value: Number.NaN }])
    expect(none.baseline).toBe(0)
    expect(none.bars.map((b) => [b.value, b.height, b.bottom])).toEqual([[0, 2, 0], [0, 2, 0]])
    expect(dayBarsSignedView([])).toEqual({ bars: [], baseline: 0, most: 0, least: 0, total: 0 })
  })
  it('every bar stays inside the track (0–100 %)', () => {
    const v = dayBarsSignedView([{ id: 'a', value: 1000 }, { id: 'b', value: -1 }, { id: 'c', value: -0.001 }])
    for (const b of v.bars) {
      expect(b.bottom).toBeGreaterThanOrEqual(0)
      expect(b.bottom + b.height).toBeLessThanOrEqual(100)
    }
  })
})

describe('DayBars marker + signed', () => {
  const days: DayBarsDay[] = [
    { id: '2026-12-13', value: 5, label: 'Sun 13 Dec: 5 sold' },
    { id: '2026-12-14', value: 7, label: 'Today, Mon 14 Dec: 7 sold' },
    { id: '2026-12-15', value: 6, label: 'Tue 15 Dec: 6 forecast' },
    { id: '2026-12-16', value: 6, label: 'Wed 16 Dec: 6 forecast' },
  ]
  it('without marker or signed the markup is unchanged (no new classes or nodes)', () => {
    const html = render(h(DayBars, { label: 'x', days }))
    expect(html).not.toMatch(/is-forecast|has-marker|nds-daybars-marker|is-signed|nds-daybars-zero|bottom:/)
    expect(html).toContain('class="nds-daybars-track"')
  })
  it('draws the marker before day `at`, its words, the later days as forecast, and one Tab stop', () => {
    const html = render(h(DayBars, { label: 'Units a day', days, marker: { at: '2026-12-15', label: 'Today', forecastLabel: 'Forecast' } }))
    expect(html).toContain('class="nds-daybars-track has-marker"')
    expect(html).toMatch(/aria-label="Today, Mon 14 Dec: 7 sold"[^>]*><\/span><span class="nds-daybars-marker" aria-hidden="true"><span class="nds-daybars-marker-label">Today<\/span><span class="nds-daybars-marker-next">Forecast<\/span><\/span><span class="nds-daybars-bar is-forecast"[^>]*aria-label="Tue 15 Dec: 6 forecast"/)
    expect((html.match(/is-forecast/g) ?? []).length).toBe(2)
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1)
    expect((html.match(/role="img"/g) ?? []).length).toBe(4)
  })
  it('a marker naming no day draws nothing', () => {
    const html = render(h(DayBars, { label: 'x', days, marker: { at: 'nope', label: 'Today' } }))
    expect(html).not.toMatch(/has-marker|nds-daybars-marker|is-forecast/)
  })
  it('signed: a zero line, negative bars down in their own class, keys ignored', () => {
    const cash: DayBarsDay[] = [
      { id: 'w1', value: 30, label: 'Week 1: +€30', parts: { a: 30 } },
      { id: 'w2', value: -10, label: 'Week 2: −€10', parts: { a: 10 } },
    ]
    const html = render(h(DayBars, { label: 'Cash per week', days: cash, signed: true, keys: [{ id: 'a', label: 'A' }] }))
    expect(html).toContain('class="nds-daybars-track is-signed"')
    expect(html).toContain('<span class="nds-daybars-zero" aria-hidden="true" style="--z:25"></span>')
    expect(html).toMatch(/class="nds-daybars-bar is-signed" style="height:75%;bottom:25%"[^>]*aria-label="Week 1: \+€30"/)
    expect(html).toMatch(/class="nds-daybars-bar is-signed is-negative" style="height:25%;bottom:0%"[^>]*aria-label="Week 2: −€10"/)
    expect(html).not.toMatch(/nds-daybars-key|nds-daybars-part|is-stacked/)
  })
  it('the stylesheet: a dashed marker, outlined forecast, the danger tone below zero, tokens only', () => {
    const css = readFileSync(new URL('./day-bars.css', import.meta.url), 'utf8')
    expect(css).toContain('border-left: 1px dashed var(--nds-text-2)')
    expect(css).toContain('box-shadow: inset 0 0 0 1px var(--nds-primary)')
    expect(css).toContain('background: var(--nds-viz-bad)')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})
