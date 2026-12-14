import { readFileSync } from 'node:fs'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StageBar, type StageSegment } from './StageBar'
import { bracketLines, flowTabStop, flowView, meterView, moveStage, nextStage, sharePercents, shareTabStop, shareView } from './stageBarModel'

/** D2 — StageBar: share (chips are the controls), meter (parts against max), flow (the pipeline strip). */
const Link = ({ href, children, ref: _ref, ...rest }: { href: string; children?: ReactNode; ref?: unknown }) => h('a', { href, ...rest }, children)

const DUE: StageSegment[] = [
  { id: 'overdue', label: 'Overdue', value: 2, tone: 'bad' },
  { id: 'today', label: 'Today', value: 4, tone: 'warn' },
  { id: 'tomorrow', label: 'Tomorrow', value: 3, tone: 'seq-4' },
  { id: 'week', label: 'This week', value: 2, tone: 'seq-3' },
  { id: 'later', label: 'Later', value: 0, tone: 'seq-2', heldReason: 'No orders due later' },
  { id: 'none', label: 'No ship-by date', value: 1, tone: 'neutral' },
]

describe('share model', () => {
  it('shares are whole percents by largest remainder; equal counts always get equal percents', () => {
    expect(sharePercents([2, 4, 3, 2, 0, 1])).toEqual([17, 33, 25, 17, 0, 8])
    expect(sharePercents([1, 1, 1])).toEqual([33, 33, 33])
    expect(sharePercents([2, 2, 9])).toEqual([15, 15, 70])
    expect(sharePercents([0, 0])).toEqual([0, 0])
    for (const vals of [[1, 2, 3, 4, 5, 6], [99, 1, 0], [2, 3, 3, 4]]) {
      expect(sharePercents(vals).reduce((a, b) => a + b, 0)).toBe(100)
    }
    // Ties: the sum may stay under 100, never over, and never more than the tie group could not take.
    for (const vals of [[1, 1, 1], [7, 7, 7, 7, 7, 7], [2, 2, 9], [5, 5, 5, 1]]) {
      const pct = sharePercents(vals)
      const sum = pct.reduce((a, b) => a + b, 0)
      expect(sum).toBeLessThanOrEqual(100)
      expect(sum).toBeGreaterThan(100 - vals.length)
      vals.forEach((v, i) => vals.forEach((w, j) => { if (v === w) expect(pct[i]).toBe(pct[j]) }))
    }
  })
  it('a part with nothing is held; negatives and NaN count as 0; all zero is empty', () => {
    const view = shareView([{ id: 'a', value: 3 }, { id: 'b', value: 0 }, { id: 'c', value: -2 }, { id: 'd', value: Number.NaN }])
    expect(view.parts.map((p) => p.held)).toEqual([false, true, true, true])
    expect(view.parts.map((p) => p.tone)).toEqual(['cat-1', 'cat-2', 'cat-3', 'cat-4'])
    expect(shareView([{ id: 'a', value: 0 }]).empty).toBe(true)
  })
  it('pressing toggles; pressing the pressed one clears; a held one changes nothing', () => {
    expect(nextStage(null, 'a')).toBe('a')
    expect(nextStage('a', 'a')).toBeNull()
    expect(nextStage('a', 'b')).toBe('b')
    expect(nextStage('a', 'b', true)).toBe('a')
  })
  it('the keys move one or to the ends; other keys are not ours', () => {
    expect(moveStage(2, 'ArrowLeft', 6)).toBe(1)
    expect(moveStage(0, 'ArrowLeft', 6)).toBe(0)
    expect(moveStage(5, 'ArrowRight', 6)).toBe(5)
    expect(moveStage(3, 'Home', 6)).toBe(0)
    expect(moveStage(3, 'End', 6)).toBe(5)
    expect(moveStage(3, 'a', 6)).toBeNull()
    expect(moveStage(0, 'End', 0)).toBeNull()
  })
  it('the Tab stop is the pressed chip, else the first part not held', () => {
    const parts = [{ id: 'a', held: true }, { id: 'b', held: false }, { id: 'c', held: false }]
    expect(shareTabStop(parts, null)).toBe(1)
    expect(shareTabStop(parts, 'c')).toBe(2)
    expect(shareTabStop(parts, 'zz')).toBe(1)
    expect(shareTabStop([], null)).toBe(-1)
  })
})

