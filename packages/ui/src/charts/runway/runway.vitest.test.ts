import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FBA_SEND_DEFAULTS, fbaNeed } from '@nexus/shared/fba-send-qty'
import { RunwayChart } from './RunwayChart'
import { RUNWAY_PHONE_MAX, RUNWAY_WIDE_METRICS, coverDay, drawdown, moveCursor, runwayTagInside, runwayTagLayout, runwayTicksOut, runwayView, type RunwayBand, type RunwayTagBox } from './runwayModel'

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

describe('phone tag spacing (2026-12-14, ISR v2, boards R04 / R16WindowPhone)', () => {
  // The board's SKU window at 390: a plot of 340 × 140 px, horizon 110, target 35, cover now day 3, after day 79.
  const plot = { width: 340, height: 140 }
  const px = (day: number) => (day / 110) * 340
  const target: RunwayTagBox = { key: 'target', x: px(35), y: 9.5, align: 'end', dx: -2, chars: 'PO lands · day 35'.length, fixed: true }
  const now: RunwayTagBox = { key: 'now', x: px(3), y: 140 - 12, align: 'start', dx: 4, chars: 'Now · out from day 3'.length, room: 340 - px(3) - 8 }
  const after: RunwayTagBox = { key: 'after', x: px(79), y: 140 - 50, align: 'end', chars: 'With this PO · out day 79'.length }
  const gap: RunwayTagBox = { key: 'gap', x: px(35), y: 0.5697 * 140, align: 'start', dx: 4, chars: 'PO 168'.length }
  const oos: RunwayTagBox = { key: 'oos', x: px(3), y: 140 - 30, align: 'start', dx: 2, chars: 'Out 32 d before the PO lands'.length }
  const tops = (layout: Map<string, number | null>, keys: string[]) => keys.map((key) => layout.get(key))

  it('tags that keep their gap stay where they are; the target words never move', () => {
    const layout = runwayTagLayout([target, now], plot)
    expect(tops(layout, ['target', 'now'])).toEqual([9.5, 128])
  })
  it('a tag that would touch one already placed moves by whole lines (up first): at least 6 px between any two', () => {
    const layout = runwayTagLayout([target, now, after, gap, oos], plot)
    expect(layout.get('now')).toBe(128)
    expect(layout.get('after')).toBe(90)
    // "PO 168" sat on "With this PO" (80 vs 90): one line up.
    expect(layout.get('gap')).toBeCloseTo(0.5697 * 140 - 21, 5)
    // "Out 32 d before" sat 2 px over "Now" and under "After": no free line left in 140 px → for a screen reader only
    // (the board's phone window says it in the flag under the chart).
    expect(layout.get('oos')).toBeNull()
    const placed = [now, after, gap].map((tag) => layout.get(tag.key)!)
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) expect(Math.abs(placed[i]! - placed[j]!)).toBeGreaterThanOrEqual(15 + 6)
  })
  it('a taller plot gives the dropped tag a line of its own', () => {
    const layout = runwayTagLayout([target, now, after, gap, { ...oos, y: 200 - 30 }].map((tag) => (tag.key === 'now' ? { ...tag, y: 188 } : tag)), { width: 340, height: 200 })
    expect(layout.get('oos')).not.toBeNull()
  })
  it('the phone width is the stylesheet\'s container width; the server draw keeps the 1440 places', () => {
    expect(RUNWAY_PHONE_MAX).toBe(480)
    const css = readFileSync(new URL('./runway.css', import.meta.url), 'utf8')
    expect(css).toContain(`@container nds-runway (max-width: ${RUNWAY_PHONE_MAX}px)`)
    const html = render(h(RunwayChart, { label: 'Runway', speed: 0.8, onHand: 4, send: { units: 38, arriveDay: 9 }, targetDays: 51, horizon: 65 }))
    expect(html).not.toMatch(/--y:[\d.]+px/)
    expect(html).not.toContain('nds-runway-tag nds-vh')
    // The page's reading order stays: the send, out before, now, after.
    expect([...html.matchAll(/data-line="(\w+)"/g)].map((m) => m[1])).toEqual(['gap', 'oos', 'now', 'after'])
  })
})

describe('words stay inside the plot and off each other at every width (2026-12-15)', () => {
  const tag = (key: string, x: number, y: number, align: RunwayTagBox['align'], text: string, dx = 0): RunwayTagBox => ({ key, x, y, align, dx, chars: text.length })
  it('words past the left or the right edge move in by just that much; words inside do not move', () => {
    // The FBA SKU window at 390, 0 at Amazon: "After send · out day 9" ends at day 9 of 65 and began 98 px left of the plot.
    const after = runwayTagInside(tag('after', (9 / 65) * 358, 90, 'end', 'After send · out day 9'), 358)
    expect(after.left).toBe(0)
    expect(after.shift).toBeGreaterThan(90)
    const cap = runwayTagInside(tag('cap', 300, 60, 'start', 'Capped at 40 · IT-MAIN free stock', 4), 358)
    expect(cap.left + cap.width).toBeCloseTo(358, 5)
    expect(cap.shift).toBeLessThan(0)
    expect(runwayTagInside(tag('gap', 100, 60, 'start', 'Send 48', 4), 358)).toMatchObject({ left: 104, shift: 0 })
  })
  it('two words pushed to the same edge take two lines', () => {
    const layout = runwayTagLayout([tag('now', 0, 128, 'start', 'Now · out of stock from day 0', 4), tag('after', 50, 120, 'end', 'After send · out day 9')], { width: 340, height: 140 })
    expect(Math.abs(layout.get('now')! - layout.get('after')!)).toBeGreaterThanOrEqual(21)
  })
  it('wider than a phone: the 1440 places stay (18 px apart), only words on each other move', () => {
    const plot = { width: 548, height: 160 }
    const now = tag('now', 34, 148, 'start', 'Now · out of stock from day 4', 4), oos = tag('oos', 34, 130, 'start', 'Out 5 d before the send lands', 2)
    const kept = runwayTagLayout([now, oos], plot, RUNWAY_WIDE_METRICS)
    expect([kept.get('now'), kept.get('oos')]).toEqual([148, 130])
    const moved = runwayTagLayout([{ ...tag('target', 130, 9.5, 'end', 'Target 21 d', -2), fixed: true }, tag('band-1', 100, 9.5, 'start', 'Low', 2)], plot, RUNWAY_WIDE_METRICS)
    expect(moved.get('target')).toBe(9.5)
    expect(moved.get('band-1')).toBe(25.5)
  })
  it('the axis: today and the horizon stay; a target or quarter day that would touch another is left out', () => {
    const ticks = [{ day: 0, kind: 'start' as const, chars: 5 }, { day: 22, kind: 'minor' as const, chars: 6 }, { day: 21, kind: 'target' as const, chars: 6 }, { day: 87, kind: 'end' as const, chars: 6 }]
    expect([...runwayTicksOut(ticks, 87, 1040)]).toEqual([22])
    expect([...runwayTicksOut([{ ...ticks[0]! }, { ...ticks[2]!, day: 2 }, ticks[3]!], 87, 548)]).toEqual([2])
  })
})
