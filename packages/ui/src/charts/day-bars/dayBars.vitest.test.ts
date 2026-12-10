import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DayBars } from './DayBars'
import { dayBarsView, moveDay, tabStop } from './dayBarsModel'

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
})
