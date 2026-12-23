import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { renderView, textOf } from '../../lib/record-thread/parts/testing'
import { linkQuoteSchema } from './api'
import { designScreen } from './fixtures'
import { QuoteAcceptView } from './view/QuoteAcceptView'

/**
 * A quote for a customer without tax details, as the customer opens it: the API's undecided VAT (null) parses, the total is called
 * "without VAT", the page says that VAT comes with the invoice, and nothing reads as 0 % or exempt. Made-up data only.
 */
const LATER = { en: 'VAT comes with the invoice', it: 'L’IVA arriva con la fattura' } as const
const NO_VAT = { en: 'Total without VAT', it: 'Totale senza IVA' } as const
const modelOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model

describe('the quote link of a customer without tax details', () => {
  it('reads the undecided VAT as the API answers it', () => {
    const read = linkQuoteSchema.parse(modelOf('no-tax').quote)
    expect(read.quote.lines.map((line) => [line.vatRatePct, line.vatNature])).toEqual(read.quote.lines.map(() => [null, null]))
    expect(read.quote.totals).toEqual({ net: 624000, vat: [], gross: 624000 })
  })

  it('says the total is without VAT and that VAT comes with the invoice, in both languages', () => {
    for (const locale of LOCALES) {
      const words = textOf(renderView(QuoteAcceptView, modelOf('no-tax'), locale))
      expect(words, locale).toContain(NO_VAT[locale])
      expect(words.split(LATER[locale]).length - 1, locale).toBeGreaterThanOrEqual(2)
      expect(words, locale).not.toMatch(/\b0(?:[.,]00)?\s?%/)
    }
  })

  it('a quote with its VAT reads as before', () => {
    for (const locale of LOCALES) {
      const words = textOf(renderView(QuoteAcceptView, modelOf('open'), locale))
      expect(words, locale).not.toContain(LATER[locale])
      expect(words, locale).not.toContain(NO_VAT[locale])
    }
  })
})
