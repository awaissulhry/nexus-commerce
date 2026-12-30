import { said, saidAlways } from '../core/errors'
import { countryName } from '../documents/i18n'
import type { DocumentLanguage } from '../documents/model'
import { isEuMemberState } from './eu'
import { TaxRuleError } from './rules'
import { parseDecimal } from './decimal'
import { isValidPartitaIva } from './tax-ids'

/**
 * A sale by a company outside Italy: its own two answers in place of the Italian rules, so that a person can read why a line says what it
 * says. Pure; nothing here is asked of a company in Italy.
 *
 *   the goods leave the seller's country   0, with the words of the export (between two EU countries, to a business: the words of that)
 *   the goods stay                         the rate the company typed once in its settings (Company.homeTaxRatePct); missing: a problem
 *                                          that names the field, never a guess
 *
 * A line keeps it as its rate with a reason and no Natura (the Italian code): the words of the zero, else the name of the tax. What the
 * law of each country asks beyond this is for the company's adviser.
 */

export interface SaleAbroad {
  readonly sellerCountry: string
  /** The rate of a sale inside its own country, as the company typed it ("18.00"); null: not typed yet. */
  readonly homeTaxRatePct: string | null
  readonly buyerCountry: string
  readonly buyerIsBusiness: boolean
  /** Where the goods go. */
  readonly goodsTo: string
}

const code = (country: string | null | undefined): string => country?.trim().toUpperCase() ?? ''

/** The country a company's papers are made in: its registered office's, else the company's, else Italy. */
export const countryOfCompany = (company: { readonly country?: string | null; readonly address?: { readonly country?: string | null } | null }): string => code(company.address?.country) || code(company.country) || 'IT'
/** Whether Italian law does NOT make the company's papers: no regime, no e-invoice, no Italian document kinds. */
export const isAbroadCompany = (company: Parameters<typeof countryOfCompany>[0]): boolean => countryOfCompany(company) !== 'IT'

const ITALIAN_VAT = /^IT\d{11}$/
/** An Italian VAT number, with its IT or as eleven digits whose check digit is right (another country's number of eleven digits is typed with its own letters before it). */
const isItalianNumber = (value: string | null | undefined): boolean => {
  const number = (value ?? '').replace(/\s+/g, '').toUpperCase()
  return ITALIAN_VAT.test(number) || isValidPartitaIva(number)
}
/** What an Italian company still carries that no company outside Italy has: its regime, its VAT number. */
export const italianLeftovers = (company: { readonly regimeFiscale?: string | null; readonly vatNumber?: string | null; readonly fiscalCode?: string | null }): ('REGIME' | 'VAT_NUMBER')[] => [
  ...(company.regimeFiscale?.trim() ? (['REGIME'] as const) : []),
  ...(isItalianNumber(company.vatNumber) || isItalianNumber(company.fiscalCode) ? (['VAT_NUMBER'] as const) : []),
]

type Placed = Parameters<typeof countryOfCompany>[0]
/** Which way a change of its country takes a company over the border of Italy; null: it stays on its side. */
export const crossesItaly = (before: Placed, after: Placed): 'OUT' | 'IN' | null => (isAbroadCompany(before) === isAbroadCompany(after) ? null : isAbroadCompany(after) ? 'OUT' : 'IN')

export const COUNTRY_STOPS = Object.freeze({
  INVOICES: saidAlways('This company has issued invoices: its country stays on its side of the border of Italy. Make a new company for the other country.', 'Questa società ha già fatto delle fatture: non può passare dall’Italia all’estero, o al contrario. Fai una società nuova per l’altro paese.'),
  TAX_OFFICE: saidAlways('This company is connected to the Italian tax office. End that connection first.', 'Questa società è collegata all’Agenzia delle Entrate: prima chiudi quel collegamento.'),
  REGIME: saidAlways('This company has an Italian tax regime. Empty it in the same change.', 'Questa società ha un regime fiscale italiano: svuotalo nello stesso cambio.'),
  VAT_NUMBER: saidAlways('This company has an Italian VAT number (IT and 11 digits). Empty it, or type its own, in the same change.', 'Questa società ha una partita IVA italiana: svuotala, o scrivi la sua, nello stesso cambio.'),
})
/**
 * Why a company may not cross the border of Italy now: another law makes its invoices from then on, and one wrong country in an address
 * would take the Italian VAT off every invoice. Empty: it may, with a clear yes and a fresh code.
 */
