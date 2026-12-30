import { legalProblems } from '../documents/legal'
import { ownNumberProblems, ownPlaceProblems } from '../org/own-numbers'
import { createHash } from 'node:crypto'
import { saidAlways, type Issue } from '../core/errors'
import { fromMinorUnits, type MinorUnits } from '../core/money'
import type { BusinessDate } from '../core/time'
import type { CompanyLegal, DocumentInput, DocumentLanguage, DocumentLine, DocumentPayment, DocumentReference, PaidBefore, PaperBank, PostalAddress } from '../documents/model'
import type { PrintedOption } from '../documents/options-block'
import type { TaxIdentityFields } from '../parties/tax'
import { COUNTRY_STOPS, isAbroadCompany, italianLeftovers, type TaxNumberField } from '../tax/abroad'
import { Dec } from '../tax/decimal'
import { ownWordsIn } from './own-words'
import { NO_SDI_CODE, splitEuVatNumber } from '../parties/tax'
import type { PriceBasis } from '../tax/vat-summary'
import type {
  Address,
  DepositDeduction,
  FatturaPaBuyer,
  FatturaPaDocumentType,
  FatturaPaInvoiceInput,
  FatturaPaLineInput,
  FatturaPaSeller,
  RegimeFiscale,
} from './fatturapa/types'
import { treatmentOf, type InvoiceDocType, type InvoiceLineKind, type StoredVat } from './invoices'
// B-W2b-392: the declaration of intent printed on its N3.5 lines.
import { INTENT_NATURA, intentOtherData } from './intent/intent'

/**
 * From the factory's records to the two documents of an issued invoice (B-W1-28; FIN-057, FIN-085), pure:
 *
 *   sellerOf      the company's row (c.c. art. 2250 data, its RegimeFiscale) → FatturaPaSeller: the `seller` snapshot the
 *                 invoice keeps from its issue on
 *   billToOf      the buyer's tax identity in force at the invoice date and its registered office → FatturaPaBuyer: the
 *                 `billTo` snapshot (with the VIES proof a zero-rated EU sale rests on, `vies`)
 *   fatturaPaInputOf   the issued invoice (snapshots, lines, number, date) → the FatturaPA builder's input: the legal XML
 *   invoiceCopyOf      the same → the INVOICE_COPY document (platform/documents prints it with the company's legal data)
 *
 * The XML is rebuilt from the frozen invoice alone, so a retry makes the same file.
 */

// ---- the seller ---------------------------------------------------------------------------------------------------

/** What the Company row holds for the seller (factory-db _core Company). */
export interface CompanySellerFacts {
  readonly legalName: string
  readonly vatNumber: string | null
  readonly fiscalCode: string | null
  readonly regimeFiscale: string | null
  readonly reaOffice: string | null
  readonly reaNumber: string | null
  /** Decimal(18,2) as a string. */
  readonly shareCapital: string | null
  readonly soleShareholder: boolean
  readonly inLiquidation: boolean
  readonly address: PostalAddress | null
  /** Its country, where the address names none. */
  readonly country?: string | null
}

/** The seller of an invoice from a company outside Italy, as it names itself: the `seller` snapshot such an invoice keeps. No FatturaPA is made of it. */
export interface AbroadSeller {
  readonly kind: 'ABROAD'
  readonly name: string
  readonly address: Address
  readonly vatNumber: string | null
  readonly fiscalCode: string | null
}
export type InvoiceSeller = FatturaPaSeller | AbroadSeller
/** Whether an invoice was issued by a company outside Italy (its kept seller says it, whatever the company's row says since). */
export const isAbroadSeller = (seller: unknown): seller is AbroadSeller => seller !== null && typeof seller === 'object' && (seller as { kind?: unknown }).kind === 'ABROAD'

const text = (value: string | null | undefined): string | null => value?.trim() || null

function abroadSellerOf(company: CompanySellerFacts): { readonly seller: AbroadSeller | null; readonly issues: Issue[] } {
  const issues: Issue[] = []
  const { address } = company
  const [vatNumber, fiscalCode] = [text(company.vatNumber), text(company.fiscalCode)]
  if (!vatNumber && !fiscalCode) issues.push({ path: 'company/taxNumber', message: 'The company needs its tax number on the invoice (in Pakistan its NTN or STRN): type it with the company.' })
  // A company that still carries Italian tax data is an Italian one with a wrong country, or half moved: it never sells at the easy rate.
  for (const left of italianLeftovers(company)) issues.push({ path: `company/country/${left}`, message: COUNTRY_STOPS[left] })
  if (!text(company.legalName)) issues.push({ path: 'company/legalName', message: 'The company needs its legal name.' })
  if (!address || !text(address.line1) || !text(address.city) || !text(address.country)) issues.push({ path: 'company/address', message: 'The company needs its address on the invoice: street, city and country.' })
  return { seller: issues.length > 0 ? null : { kind: 'ABROAD', name: company.legalName.trim(), address: addressOf(address!), vatNumber, fiscalCode }, issues }
}

