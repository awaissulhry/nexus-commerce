import { languageOfCountry } from '../parties/new-customer'
import { canonicalVatNumber, euVatNumberProblem } from '../parties/tax'
import { isEuMemberState } from '../tax/eu'

/**
 * A new company from one window (apps/factory-api platform/admin/new-company): what the app works out by itself from the name and the
 * country, so that nobody is asked for a "code" or a time zone. What it takes over from a company the factory has: ./look. Pure.
 */

/** The country's clock (its most used one where it has several). A country that is not here takes the clock of the company beside it. */
export const TIME_ZONES: Readonly<Record<string, string>> = Object.freeze({
  AE: 'Asia/Dubai', AL: 'Europe/Tirane', AR: 'America/Argentina/Buenos_Aires', AT: 'Europe/Vienna', AU: 'Australia/Sydney', BA: 'Europe/Sarajevo', BD: 'Asia/Dhaka', BE: 'Europe/Brussels', BG: 'Europe/Sofia', BR: 'America/Sao_Paulo',
  CA: 'America/Toronto', CH: 'Europe/Zurich', CL: 'America/Santiago', CN: 'Asia/Shanghai', CO: 'America/Bogota', CY: 'Asia/Nicosia', CZ: 'Europe/Prague', DE: 'Europe/Berlin', DK: 'Europe/Copenhagen', DZ: 'Africa/Algiers',
  EE: 'Europe/Tallinn', EG: 'Africa/Cairo', ES: 'Europe/Madrid', ET: 'Africa/Addis_Ababa', FI: 'Europe/Helsinki', FR: 'Europe/Paris', GB: 'Europe/London', GE: 'Asia/Tbilisi', GR: 'Europe/Athens', HK: 'Asia/Hong_Kong',
  HR: 'Europe/Zagreb', HU: 'Europe/Budapest', ID: 'Asia/Jakarta', IE: 'Europe/Dublin', IL: 'Asia/Jerusalem', IN: 'Asia/Kolkata', IS: 'Atlantic/Reykjavik', IT: 'Europe/Rome', JO: 'Asia/Amman', JP: 'Asia/Tokyo',
  KE: 'Africa/Nairobi', KH: 'Asia/Phnom_Penh', KR: 'Asia/Seoul', KW: 'Asia/Kuwait', LB: 'Asia/Beirut', LI: 'Europe/Vaduz', LK: 'Asia/Colombo', LT: 'Europe/Vilnius', LU: 'Europe/Luxembourg', LV: 'Europe/Riga',
  MA: 'Africa/Casablanca', MC: 'Europe/Monaco', MD: 'Europe/Chisinau', ME: 'Europe/Podgorica', MK: 'Europe/Skopje', MM: 'Asia/Yangon', MT: 'Europe/Malta', MX: 'America/Mexico_City', MY: 'Asia/Kuala_Lumpur', NG: 'Africa/Lagos',
  NL: 'Europe/Amsterdam', NO: 'Europe/Oslo', NP: 'Asia/Kathmandu', NZ: 'Pacific/Auckland', PE: 'America/Lima', PH: 'Asia/Manila', PK: 'Asia/Karachi', PL: 'Europe/Warsaw', PT: 'Europe/Lisbon', QA: 'Asia/Qatar',
  RO: 'Europe/Bucharest', RS: 'Europe/Belgrade', SA: 'Asia/Riyadh', SE: 'Europe/Stockholm', SG: 'Asia/Singapore', SI: 'Europe/Ljubljana', SK: 'Europe/Bratislava', SM: 'Europe/San_Marino', TH: 'Asia/Bangkok', TN: 'Africa/Tunis',
  TR: 'Europe/Istanbul', TW: 'Asia/Taipei', UA: 'Europe/Kyiv', US: 'America/New_York', VA: 'Europe/Vatican', VN: 'Asia/Ho_Chi_Minh', ZA: 'Africa/Johannesburg',
})

/** The money of a country that does not count in euros, for a company that wants its own. */
const CURRENCIES: Readonly<Record<string, string>> = Object.freeze({
  AE: 'AED', AL: 'ALL', AU: 'AUD', BD: 'BDT', BR: 'BRL', CA: 'CAD', CH: 'CHF', CN: 'CNY', CZ: 'CZK', DK: 'DKK', DZ: 'DZD', EG: 'EGP', GB: 'GBP', HK: 'HKD', HU: 'HUF', ID: 'IDR', IL: 'ILS', IN: 'INR', JP: 'JPY', KH: 'KHR', KR: 'KRW',
  LI: 'CHF', LK: 'LKR', MA: 'MAD', MD: 'MDL', MM: 'MMK', MX: 'MXN', MY: 'MYR', NO: 'NOK', NP: 'NPR', NZ: 'NZD', PH: 'PHP', PK: 'PKR', PL: 'PLN', RO: 'RON', RS: 'RSD', SA: 'SAR', SE: 'SEK', SG: 'SGD', TH: 'THB', TN: 'TND', TR: 'TRY',
  TW: 'TWD', UA: 'UAH', US: 'USD', VN: 'VND', ZA: 'ZAR',
})
/** The money a company in this country may count in: the euro, its country's, and what its customers pay in. */
export const currenciesFor = (country: string): string[] => [...new Set(['EUR', CURRENCIES[country] ?? 'EUR', 'USD', 'GBP'])]

