import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../../../lib/i18n/messages'
import { order } from '../../../_demo/fixtures'
import { ORDER_FLOW_NS } from '../../flow-words'
import { LinesFoot } from './LinesLook'

/**
 * owb-of-lm4 (LOOK MATCH; prototype rec.js linesTab) — Charges | Totals side by side under the grid; sales (no price grain) reads the
 * pieces, never an amount nor a word that there is one.
 */

const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders']) }, node))

describe('owb-of-lm4: Charges | Totals', () => {
  it('no charge says "No extra charge."; sales reads the pieces, no amount and no word of a price', () => {
    const out = html(createElement(LinesFoot, { order: order('CONFIRMED', { lines: order('CONFIRMED').lines.map((line) => ({ ...line, feeKind: null })) }), pieces: 12, prices: false, charges: null, totals: createElement('dl', null, 'SUMS') }))
    expect(out).toContain('No extra charge.')
    expect(out).toContain('12 pieces')
    expect(out).not.toMatch(/price|amount/i)
    expect(out).not.toContain('SUMS')
    expect(out).toContain('fw-pt-pairs fw-lt-cards')
    // owb-of-lm20: never the table foot's inline row class (it made the pair an inline-flex and squeezed Totals to one letter a line)
    expect(out).not.toContain('fw-pt-pairs fw-lt-foot')
  })
  it('a price reader reads the sums', () => {
    expect(html(createElement(LinesFoot, { order: order('CONFIRMED'), pieces: 12, prices: true, charges: null, totals: createElement('dl', null, 'SUMS') }))).toContain('SUMS')
  })
  it('every new word is in English and Italian', () => {
    const keys = ['lm.lines.noCharge', 'lm.lines.chargesInfo', 'lm.lines.totalsInfo']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