const REGIME = /^RF(0[1-9]|1[0-9]|20)$/
const ITALIAN_VAT = /^(?:IT)?(\d{11})$/

/** The seller as the invoice names it, or the problems (paths `company/...`) the company's row must fix first: in Italy as FatturaPA asks. */
export function sellerOf(company: CompanySellerFacts): { readonly seller: InvoiceSeller | null; readonly issues: Issue[] } {
  if (isAbroadCompany(company)) return abroadSellerOf(company)
  const issues: Issue[] = []
  const vat = company.vatNumber === null ? null : ITALIAN_VAT.exec(company.vatNumber.replace(/\s+/g, '').toUpperCase())?.[1] ?? null
  if (vat === null) issues.push({ path: 'company/vatNumber', message: 'The company needs its Partita IVA (IT and 11 digits) to issue an invoice.' })
  if (company.regimeFiscale === null || !REGIME.test(company.regimeFiscale)) {
    issues.push({ path: 'company/regimeFiscale', message: 'The company needs its tax regime (RegimeFiscale, RF01 for the ordinary regime): set it in Finance settings.' })
  }
  const address = company.address
  if (!address || !address.line1?.trim() || !address.postalCode?.trim() || !address.city?.trim()) {
    issues.push({ path: 'company/address', message: 'The company needs its registered office: street, postal code and city.' })
  }
  if (issues.length > 0 || vat === null || !address) return { seller: null, issues }
  const hasRea = company.reaOffice !== null && company.reaNumber !== null && company.reaOffice.trim() !== '' && company.reaNumber.trim() !== ''
  const seller: FatturaPaSeller = {
    vatNumber: vat,
    ...(company.fiscalCode && company.fiscalCode !== vat ? { fiscalCode: company.fiscalCode.trim().toUpperCase() } : {}),
    name: company.legalName.trim(),
    taxRegime: company.regimeFiscale as RegimeFiscale,
    address: addressOf(address),
    ...(hasRea
      ? {
          rea: {
            office: company.reaOffice!.trim().toUpperCase(),
            number: company.reaNumber!.trim(),
            ...(company.shareCapital === null ? {} : { shareCapital: company.shareCapital }),
            ...(company.soleShareholder ? { shareholders: 'SU' as const } : {}),
            inLiquidation: company.inLiquidation,
          },
        }
      : {}),
  }
  return { seller, issues }
}

/**
 * Everything that keeps the company from issuing an invoice: what the invoice itself needs of its seller (sellerOf), and what its paper must print
 * (documents/legal legalProblems, the printer's own list). One question for the issue, the settings and "Ready to issue invoices": a number is
 * never given to an invoice whose paper can not be made.
 */
export function sellerProblems(company: CompanySellerFacts & { readonly currency: string }): Issue[] {
  const own = sellerOf(company).issues
  const said = new Set(own.map((issue) => (issue.path === 'company/taxNumber' ? 'company/vatNumber' : issue.path)))
  // A number that is there and is wrong: the file would be refused at the issue. (Not one that is asked for already.)
  const wrong = ownNumberProblems(company).filter((issue) => !said.has(`company/${issue.path}`)).map((issue) => ({ path: `company/${issue.path}/WRONG`, message: issue.message }))
  // The CAP and the province: the same file refuses them. (Not of an address that is asked for already.)
  const place = said.has('company/address') ? [] : ownPlaceProblems(company).map((issue) => ({ path: `company/${issue.path}`, message: issue.message }))
  return [...own, ...legalProblems(company as CompanyLegal).filter((issue) => !said.has(issue.path)), ...wrong, ...place]
}

/**
 * An invoice that got its number while the company had no register entry (REA) keeps a company its printer refuses. The entry the company has now
 * is put where NONE stood; what stood stays as it was. Only of the same company: its codice fiscale is the one on the invoice.
 */
export function withRegisterEntry(asIssued: CompanyLegal, today: CompanyLegal): CompanyLegal {
  const has = (company: CompanyLegal): boolean => !!company.reaOffice?.trim() && !!company.reaNumber?.trim()
  const number = (company: CompanyLegal): string => (company.fiscalCode ?? '').replace(/\s+/g, '').toUpperCase()
  if (has(asIssued) || !has(today) || number(asIssued) === '' || number(asIssued) !== number(today)) return asIssued
  return { ...asIssued, reaOffice: today.reaOffice, reaNumber: today.reaNumber }
}