export function countryStops(way: 'OUT' | 'IN', company: { readonly regimeFiscale?: string | null; readonly vatNumber?: string | null; readonly fiscalCode?: string | null; readonly issuedInvoices: number; readonly taxOfficeLinks: number }): (keyof typeof COUNTRY_STOPS)[] {
  if (company.issuedInvoices > 0) return ['INVOICES']
  return way === 'IN' ? [] : [...(company.taxOfficeLinks > 0 ? (['TAX_OFFICE'] as const) : []), ...italianLeftovers(company)]
}

export const saleAbroad = (seller: { readonly country: string; readonly homeTaxRatePct: string | null }, buyer: { readonly country: string; readonly business: boolean }, goodsTo?: string | null): SaleAbroad => ({
  sellerCountry: code(seller.country),
  homeTaxRatePct: seller.homeTaxRatePct,
  buyerCountry: code(buyer.country),
  buyerIsBusiness: buyer.business,
  goodsTo: code(goodsTo) || code(buyer.country),
})

/** What a line says beside its rate: the reason of a zero, or the name of the tax. Kept in English on the line, printed in the paper's language. */
export const ABROAD_REASONS = Object.freeze({
  EXPORT: { en: 'Export of goods: 0 % tax', it: 'Esportazione di merci: imposta 0 %' },
  INTRA_EU: { en: 'Supply to a business in another EU country: the customer accounts for the VAT', it: "Cessione a un'impresa in un altro Paese UE: l'IVA è a carico del cliente" },
  SALES_TAX: { en: 'Sales tax', it: 'Imposta sulle vendite' },
  VAT: { en: 'VAT', it: 'IVA' },
  TAX: { en: 'Tax', it: 'Imposta' },
} as const satisfies Readonly<Record<string, Readonly<Record<DocumentLanguage, string>>>>)

/** A line's reason in the language of the paper; words a person typed stay as they are. */
export const abroadReasonWords = (reason: string, language: DocumentLanguage): string => Object.values(ABROAD_REASONS).find((words) => words.en === reason)?.[language] ?? reason

const TAX_NAMES: readonly string[] = [ABROAD_REASONS.SALES_TAX.en, ABROAD_REASONS.VAT.en, ABROAD_REASONS.TAX.en]
/** Whether a line's reason is the name of the tax it charges, and not why it charges none. */
export const isTaxName = (reason: string): boolean => TAX_NAMES.includes(reason)

/** Countries whose tax on a sale is called VAT, beside the EU. */
const VAT_COUNTRIES = new Set(['GB', 'CH', 'NO'])
const calledVat = (country: string): boolean => isEuMemberState(country) || VAT_COUNTRIES.has(country)
/** The name of the tax on a sale inside a country. */
export const homeTaxName = (country: string): string => (code(country) === 'PK' ? ABROAD_REASONS.SALES_TAX : calledVat(code(country)) ? ABROAD_REASONS.VAT : ABROAD_REASONS.TAX).en

export const HOME_TAX_RATE_PATH = 'company/homeTaxRatePct'
export const homeTaxRateMissing = (country: string): string => said(`The company has no tax rate for a sale inside ${countryName(country, 'en')} yet. Type it once with the company; it is never guessed.`, `La società non ha ancora un’aliquota per vendere in ${countryName(country, 'it')}: scrivila una volta nella sua scheda. Nessuno la indovina.`)

/** The rate and the reason of a sale from abroad. Throws where the company has not said its home rate. */
export function decideAbroad(sale: SaleAbroad): { readonly rate: string; readonly reason: string } {
  const leaves = sale.goodsTo !== sale.sellerCountry
  const insideEu = isEuMemberState(sale.sellerCountry) && isEuMemberState(sale.goodsTo)
  if (leaves && !insideEu) return { rate: '0.00', reason: ABROAD_REASONS.EXPORT.en }
  if (leaves && sale.buyerIsBusiness) return { rate: '0.00', reason: ABROAD_REASONS.INTRA_EU.en }
  const rate = sale.homeTaxRatePct === null ? null : parseDecimal(sale.homeTaxRatePct)
  if (rate === null) throw new TaxRuleError('HOME_TAX_RATE_MISSING', homeTaxRateMissing(sale.sellerCountry), 'COMPANY_OUTSIDE_ITALY', HOME_TAX_RATE_PATH)
  return { rate: rate.toFixed(2), reason: homeTaxName(sale.sellerCountry) }
}

