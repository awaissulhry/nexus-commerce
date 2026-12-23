import type { ViesState } from '../parties/vies'
import { STANDARD_VAT_RATE } from '../tax/vat-rates'
import type { VatTreatment } from '../tax/vat-treatment'

/**
 * Whether an order's VAT still holds on the day money comes or its goods are invoiced, pure. An order keeps the VAT it was agreed with. One
 * that says VAT 0 to a business in another EU country rests on a check of the customer's VAT number (art. 41 DL 331/1993), and a check counts
 * for 30 days: weeks later the deposit is paid and nothing proves the number any more. An invoice made then would have Italian VAT and a
 * number for good, though nobody ever said that to the customer. So nothing is made by itself: a person checks the number, or says that the
 * invoice goes with Italian VAT.
 *
 *   AGREES       the order says no VAT 0, or VAT 0 still holds
 *   NOT_CHECKED  the number was never checked, its check is too old, or the last ones got no answer
 *   NOT_VALID    the answer was "not valid"
 *   CHANGED      their tax details are others than when the order was made
 */
export const ORDER_VAT_STANDS = ['AGREES', 'NOT_CHECKED', 'NOT_VALID', 'CHANGED'] as const
export type OrderVatStand = (typeof ORDER_VAT_STANDS)[number]

/** The VAT an order's line keeps: a nature is VAT 0 with its law; no rate and no nature: not decided. */
export interface SaidVat {
  readonly vatRatePct: string | null
  readonly vatNature: string | null
}

export const saysVatZero = (lines: readonly SaidVat[]): boolean => lines.some((line) => line.vatNature !== null)

export function orderVatStand(facts: { readonly order: readonly SaidVat[]; /** The VAT of the same goods now; null: it cannot be decided. */ readonly now: VatTreatment | null; readonly vies: ViesState }): OrderVatStand {
  if (!saysVatZero(facts.order) || facts.now === null || facts.now.kind === 'NON_TAXABLE') return 'AGREES'
  if (facts.vies === 'INVALID') return 'NOT_VALID'
  return facts.vies === 'NOT_APPLICABLE' || facts.vies === 'VALID' ? 'CHANGED' : 'NOT_CHECKED'
}

/** In words, with what to do. */
export function orderVatWords(stand: Exclude<OrderVatStand, 'AGREES'>, facts: { readonly party: string; readonly number: string | null }): { readonly en: string; readonly it: string } {
  const number = facts.number ? ` ${facts.number}` : ''
  const rate = STANDARD_VAT_RATE
  if (stand === 'NOT_VALID') return { en: `VIES says that the VAT number${number} of ${facts.party} is not valid. The order says VAT 0; without a valid number it is ${rate} %. Ask them for the right number, or invoice with ${rate} %.`, it: `Il VIES dice che la partita IVA${number} di ${facts.party} non è valida. L'ordine dice IVA 0; senza un numero valido è il ${rate} %. Chiedi il numero giusto, oppure fattura con il ${rate} %.` }
  if (stand === 'CHANGED') return { en: `The order says VAT 0. With the tax details of ${facts.party} of today it is ${rate} %. Look at the details, or invoice with ${rate} %.`, it: `L'ordine dice IVA 0. Con i dati fiscali di oggi di ${facts.party} è il ${rate} %. Guarda i dati, oppure fattura con il ${rate} %.` }
  return { en: `The VAT number${number} of ${facts.party} is not checked. The order says VAT 0, and that holds only while a check says the number is valid. Check it, or invoice with ${rate} %.`, it: `La partita IVA${number} di ${facts.party} non è controllata. L'ordine dice IVA 0, e vale solo se un controllo dice che il numero è valido. Controllala, oppure fattura con il ${rate} %.` }
}
