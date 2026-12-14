import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FBA_SEND_DEFAULTS, fbaNeed } from '@nexus/shared/fba-send-qty'
import { RunwayChart } from './RunwayChart'
import { coverDay, drawdown, moveCursor, runwayView, type RunwayBand } from './runwayModel'

/** D5 — RunwayChart: days of FBA stock; geometry in the model, words in HTML, bands from the host. */
const BANDS: RunwayBand[] = [
  { until: 14, tone: 'bad', label: 'Restock alert' },
  { until: 28, tone: 'warn', label: 'Low-stock fee' },
  { until: 51, tone: 'neutral', label: '' },
  { until: 999, tone: 'good', label: 'Covered' },
]

describe('runway model', () => {
  it('draws down by speed, steps up on an inbound day, never below 0', () => {
    const line = drawdown(10, 2, [{ day: 3, units: 5 }], 8)
    expect(line).toEqual([10, 8, 6, 9, 7, 5, 3, 1, 0])
    expect(drawdown(3, 2, [], 4)).toEqual([3, 1, 0, 0, 0])
    expect(coverDay([3, 1, 0, 0])).toBe(2)
    expect(coverDay([3, 1, 0, 5, 0], 3)).toBe(4)
    expect(coverDay([3, 2])).toBeNull()
  })
  it('the after-send line jumps by the send on its day; out-of-stock days before it are counted', () => {
    const v = runwayView({ speed: 0.8, onHand: 4, send: { units: 38, arriveDay: 9 }, targetDays: 51, bands: BANDS, horizon: 65 })
    expect(v.coverNow).toBe(5)
    expect(v.gapDays).toBe(4)
    expect(v.oos).toEqual({ from: 5, to: 65 })
    expect(v.after![9]).toBe(38)
    expect(v.zoneNow?.label).toBe('Restock alert')
  })
  it('a cap splits the send into what goes and what is held back', () => {
    const v = runwayView({ speed: 1.4, onHand: 22, send: { units: 52, arriveDay: 9 }, cap: { units: 30, reason: 'IT-MAIN free stock' }, targetDays: 51, horizon: 65 })
    expect([v.sent, v.capped]).toEqual([30, 22])
    expect(v.yMax).toBeGreaterThanOrEqual(v.after![9] + 22)
  })
  it('need = ⌈speed × target⌉ − on hand − inbound, the @nexus/shared fbaNeed rule', () => {
    // fba-send-qty's own fixtures: AIREON 124 + 24 in transit at 5.4/day; GALE-M 11 at 5/day; GALE-L 12 + 10 at 1.2/day.
    const target = FBA_SEND_DEFAULTS.daysToAmazon + FBA_SEND_DEFAULTS.safetyDays + FBA_SEND_DEFAULTS.targetCoverDays
    for (const [available, inTransit, speed] of [[124, 24, 5.4], [11, 0, 5], [12, 10, 1.2], [249, 0, 3.5]]) {
      const shared = fbaNeed({ speed, available, inTransit, inPlansOrDrafts: 0, settings: { ...FBA_SEND_DEFAULTS } })
      expect(runwayView({ speed, onHand: available, inbound: inTransit ? [{ day: 4, units: inTransit }] : [], targetDays: target }).need).toBe(shared)
    }
  })
  it('horizon default = max(target + 14, cover + 7); bands clip to it; no bands = none assumed', () => {
    expect(runwayView({ speed: 1, onHand: 10, targetDays: 51 }).horizon).toBe(65)
    expect(runwayView({ speed: 1, onHand: 100, targetDays: 51 }).horizon).toBe(107)
    expect(runwayView({ speed: 1, onHand: 10, send: { units: 90, arriveDay: 9 }, targetDays: 51 }).horizon).toBe(107)
    const v = runwayView({ speed: 1, onHand: 10, targetDays: 51, bands: BANDS, horizon: 65 })
    expect(v.bands.map((b) => [b.from, b.to])).toEqual([[0, 14], [14, 28], [28, 51], [51, 65]])
    expect(runwayView({ speed: 1, onHand: 10, targetDays: 51 }).bands).toEqual([])
    expect(v.ticks.map((k) => [k.day, k.kind])).toEqual([[0, 'start'], [16, 'minor'], [51, 'target'], [65, 'end']])
    // A phone leaves out the target tick that would run into the end ("Day 51Day 65", fix batch V).
    expect(v.ticks.find((k) => k.kind === 'target')?.crowded).toBe(true)
    expect(v.ticks.filter((k) => k.crowded)).toHaveLength(1)
  })
  it('no sales = empty', () => {
    expect(runwayView({ speed: 0, onHand: 10, targetDays: 51 }).empty).toBe(true)
  })
  it('the keys move the day cursor: one, seven with Shift, the ends', () => {
    expect(moveCursor(null, 'ArrowRight', false, 65)).toBe(1)
    expect(moveCursor(20, 'ArrowLeft', true, 65)).toBe(13)
    expect(moveCursor(62, 'ArrowRight', true, 65)).toBe(65)
    expect(moveCursor(3, 'ArrowLeft', true, 65)).toBe(0)
    expect(moveCursor(3, 'End', false, 65)).toBe(65)
    expect(moveCursor(3, 'Home', false, 65)).toBe(0)
    expect(moveCursor(3, 'x', false, 65)).toBeNull()
  })
})

