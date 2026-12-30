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

/** A CAP has five digits, the province of an Italian address two letters (MI). */
export const isCap = (typed: string | null | undefined): boolean => /^\d{5}$/.test((typed ?? '').trim())
export const isProvince = (typed: string | null | undefined): boolean => /^[A-Za-z]{2}$/.test((typed ?? '').trim())

/**
 * What the electronic invoice asks of our own address beside its street and town (invoicing/fatturapa/validate): said before the first invoice, not by the
 * file that is refused. Only in Italy. An address that is not there at all, or has no CAP, is missing: that is said elsewhere.
 */
export function ownPlaceProblems(company: { readonly country?: string | null; readonly address?: PostalAddress | null }): Issue[] {
  const { address } = company
  if (!address || (address.postalCode ?? '').trim() === '' || isAbroadCompany({ country: company.country ?? null, address })) return []
  return [
    ...(isCap(address.postalCode) ? [] : [{ path: 'postalCode/WRONG', ...inWords('The postal code (CAP) of the registered office is 5 digits: the electronic invoice is refused with another one.', 'Il CAP della sede legale ha 5 cifre: con un altro la fattura elettronica viene rifiutata.') }]),
    ...(isProvince(address.province) ? [] : [{ path: 'province', ...inWords('The registered office needs its province, 2 letters (MI, RM…): the electronic invoice is refused without it.', 'Alla sede legale serve la provincia, 2 lettere (MI, RM…): senza, la fattura elettronica viene rifiutata.') }]),
  ]
}