describe('StageBar share', () => {
  const html = render(h(StageBar, { label: 'Due', title: 'Due', summary: h('b', null, '12'), noun: 'orders', segments: DUE, onSelect: () => {} }))
  it('draws the kit markup: a hidden bar of parts sized by --v, the chips the controls', () => {
    expect(html).toContain('class="nds-stagebar" data-variant="share" data-size="md" role="group" aria-label="Due"')
    expect(html).toContain('<div class="nds-stagebar-bar" aria-hidden="true">')
    expect(html).toContain('<span class="nds-stagebar-seg" data-tone="bad" style="--v:2" title="Overdue: 2"></span>')
    expect(html).toContain('aria-label="Overdue: 2 orders, 17 %"')
    expect(html).toContain('<span class="nds-stagebar-pct">17 %</span>')
  })
  it('a zero part has no sliver; its chip is held, says why, and is never disabled', () => {
    expect(html.match(/nds-stagebar-seg/g)).toHaveLength(5)
    expect(html).toContain('<span class="nds-tooltip"><button type="button" class="nds-stagebar-chip" data-tone="seq-2" aria-disabled="true" aria-description="No orders due later"')
    expect(html).not.toContain('disabled=""')
  })
  it('one Tab stop; aria-pressed only with onSelect', () => {
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(5)
    const pressed = render(h(StageBar, { label: 'Due', segments: DUE, selected: 'today', onSelect: () => {} }))
    expect(pressed).toContain('data-selected=""')
    expect(pressed).toContain('class="nds-stagebar-seg is-on" data-tone="warn"')
    expect(pressed).toMatch(/aria-pressed="true" aria-label="Today: 4, 33 %" tabindex="0"/)
    const legend = render(h(StageBar, { label: 'Today', segments: DUE.slice(0, 2), size: 'sm' }))
    expect(legend).not.toContain('aria-pressed')
    expect(legend).not.toContain('tabindex')
    expect(legend).toContain('data-size="sm"')
    expect(legend).toContain('<span class="nds-stagebar-chip" data-tone="bad">')
  })
  it('link chips open a page: no aria-pressed', () => {
    const links = render(h(StageBar, { label: 'eBay IT uploads', linkAs: Link, segments: [{ id: 's', label: 'Sent', value: 3, tone: 'good', href: '#sent' }, { id: 'f', label: 'Failed', value: 2, tone: 'bad', href: '#failed' }] }))
    expect(links).toContain('<a href="#sent" class="nds-stagebar-chip" data-tone="good" tabindex="0" aria-label="Sent: 3, 60 %">')
    expect(links).not.toContain('aria-pressed')
  })
  it('all zero is one line; loading says "…"; failed says "—", never 0', () => {
    const zero = render(h(StageBar, { label: 'Due', segments: DUE.map((s) => ({ ...s, value: 0 })), labels: { empty: 'No orders to ship in this tab' } }))
    expect(zero).toContain('nds-stagebar-bar is-empty')
    expect(zero).toContain('No orders to ship in this tab')
    expect(zero).not.toContain('nds-stagebar-chip')
    const loading = render(h(StageBar, { label: 'Due', segments: DUE, status: 'loading' }))
    expect(loading).toContain('aria-busy="true"')
    expect(loading).toContain('<span class="nds-stagebar-n">…</span>')
    const failed = render(h(StageBar, { label: 'Due', segments: DUE, status: 'failed' }))
    expect(failed).toContain('<span class="nds-stagebar-n">—</span>')
    expect(failed).not.toContain('<span class="nds-stagebar-n">0</span>')
  })
})