describe('RunwayChart', () => {
  const props = { label: 'Runway GALE-JKT-BLK-L', speed: 1.6, onHand: 38, inbound: [{ day: 6, units: 10 }], send: { units: 48, arriveDay: 9 }, targetDays: 51, bands: BANDS, horizon: 65 }
  it('one Tab stop on the plot; both lines labelled; the send; the band and target words', () => {
    const html = render(h(RunwayChart, props))
    expect(html).toContain('class="nds-runway" data-size="md" role="group" aria-label="Runway GALE-JKT-BLK-L"')
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).toContain('aria-keyshortcuts="ArrowLeft ArrowRight Home End"')
    expect(html).toContain('<polyline class="nds-runway-now"')
    expect(html).toContain('<polyline class="nds-runway-after"')
    expect(html).toContain('data-line="now"')
    expect(html).toContain('>After send · ')
    expect(html).toContain('>Send 48</span>')
    expect(html).toContain('>Restock alert</span>')
    expect(html).toContain('>Target 51 d</span>')
    expect(html).not.toMatch(/<text/)
  })
  it('a visually hidden table says the numbers', () => {
    const html = render(h(RunwayChart, props))
    expect(html).toContain('<table class="nds-vh"><caption>Runway GALE-JKT-BLK-L</caption>')
    expect(html).toContain('<th scope="col">After send</th>')
  })
  it('capped: the hatch and its reason; out before the send lands', () => {
    const capped = render(h(RunwayChart, { ...props, onHand: 22, speed: 1.4, inbound: [], send: { units: 52, arriveDay: 9 }, cap: { units: 30, reason: 'IT-MAIN free stock' } }))
    expect(capped).toContain('class="nds-runway-cap"')
    expect(capped).toContain('Capped at 30 · IT-MAIN free stock')
    const oos = render(h(RunwayChart, { ...props, onHand: 4, speed: 0.8, inbound: [], send: { units: 38, arriveDay: 9 } }))
    expect(oos).toContain('Out 4 d before the send lands')
    expect(oos).toContain('class="nds-runway-oos"')
  })
  it('row size: no Tab stop, no axis, no live line, the send tag stays', () => {
    const html = render(h(RunwayChart, { ...props, size: 'row' }))
    expect(html).toContain('data-size="row"')
    expect(html).not.toContain('tabindex')
    expect(html).not.toContain('nds-runway-axis')
    expect(html).not.toContain('aria-live')
    expect(html).toContain('>Send 48</span>')
  })
  it('no sales: the reason, no line', () => {
    const html = render(h(RunwayChart, { ...props, speed: 0, emptyText: 'No Amazon IT sales in the last 30 days.' }))
    expect(html).toContain('<p class="nds-runway-empty" style="margin:0">No Amazon IT sales in the last 30 days.</p>')
    expect(html).not.toContain('<svg')
  })
  it('no bands given: no band drawn, no legend', () => {
    const html = render(h(RunwayChart, { ...props, bands: undefined }))
    expect(html).not.toContain('nds-runway-band')
    expect(html).not.toContain('nds-runway-legend')
  })
  it('the stylesheet is the kit (tokens only, non-scaling strokes)', () => {
    const css = readFileSync(new URL('./runway.css', import.meta.url), 'utf8')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).toContain('vector-effect: non-scaling-stroke;')
  })
})

describe('phone fixes (fix batch V)', () => {
  it('the "Now" words right of their line get the room up to the plot end and wrap there', () => {
    const html = render(h(RunwayChart, { label: 'Runway', speed: 3.9, onHand: 195, targetDays: 51, horizon: 90 }))
    expect(html).toMatch(/data-line="now" style="[^"]*--room:calc\(100% - [\d.]+% - 8px\)/)
    const css = readFileSync(new URL('./runway.css', import.meta.url), 'utf8')
    expect(css).toContain(".nds-runway-tag[style*='--room']")
    expect(css).toContain('.nds-runway-tick.is-crowded')
  })
})
