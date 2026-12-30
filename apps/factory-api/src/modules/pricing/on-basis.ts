import { listPriceOnBasis } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { priceBasisOf, type SaleTaxMode } from '@nexus/factory-domain/sales/quotes/quotes'
import { treatmentFor, type QuoteParty } from '../sales/quotes/store'

/**
 * owr-s4-1 (step 1.3): an agreed (or offered) unit price — a NET price per piece, like a list price — on the basis of an order: as
 * is for a NET order, VAT included at the customer's standard rate for a consumer's (GROSS) order. The same rule as a list price on
 * a quote or order line (quotes/list-price listPriceOf, its `rateOf`), so an agreed price and a list price are written alike.
 */
export function agreedOnBasis(unitPrice: string, taxMode: SaleTaxMode, party: QuoteParty): string {
  return listPriceOnBasis(unitPrice, priceBasisOf(taxMode), vatRateOf(party))
}

/** The VAT a private customer pays on top of a price that is typed or agreed without it (percent); null: a business, or nobody knows the rate. */
export const vatOnTopOf = (party: QuoteParty | null): string | null => (party && priceBasisOf(party.profile?.taxMode ?? null) === 'GROSS' ? vatRateOf(party) : null)

/** The VAT rate a GROSS (consumer) order's price takes: the customer's standard treatment, when taxable (quotes/list-price rateOf). */
function vatRateOf(party: QuoteParty): string | null {
  if (!party.profile) return null
  const treatment = treatmentFor(party.profile)
  return 'kind' in treatment && treatment.kind === 'TAXABLE' ? treatment.rate.toFixed(2) : null
}
