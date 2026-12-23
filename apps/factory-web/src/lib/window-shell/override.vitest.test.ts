import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OVERRIDE_TICK_CODES } from '@nexus/factory-domain/core/overrides'
import { ApiError } from '../api/errors'
import { CATALOGUE } from '../i18n/messages'
import { SIZE_ON_LINE_ONLY, sizeOnLineOnlyWords } from '@nexus/factory-domain/sales/other-products/custom-size'
import { OWN_DESIGN_COMPLETED, ownDesignWords } from '@nexus/factory-domain/sales/other-products/own-design'
import { SIZE_NOT_NAMED, sizeNotNamedWords } from '@nexus/factory-domain/sales/other-products/size-not-named'
import { poNumberProblem, poNumberWords } from '@nexus/factory-domain/parties/company-terms/terms'
import { anywayHeld, anywayOf, overrideOf, overrideWarningsOf, reasonReady, stopSaid, stopsOf, tickKeyOf, warningWordsIn } from './override'
import { StopAnswer } from './view/StopAnswer'
import { WINDOW_SHELL_NS } from './words'

/** owr-b-61 — the override kit's web side: the ONE "Do it anyway…" window. */
const refusal = (status: number, issues: { path: string; message: string }[]) => new ApiError('conflict', status, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)

describe('owr-b-61: which refusal opens "Do it anyway…"', () => {
  it('a 409 whose every issue is override/<CODE> → its warnings', () => {
    expect(overrideWarningsOf(refusal(409, [{ path: 'override/ORDER_NO_PRICE', message: 'No price (made-up).' }, { path: 'override/ORDER_LATE', message: 'Late (made-up).' }]))).toEqual([
      { code: 'ORDER_NO_PRICE', words: 'No price (made-up).' },
      { code: 'ORDER_LATE', words: 'Late (made-up).' },
    ])
  })
  it('a hard stop in it, another status, no issue or another error → null (the refusal as today)', () => {
    expect(overrideWarningsOf(refusal(409, [{ path: 'override/ORDER_NO_PRICE', message: 'x' }, { path: 'check/WALL_BRAND', message: 'y' }]))).toBeNull()
    expect(overrideWarningsOf(refusal(400, [{ path: 'override/ORDER_NO_PRICE', message: 'x' }]))).toBeNull()
    expect(overrideWarningsOf(refusal(409, []))).toBeNull()
    expect(overrideWarningsOf(refusal(409, [{ path: 'override/', message: 'x' }]))).toBeNull()
    expect(overrideWarningsOf(new Error('boom'))).toBeNull()
  })
  it('the reason (3 characters, trimmed) and what the act sends again', () => {
    expect(reasonReady(' ab ')).toBe(false)
    expect(reasonReady(' abc ')).toBe(true)
    expect(overrideOf([{ code: 'ORDER_NO_PRICE', words: 'x' }, { code: 'ORDER_LATE', words: 'y' }], '  Urgent  ')).toEqual({ reason: 'Urgent', codes: ['ORDER_NO_PRICE', 'ORDER_LATE'] })
  })
})