/** A FatturaPA address as a paper prints it: its house number, when it stands apart, behind its street. */
export const printedAddressOf = (address: Address): PostalAddress => ({
  line1: [address.street, address.streetNumber].filter((part) => typeof part === 'string' && part.trim() !== '').join(' '),
  postalCode: address.postcode ?? '',
  city: address.city,
  province: address.province ?? null,
  country: address.country,
})

/**
 * The company as an issued invoice's paper names it: `known`, but for what the invoice's own seller says differently. The e-invoice is
 * made from that seller, also when a refused one is corrected; the two never tell the customer another seat or another tax number.
 * What the seller does not say stays as `known` says it: a stored seller may have no register entry, and a paper without one is refused.
 * An entry is said whole: one without a capital says there is none.
 *
 * `ofItsDay`: `known` is the company as it printed itself that day (Invoice.paperKept), and nothing of today is in the answer. Then a
 * seller without a codice fiscale says it is the Partita IVA (sellerOf leaves it out only then). Else `known` is the company as it is
 * now, and an unsaid codice fiscale is the company's, while its Partita IVA is still the seller's.
 */
export function companyAsIssued(known: CompanyLegal, seller: InvoiceSeller, ofItsDay: boolean): CompanyLegal {
  if (isAbroadSeller(seller)) {
    const { address } = seller
    return { ...known, legalName: seller.name, vatNumber: seller.vatNumber, fiscalCode: seller.fiscalCode, address: printedAddressOf(address) }
  }
  const said = sellerOf({
    legalName: known.legalName,
    vatNumber: known.vatNumber,
    fiscalCode: known.fiscalCode,
    regimeFiscale: seller.taxRegime,
    reaOffice: known.reaOffice,
    reaNumber: known.reaNumber,
    shareCapital: known.shareCapital,
    soleShareholder: known.soleShareholder === true,
    inLiquidation: known.inLiquidation === true,
    address: known.address,
  }).seller
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b))
  if (said && same(said, seller)) return known
  const { rea } = seller
  const sameVat = known.vatNumber !== null && ITALIAN_VAT.exec(known.vatNumber.replace(/\s+/g, '').toUpperCase())?.[1] === seller.vatNumber
  return {
    ...known,
    legalName: seller.name,
    vatNumber: `IT${seller.vatNumber}`,
    fiscalCode: seller.fiscalCode ?? (!ofItsDay && sameVat && known.fiscalCode ? known.fiscalCode : seller.vatNumber),
    address: printedAddressOf(seller.address),
    ...(rea
      ? {
          reaOffice: rea.office,
          reaNumber: rea.number,
          shareCapital: rea.shareCapital === undefined ? null : String(rea.shareCapital),
          soleShareholder: rea.shareholders === 'SU',
          inLiquidation: rea.inLiquidation === true,
        }
      : {}),
  }
}

/** The database keeps a stored object's keys in an order of its own. */
const sortedKeys = (value: unknown): unknown =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, entry]) => [key, sortedKeys(entry)])) : value

/** A postal address (Company, PartyAddress) as FatturaPA's Sede: the province only in Italy. */
export function addressOf(address: PostalAddress): Address {
  const country = address.country.trim().toUpperCase()
  const italian = country === 'IT'
  return {
    street: [address.line1, address.line2].filter((part): part is string => typeof part === 'string' && part.trim() !== '').map((part) => part.trim()).join(', '),
    ...(address.postalCode?.trim() ? { postcode: address.postalCode.trim() } : {}),
    city: address.city.trim(),
    ...(italian && address.province?.trim() ? { province: address.province.trim().toUpperCase() } : {}),
    country,
  }
}

// ---- the buyer ----------------------------------------------------------------------------------------------------

/** The VIES proof a zero-rated EU sale rests on (B-W1-07 ViesCheck), kept in the billTo snapshot. */
export interface ViesProof {
  readonly checkId: string
  readonly consultationNumber: string
  /** ISO 8601 UTC. */
  readonly checkedAt: string
}

/** The buyer on the invoice of a company outside Italy: its name, its place and its tax number as its own country writes it. */
export interface PlainBuyer {
  readonly kind: 'PLAIN'
  readonly name: string
  readonly address: Address
  /** Null: a person without one. */
  readonly taxNumber: string | null
  /** Which of the customer's two number fields it stood in: each has its own name on the paper. */
  readonly taxNumberField?: TaxNumberField | undefined
}

