import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES, type Locale } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { pctOf } from '../../sales/orders/record/money/view/say'
import type { OrderMargin } from './api'
import { asSeenBy, DETAIL_1043 } from './demo/fixtures'
import { MARGINS_NAMESPACE, marginsCanOf, type MarginsCan } from './model'
import { MarginLines, MarginLinesByStage, orderLinePct } from './view/parts'
import { sums } from '../../../lib/testing/sums'

/**
 * owr-s4-27 (look round 7 S2-15; prototype js/rec.js:686 moneyTab "Margin"): the ORDER page's Margin lines as the design — Line · Pieces ·
 * Price · Cost · Margin, in that order, no totals row — from the same read (GET /costing/margins/orders/:id), each column only with its
 * grain (the money wall: no cost and no margin for a person without the grain), in English and Italian; Finance's own By line keeps its
 * columns (MarginLinesByStage). Before: the order page drew Finance's table (Line · Net · Cost estimate · Cost actual · Quoted % · Margin % now).
 */

const ALL = marginsCanOf(['costing.view', 'money.price', 'money.cost', 'money.margin'])
const NO_COST = marginsCanOf(['costing.view', 'money.price', 'money.margin'])
const MARGIN_ONLY = marginsCanOf(['costing.view', 'money.margin'])
const NONE: Pick<MarginsCan, 'price' | 'cost' | 'margin'> = { price: false, cost: false, margin: false }
/** A euro amount on screen (English or Italian). */
const EURO = /€\s?\d|\d\s?€/

