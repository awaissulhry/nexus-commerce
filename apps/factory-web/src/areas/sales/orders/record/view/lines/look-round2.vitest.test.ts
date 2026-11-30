import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../../../lib/i18n/messages'
import { order } from '../../../_demo/fixtures'
import { ORDER_FLOW_NS } from '../../flow-words'
import { designTotalsOf, type TotalRow } from '../../lines-table'
import { LinesAnswer } from './LinesLook'
import { DesignTotals } from './LinesMoney'

/**
 * owr-s2-16 step 6 — look round 2 (LF2/look/S2.md S2-13) on the office order's Lines, as the design (prototype rec.js linesTab): the answer
 * line ends "· total € 1,080." for price readers (no stray "."), and Totals is Pieces · Lines · Charges · Total in two columns. Written;
 * run by the lead rule (heavy.sh, the changed area).
 */

const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const HEAD = { pieces: 12, piecesWas: null, lines: 2, charges: 0 }
const ROWS: TotalRow[] = [
  { key: 'subtotal', amount: 108_000, was: null },
  { key: 'vat', amount: 23_760, was: null },
  { key: 'total', amount: 131_760, was: null, grand: true },
]

describe('the four facts (prototype rec.js:381-382)', () => {
  it('Total is the net (before VAT); Charges the charges\' sum; Lines the total less the charges', () => {
    const base = order('CONFIRMED')
    const withCharge = { ...base, lines: [...base.lines, { ...base.lines[0]!, id: 'fee-1', kind: 'FEE', feeKind: 'CHARGE', description: 'Rush fee', netAmount: 8_000, seq: 99 }] }
    expect(designTotalsOf(withCharge, ROWS)).toEqual({ lines: 100_000, charges: 8_000, total: 108_000 })
    expect(designTotalsOf(base, ROWS)).toEqual({ lines: 108_000, charges: 0, total: 108_000 })
    // a consumer's order: no subtotal — the gross is its total
    expect(designTotalsOf(base, [{ key: 'total', amount: 120_000, was: null, grand: true }]).total).toBe(120_000)
    // a charge whose amount is not read (no price grain): nothing guessed
    const unread = { ...base, lines: [...base.lines, { ...base.lines[0]!, id: 'fee-2', kind: 'FEE', feeKind: 'SAMPLE', netAmount: undefined, seq: 98 }] }
    expect(designTotalsOf(unread, ROWS)).toEqual({ lines: null, charges: null, total: 108_000 })
  })
  it('drawn as a kv grid with the four labels, in en and it', () => {
    const en = html(createElement(DesignTotals, { order: order('CONFIRMED'), rows: ROWS, pieces: 3 }))
    expect(en).toContain('class="fw-flow-kv fw-lt-tot2"') // owr-s2-27 (look round 3 S2-13, the pin moved): two by two
    for (const label of ['Pieces', 'Lines', 'Charges', 'Total']) expect(en).toContain(`<dt>${label}</dt>`)
    const it_ = html(createElement(DesignTotals, { order: order('CONFIRMED'), rows: ROWS, pieces: 3 }), 'it')
    for (const label of ['Pezzi', 'Righe', 'Totale']) expect(it_).toContain(`<dt>${label}</dt>`)
  })
  it('the Lines tab hands Totals the design\'s four facts (both faces)', () => {
    const tab = read('../LinesTab.tsx')
    expect(tab.match(/<DesignTotals order=\{order\} rows=\{totals\} pieces=\{headOf\(order, draft\)\.pieces\} \/>/g)?.length).toBe(2)
    expect(tab.match(/net=\{designTotalsOf\(order, totals\)\.total\}/g)?.length).toBe(2)
  })
})

describe('the answer line ends with the total (prototype rec.js linesTab)', () => {
  it('price readers: "promised 25/12/2026 · total € 1,080."; without a total: no total words', () => {
    const out = html(createElement(LinesAnswer, { order: order('CONFIRMED', { promiseDate: '2026-12-25' }), head: HEAD as never, writes: false, held: null, busy: null, mayPromise: false, total: '€ 1,080' }))
    expect(out).toMatch(/25\/12\/2026.*·.*total.*€ 1,080.*\./)
    const none = html(createElement(LinesAnswer, { order: order('CONFIRMED', { promiseDate: '2026-12-25' }), head: HEAD as never, writes: false, held: null, busy: null, mayPromise: false }))
    expect(none).not.toContain('total')
  })
  it('LinesHead passes the net only to price readers', () => {
    expect(read('./LinesHead.tsx')).toContain('total={reader.prices && net !== null ? money(net, order.currency, locale) : null}')
  })
  it('its words in en AND it', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.lines.total'], locale).toBe('string')
      for (const key of ['lines.design.pieces', 'lines.design.lines', 'lines.design.charges', 'lines.design.total']) expect(typeof CATALOGUE[locale].orders?.[key], `${locale} ${key}`).toBe('string')
    }
  })
})