/** The billTo snapshot: FatturaPA's buyer, plus the proof of a zero-rated EU sale; from a company outside Italy the plain buyer. */
export type BillTo = (FatturaPaBuyer | PlainBuyer) & { readonly vies?: ViesProof | null }

export interface BuyerFacts {
  readonly legalName: string
  /** The tax identity in force at the invoice date (identityAt), or null. */
  readonly identity: Pick<TaxIdentityFields, 'country' | 'taxMode' | 'vatNumber' | 'fiscalCode' | 'sdiRecipientCode' | 'pec'> | null
  /** The ACTIVE registered office (FatturaPA Sede of the buyer), else its default invoice address. */
  readonly address: PostalAddress | null
  readonly vies?: ViesProof | null
  /** Set when the seller is a company outside Italy: whether the buyer is a business (then its tax number stands on the invoice). */
  readonly abroad?: { readonly business: boolean } | undefined
}


/** Why no invoice is made of a customer without tax details: what to add, and where (the one sentence of every invoice path). */
export const NO_TAX_DETAILS =
  saidAlways('The customer has no tax details yet, so no invoice can be made. Open the customer, then Terms & requirements, and add them under Tax identity & e-invoice (country, kind of customer, VAT number or fiscal code). Then make the invoice again.', 'Il cliente non ha ancora i suoi dati fiscali: senza, una fattura non si può fare. Apri il cliente, vai in Condizioni e requisiti, e scrivi il paese, che cliente è, e la partita IVA o il codice fiscale. Poi rifai la fattura.')

/** The buyer as FatturaPA names it, or the problems (paths `party/...`) the customer's record must fix first. */
export function billToOf(facts: BuyerFacts): { readonly billTo: BillTo | null; readonly issues: Issue[]; /** A business without a tax number: a small shop may have none, a person says so. */ readonly noNumber?: boolean } {
  const issues: Issue[] = []
  const identity = facts.identity
  if (facts.abroad) {
    const vatNumber = text(identity?.vatNumber)
    const taxNumber = vatNumber ?? text(identity?.fiscalCode)
    const noNumber = facts.abroad.business && !taxNumber ? { noNumber: true } : {}
    if (facts.address === null) issues.push({ path: 'party/addresses', message: "The customer has no address for the invoice yet: type its registered office." })
    return { billTo: issues.length > 0 ? null : { kind: 'PLAIN', name: facts.legalName.trim(), address: addressOf(facts.address!), taxNumber, ...(taxNumber ? { taxNumberField: vatNumber ? 'vatNumber' : 'fiscalCode' } : {}) }, issues, ...noNumber }
  }
  if (identity === null) issues.push({ path: 'party/taxIdentity', message: NO_TAX_DETAILS })
  if (facts.address === null) issues.push({ path: 'party/addresses', message: "The customer has no registered office: the invoice names the buyer's seat (sede legale)." })
  if (identity === null || facts.address === null) return { billTo: null, issues }
  const address = addressOf(facts.address)
  const name = facts.legalName.trim()
  const vies = facts.vies ? { vies: facts.vies } : {}
  switch (identity.taxMode) {
    case 'IT_B2B': {
      const vat = identity.vatNumber?.replace(/^IT/, '') ?? null
      if (!vat) return { billTo: null, issues: [{ path: 'party/taxIdentity/vatNumber', message: 'An Italian business is invoiced with its Partita IVA.' }] }
      const sdi = identity.sdiRecipientCode && identity.sdiRecipientCode !== NO_SDI_CODE ? { sdiCode: identity.sdiRecipientCode } : {}
      const pec = !('sdiCode' in sdi) && identity.pec ? { pec: identity.pec } : {}
      const fiscal = identity.fiscalCode && identity.fiscalCode !== vat ? { fiscalCode: identity.fiscalCode } : {}
      return { billTo: { kind: 'IT_BUSINESS', vatNumber: vat, ...fiscal, name, address, ...sdi, ...pec, ...vies }, issues }
    }
    case 'IT_B2C': {
      if (!identity.fiscalCode) return { billTo: null, issues: [{ path: 'party/taxIdentity/fiscalCode', message: 'An Italian consumer is invoiced with the codice fiscale.' }] }
      const sdi = identity.sdiRecipientCode && identity.sdiRecipientCode !== NO_SDI_CODE ? { sdiCode: identity.sdiRecipientCode } : {}
      const pec = !('sdiCode' in sdi) && identity.pec ? { pec: identity.pec } : {}
      return { billTo: { kind: 'IT_CONSUMER', fiscalCode: identity.fiscalCode, name, address, ...sdi, ...pec, ...vies }, issues }
    }
    default: {
      // A buyer outside Italy: CodiceDestinatario XXXXXXX, its tax id in its country (IdCodice, without the prefix).
      const split = identity.vatNumber ? splitEuVatNumber(identity.vatNumber) : null
      const taxId = split ? split.number : (identity.vatNumber ?? identity.fiscalCode)
      if (!taxId) {
        return { billTo: null, issues: [{ path: 'party/taxIdentity/vatNumber', message: "A customer outside Italy is invoiced with its tax id in its country (FatturaPA IdCodice): add it to the customer's tax identity." }] }
      }
      return { billTo: { kind: 'FOREIGN', country: identity.country, taxId, name, address, ...vies }, issues }
    }
  }
}