describe('owr-b-61: the window (pins) and its words', () => {
  it('each stop with its tick, the reason box only when one needs words, the act\'s OWN button held until every stop has its yes', () => {
    const view = readFileSync(new URL('./view/DoItAnywayWindow.tsx', import.meta.url), 'utf8')
    expect(view).toContain('act={{ words: act.words, onAct: () => (held === null ? act.run(anywayOf(stops, reason)) : undefined), held: held === null ? null : t(held), busy: act.busy ?? false }}')
    expect(view).toContain("<p className=\"fw-stop-lead\">{t('override.lead')}</p>")
    expect(view).toContain('{stops.some(needsWords) ? (')
    expect(view).toContain('<Textarea rows={3} maxLength={OVERRIDE_REASON.max} value={reason}')
  })
  it('one stop as a card: open with its tick, answered with the green check; the tick is told what it passes', () => {
    const card = (done: boolean) => renderToStaticMarkup(createElement(StopAnswer, { done, words: 'No order number (made-up).', tick: { words: 'Without it', checked: done, onTick: () => {} } }))
    expect(card(false)).toContain('nds-banner warning fw-stop')
    expect(card(false)).not.toContain('checked')
    expect(card(true)).toContain('nds-banner success fw-stop')
    expect(card(true)).toContain('checked=""')
    const id = /aria-describedby="([^"]+)"/.exec(card(false))?.[1]
    expect(card(false)).toContain(`<div id="${id}">No order number (made-up).</div>`)
    expect(card(false)).toContain('<span>Without it</span>')
  })
  it('every word in English and Italian, and in Urdu', () => {
    for (const code of ['PO_NUMBER_REQUIRED', 'MATERIAL', 'PACK_WITHOUT_WEIGHTS', 'PACKAGE_CHANGE_WAITS', 'SIZES_TO_FOLLOW', 'ADDRESS_LATER']) expect(OVERRIDE_TICK_CODES, code).toContain(code)
    for (const code of ['PO_NUMBER_REQUIRED', 'MATERIAL', 'PACK_WITHOUT_WEIGHTS', 'PACKAGE_CHANGE_WAITS', 'SIZES_TO_FOLLOW', 'ADDRESS_LATER']) expect(tickKeyOf(code), code).not.toBe('override.goOn')
    const urdu = JSON.parse(readFileSync(new URL('../../../messages/ur/window-shell.json', import.meta.url), 'utf8')) as { override: Record<string, string> }
    for (const key of ['goOn', 'withoutIt', 'startAnyway', 'withoutWeight', 'asAgreed', 'leaveEmpty', 'comesLater', 'tickFirst']) expect(urdu.override[key], key).toBeTruthy()
    for (const locale of ['en', 'it'] as const) for (const key of ['title', 'lead', 'reason', 'reasonHint', 'reasonFirst', 'goOn', 'withoutIt', 'startAnyway', 'withoutWeight', 'asAgreed', 'leaveEmpty', 'comesLater', 'tickFirst']) expect(CATALOGUE[locale][WINDOW_SHELL_NS]?.[`override.${key}`], `${locale} ${key}`).toBeTruthy()
  })
})

describe('a tick for each stop', () => {
  const NUMBER = { code: 'PO_NUMBER_REQUIRED', words: 'No order number (made-up).' }
  const HELD = { code: 'ACCOUNT_ON_HOLD', words: 'On hold (made-up).' }
  const LATE = { code: 'ORDER_LATE', words: 'Late (made-up).' }

  it('a stop that needs no words: its tick is enough, nothing typed is sent', () => {
    const stops = stopsOf([NUMBER], 'en')
    expect(anywayHeld(stops, '', {})).toBe('override.tickFirst')
    // Words left in the box by the page do not tick it.
    expect(anywayHeld(stops, 'Urgent', {})).toBe('override.tickFirst')
    expect(anywayHeld(stops, '', { PO_NUMBER_REQUIRED: true })).toBeNull()
    expect(anywayOf(stops, 'Urgent')).toEqual({ reason: '', codes: ['PO_NUMBER_REQUIRED'], ticked: ['PO_NUMBER_REQUIRED'] })
  })
  it('the only stop that needs words ticks itself when they are written (as many presses as before); the person may take the tick off', () => {
    const stops = stopsOf([HELD], 'en')
    expect(anywayHeld(stops, '', {})).toBe('override.reasonFirst')
    expect(anywayHeld(stops, '', { ACCOUNT_ON_HOLD: true })).toBe('override.reasonFirst')
    expect(stopSaid(stops[0]!, stops, 'They paid', {})).toBe(true)
    expect(anywayHeld(stops, 'They paid', {})).toBeNull()
    expect(anywayHeld(stops, 'They paid', { ACCOUNT_ON_HOLD: false })).toBe('override.tickFirst')
    expect(anywayOf(stops, ' They paid ')).toEqual({ reason: 'They paid', codes: ['ACCOUNT_ON_HOLD'] })
  })
  it('several stops: each its own yes, the words for those that need them', () => {
    const stops = stopsOf([HELD, LATE, NUMBER], 'en')
    expect(anywayHeld(stops, 'They paid', {})).toBe('override.tickFirst')
    expect(anywayHeld(stops, 'They paid', { ACCOUNT_ON_HOLD: true, ORDER_LATE: true })).toBe('override.tickFirst')
    expect(anywayHeld(stops, '', { ACCOUNT_ON_HOLD: true, ORDER_LATE: true, PO_NUMBER_REQUIRED: true })).toBe('override.reasonFirst')
    expect(anywayHeld(stops, 'They paid', { ACCOUNT_ON_HOLD: true, ORDER_LATE: true, PO_NUMBER_REQUIRED: true })).toBeNull()
    expect(anywayOf(stops, 'They paid')).toEqual({ reason: 'They paid', codes: ['ACCOUNT_ON_HOLD', 'ORDER_LATE', 'PO_NUMBER_REQUIRED'], ticked: ['PO_NUMBER_REQUIRED'] })
  })
  it('one stop said for two lines is one card with one tick', () => {
    expect(stopsOf([LATE, { ...LATE, words: 'Line 2 late (made-up).' }, LATE], 'en')).toEqual([{ code: 'ORDER_LATE', words: ['Late (made-up).', 'Line 2 late (made-up).'] }])
  })
})

