import { inWords, type Issue } from '../../core/errors'
import { IBAN_LENGTHS } from '../../purchasing/bank/rules'
import { isValidIban } from '../../tax/tax-ids'

/**
 * A company's bank account (Q12: deposits are paid by bank transfer; FatturaPA DatiPagamento MP05), pure: what may be
 * stored (factory-db Company.bankAccountHolder, iban, bic, bankName; the …_company_bank_details_guards trigger holds the
 * shape for every login) and how a change is shown. A changed IBAN is a classic fraud vector: the API writes it only with
 * a step-up, audits it from → to and tells the owners and administrators (event company.bank_details_changed, which
 * carries the IBAN masked).
 *
 *   IBAN     ISO 13616: a country of the IBAN registry (purchasing/bank/rules, the suppliers' list: a company outside the SEPA
 *            countries has one too) with its exact length, two check digits (ISO 7064 mod 97-10, tax/tax-ids
 *            isValidIban); stored upper case without spaces
 *   number   the account number in place of the IBAN, for a bank of a country without IBANs; then the bank is named
 *   BIC      ISO 9362, optional: 4 letters (bank), 2 letters (country), 2 letters or digits (location), 3 optional (branch)
 *   holder   who the account is in the name of: 2 to 70 characters (SEPA credit transfer: 70)
 *   bank     the bank's name, optional: at most 100 characters
 */

const BIC = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/

/** An IBAN as stored: upper case, without spaces. */
export const normaliseIban = (value: string): string => value.replace(/\s+/g, '').toUpperCase()

/** An IBAN as a notice shows it: the country, the check digits and the last four characters (`IT60…3456`). */
/** The last four of an account's number: what a person knows it by. */
export const accountEnds = (account: { readonly iban?: string | null; readonly accountNumber?: string | null }): string | null => (account.iban ?? account.accountNumber ?? null)?.replace(/\s+/g, '').slice(-4) || null

export const maskIban = (iban: string | null): string | null => (iban === null ? null : `${iban.slice(0, 4)}…${iban.slice(-4)}`)

export interface BankDetailsInput {
  readonly accountHolder: string | null
  readonly iban: string | null
  readonly bic: string | null
  readonly bankName: string | null
  readonly accountNumber?: string | null | undefined
}

/** The company's account as stored: an IBAN, or the number of an account without one. */
export interface CompanyAccount {
  readonly accountHolder: string
  readonly iban: string | null
  /** Only where there is one. */
  readonly accountNumber?: string | null | undefined
  readonly bic: string | null
  readonly bankName: string | null
}
const ACCOUNT_NUMBER = /^[A-Z0-9][A-Z0-9 /-]{2,33}$/i

/** The account as stored (normalised), or null to remove it; a ValidationError's issues otherwise. */
export function bankDetailsOf(input: BankDetailsInput, at = 'body'): { readonly value: CompanyAccount | null } | { readonly issues: Issue[] } {
  const trimmed = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value.trim())
  const holder = trimmed(input.accountHolder)
  const iban = input.iban === null || input.iban.trim() === '' ? null : normaliseIban(input.iban)
  const bic = input.bic === null || input.bic.trim() === '' ? null : input.bic.replace(/\s+/g, '').toUpperCase()
  const bankName = trimmed(input.bankName)
  const accountNumber = trimmed(input.accountNumber ?? null)
  if (iban === null && accountNumber === null) {
    if (holder === null && bic === null && bankName === null) return { value: null }
    return { issues: [{ path: `${at}/iban`, ...inWords('Give the IBAN, or clear every bank field to remove the account.', 'Scrivi l’IBAN, o svuota tutti i campi della banca per togliere il conto.') }] }
  }
  const issues: Issue[] = []
  if (iban !== null) {
    const length = IBAN_LENGTHS[iban.slice(0, 2)]
    if (accountNumber !== null) issues.push({ path: `${at}/accountNumber`, ...inWords('Give the IBAN or the account number, not both.', 'Scrivi l’IBAN o il numero di conto, non tutti e due.') })
    if (length === undefined) issues.push({ path: `${at}/iban`, ...inWords('This country has no IBAN: type the account number instead.', 'Questo Paese non ha l’IBAN: scrivi il numero di conto.') })
    else if (iban.length !== length) issues.push({ path: `${at}/iban`, ...inWords(`An IBAN of ${iban.slice(0, 2)} has ${length} characters.`, `Un IBAN ${iban.slice(0, 2)} ha ${length} caratteri.`) })
    else if (!isValidIban(iban)) issues.push({ path: `${at}/iban`, ...inWords('The IBAN check digits do not match: check it again.', 'Le cifre di controllo dell’IBAN non tornano: ricontrollalo.') })
  } else {
    if (!ACCOUNT_NUMBER.test(accountNumber!)) issues.push({ path: `${at}/accountNumber`, ...inWords('An account number is 3 to 34 letters, digits, spaces, hyphens or slashes.', 'Un numero di conto ha da 3 a 34 lettere, cifre, spazi, trattini o barre.') })
    if (bankName === null) issues.push({ path: `${at}/bankName`, ...inWords('Name the bank: an account number alone finds no bank.', 'Scrivi la banca: con il solo numero di conto non si trova.') })
  }
  if (holder === null || holder.length < 2 || holder.length > 70) issues.push({ path: `${at}/accountHolder`, ...inWords('Name the account holder (2 to 70 characters).', 'Scrivi a chi è intestato il conto (da 2 a 70 caratteri).') })
  if (bic !== null && !BIC.test(bic)) issues.push({ path: `${at}/bic`, ...inWords('A BIC has 8 or 11 letters and digits.', 'Un BIC ha 8 o 11 lettere e cifre.') })
  if (bankName !== null && bankName.length > 100) issues.push({ path: `${at}/bankName`, ...inWords('At most 100 characters.', 'Al massimo 100 caratteri.') })
  if (issues.length > 0) return { issues }
  return { value: { accountHolder: holder!, iban, ...(accountNumber ? { accountNumber } : {}), bic, bankName } }
}