/** The buyer of a billTo snapshot, without the proof (the builder takes FatturaPA's shape only). */
export function buyerOfBillTo(billTo: BillTo): FatturaPaBuyer {
  if (billTo.kind === 'PLAIN') throw new Error('an invoice of a company outside Italy has no e-invoice')
  const { vies: _vies, ...buyer } = billTo as BillTo & { vies?: unknown }
  return buyer as FatturaPaBuyer
}

// ---- the issued invoice -------------------------------------------------------------------------------------------

/** A line as the InvoiceLine row holds it. */
export interface StoredLine extends StoredVat {
  readonly seq: number
  readonly kind: InvoiceLineKind
  readonly description: string
  readonly itemCode: string | null
  /** Decimal(18,4) / (18,6) / (7,4) as strings. */
  readonly quantity: string
  readonly uom: string | null
  readonly unitPrice: string
  readonly discountPct: string | null
  readonly netAmount: MinorUnits
  readonly grossAmount: MinorUnits | null
  /** TD24 with several DDTs: the DDT's number. */
  readonly ddtNumber?: string | null
  /** DEPOSIT_DEDUCTION: the TD02 deducted, as issued. */
  readonly deposit?: { readonly number: string; readonly issueDate: BusinessDate } | null
  /** B-W2b-374 (XF3:03): the options of the order line it bills, printed on the copy only (the XML's Descrizione is the line's). */
  readonly options?: readonly PrintedOption[] | null
  /** What a look's columns may show of it, on the copy only: size, colour, customs code, its order, a person's own words. */
  readonly paper?: Pick<DocumentLine, 'size' | 'madeToMeasure' | 'sizeApart' | 'colour' | 'hsCode' | 'ddtNumber' | 'orderNumber' | 'own' | 'counts'> | null
}

/** An invoice as issued: what both documents print. */
export interface IssuedInvoice {
  readonly id: string
  readonly docType: InvoiceDocType
  readonly number: string
  readonly issueDate: BusinessDate
  readonly currency: string
  readonly priceBasis: PriceBasis
  readonly seller: InvoiceSeller
  readonly billTo: BillTo
  readonly lines: readonly StoredLine[]
  readonly netTotal: MinorUnits
  readonly vatTotal: MinorUnits
  readonly grossTotal: MinorUnits
  readonly vatSummary: readonly { readonly rate: string | null; readonly nature: string | null; readonly legalRef?: string | null; readonly taxable: MinorUnits; readonly vat: MinorUnits }[]
  readonly stampDutyAmount: MinorUnits | null
  readonly causale: string | null
  /** The customer's purchase orders (DatiOrdineAcquisto). */
  readonly purchaseOrders: readonly { readonly number: string; readonly date?: BusinessDate | null }[]
  /** TD24 (and a TD01 with DDTs): the DDTs. */
  readonly ddts: readonly { readonly number: string; readonly date: BusinessDate }[]
  /** TD04: the invoice it credits. */
  readonly credits?: { readonly number: string; readonly issueDate: BusinessDate } | null
  /** The sales order it bills, for the copy. */
  /** The order as the customer names it (sales/customer-numbers customerOrderRefOf), said where no purchase order of theirs is; never our own number. */
  readonly salesOrder?: { readonly number: string; readonly date: BusinessDate | null } | null
  readonly paymentTerms?: { readonly condition: 'TP01' | 'TP02' | 'TP03'; readonly installments: readonly { readonly method: string; readonly amount: MinorUnits; readonly dueDate?: string | null; readonly iban?: string | null }[] } | null
  /** The printed name of its payment terms in the paper's language ("Bank transfer 30 days end of month"); the paper only. */
  readonly termsWords?: string | null
  /** Deposits its customer paid before, without an invoice of their own; the paper only. */
  readonly paidBefore?: readonly PaidBefore[] | undefined
  /** The company's bank account as stored now: the paper names the bank and the holder of the account the invoice asks to pay to. */
  readonly bank?: PaperBank | null
  /** Where the goods went when that is not the buyer's seat, and how they were sent; the paper only. */
  readonly deliverTo?: DocumentInput['deliverTo']
  readonly sent?: DocumentInput['sent']
  /** The Causale in the paper's own language where it differs from the e-invoice's (its euro equivalent); absent: `causale`. */
  readonly paperCausale?: string | null
  /** B-W2b-392 (FIN-100): the declaration of intent its N3.5 lines rest on, printed on each of them (AltriDatiGestionali INTENTO). */
  readonly declarationOfIntent?: { readonly protocolNumber: string; readonly protocolDate: BusinessDate } | null
}

