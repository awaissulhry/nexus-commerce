import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MetricStrip, type Metric } from './MetricStrip'
import { metricTrendShown } from './metricStripModel'

/** Outbound visual pass D3 — MetricStrip `trend`: a fluid Sparkline in the tile; without it the tile is unchanged. */
describe('metricTrendShown', () => {
  it('draws a trend only with two or more readings', () => {
    expect(metricTrendShown(undefined)).toBe(false)
    expect(metricTrendShown({ values: [], label: 'x' })).toBe(false)
    expect(metricTrendShown({ values: [4, null], label: 'x' })).toBe(false)
    expect(metricTrendShown({ values: [4, null, 6], label: 'x' })).toBe(true)
  })
})

describe('MetricStrip trend', () => {
  const base: Metric = { label: 'Shipped · 14 days', value: '212', delta: { value: '+8%', positive: true } }
  it('puts a fluid sparkline with its name in the tile body, after the delta', () => {
    const html = render(h(MetricStrip, { metrics: [{ ...base, trend: { values: [9, 15, 21], label: 'Shipped per day, 14 days' } }] }))
    expect(html).toContain('<span class="nds-metric-trend"><span class="nds-spark is-fluid" role="img" aria-label="Shipped per day, 14 days: 3 readings, low 9, high 21, now 21"')
    expect(html.indexOf('class="dlt up"')).toBeLessThan(html.indexOf('nds-metric-trend'))
    // A count per day moves between readings: a line, not a step (no repeated x for a hold).
    expect(html).toMatch(/<path class="nds-spark-line" d="M [\d.]+ [\d.]+ L [\d.]+ [\d.]+ L [\d.]+ [\d.]+"/)
  })
  it('leaves a tile without a trend byte-for-byte as before', () => {
    const without = render(h(MetricStrip, { metrics: [base] }))
    const short = render(h(MetricStrip, { metrics: [{ ...base, trend: { values: [3], label: 'x' } }] }))
    expect(without).not.toContain('nds-metric-trend')
    expect(short).toBe(without)
    expect(without).toBe(
      '<div class="nds-metrics"><div class="nds-metric"><div class="lbl">Shipped · 14 days</div><div class="nds-metric-body"><div class="val">212</div><div class="dlt up">+8%</div></div></div></div>',
    )
  })
})
