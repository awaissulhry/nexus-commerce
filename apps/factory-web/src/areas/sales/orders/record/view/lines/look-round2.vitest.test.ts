import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../../../lib/i18n/messages'
import { order } from '../../../_demo/fixtures'
import { designTotalsOf } from '../../lines-table'
import { DesignTotals } from './LinesMoney'

/**
 * owr-s2-16 step 6 — look round 2 (LF2/look/S2.md S2-13) on the office order's Lines, as the design (prototype rec.js linesTab):
 * Totals is Pieces · Lines · Charges · Total in two columns.
 */

const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['orders']) }, node))
const FIGURES = { net: 108_000, gross: 131_760 }

describe('the four facts (prototype rec.js:381-382)', () => {
  it('Total is the net (before VAT); Charges the charges\' sum; Lines the total less the charges', () => {
    const base = order('CONFIRMED')
    const withCharge = { ...base, lines: [...base.lines, { ...base.lines[0]!, id: 'fee-1', kind: 'FEE', feeKind: 'CHARGE', description: 'Rush fee', netAmount: 8_000, seq: 99 }] }
    expect(designTotalsOf(withCharge, FIGURES)).toEqual({ lines: 100_000, charges: 8_000, total: 108_000, paid: null })
    expect(designTotalsOf(base, FIGURES)).toEqual({ lines: 108_000, charges: 0, total: 108_000, paid: null })
    // a consumer's order: the same, and what they pay with the VAT
    expect(designTotalsOf({ ...base, priceBasis: 'GROSS' }, FIGURES)).toMatchObject({ total: 108_000, paid: 131_760 })
    // a charge whose amount is not read (no price grain): nothing guessed
    const unread = { ...base, lines: [...base.lines, { ...base.lines[0]!, id: 'fee-2', kind: 'FEE', feeKind: 'SAMPLE', netAmount: undefined, seq: 98 }] }
    expect(designTotalsOf(unread, FIGURES)).toEqual({ lines: null, charges: null, total: 108_000, paid: null })
  })
  it('drawn as a kv grid with the four labels, in en and it', () => {
    const en = html(createElement(DesignTotals, { order: order('CONFIRMED'), figures: FIGURES, pieces: 3 }))
    expect(en).toContain('class="fw-flow-kv fw-lt-tot2"') // owr-s2-27 (look round 3 S2-13, the pin moved): two by two
    for (const label of ['Pieces', 'Lines', 'Charges', 'Total']) expect(en).toContain(`<dt>${label}</dt>`)
    const it_ = html(createElement(DesignTotals, { order: order('CONFIRMED'), figures: FIGURES, pieces: 3 }), 'it')
    for (const label of ['Pezzi', 'Righe', 'Totale']) expect(it_).toContain(`<dt>${label}</dt>`)
  })
  it('its words in en AND it', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['lines.design.pieces', 'lines.design.lines', 'lines.design.charges', 'lines.design.total']) expect(typeof CATALOGUE[locale].orders?.[key], `${locale} ${key}`).toBe('string')
  })
})