/**
 * ProgressivoInvio: 5 letters or digits from the invoice id, so the file name is fixed by the invoice (a retry makes the
 * same file). The SDI provider (B-W1-50) may name its sends its own way.
 */
export function progressiveOf(invoiceId: string): string {
  const hash = createHash('sha256').update(invoiceId).digest()
  const value = hash.readUInt32BE(0) % 36 ** 5
  return value.toString(36).toUpperCase().padStart(5, '0')
}

const decimalText = (minor: MinorUnits, currency: string): string => fromMinorUnits(minor, currency).toFixed(2)

/** The FatturaPA builder's input for an issued invoice. Throws when a stored line holds a VAT the builder cannot carry. */
export function fatturaPaInputOf(invoice: IssuedInvoice): FatturaPaInvoiceInput {
  if (isAbroadSeller(invoice.seller)) throw new Error('an invoice of a company outside Italy has no e-invoice')
  const ordinary = invoice.lines.filter((line) => line.kind !== 'DEPOSIT_DEDUCTION')
  const deductions = invoice.lines.filter((line) => line.kind === 'DEPOSIT_DEDUCTION')
  const lines: FatturaPaLineInput[] = ordinary.map((line) => {
    const vat = treatmentOf(line)
    if (vat === null) throw new Error(`line ${line.seq} holds a VAT the invoice cannot carry`)
    return {
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      vat,
      ...(line.uom ? { unitOfMeasure: line.uom } : {}),
      ...(line.discountPct ? { discountPercent: line.discountPct } : {}),
      ...(line.itemCode ? { itemCode: { type: 'SKU', value: line.itemCode } } : {}),
      ...(line.ddtNumber && invoice.ddts.length > 1 ? { ddtNumber: line.ddtNumber } : {}),
      // B-W2b-392 (FIN-100): the declaration of intent on each line it makes VAT-free.
      ...(invoice.declarationOfIntent && vat.kind === 'NON_TAXABLE' && vat.natura === INTENT_NATURA ? { otherData: [intentOtherData(invoice.declarationOfIntent)] } : {}),
    }
  })
  const byDeposit = new Map<string, StoredLine[]>()
  for (const line of deductions) {
    if (!line.deposit) throw new Error(`deduction line ${line.seq} names no issued deposit invoice`)
    const key = `${line.deposit.number}|${line.deposit.issueDate}`
    byDeposit.set(key, [...(byDeposit.get(key) ?? []), line])
  }
  const depositDeductions: DepositDeduction[] = [...byDeposit.values()].map((group) => ({
    invoiceNumber: group[0]!.deposit!.number,
    invoiceDate: group[0]!.deposit!.issueDate,
    amounts: group.map((line) => {
      const vat = treatmentOf(line)
      if (vat === null) throw new Error(`line ${line.seq} holds a VAT the invoice cannot carry`)
      const gross = line.grossAmount ?? line.netAmount
      return { vat, taxable: decimalText(-line.netAmount, invoice.currency), vatAmount: decimalText(-(gross - line.netAmount), invoice.currency) }
    }),
    description: group[0]!.description,
  }))
  const terms = invoice.paymentTerms
  return {
    documentType: invoice.docType as FatturaPaDocumentType,
    number: invoice.number,
    date: invoice.issueDate,
    // B-W2b-396 (FIN-063): the invoice's own currency (its euro equivalent is in its Causale).
    currency: invoice.currency,
    transmission: { progressive: progressiveOf(invoice.id) },
    seller: invoice.seller,
    buyer: buyerOfBillTo(invoice.billTo),
    priceBasis: invoice.priceBasis,
    lines,
    ...(depositDeductions.length > 0 ? { depositDeductions } : {}),
    ...(invoice.ddts.length > 0 ? { ddts: invoice.ddts.map((ddt) => ({ number: ddt.number, date: ddt.date })) } : {}),
    ...(invoice.purchaseOrders.length > 0 ? { purchaseOrders: invoice.purchaseOrders.map((order) => ({ number: order.number, ...(order.date ? { date: order.date } : {}) })) } : {}),
    ...(invoice.credits ? { relatedInvoices: [{ number: invoice.credits.number, date: invoice.credits.issueDate }] } : {}),
    ...(terms && terms.installments.length > 0
      ? {
          payment: {
            condition: terms.condition,
            installments: terms.installments.map((item) => ({
              method: item.method as FatturaPaLineInputMethod,
              amount: decimalText(item.amount, invoice.currency),
              ...(item.dueDate ? { dueDate: item.dueDate } : {}),
              ...(item.iban ? { iban: item.iban } : {}),
            })),
          },
        }
      : {}),
    ...(invoice.causale ? { causale: invoice.causale } : {}),
    stampDuty: invoice.stampDutyAmount === null ? 'NONE' : 'AUTO',
  }
}

