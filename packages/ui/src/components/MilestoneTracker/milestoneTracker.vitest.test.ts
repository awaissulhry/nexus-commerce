import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { MilestoneTracker } from './MilestoneTracker'
import { MILESTONE_TRACKER_LABELS } from './MilestoneTrackerLabels'
import { milestoneCurrentIndex, milestoneViews, promiseMoves, type MilestoneStep } from './milestoneTrackerModel'

/** B-W2b-155 — MilestoneTracker: customer-word steps with dates, the current step, the promise and how it moved. */
const ORDER: MilestoneStep[] = [
  { id: 'REQUESTED', label: 'Requested', state: 'done', date: '1 Nov' },
  { id: 'CONFIRMED', label: 'Confirmed', state: 'done', date: '2 Nov' },
  { id: 'IN_PRODUCTION', label: 'In production', state: 'todo', current: true, expected: '12 Nov' },
  { id: 'READY', label: 'Ready', state: 'todo' },
  { id: 'SHIPPED', label: 'Shipped', state: 'partly', date: '5 Nov' },
  { id: 'DELIVERED', label: 'Delivered', state: 'skipped' },
]

describe('milestoneCurrentIndex', () => {
  it('the step marked current wins (the API\'s `current`, or state current)', () => {
    expect(milestoneCurrentIndex(ORDER)).toBe(2)
    expect(milestoneCurrentIndex([{ id: 'a', label: 'a', state: 'done' }, { id: 'b', label: 'b', state: 'current' }])).toBe(1)
  })
  it('else the first step to come after the last one reached; none when everything after it is done or skipped', () => {
    expect(milestoneCurrentIndex([{ id: 'a', label: 'a', state: 'done' }, { id: 'b', label: 'b', state: 'todo' }, { id: 'c', label: 'c', state: 'todo' }])).toBe(1)
    expect(milestoneCurrentIndex([{ id: 'a', label: 'a', state: 'done' }, { id: 'b', label: 'b', state: 'done' }])).toBe(-1)
    expect(milestoneCurrentIndex([{ id: 'a', label: 'a', state: 'todo' }])).toBe(0)
    expect(milestoneCurrentIndex([])).toBe(-1)
  })
})

describe('milestoneViews', () => {
  it('each step in words: done on a day, partly, now with an estimate (never a promise), skipped', () => {
    expect(milestoneViews(ORDER, MILESTONE_TRACKER_LABELS).map((v) => [v.shown, v.detail])).toEqual([
      ['done', 'Done · 1 Nov'],
      ['done', 'Done · 2 Nov'],
      ['current', 'Now · Usually by 12 Nov'],
      ['todo', 'To come'],
      ['partly', 'Partly · 5 Nov'],
      ['skipped', 'Skipped'],
    ])
  })
})

describe('promiseMoves', () => {
  it('counts moves, not the first date set', () => {
    expect(promiseMoves({ date: '14 Nov', history: [{ on: '1 Nov', to: '10 Nov' }, { on: '3 Nov', from: '10 Nov', to: '14 Nov', reason: 'Material delivery late' }] })).toBe(1)
    expect(promiseMoves({ date: '14 Nov' })).toBe(0)
    expect(promiseMoves(null)).toBe(0)
  })
})

