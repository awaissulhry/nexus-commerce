import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { orderRecord, orderWords } from './design-data'
import { paySentenceOf } from './view/OverviewTab'

/**
 * FR-3 (fix round 2026-12-21, R1 l.111 + the hard review's R1 l.111 / Q9): the Overview's pay line said "Factory total" and the Money tab
 * "Order total" for the same sum. One figure, one word: "Order total" / "Totale dell'ordine" in both places. Both figures are the same:
 * the record's grossAmount and Money's totals.order are, in the API, the order's gross + the VAT its invoices added (an order without tax
 * details) — the figures are compared on a VAT-later, partly invoiced order by the PG test
 * apps/factory-api/src/modules/sales/portal-orders/fr21-one-total.pg.vitest.test.ts. Here: the words, and that each place draws its own
 * read's figure under that word (the Overview: the record's grossAmount; Money: totals.order), a VAT-later order saying so in both.
 * Written, not run (Owner rule: checks at the end).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const word = (locale: 'en' | 'it', namespace: string, key: string) => {
  const text = CATALOGUE[locale][namespace]?.[key]
  expect(text, `${locale} ${namespace}:${key}`).toBeTypeOf('string')
  return text!
}

describe('R1 l.111 — one word for the order total', () => {
  it('the Overview’s word is the Money tab’s word, in en and it', () => {
    for (const locale of ['en', 'it'] as const) expect(word(locale, 'portal-orders', 'look.pay.total'), locale).toBe(word(locale, 'portal-order-page', 'money.order'))
    expect(word('en', 'portal-orders', 'look.pay.total')).toBe('Order total')
    expect(word('it', 'portal-orders', 'look.pay.total')).toBe("Totale dell'ordine")
  })

  it('"VAT comes with the invoice": the same words in both places', () => {
    for (const locale of ['en', 'it'] as const) expect(word(locale, 'portal-orders', 'look.pay.vatLater'), locale).toBe(word(locale, 'portal-order-page', 'money.vatLater'))
  })

  it('the Overview draws the record’s grossAmount under the word; a VAT-later order says so after it', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = orderWords(locale)
      const decided = paySentenceOf(orderRecord({ grossAmount: 122000, vatLater: false }), words)!
      expect(decided.total, locale).toBe(words.money(122000, 'EUR'))
      // A VAT-later order partly invoiced: the record's grossAmount is the order's gross + the VAT invoiced (the API) — drawn as it is.
      const later = paySentenceOf(orderRecord({ grossAmount: 111000, vatLater: true }), words)!
      expect(later.total, locale).toBe(`${words.money(111000, 'EUR')} (${word(locale, 'portal-orders', 'look.pay.vatLater')})`)
    }
    expect(read('./view/overview/LookCards.tsx')).toContain("{t('look.pay.total')} <strong>{sentence.total}</strong>")
  })

  it('the Money tab draws totals.order under the same word, with "VAT comes with the invoice" when it is', () => {
    const money = read('./view/MoneyTab.tsx')
    expect(money).toContain("{ label: page('money.order'), value: toCome ? page('money.toFollow') : money(read.totals.order), hint: [")
    expect(money).toContain("...(read.vatLater ? [page('money.vatLater')] : [])")
  })

  it('the prices sheet keeps its own "Factory total" beside "Your total" (another page, another figure)', () => {
    expect(word('en', 'prices-sheet', 'csv.factoryTotal.portal')).toBe('Factory total')
  })
})