type FatturaPaLineInputMethod = NonNullable<FatturaPaInvoiceInput['payment']>['installments'][number]['method']

/** The buyer's lines on the copy: name, address, tax ids, SDI code or PEC. */
function copyParty(billTo: BillTo): DocumentInput['party'] {
  const name = 'name' in billTo && billTo.name ? billTo.name : [('firstName' in billTo && billTo.firstName) || '', ('lastName' in billTo && billTo.lastName) || ''].join(' ').trim()
  const address = printedAddressOf(billTo.address)
  if (billTo.kind === 'IT_BUSINESS') return { name, address, vatNumber: `IT${billTo.vatNumber}`, fiscalCode: billTo.fiscalCode ?? null, sdiCode: billTo.sdiCode ?? null, pec: billTo.pec ?? null }
  if (billTo.kind === 'IT_CONSUMER') return { name, address, fiscalCode: billTo.fiscalCode, sdiCode: billTo.sdiCode ?? null, pec: billTo.pec ?? null }
  if (billTo.kind === 'PLAIN') return { name, address, ...(billTo.taxNumberField === 'fiscalCode' ? { fiscalCode: billTo.taxNumber } : { vatNumber: billTo.taxNumber }) }
  return { name, address, vatNumber: `${billTo.country === 'GR' ? 'EL' : billTo.country}${billTo.taxId}` }
}

/**
 * How an invoice is paid, as its paper says it: the way and the instalments of its own terms (frozen at its issue, as the
 * e-invoice carries them), and for a bank transfer the account: the IBAN its terms name, else the company's; the bank's name and
 * the holder are the company's when it is that account. Null when it asks for no money: a credit note, a self-invoice, a deposit
 * already paid (TP03), a total of 0 or less.
 */
export function invoicePaymentOf(invoice: Pick<IssuedInvoice, 'docType' | 'grossTotal' | 'paymentTerms' | 'bank' | 'paidBefore'>): DocumentPayment | null {
  if (!ASKS_FOR_MONEY.includes(invoice.docType) || invoice.grossTotal <= 0) return null
  const terms = invoice.paymentTerms ?? null
  if (terms?.condition === 'TP03') return null
  const parts = terms?.installments ?? []
  const own = invoice.bank ?? null
  const compact = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase()
  const iban = parts.map((part) => part.iban).find((value): value is string => typeof value === 'string' && value.trim() !== '') ?? own?.iban ?? null
  // A bank without IBANs: the company's own account by its number.
  const bank: PaperBank | null = iban === null ? (own?.accountNumber ? own : null) : own?.iban && compact(own.iban) === compact(iban) ? own : { iban }
  return { method: parts[0]?.method ?? null, bank, instalments: stillToPay(parts, invoice.paidBefore ?? []) }
}

/** The parts of a payment less what was paid before: off the first part first, a part it covers is not asked. */
function stillToPay(parts: readonly { readonly amount: MinorUnits; readonly dueDate?: string | null }[], paidBefore: readonly PaidBefore[]): { dueDate: string | null; amountMinor: MinorUnits }[] {
  let off = paidBefore.reduce((sum, paid) => sum + (paid.takenOff ? paid.amountMinor : 0), 0)
  const covered = off > 0
  return parts.flatMap((part) => {
    const taken = Math.min(off, part.amount)
    off -= taken
    return covered && taken === part.amount ? [] : [{ dueDate: part.dueDate ?? null, amountMinor: part.amount - taken }]
  })
}

