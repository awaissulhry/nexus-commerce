import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AgeBar, DueCell, DueCellRenderer, dueWords } from './DueCell'
import { DUE_CELL_LABELS } from './DueCellLabels'
import { ageBar, dueComparator, dueDay, dueStatus, localToday } from './dueCellModel'

/** B-W2b-28 — DueCell: a due date as a tone and words, sorted by urgency. */
const today = '2026-11-03'

describe('dueStatus', () => {
  it('reads overdue, soon (today included), valid, needed, done and none', () => {
    expect(dueStatus('2026-10-31', { today })).toEqual({ tone: 'overdue', days: -3 })
    expect(dueStatus('2026-11-03', { today })).toEqual({ tone: 'soon', days: 0 })
    expect(dueStatus({ due: '2026-11-15' }, { today })).toEqual({ tone: 'soon', days: 12 })
    expect(dueStatus('2027-03-12', { today })).toMatchObject({ tone: 'valid' })
    expect(dueStatus({ due: '2026-11-15' }, { today, soonDays: 7 })).toMatchObject({ tone: 'valid' })
    expect(dueStatus({ state: 'needed' }, { today })).toEqual({ tone: 'needed', days: null })
    expect(dueStatus({ state: 'done', due: '2026-01-01' }, { today })).toEqual({ tone: 'done', days: null })
    expect(dueStatus(null, { today })).toEqual({ tone: 'none', days: null })
  })
  it('counts calendar days with no clock: an ISO instant uses its date, a DST change does not shift a day, a bad date is none', () => {
    expect(dueStatus('2026-11-04T23:30:00+01:00', { today })).toMatchObject({ days: 1 })
    expect(dueStatus('2027-03-29', { today: '2027-03-27' })).toMatchObject({ days: 2 })
    expect(dueDay('2026-02-30')).toBeNull()
    expect(dueStatus('soon', { today }).tone).toBe('none')
    expect(localToday(new Date(2026, 10, 3, 23, 59))).toBe('2026-11-03')
  })
})

describe('dueComparator', () => {
  it('sorts most urgent first: most overdue, needed, soonest, valid, done, none', () => {
    const values = [null, { state: 'done' }, '2027-03-12', '2026-11-15', { state: 'needed' }, '2026-10-31', '2026-09-01', '2026-11-03']
    const sorted = [...values].sort(dueComparator({ today }))
    expect(sorted).toEqual(['2026-09-01', '2026-10-31', { state: 'needed' }, '2026-11-03', '2026-11-15', '2027-03-12', { state: 'done' }, null])
  })
})

describe('DueCell', () => {
  const fmt = (d: string) => `[${d}]`
  it('says each tone in words', () => {
    const w = (v: unknown) => dueWords(dueStatus(v, { today }), v, DUE_CELL_LABELS, fmt)
    expect(w('2026-10-31')).toBe('Overdue by 3 days')
    expect(w('2026-11-02')).toBe('Overdue by 1 day')
    expect(w('2026-11-03')).toBe('Due today')
    expect(w('2026-11-04')).toBe('Due tomorrow')
    expect(w('2026-11-15')).toBe('Due in 12 days')
    expect(w('2027-03-12')).toBe('Valid until [2027-03-12]')
    expect(w({ state: 'needed' })).toBe('Needed')
    expect(w({ state: 'done', doneOn: '2026-11-01T10:00:00Z' })).toBe('Done [2026-11-01]')
    expect(w({ state: 'done' })).toBe('Done')
    expect(w(undefined)).toBe('—')
  })
  it('draws an icon and the words with the tone; the grid renderer passes its params through', () => {
    const html = render(h(DueCell, { value: '2026-10-31', today }))
    expect(html).toContain('data-tone="overdue"')
    expect(html).toContain('<svg')
    expect(html).toContain('Overdue by 3 days')
    expect(render(h(DueCell, { value: '2027-03-12', today }))).toContain('Valid until 12 Mar 2027')
    expect(render(h(DueCellRenderer, { value: { state: 'needed' }, today, labels: { needed: 'Da fare' } }))).toContain('Da fare')
  })
})