describe('StageBar share: several pressed, the phone row, the head alone (Ship queue Due / Today bars)', () => {
  it('a list of picks presses each; a press sends the chip id (the host toggles), the Tab stop is the first pressed', () => {
    const multi = render(h(StageBar, { label: 'Due', segments: DUE, selected: ['today', 'week'], onSelect: () => {} }))
    expect(multi.match(/aria-pressed="true"/g)).toHaveLength(2)
    expect(multi.match(/nds-stagebar-seg is-on/g)).toHaveLength(2)
    expect(multi).toMatch(/aria-pressed="true" aria-label="Today: 4, 33 %" tabindex="0"/)
    expect(render(h(StageBar, { label: 'Due', segments: DUE, selected: [], onSelect: () => {} }))).not.toContain('data-selected')
  })
  it('phone="scroll" marks the share row; headOnly draws the head alone with the summary title', () => {
    expect(render(h(StageBar, { label: 'Due', segments: DUE, phone: 'scroll' }))).toContain('data-phone="scroll"')
    const head = render(h(StageBar, { label: 'Today', title: 'Today', summary: '2 shipped', summaryTitle: 'Today: 2 shipped', segments: DUE, headOnly: true }))
    expect(head).toContain('<span class="nds-stagebar-sum" title="Today: 2 shipped">2 shipped</span>')
    expect(head).not.toContain('nds-stagebar-bar')
    expect(head).not.toContain('nds-stagebar-chip')
  })
})