/** The parts of an invoice still asked once `off` of it is paid or credited, each with its day: what its paper says, as it stands now. */
export const partsStillAsked = (parts: readonly { readonly amount: MinorUnits; readonly dueDate?: string | null | undefined }[], off: MinorUnits): { dueDate: string; amountMinor: MinorUnits }[] =>
  stillToPay(parts.map((part) => ({ amount: part.amount, dueDate: part.dueDate ?? null })), off > 0 ? [{ day: '', amountMinor: off, takenOff: true }] : []).flatMap((part) => (part.dueDate && part.amountMinor > 0 ? [{ dueDate: part.dueDate, amountMinor: part.amountMinor }] : []))

const ASKS_FOR_MONEY: readonly InvoiceDocType[] = ['TD01', 'TD02', 'TD05', 'TD24']

/** A price typed with VAT, without it: the paper names the amount of a line without VAT, so its price too (as the e-invoice does). */
function netUnitPrice(line: Pick<StoredLine, 'unitPrice' | 'quantity' | 'discountPct' | 'netAmount'>, currency: string): string {
  const pieces = new Dec(line.quantity).times(new Dec(100).minus(line.discountPct ?? 0)).dividedBy(100)
  return pieces.isZero() ? line.unitPrice : fromMinorUnits(line.netAmount, currency).dividedBy(pieces).toDecimalPlaces(6).toFixed()
}
const ownNotes = (text: string | null | undefined, language: DocumentLanguage): string | null => (text ? ownWordsIn(text, language) : null)

/** The INVOICE_COPY document of an issued invoice (the company's legal data is added by platform/documents). */
export function invoiceCopyOf(invoice: IssuedInvoice, language: DocumentLanguage): Omit<DocumentInput, 'company' | 'sample'> {
  const lines: DocumentLine[] = invoice.lines.map((line) => ({
    code: line.itemCode,
    description: ownWordsIn(line.description, language),
    quantity: line.quantity,
    uom: line.uom ?? (language === 'it' ? 'N.' : 'No.'),
    unitPrice: invoice.priceBasis === 'GROSS' ? netUnitPrice(line, invoice.currency) : line.unitPrice,
    discountPercent: line.discountPct,
    amountMinor: line.netAmount,
    vatRate: line.vatRatePct,
    vatNature: line.vatNature,
    // B-W2b-374: printed after the description (layout INVOICE_COPY/2).
    options: line.options ?? null,
    ...(line.paper ?? {}),
  }))
  const references: DocumentReference[] = [
    ...invoice.purchaseOrders.map((order) => ({ kind: 'CUSTOMER_ORDER' as const, number: order.number, date: order.date ?? null })),
    ...(invoice.salesOrder && invoice.purchaseOrders.length === 0 ? [{ kind: 'CUSTOMER_ORDER' as const, number: invoice.salesOrder.number, date: invoice.salesOrder.date }] : []),
    ...invoice.ddts.map((ddt) => ({ kind: 'DDT' as const, number: ddt.number, date: ddt.date })),
    ...(invoice.credits ? [{ kind: 'INVOICE' as const, number: invoice.credits.number, date: invoice.credits.issueDate }] : []),
  ]
  const deposit = invoice.lines.filter((line) => line.kind === 'DEPOSIT_DEDUCTION').reduce((sum, line) => sum - (line.grossAmount ?? line.netAmount), 0)
  const due = stillToPay(invoice.paymentTerms?.installments ?? [], invoice.paidBefore ?? []).map((item) => item.dueDate).filter((date): date is string => typeof date === 'string').sort()[0] ?? null
  return {
    type: 'INVOICE_COPY',
    language,
    number: invoice.number,
    date: invoice.issueDate,
    currency: invoice.currency,
    party: copyParty(invoice.billTo),
    references,
    lines,
    totals: {
      // The lines' amounts include a deposit deducted; the copy shows the goods, then the deposit, then what is due.
      netMinor: invoice.netTotal,
      vat: invoice.vatSummary.map((entry) => ({ rate: entry.rate ?? '0', nature: entry.nature, taxableMinor: entry.taxable, vatMinor: entry.vat, reason: entry.legalRef ?? null })),
      grossMinor: invoice.grossTotal,
      ...(deposit > 0 ? { depositMinor: deposit } : {}),
      ...(invoice.paidBefore && invoice.paidBefore.length > 0 ? { paidBefore: invoice.paidBefore, dueMinor: invoice.grossTotal - invoice.paidBefore.reduce((sum, paid) => sum + (paid.takenOff ? paid.amountMinor : 0), 0) } : {}),
    },
    invoice: { kind: invoice.docType, dueDate: due },
    paymentTerms: invoice.termsWords ?? null,
    payment: invoicePaymentOf(invoice),
    deliverTo: invoice.deliverTo ?? null,
    sent: invoice.sent ?? null,
    notes: ownNotes(invoice.paperCausale ?? invoice.causale, language),
  }
}