describe('MilestoneTracker markup', () => {
  const html = renderToStaticMarkup(
    createElement(MilestoneTracker, {
      steps: ORDER,
      label: 'Avanzamento dell’ordine',
      promise: { date: '14 nov', history: [{ on: '1 nov', to: '10 nov' }, { on: '3 nov', from: '10 nov', to: '14 nov', reason: 'Consegna dei materiali in ritardo' }] },
      labels: { moved: (n: number) => `Data spostata ${n} volte`, promised: (d: string) => `Promessa per il ${d}` },
    }),
  )
  it('an ordered list named by the page; the current step is aria-current="step"', () => {
    expect(html).toContain('<ol class="nds-milestones-list" aria-label="Avanzamento dell’ordine">')
    expect(html).toMatch(/<li class="nds-milestone" data-state="current" aria-current="step">.*In production/)
    expect((html.match(/aria-current="step"/g) ?? []).length).toBe(1)
  })
  it('every state is a word as well as a mark', () => {
    for (const word of ['Done · 1 Nov', 'Now · Usually by 12 Nov', 'To come', 'Partly · 5 Nov', 'Skipped']) expect(html).toContain(word)
    expect(html).toMatch(/<span class="nds-milestone-mark" aria-hidden="true">/)
  })
  it('the promise with its history in a disclosure, the reason with each move', () => {
    expect(html).toContain('Promessa per il 14 nov')
    expect(html).toContain('<summary>Data spostata 1 volte</summary>')
    expect(html).toContain('1 nov: set to 10 nov')
    expect(html).toContain('3 nov: 10 nov → 14 nov')
    expect(html).toContain('Consegna dei materiali in ritardo')
  })
  it('compact: dots, the current step\'s name and its place, the full list for a screen reader', () => {
    const compact = renderToStaticMarkup(createElement(MilestoneTracker, { steps: ORDER, layout: 'compact' }))
    expect(compact).toContain('data-layout="compact"')
    expect((compact.match(/class="nds-milestones-dot"/g) ?? []).length).toBe(6)
    expect(compact).toContain('In production')
    expect(compact).toContain('Step 3 of 6')
    expect(compact).toContain('<ol class="nds-vh" aria-label="Progress">')
  })
  it('compact is no size container (in a row\'s flex line it would shrink to nothing)', () => {
    const css = readFileSync(fileURLToPath(new URL('./milestoneTracker.css', import.meta.url)), 'utf8')
    expect(css).toMatch(/\.nds-milestones\[data-layout='compact'\] \{\s*container-type: normal;/)
  })
  it('no steps: nothing', () => {
    expect(renderToStaticMarkup(createElement(MilestoneTracker, { steps: [] }))).toBe('')
  })
})

/** Outbound visual pass D3 — per step `since`, `late` and `yourTurn`. */
describe('MilestoneTracker since / late / yourTurn', () => {
  const steps = [
    { id: 'p', label: 'Packed', state: 'done' as const, date: '7 Dec' },
    { id: 's', label: 'Shipped', state: 'done' as const, date: '7 Dec' },
    { id: 'f', label: 'First scan', state: 'current' as const, since: '51 h in this step', late: 'Late: 27 h over 24 h' },
    { id: 'd', label: 'Delivered', state: 'todo' as const, expected: '10 Dec', yourTurn: true },
  ]
  it('the view carries the late words and one line with since and late', async () => {
    const { milestoneViews } = await import('./milestoneTrackerModel')
    const { MILESTONE_TRACKER_LABELS } = await import('./MilestoneTrackerLabels')
    const v = milestoneViews(steps, MILESTONE_TRACKER_LABELS)
    expect(v[2].late).toBe('Late: 27 h over 24 h')
    expect(v[2].line).toBe('First scan: Now, 51 h in this step, Late: 27 h over 24 h')
    expect(v[3].line).toBe('Delivered: Usually by 10 Dec, Your turn')
    expect(v[0].late).toBeNull()
    expect(v[0].line).toBe('Packed: Done · 7 Dec')
    expect(milestoneViews([{ id: 'x', label: 'X', state: 'current', late: true }], MILESTONE_TRACKER_LABELS)[0].late).toBe('Late')
  })
  it('horizontal: the late step is marked, has the icon and the words; since and the tag are drawn', async () => {
    const { MilestoneTracker } = await import('./MilestoneTracker')
    const html = renderToStaticMarkup(createElement(MilestoneTracker, { steps, layout: 'horizontal', label: 'Where it is' }))
    expect(html).toContain('<li class="nds-milestone" data-state="current" data-late="" aria-current="step">')
    expect(html).toContain('lucide-triangle-alert')
    expect(html).toContain('<span class="nds-milestone-since">51 h in this step</span><span class="nds-milestone-late"><svg')
    expect(html).toContain('Late: 27 h over 24 h</span>')
    expect(html).toContain('<span class="nds-milestone-label">Delivered</span><span class="nds-tag warning nds-milestone-turn">Your turn</span>')
  })
  it('compact: the late dot, the icon and the words beside the step; a screen reader hears the whole line', async () => {
    const { MilestoneTracker } = await import('./MilestoneTracker')
    const html = renderToStaticMarkup(createElement(MilestoneTracker, { steps, layout: 'compact', label: 'Where it is' }))
    expect(html).toContain('<span class="nds-milestones-dot" data-state="current" data-late=""></span>')
    expect(html).toMatch(/<span class="nds-milestones-now-of">Step 3 of 4<\/span><span class="nds-milestone-late"><svg[^]*?<\/svg>Late: 27 h over 24 h<\/span>/)
    expect(html).toContain('<li aria-current="step">First scan: Now, 51 h in this step, Late: 27 h over 24 h</li>')
    const onTime = renderToStaticMarkup(createElement(MilestoneTracker, { steps: [{ id: 'a', label: 'Shipped', state: 'current', since: '6 h' }], layout: 'compact' }))
    expect(onTime).toContain('<span class="nds-milestone-since">6 h</span>')
  })
  it('a step without the new fields draws exactly as before', async () => {
    const { MilestoneTracker } = await import('./MilestoneTracker')
    const plain = [{ id: 'a', label: 'Packed', state: 'done' as const, date: '7 Dec' }, { id: 'b', label: 'Shipped', state: 'todo' as const }]
    const html = renderToStaticMarkup(createElement(MilestoneTracker, { steps: plain, layout: 'horizontal' }))
    expect(html).not.toMatch(/data-late|nds-milestone-since|nds-milestone-late|nds-milestone-turn/)
    expect(renderToStaticMarkup(createElement(MilestoneTracker, { steps: plain, layout: 'compact' }))).toContain('<li>Packed: Done · 7 Dec</li>')
  })
})

describe('compact in a grid row (Outbound Shipments, board O19c / O19d)', () => {
  const steps = (states: MilestoneStep['state'][], since?: string): MilestoneStep[] =>
    ['Created', 'Packed', 'Label', 'Shipped', 'First scan', 'Delivered'].map((label, i) => ({ id: label, label, state: states[i], since: i === states.length - 1 ? since : undefined }))

  it('stepOf={false}: no "Step n of 6"; the name and its since stay', () => {
    const html = renderToStaticMarkup(createElement(MilestoneTracker, { steps: steps(['done', 'done', 'todo', 'todo', 'todo', 'todo']).map((x, i) => (i === 2 ? { ...x, since: '3 h' } : x)), layout: 'compact', stepOf: false }))
    expect(html).toContain('<span class="nds-milestones-now-label">Label</span>')
    expect(html).toContain('3 h')
    expect(html).not.toContain('nds-milestones-now-of')
  })

  it('every step done: the last step is named with its since, every dot done, no step count', () => {
    const html = renderToStaticMarkup(createElement(MilestoneTracker, { steps: steps(['done', 'done', 'done', 'done', 'done', 'done'], '2 days'), layout: 'compact' }))
    expect(html).toContain('<span class="nds-milestones-now-label">Delivered</span>')
    expect(html).toContain('2 days')
    expect(html).not.toContain('nds-milestones-now-of')
    expect((html.match(/data-state="done"/g) ?? []).length).toBe(6)
  })
})

/** 2026-12-14 (ISR v2, boards I12 / I12b) — `hideStateWords`: no visible Done / Now / To come; the note in that line. */
describe('hideStateWords (Inbound window, boards I12 / I12b)', () => {
  const steps: MilestoneStep[] = [
    { id: 'e', label: 'Expected', state: 'done', date: '21 Nov', note: 'PO sent 21 Nov' },
    { id: 't', label: 'In transit', state: 'current', note: 'Shipped 3 Dec · DHL', since: '11 d', late: '3 d past ETA' },
    { id: 'r', label: 'Receiving', state: 'todo', note: 'ETA Fri 11 Dec' },
    { id: 'q', label: 'Quality check', state: 'todo' },
  ]
  const html = renderToStaticMarkup(createElement(MilestoneTracker, { steps, layout: 'horizontal', label: 'Where it is', hideStateWords: true }))

  it('the note sits in the detail line, as on the board; no separate note line', () => {
    expect(html).toContain('<span class="nds-milestone-label">Expected</span><span class="nds-vh">Done · 21 Nov</span><span class="nds-milestone-detail">PO sent 21 Nov</span>')
    expect(html).toContain('<span class="nds-milestone-detail">Shipped 3 Dec · DHL</span><span class="nds-milestone-since">11 d</span><span class="nds-milestone-late">')
    expect(html).not.toContain('nds-milestone-note')
  })
  it('no visible state words; a screen reader still hears each state', () => {
    expect(html).not.toMatch(/class="nds-milestone-detail">(Done|Now|To come)/)
    expect(html).toContain('<span class="nds-vh">Now</span>')
    expect(html).toContain('<span class="nds-vh">To come</span>')
    // A step without a note: only the hidden state, no empty line.
    expect(html).toMatch(/<span class="nds-milestone-label">Quality check<\/span><span class="nds-vh">To come<\/span><\/span>/)
  })
  it('the mark, aria-current and late stay', () => {
    expect(html).toContain('<li class="nds-milestone" data-state="current" data-late="" aria-current="step">')
    expect((html.match(/class="nds-milestone-mark" aria-hidden="true"/g) ?? []).length).toBe(4)
  })
  it('default: unchanged (the state words show, the note on its own line)', () => {
    const plain = renderToStaticMarkup(createElement(MilestoneTracker, { steps, layout: 'horizontal' }))
    expect(plain).toContain('<span class="nds-milestone-detail">Done · 21 Nov</span>')
    expect(plain).toContain('<span class="nds-milestone-note">PO sent 21 Nov</span>')
    expect(plain).not.toContain('nds-vh')
  })
})
