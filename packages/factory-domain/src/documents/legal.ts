import { inWords, type Issue } from '../core/errors'
import { isCurrencyCode } from '../core/money'
import { countryOfCompany, taxNumberName } from '../tax/abroad'
import { parseDecimal } from '../tax/decimal'
import { formatMajorAmount } from './format'
import { countryNameAnywhere, DOCUMENT_WORDS } from './i18n'
import { attachDocumentLogo, type CompanyLegal, type DocumentLanguage, type DocumentLogo, type PostalAddress } from './model'

/**
 * The company's legal block (codice civile art. 2250; DPR 633/1972 art. 35 for the VAT number): the lines every
 * document of the company prints under its name, and again in the footer of every page.
 *
 *   Pelletteria Fittizia S.r.l.                               (+ "in liquidazione" when it is, c. 3)
 *   Sede legale: Via dei Conciatori Finti 1, 20121 Milano (MI)  the registered office (c. 1)
 *   P. IVA IT12345670009 · C.F. 12345670009
 *   Registro Imprese di MI n. 12345670009 · REA MI-0000001    the register office and the registration number (c. 1)
 *   Capitale sociale versato € 10.000,00                      the paid-in capital, when there is one (c. 2)
 *   Società con socio unico                                   a single shareholder, when recorded (c. 4)
 *
 * For a company the number in the Registro delle imprese is its codice fiscale; REA is the economic and administrative
 * index number of the same office. A document is refused (legalProblems) while any line of c. 1 is missing: an issued
 * document without them would breach the article on every copy.
 *
 * A company whose registered office is in another country is not in the Registro delle imprese: it is asked for its name, its
 * address and one tax number (its VAT number, else its tax number at home); a register entry is printed when it gives one, and
 * its paper never says that it is the copy of an Italian e-invoice (compose.ts).
 */

const SEPARATOR = ' · '

/** The country a company's papers are made in: its registered office's, else the company's, else Italy. */
export const companyCountry = (company: Pick<CompanyLegal, 'address' | 'country'>): string => countryOfCompany(company)

/** Whether Italian law makes the company's papers (c.c. art. 2250, the e-invoice through SdI). */
export const inItaly = (company: Pick<CompanyLegal, 'address' | 'country'>): boolean => companyCountry(company) === 'IT'

/** The country a site stands in: its own address's, else its company's. */
export const siteCountry = (site: { readonly address: unknown }, company: { readonly address: unknown; readonly country?: string | null }): string =>
  companyCountry({ address: site.address as PostalAddress | null, country: companyCountry({ address: company.address as PostalAddress | null, country: company.country ?? null }) })

/** An address a paper can print: street, city and country; the postal code too in Italy (some countries have none). */
export const addressComplete = (address: PostalAddress | null | undefined): address is PostalAddress =>
  !!address && filled(address.line1) && filled(address.city) && filled(address.country) && (filled(address.postalCode) || address.country.trim().toUpperCase() !== 'IT')

/**
 * An address on one line: "Via Esempio 1, 20121 Milano (MI)". The country is left out only between two addresses in Italy: `home` is the country of
 * whoever writes the paper: on the paper of a company abroad Italy is a country like any other (null: the paper goes over a border, every address on it names its country).
 */
export function addressLine(address: PostalAddress, language: DocumentLanguage, home: string | null = 'IT'): string {
  const street = [address.line1, address.line2].filter((part): part is string => typeof part === 'string' && part.trim() !== '').map((part) => part.trim())
  const province = address.province?.trim() ? ` (${address.province.trim()})` : ''
  const place = `${address.postalCode?.trim() ?? ''} ${address.city.trim()}${province}`.trim()
  const country = address.country.toUpperCase() === 'IT' && home === 'IT' ? [] : [countryNameAnywhere(address.country, language)]
  return [...street, place, ...country].join(', ')
}