describe('a warning in the reader\'s language', () => {
  it('says a custom size of an order line, a design completed and a size no words name in Italian before anyone goes on; any other warning as the API says it', () => {
    const words = sizeOnLineOnlyWords('SEED-JKT-01', [{ asked: '58', madeAs: '56' }])
    expect(warningWordsIn({ code: SIZE_ON_LINE_ONLY, words: words.en }, 'it')).toBe(words.it)
    expect(warningWordsIn({ code: SIZE_ON_LINE_ONLY, words: words.en }, 'en')).toBe(words.en)
    const design = ownDesignWords([{ code: 'VIO-482913', colours: ['Nero'], sizes: ['54'] }])
    expect(warningWordsIn({ code: OWN_DESIGN_COMPLETED, words: design.en }, 'it')).toBe(design.it)
    const size = sizeNotNamedWords([{ line: 'Line 2', words: 'as the sample', size: '50', guessed: 'BASE' }])
    expect(warningWordsIn({ code: SIZE_NOT_NAMED, words: size.en }, 'it')).toBe(size.it)
    expect(warningWordsIn({ code: 'ORDER_LATE', words: 'Late (made-up).' }, 'it')).toBe('Late (made-up).')
  })

  // FR-2 (fix round 2026-12-21, R2 #17): the PO number a customer's terms want said English in an Italian "Do it anyway…" window.
  it('says the PO number the customer\'s terms want in Italian (a company named, or none); in English as the API says it', () => {
    const named = poNumberProblem(true, '', { code: 'SEED-P9', company: 'Seed Leather Srl' })!
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: named }, 'it')).toBe(poNumberWords({ code: 'SEED-P9', company: 'Seed Leather Srl' }).it)
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: named }, 'it')).toBe("SEED-P9 vuole il suo numero d'ordine d'acquisto (PO) su ogni ordine con Seed Leather Srl: scrivi il numero PO del cliente (Ordine del cliente) prima di confermare l'ordine.")
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: named }, 'en')).toBe(named)
    const unnamed = poNumberProblem(true, null, { code: 'SEED-P9', company: null })!
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: unnamed }, 'it')).toContain('su ogni ordine con questa azienda:')
    // Other words under the same code (an older API): as the API says them.
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: 'The customer\'s PO number is needed.' }, 'it')).toBe('The customer\'s PO number is needed.')
  })
})