export interface CompanyStart {
  readonly currency: string
  readonly timezone: string
  readonly locale: 'it' | 'en'
}

/**
 * Money, clock and language of a company in this country. The money is the one the factory's company beside it counts in (a group keeps one
 * money until somebody chooses another), else the euro.
 */
export const companyStart = (country: string, beside?: { readonly currency: string; readonly timezone: string } | null): CompanyStart => ({
  currency: beside?.currency ?? 'EUR',
  timezone: TIME_ZONES[country.toUpperCase()] ?? beside?.timezone ?? 'Europe/Rome',
  locale: languageOfCountry(country),
})

export interface CompanyTaxNumber {
  readonly vatNumber: string | null
  /** The tax number at home, of a country without the EU's VAT numbers: the papers call it so. */
  readonly fiscalCode: string | null
  readonly problem: string | null
}

/**
 * The one tax number a person typed for a new company: in the EU its VAT number, with its country's letters and its shape checked; elsewhere
 * its VAT number when it starts with the country's letters (GB…), else its tax number at home, as it is written.
 */
export function companyTaxNumber(country: string, typed: string | null | undefined): CompanyTaxNumber {
  const text = typed?.trim() ?? ''
  if (text === '') return { vatNumber: null, fiscalCode: null, problem: null }
  if (isEuMemberState(country)) {
    const vatNumber = canonicalVatNumber(text, country, 'EU_B2B')
    if (vatNumber === null) return { vatNumber: null, fiscalCode: null, problem: null }
    return { vatNumber, fiscalCode: null, problem: euVatNumberProblem(vatNumber, country) }
  }
  return text.toUpperCase().startsWith(country) ? { vatNumber: text.toUpperCase(), fiscalCode: null, problem: null } : { vatNumber: null, fiscalCode: text, problem: null }
}

const MOST = 20
const LEGAL_FORMS = /\b(S\.?R\.?L\.?S?|S\.?P\.?A\.?|S\.?N\.?C\.?|S\.?A\.?S\.?|GMBH|LTD|LIMITED|PVT|PRIVATE|SARL|SAS|SL|BV|AG|INC|LLC|CO)\b\.?/g
const wordsOf = (text: string): string[] => text.split(/[^A-Z0-9]+/).filter(Boolean)

/** The short code of a name: the first letters of its words, or the first letters of its one word ("Seed B" → SB, "Motoline" → MOT); "" when it has no Latin letter. */
export function companyCode(name: string): string {
  const plain = name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toUpperCase()
  const own = wordsOf(plain.replace(LEGAL_FORMS, ' '))
  // A company called like a legal form keeps its name.
  const words = own.length > 0 ? own : wordsOf(plain)
  if (words.length === 0) return ''
  return words.length === 1 ? words[0]!.slice(0, 3) : words.map((word) => (/^\d+$/.test(word) ? word : word[0]!)).join('').slice(0, 6)
}

/** The first free code: the name's own, then with a number behind it. The code of a company put away stays taken: it stands on papers. */
export function freeCompanyCode(name: string, taken: ReadonlySet<string>): string {
  const base = companyCode(name) || 'C'
  for (let number = 1; ; number++) {
    const code = number === 1 ? base : `${base.slice(0, MOST - String(number).length)}${number}`
    if (!taken.has(code)) return code
  }
}

/** The code of the company's first site: the company's with a number. */
export function freeSiteCode(companyCode: string, taken: ReadonlySet<string>): string {
  for (let number = 1; ; number++) {
    const code = `${companyCode.slice(0, MOST - String(number).length)}${number}`
    if (!taken.has(code)) return code
  }
}

/** The name of its first site: the town tells it apart ("Seed B, Sialkot"). */
export const siteNameOf = (company: string, city: string): string => (city.trim() ? `${company.trim()}, ${city.trim()}` : company.trim()).slice(0, 200)

// ---- putting a company away ---------------------------------------------------------------------------------------------------------------

/** What keeps a company from being put away, in the order a person reads it: work and money not finished, then what stands at its sites. */
export const COMPANY_STANDING = ['orders', 'customerOrders', 'requests', 'quotes', 'returns', 'complaints', 'afterSales', 'samples', 'workOrders', 'outsideWork', 'purchaseOrders', 'supplierInvoices', 'invoices', 'draftInvoices', 'stock', 'workers', 'devices', 'printers', 'stations'] as const
export type CompanyStanding = (typeof COMPANY_STANDING)[number]
