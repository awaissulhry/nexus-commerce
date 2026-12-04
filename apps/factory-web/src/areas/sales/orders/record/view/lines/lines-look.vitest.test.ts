import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../../../lib/i18n/messages'
import { order } from '../../../_demo/fixtures'
import { ORDER_FLOW_NS } from '../../flow-words'
import { LinesAnswer, LinesFoot } from './LinesLook'

/**
 * owb-of-lm4 (LOOK MATCH; prototype rec.js linesTab) — the Lines tab's design face on the real page: ONE tinted answer line with the
 * figures and Add a line, then Charges | Totals side by side; sales (no price grain) reads Totals in words, never an amount.
 */

const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const HEAD = { pieces: 12, piecesWas: null, lines: 2, charges: 0 }

describe('owb-of-lm4: the answer line', () => {
  it('says the pieces, the lines, the charges and the promise, with Add a line for who may change lines', () => {
    const out = html(createElement(LinesAnswer, { order: order('CONFIRMED', { promiseDate: '2026-12-25' }), head: HEAD as never, adds: true, held: null, busy: null }))
    expect(out).toContain('fw-sec-ans fw-sec-tone-orange')
    expect(out).toContain('12 pieces')
    expect(out).toContain('2 lines')
    expect(out).toContain('0 charges')
    expect(out).toContain('promised')
    expect(out).toContain('25/12/2026')
    expect(out).toContain('Add a line')
  })
  it('a reader who may not add a line (W7: not CONFIRMED-and-unprinted, or no right) gets no Add a line', () => {
    expect(html(createElement(LinesAnswer, { order: order('CONFIRMED'), head: HEAD as never, adds: false, held: null, busy: null }))).not.toContain('Add a line')
  })
})

describe('owb-of-lm4: Charges | Totals', () => {
  it('no charge says "No extra charge."; sales reads Totals in words, no amount', () => {
    const out = html(createElement(LinesFoot, { order: order('CONFIRMED', { lines: order('CONFIRMED').lines.map((line) => ({ ...line, feeKind: null })) }), pieces: 12, prices: false, charges: null, totals: createElement('dl', null, 'SUMS') }))
    expect(out).toContain('No extra charge.')
    expect(out).toContain('You change pieces, sizes and notes; prices are set by someone who sees them.')
    expect(out).not.toContain('SUMS')
    expect(out).toContain('fw-pt-pairs fw-lt-cards')
    // owb-of-lm20: never the table foot's inline row class (it made the pair an inline-flex and squeezed Totals to one letter a line)
    expect(out).not.toContain('fw-pt-pairs fw-lt-foot')
  })
  it('a price reader reads the sums', () => {
    expect(html(createElement(LinesFoot, { order: order('CONFIRMED'), pieces: 12, prices: true, charges: null, totals: createElement('dl', null, 'SUMS') }))).toContain('SUMS')
  })
  it('the tab draws them only on the real page (the flow\'s reads); the head is the answer line there', () => {
    expect(read('../LinesTab.tsx')).toContain('{model.flow ? (\n        <LinesFoot')
    expect(read('./LinesHead.tsx')).toContain('if (model.flow) {')
  })
  it('every new word is in English and Italian', () => {
    const keys = ['lm.lines.add', 'lm.lines.promised', 'lm.lines.noPromise', 'lm.lines.noCharge', 'lm.lines.chargesInfo', 'lm.lines.totalsInfo']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
