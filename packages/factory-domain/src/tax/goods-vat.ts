import { TaxRuleError } from './rules'
import { STANDARD_VAT_RATE } from './vat-rates'
import { decideVatTreatment, type CustomerTaxProfile, type VatTreatment } from './vat-treatment'

/**
 * THE VAT of the factory's goods for a customer, on the facts of one moment: the quote, the order, the deposit and the invoice all ask here.
 * Garments at the ordinary rate; goods for a customer outside the EU leave it. Or why it cannot be decided.
 */
export function goodsVatFor(customer: CustomerTaxProfile): { readonly treatment: VatTreatment } | { readonly problem: string } {
  try {
    return { treatment: decideVatTreatment({ customer, supply: 'GOODS', rate: STANDARD_VAT_RATE, goodsLeaveEu: true }).treatment }
  } catch (error) {
    if (error instanceof TaxRuleError) return { problem: error.message }
    throw error
  }
}
