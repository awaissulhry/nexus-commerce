import type { Row } from '@nexus/factory-domain/accounting/journals'
import {
  otherMonthCells,
  PURCHASES_REGISTER_HEADINGS,
  purchasesRegisterDocument,
  SALES_REGISTER_HEADINGS,
  salesRegisterDocument,
  VAT_TOTALS_HEADINGS,
  vatTotalCells,
  vatOfOtherMonths,
  vatTotals,
} from '@nexus/factory-domain/accounting/vat-registers/registers'
import type { ExportLocale } from '@nexus/factory-domain/views/exports'
import { registersOfMonth, type PeriodFacts } from '../facts'

/**
 * The VAT registers package's files (B-W2b-408; FIN-106): three CSV in the DEFAULT layout — the sales register, the
 * purchases register and the month's totals with the VAT due. WHOLE: a re-export writes them whole again (the caller
 * leaves the package out when nothing behind it changed).
 */

export interface Sheet {
  /** In the file name, after the package's slug. */
  readonly suffix: string
  readonly headings: readonly string[]
  readonly rows: readonly Row[]
  /** Added to the file's note line. */
  readonly note: string
}

export function vatRegisterSheets(facts: PeriodFacts, language: ExportLocale): Sheet[] {
  const { sales, purchases } = registersOfMonth(facts)
  const it = language === 'it'
  const others = vatOfOtherMonths(sales)
  return [
    { suffix: '_sales', headings: SALES_REGISTER_HEADINGS[language], rows: sales.flatMap((invoice) => salesRegisterDocument(invoice, language === 'it' ? 'it' : 'en').rows), note: it ? 'registro IVA vendite; il mese di competenza è quello del DDT, o della partenza senza DDT' : "sales VAT register; the VAT's month is the delivery note's, or the day the goods left without one" },
    { suffix: '_purchases', headings: PURCHASES_REGISTER_HEADINGS[language], rows: purchases.flatMap((invoice) => purchasesRegisterDocument(invoice).rows), note: it ? 'registro IVA acquisti' : 'purchases VAT register' },
    {
      suffix: '_totals',
      headings: VAT_TOTALS_HEADINGS[language],
      rows: [...vatTotals(sales, purchases).map(vatTotalCells), ...(others.length > 0 ? [VAT_TOTALS_HEADINGS.en.map(() => null), ...others.map((row) => otherMonthCells(row, it ? 'it' : 'en'))] : [])],
      note: it ? "totali del mese e IVA del periodo (vendite meno acquisti): la liquidazione è del commercialista" : "the month's totals and VAT (sales less purchases): the settlement is the accountant's",
    },
  ]
}