describe('flow node width (lead 12-14: "2 orders · 2 parcels" whole at 1440)', () => {
  const css = readFileSync(new URL('./stage-bar.css', import.meta.url), 'utf8')
  it('a node is never narrower than its words; under 1100 px the second line wraps to two lines', () => {
    expect(css).toMatch(/\.nds-stagebar-flow \{[^}]*grid-auto-columns: minmax\(min-content, 1fr\);/)
    expect(css).toMatch(/@container nds-stagebar \(max-width: 1100px\) \{[^@]*-webkit-line-clamp: 2;/)
  })
})

describe('meter', () => {
  it('rest = max − sum; over max has no rest; markers clamp to the bar', () => {
    const m = meterView([{ id: 'a', value: 4 }, { id: 'b', value: 1 }], 7, [{ at: 5, label: 'Goal' }, { at: 99, label: 'Far' }, { at: -3, label: 'Low' }])
    expect([m.sum, m.rest, m.scale, m.over]).toEqual([5, 2, 7, false])
    expect(m.markers.map((x) => [x.at, x.edge])).toEqual([[71.43, null], [100, 'end'], [0, 'start']])
    const o = meterView([{ id: 'w', value: 26.4 }], 23)
    expect([o.over, o.rest, o.scale]).toEqual([true, 0, 26.4])
    expect(o.overBy).toBeCloseTo(3.4)
    expect(meterView([{ id: 'a', value: 3 }], undefined).rest).toBe(0)
  })
  it('renders role="img" with its words as its name, the rest as track and the marker words', () => {
    const html = render(h(StageBar, { variant: 'meter', label: 'Pick list PL-0912', max: 7, markers: [{ at: 4, label: 'Goal 4' }], segments: [{ id: 'p', label: 'picked', value: 4, tone: 'good' }, { id: 's', label: 'short', value: 1, tone: 'bad' }] }))
    expect(html).toContain('role="img" aria-label="Pick list PL-0912: 4 picked · 1 short · 2 open of 7"')
    expect(html).toContain('<span class="nds-stagebar-rest" style="--v:2"></span>')
    expect(html).toContain('class="nds-stagebar-marker" style="--at:57.14%"')
    expect(html).toContain('<span class="nds-stagebar-mark" style="--at:57.14%">Goal 4</span>')
    expect(html).not.toContain('tabindex')
    const over = render(h(StageBar, { variant: 'meter', label: 'Box 2 weight', max: 23, segments: [{ id: 'w', label: 'kg', value: 26, tone: 'bad' }] }))
    expect(over).toContain('<span class="is-over">26 kg · 3 over 23</span>')
    expect(over).not.toContain('nds-stagebar-rest')
  })
  it('a gap part is track before the next part, left out of the words; a marker with no words draws no marks row', () => {
    const html = render(h(StageBar, { variant: 'meter', label: 'Sendcloud', max: 720, markers: [{ at: 348, label: '' }], segments: [{ id: 'g', label: '', value: 420, gap: true }, { id: 'w', label: 'pickup', value: 120, tone: 'seq-1' }] }))
    expect(html).toContain('<span class="nds-stagebar-rest" style="--v:420"></span><span class="nds-stagebar-seg" data-tone="seq-1" style="--v:120"></span><span class="nds-stagebar-rest" style="--v:180"></span>')
    expect(html).toContain('aria-label="Sendcloud: 120 pickup · 180 open of 720"')
    expect(html).toContain('class="nds-stagebar-marker" style="--at:48.33%"')
    expect(html).not.toContain('nds-stagebar-marks')
  })
  it('bare: only the marker words (a shared axis), hidden from a screen reader, no bar and no words', () => {
    const html = render(h(StageBar, { variant: 'meter', bare: true, label: 'Time', max: 720, segments: [], markers: [{ at: 0, label: '08:00' }, { at: 720, label: '20:00' }] }))
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('<span class="nds-stagebar-mark is-start" style="--at:0%">08:00</span>')
    expect(html).not.toContain('nds-stagebar-bar')
    expect(html).not.toContain('nds-stagebar-words')
  })
})

const PIPE: StageSegment[] = [
  { id: 'exceptions', label: 'Exceptions', value: 1, tone: 'bad', branch: true, href: '#x' },
  { id: 'queue', label: 'Queue', value: 16, late: 2, href: '#q' },
  { id: 'pick', label: 'To pick', value: 4, late: 1, href: '#p' },
  { id: 'pack', label: 'To pack', value: 0, href: '#k' },
  { id: 'packed', label: 'Packed, no label', value: 1, href: '#l' },
  { id: 'hold', label: 'On hold', value: 3, sub: '2 orders · 1 parcel', branch: true, href: '#h' },
  { id: 'tracking', label: 'Tracking', value: null, why: 'Nexus answered 503', branch: true, href: '#t' },
]

describe('flow', () => {
  it('main nodes first with chevrons; branch nodes last, the first after a divider', () => {
    const nodes = flowView(PIPE)
    expect(nodes.map((n) => n.id)).toEqual(['queue', 'pick', 'pack', 'packed', 'exceptions', 'hold', 'tracking'])
    expect(nodes.map((n) => n.next)).toEqual([true, true, true, false, false, false, false])
    expect(nodes.map((n) => n.branchStart)).toEqual([false, false, false, false, true, false, false])
    expect(nodes.map((n) => n.state)).toEqual(['ready', 'ready', 'zero', 'ready', 'ready', 'ready', 'unknown'])
    expect(flowView(PIPE, 'loading').every((n) => n.state === 'loading')).toBe(true)
    expect(flowView(PIPE, 'failed').every((n) => n.state === 'unknown')).toBe(true)
    expect(flowTabStop(nodes, 'pick')).toBe(1)
    expect(flowTabStop(nodes, null)).toBe(0)
    expect(bracketLines(nodes, 'pick', 'packed')).toEqual({ from: 2, to: 5 })
    expect(bracketLines(nodes, 'pick', 'hold')).toBeNull()
  })
  it('renders the strip: links, the current node, late words, a node not read, one Tab stop', () => {
    const html = render(h(StageBar, { variant: 'flow', label: 'Outbound flow', current: 'queue', linkAs: Link, segments: PIPE, bracket: { from: 'pick', to: 'packed', words: 'Label to buy 5' } }))
    expect(html).toContain('<nav class="nds-stagebar" data-variant="flow" aria-label="Outbound flow"><ol class="nds-stagebar-flow">')
    expect(html).toContain('<li data-next=""><a href="#q" class="nds-stagebar-node" aria-label="Queue: 16, 2 late" aria-current="page" tabindex="0">')
    expect(html).toContain('<span class="nds-stagebar-late">2 late</span>')
    expect(html).toContain('class="nds-stagebar-node is-zero"')
    expect(html).toContain('<li class="is-branch-start"><a href="#x" class="nds-stagebar-node" data-tone="bad" aria-label="Exceptions: 1"')
    expect(html).toContain('aria-label="On hold: 3, 2 orders · 1 parcel"')
    expect(html).toContain('class="nds-stagebar-node is-unknown" aria-label="Tracking: not read, Nexus answered 503" title="Nexus answered 503"')
    expect(html).toContain('<li class="nds-stagebar-bracket" style="--from:2;--to:5">Label to buy 5</li>')
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).not.toContain('nds-stagebar-edge')
  })
  it('phone="scroll" marks the row and draws the red edge dot for a red node', () => {
    const html = render(h(StageBar, { variant: 'flow', label: 'Outbound flow', phone: 'scroll', linkAs: Link, segments: PIPE }))
    expect(html).toContain('data-phone="scroll"')
    expect(html).toContain('<span class="nds-stagebar-edge" aria-hidden="true"></span>')
  })
  it('buttons with onSelect, no href', () => {
    const html = render(h(StageBar, { variant: 'flow', label: 'Lifecycle', onSelect: () => {}, segments: [{ id: 'a', label: 'Draft', value: 2 }, { id: 'b', label: 'Shipped', value: 1 }] }))
    expect(html).toContain('<button class="nds-stagebar-node" aria-label="Draft: 2" tabindex="0" type="button">')
  })
})

