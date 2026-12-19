import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES, type Locale } from '../../../lib/i18n/locales'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { OrderRecord } from './api'
import { orderRecord, withoutPrices } from './design-data'
import { ORDER_PAGE_NS } from './page-words'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { LinesTab } from './view/LinesTab'

/**
 * Next round look fault (row 9, PR-10 Q1) on the customer's order page:
 * (a) Italian named the same charges "Costi extra" in Overview and Lines › Charges / Totals but "Spese" (and "Spese annullate") in the Money
 *     tab's "Come si compone". ONE word on the page: the one its charge lines already use — "Costi extra" (the Charges card that lists them);
 *     English says "Charges" everywhere already.
 * (b) Lines › Totals shows the lines' own amounts, WITHOUT VAT (7140 € there, 8710,80 € with VAT in Overview and Money), and did not say so:
 *     the card now says it — "Amounts without VAT." / "Importi senza IVA." (the office's "without VAT" / "senza IVA"). Money wall: only a
 *     price holder reads it.
 */
const portal = (locale: Locale, key: string): string => CATALOGUE[locale]['portal-orders']![key]!
const page = (locale: Locale, key: string): string => CATALOGUE[locale][ORDER_PAGE_NS]![key]!
const totalsOf = (record: OrderRecord, locale: Locale) => textOf(render(createElement(LinesTab, { model: { state: 'ready', record, tab: 'lines' } as unknown as OrderRecordViewModel, record }), locale))

describe('look fault row 9 (a): one word for the charges on the order page', () => {
  it('Money\'s "how it adds up" names them as the Charges card and Lines › Totals do, in both languages', () => {
    for (const locale of LOCALES) {
      expect(page(locale, 'money.addsUpKey.CHARGES'), locale).toBe(portal(locale, 'look.totals.charges'))
      expect(page(locale, 'money.addsUpKey.CHARGES'), locale).toBe(portal(locale, 'look.charges.title'))
      expect(page(locale, 'money.addsUpKey.CANCELLED_CHARGES'), locale).toBe(portal(locale, 'look.totals.cancelledCharges'))
    }
    expect(page('it', 'money.addsUpKey.CHARGES')).toBe('Costi extra')
    expect(page('it', 'money.addsUpKey.CANCELLED_CHARGES')).toBe('Costi extra annullati')
  })
  it('no "spese" is left in the page\'s Italian words (the Money tab\'s tile and ⓘ say "costi extra" too)', () => {
    for (const ns of [ORDER_PAGE_NS, 'portal-orders']) for (const [key, words] of Object.entries(CATALOGUE.it[ns]!)) expect(words, `${ns} ${key}`).not.toMatch(/\bspese\b/i)
    expect(page('it', 'money.tile.withCharges')).toBe('{pieces} · con i costi extra')
  })
})

describe('look fault row 9 (b): Lines › Totals says its amounts are without VAT', () => {
  it('a price holder reads it on the card, in both languages', () => {
    expect(portal('en', 'look.totals.net')).toBe('Amounts without VAT.')
    expect(portal('it', 'look.totals.net')).toBe('Importi senza IVA.')
    for (const locale of LOCALES) {
      const text = totalsOf(orderRecord({ status: 'IN_PRODUCTION' }), locale)
      // Under the card's head, above its rows.
      const net = text.indexOf(portal(locale, 'look.totals.net'))
      expect(net, locale).toBeGreaterThan(text.indexOf(portal(locale, 'look.totals.title')))
      expect(net, locale).toBeLessThan(text.indexOf(`${portal(locale, 'look.totals.pieces')} `, text.indexOf(portal(locale, 'look.totals.title'))))
    }
  })
  it('a reader without prices reads the pieces only: no word of VAT, no € (money wall)', () => {
    for (const locale of LOCALES) {
      const text = totalsOf(withoutPrices(orderRecord({ status: 'IN_PRODUCTION' })), locale)
      expect(text, locale).not.toContain(portal(locale, 'look.totals.net'))
      expect(text, locale).not.toContain('€')
    }
  })
})