function draw(node: ReactNode, locale: Locale = 'en'): string {
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [MARGINS_NAMESPACE]), children: node }))
}
const lines = (detail: OrderMargin, can: Pick<MarginsCan, 'price' | 'cost' | 'margin'>, locale: Locale = 'en') => draw(createElement(MarginLines, { detail, can }), locale)
const headsOf = (html: string) => [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((match) => match[1])
/** Each body row's cells as text (tags out, a tag's place one space; the no-break space kept). */
const rowsOf = (html: string) =>
  [...html.slice(html.indexOf('<tbody')).matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((row) =>
    [...row[1]!.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((cell) => cell[1]!.replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ').trim()),
  )

describe('owr-s4-27: the order page\'s Margin lines as the design (rec.js:686)', () => {
  it('the owner: Line · Pieces · Price · Cost · Margin, one piece\'s price and cost now, the line\'s margin, the kit\'s money, the Money tab\'s percent', () => {
    const html = lines(asSeenBy(DETAIL_1043, ALL), ALL)
    expect(headsOf(html)).toEqual(['Line', 'Pieces', 'Price', 'Cost', 'Margin'])
    // owr-s4-29 (F1, the lead's D2; rec.js:687): ONE piece's price and cost now (the read's unitValue / unitEstimateCost): € 9,600 for 40
    // pieces = € 240, € 5,744 = € 143.60; line 2: € 2,400 and € 1,436 over its 10 pieces still to deliver (12, 2 closed short).
    expect(rowsOf(html)).toEqual([
      ['1 · Giacca pelle demo · NERO', '40', sums('€ 240'), sums('€ 143.60'), '40.2 %'],
      ['2 · Pantalone pelle demo · NERO', '12 2 closed short', sums('€ 240'), sums('€ 143.60'), '40.2 %'],
    ])
    // No totals row (the design has none), no Finance column.
    expect(html).not.toContain('<tfoot')
    for (const old of ['Net', 'Cost estimate', 'Cost actual', 'Quoted %', 'Margin % now']) expect(headsOf(html), old).not.toContain(old)
    // Line left, the figures right (the design's `num`).
    expect([...html.matchAll(/<th[^>]*data-align="(\w+)"/g)].map((match) => match[1])).toEqual(['left', 'right', 'right', 'right', 'right'])
  })

  it('Italian: Riga · Pezzi · Prezzo · Costo · Margine; "chiusi a saldo"; the percent with a comma', () => {
    const html = lines(asSeenBy(DETAIL_1043, ALL), ALL, 'it')
    expect(headsOf(html)).toEqual(['Riga', 'Pezzi', 'Prezzo', 'Costo', 'Margine'])
    const rows = rowsOf(html)
    expect(rows[1]![1]).toBe('12 2 chiusi a saldo')
    expect(rows[0]![4]).toBe('40,2 %')
    expect(rows[0]![2]).toMatch(EURO)
  })

  it('a line with no cost yet: "—" and the tag "no cost"; its margin "—" (rec.js:686 `no cost`)', () => {
    const open: OrderMargin = { ...DETAIL_1043, lines: DETAIL_1043.lines.map((line) => ({ ...line, estimateCost: null, estimateMarginPct: null })) }
    expect(rowsOf(lines(open, ALL))[0]).toEqual(['1 · Giacca pelle demo · NERO', '40', sums('€ 240'), '— no cost', '—'])
    expect(rowsOf(lines(open, ALL, 'it'))[0]![3]).toBe('— nessun costo')
  })

  it('no line: the read\'s own words', () => {
    expect(lines({ ...DETAIL_1043, lines: [] }, ALL)).toContain('The order has no lines.')
  })
})

describe('owr-s4-27: the money wall on the order\'s Margin lines', () => {
  it('price + margin without the cost grain: no Cost column, no cost amount (as the API sends it, and even if a cost came)', () => {
    for (const detail of [asSeenBy(DETAIL_1043, NO_COST), DETAIL_1043]) {
      const html = lines(detail, NO_COST)
      expect(headsOf(html)).toEqual(['Line', 'Pieces', 'Price', 'Margin'])
      for (const cost of [sums('€ 5,744'), sums('€ 1,436'), sums('€ 3,160'), sums('€ 143.60'), 'no cost', '>Cost<']) expect(html, cost).not.toContain(cost)
      expect(rowsOf(html)[0]).toEqual(['1 · Giacca pelle demo · NERO', '40', sums('€ 240'), '40.2 %'])
    }
  })

  it('the margin grain alone: no Price and no Cost, no euro at all', () => {
    for (const detail of [asSeenBy(DETAIL_1043, MARGIN_ONLY), DETAIL_1043]) {
      const html = lines(detail, MARGIN_ONLY)
      expect(headsOf(html)).toEqual(['Line', 'Pieces', 'Margin'])
      expect(html).not.toMatch(EURO)
    }
  })

  it('no money grain (sales, the designers): the line and its pieces only — no price, no cost, no margin', () => {
    for (const detail of [asSeenBy(DETAIL_1043, NONE), DETAIL_1043]) {
      for (const locale of LOCALES) {
        const html = lines(detail, NONE, locale)
        expect(headsOf(html).length, locale).toBe(2)
        expect(html, locale).not.toMatch(EURO)
        expect(rowsOf(html).flat().join(' '), locale).not.toContain('%')
      }
    }
  })
})

describe('owr-s4-27: Finance\'s own By line stays as it was', () => {
  it('MarginLinesByStage keeps Line · Net · Cost estimate · Cost actual · Quoted % · Margin % now; the profitability draws it', () => {
    const html = draw(createElement(MarginLinesByStage, { detail: asSeenBy(DETAIL_1043, ALL), can: ALL }))
    expect(headsOf(html)).toEqual(['Line', 'Net', 'Cost estimate', 'Cost actual', 'Quoted %', 'Margin % now'])
    const view = readFileSync(new URL('./view/MarginsView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<MarginLinesByStage detail={detail} can={can} />')
    expect(view).not.toContain('<MarginLines ')
  })
})

describe('owr-s4-27: words, formats and tokens', () => {
  it('the percent equals the Money tab\'s ONE format (say.ts pctOf) in both languages', () => {
    for (const locale of LOCALES) for (const value of ['40.1667', '27', '27.0000', '-3.25', '0']) expect(orderLinePct(value, locale), `${locale} ${value}`).toBe(pctOf(value, locale))
    expect(orderLinePct(null, 'en')).toBe('—')
  })

  it('every word in English and Italian', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, [MARGINS_NAMESPACE])[MARGINS_NAMESPACE]!)
      for (const key of ['title', 'line', 'pieces', 'price', 'cost', 'margin', 'noCost']) expect(t(`orderLines.${key}`), `${locale} ${key}`).not.toBe(`orderLines.${key}`)
      expect(t('orderLines.closed', { count: 2 }), locale).toMatch(/^2 /)
    }
  })

  it('the table\'s CSS has no colour of its own (tokens only)', () => {
    const css = readFileSync(new URL('./margins.css', import.meta.url), 'utf8')
    const mine = css.slice(css.indexOf('owr-s4-27'))
    expect(mine.length).toBeGreaterThan(100)
    expect(mine).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
})