describe('stylesheet (the kit, unchanged)', () => {
  const css = readFileSync(new URL('./stage-bar.css', import.meta.url), 'utf8')
  it('has the 2 px gap between parts and the 44 px phone rule (every pressable chip, Owner 12-14)', () => {
    expect(css).toMatch(/\.nds-stagebar-bar \{[^}]*gap: 2px;/)
    expect(css).toMatch(/@media \(max-width: 760px\) \{\s*\.nds-stagebar \.nds-stagebar-chip:not\(span\) \{\s*min-height: 44px;/)
    expect(css).toMatch(/\.nds-stagebar\[data-phone='scroll'\] \.nds-stagebar-flow \{[^}]*overflow-x: auto;/)
  })
  it('uses only --nds-* tokens (no raw hex)', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})

describe('flow: a node not counted still says its line (Outbound visual pass, board O32 "Held stock — not logged yet")', () => {
  const segs: StageSegment[] = [
    { id: 'hold', label: 'Held stock', value: null, sub: 'not logged yet' },
    { id: 'rule', label: 'Rule', value: 6, sub: '2 rules on' },
  ]
  it('on a read that answered: "—" and the line', () => {
    const html = render(h(StageBar, { variant: 'flow', label: 'How a warehouse is chosen', segments: segs }))
    expect(html).toMatch(/is-unknown[^]*not logged yet/)
    expect(html).toContain('2 rules on')
  })
  it('a failed read says no line', () => {
    const html = render(h(StageBar, { variant: 'flow', label: 'How a warehouse is chosen', segments: segs, status: 'failed' }))
    expect(html).not.toContain('not logged yet')
    expect(html).not.toContain('2 rules on')
  })
})

describe('share percent (Outbound visual pass, Tracking channel cards)', () => {
  const segs: StageSegment[] = [{ id: 'sent', label: 'Sent', value: 1, tone: 'good' }, { id: 'failed', label: 'Failed', value: 2, tone: 'bad' }]
  it('shows each chip\'s share by default', () => {
    expect(render(h(StageBar, { label: 'eBay', segments: segs }))).toContain('nds-stagebar-pct')
  })
  it('percent={false}: a counts-only legend', () => {
    const html = render(h(StageBar, { label: 'eBay', segments: segs, percent: false, size: 'sm' }))
    expect(html).not.toContain('nds-stagebar-pct')
    expect(html).toContain('<span class="nds-stagebar-n">2</span>')
  })
})
