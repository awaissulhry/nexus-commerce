import type { Issue } from '../core/errors'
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
    problems.push({ path: 'vatNumber', message: /^IT\d{11}$/.test(vat) && !isValidPartitaIva(vat.slice(2)) ? 'The last digit of this VAT number does not fit the others: compare it with your company register extract (visura).' : 'An Italian VAT number is IT and 11 digits.' })
  }
  const code = normalizeTaxId(company.fiscalCode ?? '')
  if (code !== '' && !isValidCodiceFiscale(code)) problems.push({ path: 'fiscalCode', message: 'This codice fiscale is not right: a company has 11 digits, a person 16 characters, and the last one fits the others. Compare it with your visura.' })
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
    ...(isCap(address.postalCode) ? [] : [{ path: 'postalCode/WRONG', message: 'The postal code (CAP) of the registered office is 5 digits: the electronic invoice is refused with another one.' }]),
    ...(isProvince(address.province) ? [] : [{ path: 'province', message: 'The registered office needs its province, 2 letters (MI, RM…): the electronic invoice is refused without it.' }]),
  ]
}