/** Outbound visual pass D3 — DueCell `variant="bar"`: the lateness bar of a ship-by column. */
describe('DueCell variant bar', () => {
  const now = '2026-12-14T12:00:00Z'
  const today = '2026-12-14'
  it('dueBar: red fill = hours late over 72, capped at 72 h; amber = share of the last 24 h used', async () => {
    const { dueBar } = await import('./dueCellModel')
    expect(dueBar({ due: '2026-12-13T15:00:00Z' }, { now, today })).toEqual({ tone: 'overdue', days: -1, hours: 21, fill: 29, capped: false })
    expect(dueBar({ due: '2026-12-10T12:00:00Z' }, { now, today })).toMatchObject({ tone: 'overdue', hours: 96, fill: 100, capped: true })
    expect(dueBar({ due: '2026-12-11T12:00:00Z' }, { now, today })).toMatchObject({ fill: 100, capped: true })
    expect(dueBar({ due: '2026-12-14T15:00:00Z' }, { now, today })).toEqual({ tone: 'soon', days: 0, hours: 3, fill: 88, capped: false })
    expect(dueBar({ due: '2026-12-15T09:00:00Z' }, { now, today })).toMatchObject({ tone: 'soon', days: 1, hours: 21, fill: 13 })
    // Late by the clock on the same day: overdue, not "due today".
    expect(dueBar({ due: '2026-12-14T09:00:00Z' }, { now, today })).toMatchObject({ tone: 'overdue', days: 0, hours: 3 })
    expect(dueBar({ due: '2027-03-01T09:00:00Z' }, { now, today })).toMatchObject({ tone: 'valid', fill: 0 })
    expect(dueBar(null, { now, today })).toEqual({ tone: 'none', days: null, hours: null, fill: null, capped: false })
    expect(dueBar({ due: '2026-12-10', state: 'done' }, { now, today }).fill).toBeNull()
  })
  it('draws the board markup: words, then the bar; the capped end; no bar without a date', async () => {
    const { DueCell } = await import('./DueCell')
    const late = render(h(DueCell, { value: { due: '2026-12-13T15:00:00Z' }, variant: 'bar', now, today }))
    expect(late).toMatch(/^<span class="nds-duecell" data-tone="overdue" data-variant="bar"><svg[^]*?<\/svg><span class="nds-duecell-words">21h late<\/span><span class="nds-duecell-bar" aria-hidden="true"><span class="nds-duecell-fill" style="--fill:29%"><\/span><\/span><\/span>$/)
    const capped = render(h(DueCell, { value: '2026-12-10T12:00:00Z', variant: 'bar', now, today }))
    expect(capped).toContain('4d late</span><span class="nds-duecell-bar is-capped" aria-hidden="true">')
    const soon = render(h(DueCell, { value: '2026-12-14T15:00:00Z', variant: 'bar', now, today }))
    expect(soon).toContain('Today, 3h left')
    expect(render(h(DueCell, { value: '2026-12-15T09:00:00Z', variant: 'bar', now, today }))).toContain('Tomorrow, 21h')
    const none = render(h(DueCell, { value: null, variant: 'bar', now, today, labels: { none: 'No ship-by date' } }))
    expect(none).toBe('<span class="nds-duecell" data-tone="none" data-variant="bar"><span class="nds-duecell-words">No ship-by date</span></span>')
  })
  it('the default variant is unchanged (no data-variant, no bar)', async () => {
    const { DueCell } = await import('./DueCell')
    const html = render(h(DueCell, { value: '2026-12-10', today }))
    expect(html).not.toMatch(/data-variant|nds-duecell-bar/)
    expect(html).toContain('Overdue by 4 days')
  })
})

describe('AgeBar (board O15aPackHome: how long a picked parcel has waited)', () => {
  it('words the age in hours and minutes, fills relative to the oldest, amber from 2 h', () => {
    expect(ageBar(130, 130)).toEqual({ words: '2 h 10', fill: 100, tone: 'soon' })
    expect(ageBar(95, 130)).toEqual({ words: '1 h 35', fill: 73, tone: 'none' })
    expect(ageBar(40, 130)).toEqual({ words: '40 min', fill: 31, tone: 'none' })
    expect(ageBar(-3, 0)).toEqual({ words: '0 min', fill: 0, tone: 'none' })
    expect(ageBar(30, 40, 30).tone).toBe('soon')
  })

  it('draws the DueCell bar markup with its words said once', () => {
    const html = render(h(AgeBar, { minutes: 130, oldestMinutes: 130, prefix: 'Oldest wait ', title: 'Picked at 11:55' }))
    expect(html).toContain('data-tone="soon"')
    expect(html).toContain('data-variant="bar"')
    expect(html).toContain('aria-label="Oldest wait 2 h 10"')
    expect(html).toContain('--fill:100%')
  })

  it('words: the host units replace "2 h 10"; fill and tone stay the bar ones', () => {
    const html = render(h(AgeBar, { minutes: 3000, oldestMinutes: 3000, prefix: 'Oldest wait ', words: '2 d' }))
    expect(html).toContain('aria-label="Oldest wait 2 d"')
    expect(html).toContain('data-tone="soon"')
    expect(html).toContain('--fill:100%')
  })
})

describe('DueCell bar — an age against an hour limit (Shipments Problem, board O20)', () => {
  it('lateInHours: "51h late", never "2d late"; the title is the whole words', () => {
    const now = '2026-12-09T12:00:00Z'
    const html = render(h(DueCell, { value: { due: '2026-12-07T09:00:00Z' }, variant: 'bar', now, lateInHours: true, labels: { lateHours: (n: number) => `${n} h` }, title: 'No pickup for 51 h (limit 48 h)' }))
    expect(html).toContain('<span class="nds-duecell-words">51 h</span>')
    expect(html).toContain('title="No pickup for 51 h (limit 48 h)"')
    expect(render(h(DueCell, { value: { due: '2026-12-07T09:00:00Z' }, variant: 'bar', now }))).toContain('2d late')
  })
})