function filled(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/** What the company's row lacks for a printed document (art. 2250 in Italy), as issues for the person who keeps the company. */
export function legalProblems(company: CompanyLegal, at = 'company'): Issue[] {
  const problems: Issue[] = []
  if (!filled(company.legalName)) problems.push({ path: `${at}/legalName`, ...inWords('The company needs its legal name (ragione sociale).', 'Manca la ragione sociale della società.') })
  if (inItaly(company)) {
    if (!addressComplete(company.address)) problems.push({ path: `${at}/address`, ...inWords('The company needs its registered office: street, postal code, city and country (c.c. art. 2250).', 'Manca la sede legale della società: via, codice postale, città e paese (c.c. art. 2250).') })
    if (!filled(company.vatNumber)) problems.push({ path: `${at}/vatNumber`, ...inWords('The company needs its VAT number (partita IVA).', 'Manca la partita IVA della società.') })
    if (!filled(company.fiscalCode)) problems.push({ path: `${at}/fiscalCode`, ...inWords('The company needs its codice fiscale: it is its number in the Registro delle imprese (c.c. art. 2250).', 'Manca il codice fiscale della società: è il suo numero nel Registro delle imprese (c.c. art. 2250).') })
    if (!filled(company.reaOffice) || !filled(company.reaNumber)) {
      problems.push({ path: `${at}/rea`, ...inWords('The company needs its Registro delle imprese office and REA number (c.c. art. 2250).', 'Mancano l’ufficio del Registro delle imprese e il numero REA della società (c.c. art. 2250).') })
    }
  } else {
    if (!addressComplete(company.address)) problems.push({ path: `${at}/address`, ...inWords('The company needs its address: street, city and country.', 'Manca l’indirizzo della società: via, città e paese.') })
    if (!filled(company.vatNumber) && !filled(company.fiscalCode)) problems.push({ path: `${at}/vatNumber`, ...inWords('The company needs its tax number (its VAT number, or its tax number at home).', 'Manca il numero fiscale della società (il numero IVA, o quello del suo paese).') })
  }
  if (company.shareCapital !== null && company.shareCapital !== undefined) {
    const capital = parseDecimal(company.shareCapital)
    if (capital === null || capital.isNegative()) problems.push({ path: `${at}/shareCapital`, ...inWords('The share capital is a positive amount.', 'Il capitale sociale è un importo sopra zero.') })
  }
  if (!isCurrencyCode(company.currency)) problems.push({ path: `${at}/currency`, ...inWords('The company needs its currency (ISO 4217).', 'Manca la valuta della società (EUR, USD…).') })
  return problems
}

/** The name as printed: the legal name, with "in liquidazione" when the company is in liquidation (c. 3). */
export function legalName(company: CompanyLegal, language: DocumentLanguage): string {
  const name = company.legalName.trim()
  return company.inLiquidation === true ? `${name} ${DOCUMENT_WORDS[language].legal.inLiquidation}` : name
}

/** The lines under the company's name. Call legalProblems first: a missing value is left out here, not invented. */
export function legalLines(company: CompanyLegal, language: DocumentLanguage, /** null: the paper goes over a border, so it names our own country too. */ home: string | null = 'IT'): string[] {
  const words = DOCUMENT_WORDS[language].legal
  const lines: string[] = []
  const italian = inItaly(company)
  if (company.address) lines.push(`${words.registeredOffice}: ${addressLine(company.address, language, home)}`)
  const tax = [
    filled(company.vatNumber) ? `${italian ? words.vat : numberAbroad(company, 'vatNumber', language)} ${company.vatNumber.trim()}` : null,
    filled(company.fiscalCode) ? `${italian ? words.fiscalCode : numberAbroad(company, 'fiscalCode', language)} ${company.fiscalCode.trim()}` : null,
  ].filter((part): part is string => part !== null)
  if (tax.length > 0) lines.push(tax.join(SEPARATOR))
  const register = (
    italian
      ? [
          filled(company.reaOffice) && filled(company.fiscalCode) ? words.register(company.reaOffice.trim(), company.fiscalCode.trim()) : null,
          filled(company.reaOffice) && filled(company.reaNumber) ? words.rea(company.reaOffice.trim(), company.reaNumber.trim()) : null,
        ]
      : [registerAbroad(company, language)]
  ).filter((part): part is string => part !== null)
  if (register.length > 0) lines.push(register.join(SEPARATOR))
  const corporate = [
    company.shareCapital !== null && company.shareCapital !== undefined ? `${words.shareCapital} ${formatMajorAmount(company.shareCapital, company.currency, language)}` : null,
    company.soleShareholder === true ? words.soleShareholder : null,
  ].filter((part): part is string => part !== null)
  if (corporate.length > 0) lines.push(corporate.join(SEPARATOR))
  if (filled(company.pec)) lines.push(`${words.pec}: ${company.pec.trim()}`)
  return lines
}

/** The name a company outside Italy gives its own tax number (tax/abroad.ts: NTN, STRN, VAT number, Tax number). */
const numberAbroad = (company: CompanyLegal, field: 'vatNumber' | 'fiscalCode', language: DocumentLanguage): string => taxNumberName(companyCountry(company), field, company[field] ?? '', language)

/** The register entry of a company outside Italy, as it wrote it (the office and the number, either may stand alone); null: none. */
function registerAbroad(company: CompanyLegal, language: DocumentLanguage): string | null {
  const entry = [company.reaOffice, company.reaNumber].filter(filled).map((part) => part.trim())
  return entry.length > 0 ? `${DOCUMENT_WORDS[language].legal.registerAbroad} ${entry.join(' ')}` : null
}

/** The legal line of every page's footer: name, VAT, REA and capital on one line (art. 2250 "negli atti e nella corrispondenza"). */
export function legalFooter(company: CompanyLegal, language: DocumentLanguage, home: string | null = 'IT'): string {
  const words = DOCUMENT_WORDS[language].legal
  return [
    legalName(company, language),
    company.address ? `${words.registeredOffice}: ${addressLine(company.address, language, home)}` : null,
    filled(company.vatNumber)
      ? `${inItaly(company) ? words.vat : numberAbroad(company, 'vatNumber', language)} ${company.vatNumber.trim()}`
      : !inItaly(company) && filled(company.fiscalCode)
        ? `${numberAbroad(company, 'fiscalCode', language)} ${company.fiscalCode.trim()}`
        : null,
    !inItaly(company) ? registerAbroad(company, language) : filled(company.reaOffice) && filled(company.reaNumber) ? words.rea(company.reaOffice.trim(), company.reaNumber.trim()) : null,
    company.shareCapital !== null && company.shareCapital !== undefined ? `${words.shareCapital} ${formatMajorAmount(company.shareCapital, company.currency, language)}` : null,
    company.soleShareholder === true ? words.soleShareholder : null,
  ]
    .filter((part): part is string => part !== null)
    .join(SEPARATOR)
}

/** The company as the head and the foot of a letter say it; its logo goes along unseen (model.ts attachDocumentLogo), for the painter only. */
export const letterCompany = (company: CompanyLegal, language: DocumentLanguage): { readonly name: string; readonly lines: string[]; readonly legal: string; readonly logo?: DocumentLogo | null } =>
  attachDocumentLogo({ name: legalName(company, language), lines: legalLines(company, language), legal: legalFooter(company, language) }, company.logo)
