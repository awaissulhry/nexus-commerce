import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CountMeter } from './CountMeter'
import { countMeterView } from './countMeterModel'

/** D4 — CountMeter: "3 of 5" as cells, dots or a ring; display only, said by role="meter". */
describe('countMeterView', () => {
  it('cells = max, done up to the value; negatives and NaN are 0; counts are whole', () => {
    const v = countMeterView(3, 5)
    expect(v.cells.map((c) => c.state)).toEqual(['done', 'done', 'done', 'todo', 'todo'])
    expect([v.now, v.over, v.overBy, v.wrong]).toEqual([3, false, 0, 0])
    expect(countMeterView(-2, Number.NaN)).toMatchObject({ value: 0, max: 0, now: 0, cells: [], arc: 0 })
    expect(countMeterView(2.7, 5.2)).toMatchObject({ value: 2, max: 5 })
  })
  it('over max: one cell per unit counted, the ARIA value clamped to max', () => {
    const v = countMeterView(6, 5)
    expect([v.cells.length, v.now, v.over, v.overBy]).toEqual([6, 5, true, 1])
  })
  it('the host items count the wrong units', () => {
    expect(countMeterView(2, 5, [{ state: 'done' }, { state: 'done' }, { state: 'wrong' }, { state: 'todo' }, { state: 'todo' }]).wrong).toBe(1)
  })
  it('dots = max tries; the ring arc for 0 / 3 of 5 / full / over', () => {
    expect(countMeterView(3, 8).dots.filter((d) => d === 'done')).toHaveLength(3)
    expect(countMeterView(0, 5).arc).toBe(0)
    expect(countMeterView(3, 5).arc).toBe(60)
    expect(countMeterView(5, 5).arc).toBe(100)
    expect(countMeterView(6, 5).arc).toBe(100)
    expect(countMeterView(1, 3).arc).toBe(33.3)
  })
})

describe('CountMeter', () => {
  it('cells: role="meter" with its value and words; the marks are hidden', () => {
    const html = render(h(CountMeter, { label: 'Units scanned', value: 3, max: 5 }))
    expect(html).toContain('class="nds-countmeter" data-shape="cells" data-size="md" role="meter" aria-valuenow="3" aria-valuemin="0" aria-valuemax="5" aria-valuetext="3 of 5" aria-label="Units scanned"')
    expect(html.match(/class="nds-countmeter-cell" data-state="done"/g)).toHaveLength(3)
    expect(html).toContain('<span class="nds-countmeter-words" aria-hidden="true"><b>3</b> of 5</span>')
    expect(html).not.toContain('tabindex')
  })
  it('a wrong unit is an × and words, not red alone', () => {
    const html = render(h(CountMeter, { label: 'Units scanned', value: 2, max: 5, items: [{ state: 'done' }, { state: 'done' }, { state: 'wrong', label: 'MOSS-BOOT-BRN-43' }, { state: 'todo' }, { state: 'todo' }] }))
    expect(html).toContain('aria-valuetext="2 of 5 · 1 wrong"')
    expect(html).toContain('data-state="wrong" title="MOSS-BOOT-BRN-43"><svg')
    expect(html).toContain('<span class="nds-countmeter-wrong">1 wrong</span>')
  })
  it('over max says "too many"; custom words keep their own text', () => {
    const html = render(h(CountMeter, { label: 'Units scanned', value: 6, max: 5 }))
    expect(html).toContain('data-over=""')
    expect(html).toContain('aria-valuenow="5"')
    expect(html).toContain('aria-valuetext="6 of 5 · 1 too many"')
    const custom = render(h(CountMeter, { label: 'Units scanned', value: 3, max: 5, words: h('b', null, '3 of 5 scanned'), wordsText: '3 of 5 scanned', tone: 'neutral', size: 'sm' }))
    expect(custom).toContain('data-size="sm" data-tone="neutral"')
    expect(custom).toContain('aria-valuetext="3 of 5 scanned"')
  })
  it('dots: one per try, and what comes after', () => {
    const html = render(h(CountMeter, { shape: 'dots', label: 'Tries', value: 3, max: 8, tone: 'neutral', after: h('span', { className: 'x' }, 'next try in 42 min') }))
    expect(html.match(/nds-countmeter-dot"/g)).toHaveLength(8)
    expect(html).toContain('<span class="x">next try in 42 min</span>')
  })
  it('ring: the arc on the track, the number in the middle; lg says "of 5" and hides the words', () => {
    const md = render(h(CountMeter, { shape: 'ring', label: 'Scanned', value: 3, max: 5 }))
    expect(md).toContain('<circle class="nds-countmeter-ring-fill" cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="60 100"></circle>')
    expect(md).toContain('<span class="nds-countmeter-ring-n">3/5</span>')
    expect(md).toContain('nds-countmeter-words')
    const zero = render(h(CountMeter, { shape: 'ring', label: 'Scanned', value: 0, max: 5 }))
    expect(zero).not.toContain('nds-countmeter-ring-fill')
    const lg = render(h(CountMeter, { shape: 'ring', size: 'lg', label: 'Scanned', value: 3, max: 5 }))
    expect(lg).toContain('<span class="nds-countmeter-ring-n">3<small>of 5</small></span>')
    expect(lg).not.toContain('nds-countmeter-words')
  })
  it('the stylesheet is the kit (tokens only; ring sizes 28 / 40 / 160)', () => {
    const css = readFileSync(new URL('./count-meter.css', import.meta.url), 'utf8')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    for (const px of ['28px', '40px', '160px']) expect(css).toContain(`width: ${px};`)
  })
})
