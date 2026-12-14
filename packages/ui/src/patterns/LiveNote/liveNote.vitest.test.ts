import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LiveNote } from './LiveNote'
import { LIVE_NOTE_LABELS } from './LiveNoteLabels'
import { liveNoteState, liveNoteTime, liveNoteWords, romeClock } from './liveNoteModel'

/** ISR v2 LiveNote — "Updated 10:42 · live" + Refresh (boards I01–I07, S01–S19, R01–R19; states S14, R02, I48). */
// 14 Dec 2026 is CET (UTC+1): 09:42Z is 10:42 in Rome.
const AT = Date.parse('2026-12-14T09:42:00Z')
const NOW = AT + 30_000
const words = (input: Parameters<typeof liveNoteState>[0]) => liveNoteWords(liveNoteState(input), LIVE_NOTE_LABELS, input.now).text

describe('liveNoteState and words', () => {
  it('live: green dot, "Updated 10:42 · live"', () => {
    const s = liveNoteState({ updatedAt: AT, live: true, now: NOW })
    expect(s).toMatchObject({ kind: 'live', tone: 'good' })
    expect(words({ updatedAt: AT, live: true, now: NOW })).toBe('Updated 10:42 · live')
  })
  it('polling: no "live" word, the check interval instead', () => {
    expect(liveNoteState({ updatedAt: AT, live: false, now: NOW }).tone).toBe('warn')
    expect(words({ updatedAt: AT, live: false, now: NOW })).toBe('Updated 10:42 · checking every 30 s')
    expect(liveNoteWords(liveNoteState({ updatedAt: AT, live: false, now: NOW }), LIVE_NOTE_LABELS, NOW, 60).text).toBe('Updated 10:42 · checking every 60 s')
  })
  it('stale after 2 min, even while live: how old, in min, h, d', () => {
    expect(liveNoteState({ updatedAt: AT, live: true, now: AT + 120_000 }).kind).toBe('live')
    expect(liveNoteState({ updatedAt: AT, live: true, now: AT + 120_001 }).kind).toBe('stale')
    expect(words({ updatedAt: AT, live: true, now: AT + 30 * 60_000 })).toBe('Updated 10:42 · 30 min old')
    expect(words({ updatedAt: AT, live: false, now: AT + 125 * 60_000 })).toBe('Updated 10:42 · 2 h old')
    // Another Rome day: the date comes with the time.
    expect(words({ updatedAt: AT, live: true, now: AT + 3 * 24 * 3_600_000 })).toBe('Updated 14 Dec 10:42 · 3 d old')
  })
  it('refresh failed and offline win over stale and live', () => {
    expect(words({ updatedAt: AT, live: true, failed: true, now: AT + 3_600_000 })).toBe('Updated 10:42 · refresh failed')
    expect(words({ updatedAt: AT, live: true, failed: true, offline: true, now: NOW })).toBe('Updated 10:42 · offline')
    expect(liveNoteState({ updatedAt: AT, live: true, failed: true, now: NOW }).tone).toBe('warn')
  })
  it('before the first answer: Reading… or Not read yet, no dot', () => {
    expect(liveNoteState({ updatedAt: null, live: true, reading: true, now: NOW })).toMatchObject({ kind: 'reading', tone: 'none' })
    expect(words({ updatedAt: null, live: true, reading: true, now: NOW })).toBe('Reading…')
    expect(words({ updatedAt: undefined, live: false, now: NOW })).toBe('Not read yet')
  })
  it('before the clock is read nothing is stale (server render = first client render)', () => {
    expect(liveNoteState({ updatedAt: AT - 86_400_000, live: true, now: null }).kind).toBe('live')
  })
  it('times: ms, Date or ISO; Europe/Rome HH:MM across summer time', () => {
    expect(liveNoteTime(new Date(AT))).toBe(AT)
    expect(liveNoteTime('2026-12-14T09:42:00Z')).toBe(AT)
    expect(liveNoteTime('nope')).toBeNull()
    expect(romeClock(Date.parse('2026-07-01T08:05:00Z'), Date.parse('2026-07-01T09:00:00Z'))).toBe('10:05')
    expect(romeClock(Date.parse('2026-12-13T23:30:00Z'), Date.parse('2026-12-14T00:10:00Z'))).toBe('00:30')
  })
})

describe('LiveNote markup', () => {
  it('the note and a 32 px Refresh icon button, as on the boards', () => {
    const html = render(h(LiveNote, { updatedAt: AT, live: true, now: NOW, onRefresh: () => {} }))
    expect(html).toContain('Updated 10:42 · live')
    expect(html).toContain('data-tone="good"')
    expect(html).toContain('aria-label="Refresh"')
    expect(html).toContain('nds-live-note-refresh')
    expect(html).toContain('title="Live: changes arrive on their own (events)')
  })
  it('reading: the button is held and busy; failed: words + the button still there', () => {
    const busy = render(h(LiveNote, { updatedAt: AT, live: true, now: NOW, reading: true, onRefresh: () => {} }))
    expect(busy).toContain('aria-busy="true"')
    expect(busy).toContain('aria-disabled="true"')
    expect(busy).toContain('nds-live-note-spin')
    const failed = render(h(LiveNote, { updatedAt: AT, live: true, now: NOW, failed: true, onRefresh: () => {} }))
    expect(failed).toContain('refresh failed')
    expect(failed).toContain('aria-label="Refresh"')
  })
  it('touch makes the button a 44 px target; no onRefresh, no button; labels translate', () => {
    expect(render(h(LiveNote, { updatedAt: AT, live: true, now: NOW, touch: true, onRefresh: () => {} }))).toContain(' touch')
    expect(render(h(LiveNote, { updatedAt: AT, live: true, now: NOW }))).not.toContain('<button')
    const it = render(h(LiveNote, { updatedAt: AT, live: true, now: NOW, labels: { updated: (t: string) => `Aggiornato ${t}`, live: 'in diretta' } }))
    expect(it).toContain('Aggiornato 10:42 · in diretta')
  })
})