/** An export that arrives in the EU: there the customer pays import VAT at the customs. The country it arrives in, for the office's page; never on the paper. */
export const importVatIn = (reasons: readonly (string | null)[], goodsTo: string | null | undefined): string | null => (reasons.includes(ABROAD_REASONS.EXPORT.en) && isEuMemberState(code(goodsTo)) ? code(goodsTo) : null)

// ---- the names of tax numbers ------------------------------------------------------------------------------------------

/** Which of a company's two number fields holds it (Company.vatNumber, Company.fiscalCode). */
export type TaxNumberField = 'vatNumber' | 'fiscalCode'

/** Pakistan's national tax number: seven digits and a check digit. The sales tax number (STRN) has thirteen. */
const NTN = /^\d{7}(-?\d)?$/
/** Pakistan's identity card number of a person: thirteen digits. */
const CNIC = /^\d{5}-?\d{7}-?\d$/

/** A tax number by the name its country uses; else "VAT number" where the tax is called VAT, else "Tax number". */
export function taxNumberName(country: string, field: TaxNumberField, value: string, language: DocumentLanguage): string {
  if (code(country) === 'PK' && field === 'fiscalCode' && CNIC.test(value.trim())) return 'CNIC'
  if (code(country) === 'IT' && field === 'fiscalCode') return language === 'it' ? 'Codice fiscale' : 'Tax code'
  if (code(country) === 'PK') return field === 'fiscalCode' || NTN.test(value.trim()) ? 'NTN' : 'STRN'
  if (field === 'vatNumber' && calledVat(code(country))) return language === 'it' ? 'Partita IVA' : 'VAT number'
  return language === 'it' ? 'Codice fiscale estero' : 'Tax number'
}

/**
 * Whether an order and a quote count the tax already: only a sale inside the company's own country at the rate it typed. An export's place is
 * known when its goods leave, and a rate nobody typed is not guessed: there the tax comes with the invoice.
 */
export function taxIsCounted(sale: SaleAbroad): boolean {
  try {
    return isTaxName(decideAbroad(sale).reason)
  } catch (error) {
    if (error instanceof TaxRuleError) return false
    throw error
  }
}

// ---- where the goods start ---------------------------------------------------------------------------------------------

export const GOODS_START_PATH = 'shipment/site'
export const GOODS_START_COUNTRY_PATH = 'shipment/site/country'
/** A place without a country: whether its goods leave a country cannot be said. */
export const goodsStartMissing = (place: string): { readonly path: string; readonly message: string; readonly words: { readonly en: string; readonly it: string } } => {
  const words = {
    en: `The site ${place} has no country yet: type its address. The country the goods leave from decides the tax.`,
    it: `La sede ${place} non ha ancora un paese: scrivi il suo indirizzo. Il paese da cui parte la merce decide l'imposta.`,
  }
  return { path: GOODS_START_COUNTRY_PATH, message: words.en, words }
}
/**
 * Two countries decide the tax of a sale: the company's and the one its goods start from. Where they differ no rule here answers: it is
 * said in words, for the adviser. For a company outside Italy it stops the invoice; one in Italy goes on with a written reason. `start`
 * null: nothing to compare.
 */
export function goodsStartProblem(company: string, start: string | null | undefined): { readonly path: string; readonly message: string; readonly words: { readonly en: string; readonly it: string } } | null {
  const from = code(start)
  if (!from || from === code(company)) return null
  const words = {
    en: `Ask your adviser: the goods leave from ${countryName(from, 'en')}, the company stands in ${countryName(code(company), 'en')}. The app does not know the tax of such a sale.`,
    it: `Chiedi al consulente: il paese da cui parte la merce (${countryName(from, 'it')}) non è quello dell'azienda (${countryName(code(company), 'it')}). L'app non sa quale imposta ha questa vendita.`,
  }
  return { path: GOODS_START_PATH, message: words.en, words }
}
