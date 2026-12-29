import { inWords, type Issue } from '../core/errors'
import type { PostalAddress } from '../documents/model'
import { canonicalVatNumber, euVatNumberProblem } from '../parties/tax'
import { isAbroadCompany } from '../tax/abroad'
import { isValidCodiceFiscale, isValidPartitaIva, normalizeTaxId } from '../tax/tax-ids'

/**
 * Our own company's VAT number and codice fiscale, checked as a customer's are: the form, and the check digit that a wrong key breaks. Asked where
 * they are typed (platform/admin/org), and by "Ready to issue invoices" and the issue (invoicing/document sellerProblems). Only in Italy: other
 * countries' numbers of our own are taken as typed. An empty one is not wrong, it is missing: that is said elsewhere.
 */
export function ownNumberProblems(company: { readonly country?: string | null; readonly address?: PostalAddress | null; readonly vatNumber?: string | null; readonly fiscalCode?: string | null }): Issue[] {
  if (isAbroadCompany({ country: company.country ?? null, address: company.address ?? null })) return []
  const problems: Issue[] = []
  const vat = canonicalVatNumber(company.vatNumber, 'IT', 'IT_B2B')
  if (vat !== null && euVatNumberProblem(vat, 'IT') !== null) {
    problems.push({ path: 'vatNumber', ...inWords(/^IT\d{11}$/.test(vat) && !isValidPartitaIva(vat.slice(2)) ? 'The last digit of this VAT number does not fit the others: compare it with your company register extract (visura).' : 'An Italian VAT number is IT and 11 digits.', /^IT\d{11}$/.test(vat) && !isValidPartitaIva(vat.slice(2)) ? 'L’ultima cifra di questa partita IVA non va con le altre: confrontala con la visura.' : 'Una partita IVA italiana è IT e 11 cifre.') })
  }
  const code = normalizeTaxId(company.fiscalCode ?? '')
  if (code !== '' && !isValidCodiceFiscale(code)) problems.push({ path: 'fiscalCode', ...inWords('This codice fiscale is not right: a company has 11 digits, a person 16 characters, and the last one fits the others. Compare it with your visura.', 'Questo codice fiscale non è giusto: una società ha 11 cifre, una persona 16 caratteri, e l’ultimo va con gli altri. Confrontalo con la visura.') })
  return problems
}
