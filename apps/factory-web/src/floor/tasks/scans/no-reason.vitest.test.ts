import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NO_REASON_PAUSE as SERVER_NO_REASON } from '@nexus/factory-domain/production/events'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { PickerReason } from '../reasons/model'
import { afterPause, NO_REASON_PAUSE, NOT_STARTED, pauseWhyOf, type Timing } from './timing'
import { TimingPanel } from './view/TimingPanel'

/**
 * owr-s5-10 (lead 14's decision C; written, run at the end: Owner rule) — a Pause with no reason (the basket page's one tap, design
 * core.js:574) is kept by the server with ONE fixed code; every reader that shows a pause reason says "No reason given" for it, never
 * the code. On the floor that reader is the Operation screen's paused clock (TimingPanel). The old reason pick stays: a code of the
 * PAUSE list says its own words, the clock-out pause its own sentence.
 */

const PAUSED: Timing = { ...NOT_STARTED, state: 'PAUSED', mine: true, startedAt: '2026-11-30T08:00:00.000Z', secondsBefore: 600, pausedAt: '2026-11-30T08:10:00.000Z', actions: ['RESUME', 'PARTIAL', 'HAND_BACK'] }
const BREAK: PickerReason = { id: 'BREAK', list: 'PAUSE', code: 'BREAK', labelIt: 'Pausa caffè', labelEn: 'Coffee break', labelI18n: {}, icon: 'clock', colour: '#059669', photo: null, needsDetail: false, sortOrder: 1 }

const draw = (timing: Timing, locale: (typeof LOCALES)[number], reasons: readonly PickerReason[] = []) =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-scans']) }, createElement(TimingPanel, { timing, skewMs: 0, reasons })))

describe('owr-s5-10: a Pause with no reason says "No reason given"', () => {
  it('the floor\'s copy of the code is the server\'s one constant', () => {
    expect(NO_REASON_PAUSE).toBe(SERVER_NO_REASON)
    expect(NO_REASON_PAUSE).toMatch(/^\S+$/) // the timing guard's own rule (…_floor_work_w2b_guards), untouched
  })

  it('pauseWhyOf: clock-out first, then the one-tap Pause, then a reason of the list', () => {
    expect(pauseWhyOf({ ...PAUSED, pauseReasonCode: NO_REASON_PAUSE })).toBe('noReason')
    expect(pauseWhyOf({ ...PAUSED, pauseReasonCode: 'CLOCK_OUT', pausedAtClockOut: true })).toBe('clockOut')
    expect(pauseWhyOf({ ...PAUSED, pauseReasonCode: 'BREAK' })).toBe('row')
    expect(pauseWhyOf({ ...PAUSED, pauseReasonCode: null })).toBeNull()
  })

  it.each([
    ['en', 'No reason given'],
    ['it', 'Nessun motivo indicato'],
  ] as const)('the paused clock (%s) says the words, never the code', (locale, words) => {
    expect(messagesFor(locale, ['floor-scans'])['floor-scans']!['timing.noReason']).toBe(words)
    const html = draw({ ...PAUSED, pauseReasonCode: NO_REASON_PAUSE }, locale, [BREAK])
    expect(html).toContain(words)
    expect(html).not.toContain(NO_REASON_PAUSE)
    expect(html).not.toContain('timing.noReason')
  })

  it('a reason picked on the Operation screen keeps its own words; the clock-out pause its sentence', () => {
    const picked = draw(afterPause({ ...PAUSED, state: 'RUNNING', runningSince: '2026-11-30T08:05:00.000Z' }, 'BREAK', new Date('2026-11-30T08:10:00.000Z')), 'en', [BREAK])
    expect(picked).toContain('Coffee break')
    expect(picked).not.toContain('No reason given')
    const out = draw({ ...PAUSED, pauseReasonCode: 'CLOCK_OUT', pausedAtClockOut: true }, 'en', [BREAK])
    expect(out).toContain('Paused when you clocked out')
    expect(out).not.toContain('No reason given')
  })
})
