import { BUSINESS_TIME_ZONE, type BusinessDate } from '../core/time'
import type { CurrencyCode, DecimalString, MinorUnits } from '../core/money'
// B-W2b-374: a line's options as printed.
import type { PrintedOption } from './options-block'
// B-W2b-409: why export goods travel (the commercial invoice's reason).
import type { ExportReason } from '../shipping/customs/rules'

/**
 * The document model (plan A1 §3.9; GAP-008): what a printed company document says, before any layout. A module that
 * issues a document (a quote sent, a purchase order sent, a DDT issued, an invoice issued) builds one of these from its
 * frozen record, and `composeDocument` (./compose.ts) turns it into the fixed layout of its type in Italian or English:
 *
 *   header      the company's letterhead with its legal data (c.c. art. 2250), the title, number and date
 *   parties     the other party (customer or supplier), a place of delivery, a carrier
 *   facts       what the type needs beside the lines: a quote's validity, a PO's delivery, the DDT's transport (DPR
 *               472/1996), the invoice's SDI identity
 *   lines       goods or services, with prices where the type shows them (a DDT shows none)
 *   totals      net, VAT per rate, total (not on a DDT)
 *   notes       free text of the issuer; fixed notices of the type (the invoice copy's "courtesy copy")
 *   footer      the company's legal line again, on every page (art. 2250: on every document and letter)
 *
 * Pure data: amounts are minor units, unit prices, rates and quantities decimal strings (never floats); dates are
 * business dates (`YYYY-MM-DD`), the start of a transport an instant (ISO 8601 with a zone).
 */

/**
 * The fixed layouts (GAP-008). The invoice is a COPY: the legal invoice is the FatturaPA XML sent through SDI. The
 * packing list (B-W1-46, LOG-039) says which garments are in which parcel of a shipment: no prices, not a fiscal document.
 */
// B-W2b-303 (SAL-208): ORDER_CONFIRMATION, the confirmation of a sales order (one version per change, sent on its thread).
// B-W2b-391 (LOG-058): PROFORMA, the non-fiscal proforma invoice of a shipment (customs), a sample shipment or a deposit request.
// B-W2b-409 (LOG-086): COMMERCIAL_INVOICE, the customs invoice of a shipment leaving the EU (HS codes, origin, values, EORI).
export const DOCUMENT_TYPES = ['QUOTE', 'PURCHASE_ORDER', 'DDT', 'INVOICE_COPY', 'PACKING_LIST', 'ORDER_CONFIRMATION', 'PROFORMA', 'COMMERCIAL_INVOICE'] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]

/** The languages every layout is printed in. */
export const DOCUMENT_LANGUAGES = ['it', 'en'] as const
export type DocumentLanguage = (typeof DOCUMENT_LANGUAGES)[number]

export const isDocumentType = (value: unknown): value is DocumentType => typeof value === 'string' && (DOCUMENT_TYPES as readonly string[]).includes(value)

// ---- B-CP-015 (customer page plan, the money wall D6; review B1 "mark by DocumentType"): which documents show our prices ----
/**
 * The documents that show OUR selling prices (Owner picks O1–O3: only the Owner and the people he names see them): their PDF is
 * born priced (StoredFile.priced, files/priced.ts), opened only by people who see prices. The DDT and the packing list show no
 * prices; a purchase order shows what we pay a supplier (the cost grain, Owner pick O8: outside this lock). A new type decides
 * here, once (the record is exhaustive).
 */
export const PRICED_DOCUMENT_TYPES: Readonly<Record<DocumentType, boolean>> = Object.freeze({
  QUOTE: true,
  PURCHASE_ORDER: false,
  DDT: false,
  INVOICE_COPY: true,
  PACKING_LIST: false,
  ORDER_CONFIRMATION: true,
  PROFORMA: true,
  COMMERCIAL_INVOICE: true,
})

/** The document of this type shows our selling prices: its file is born priced. */
export const pricedDocument = (type: DocumentType): boolean => PRICED_DOCUMENT_TYPES[type] === true
// ---- end B-CP-015
export const isDocumentLanguage = (value: unknown): value is DocumentLanguage =>
  typeof value === 'string' && (DOCUMENT_LANGUAGES as readonly string[]).includes(value)

/**
 * The language a paper is printed in for a customer who reads `language` (ISO 639-1): Italian for Italian, English for every
 * other one (the words exist in these two; a German buyer reads English better than Italian), as quotes and mails do
 * (templates/language.ts). Nothing known: Italian.
 */
export function paperLanguageOf(language: string | null | undefined): DocumentLanguage {
  const code = (language ?? '').trim().toLowerCase().slice(0, 2)
  return /^[a-z]{2}$/.test(code) && code !== 'it' ? 'en' : 'it'
}

/** An address as the Company and Site rows keep it (`address` JSON). */
export interface PostalAddress {
  readonly line1: string
  readonly line2?: string | null
  readonly postalCode: string
  readonly city: string
  /** Italian province code (MI, BO…). */
  readonly province?: string | null
  /** ISO 3166-1 alpha-2. */
  readonly country: string
}

/**
 * The issuing company's legal data, read from its Company row (never from a request). Codice civile art. 2250: the
 * documents and letters of a company in the Registro delle imprese show its registered office, the register office and
 * the registration number; a S.p.A., S.a.p.a. or S.r.l. also its share capital as actually paid in, whether it has a
 * single shareholder, and whether it is in liquidation. The VAT number is on every document too (DPR 633/1972 art. 35).
 */
export interface CompanyLegal {
  readonly legalName: string
  readonly tradeName?: string | null
  /** The registered office (sede legale). */
  readonly address: PostalAddress | null
  /** ISO 3166-1 alpha-2, the company's country; read only while its registered office names none (legal.ts companyCountry). */
  readonly country?: string | null
  /** Partita IVA with its country prefix (IT12345670009). */
  readonly vatNumber: string | null
  /** Codice fiscale; for a company also its number in the Registro delle imprese. */
  readonly fiscalCode: string | null
  /** The Registro delle imprese office (a province code) and the REA number. */
  readonly reaOffice: string | null
  readonly reaNumber: string | null
  /** Share capital as actually paid in, in the company's currency; null when the company has none to show. */
  readonly shareCapital: DecimalString | null
  readonly currency: CurrencyCode
  /** Art. 2250 c. 4: a S.p.A. or S.r.l. with one shareholder says so. Unknown (not recorded): nothing is printed. */
  readonly soleShareholder?: boolean | null
  /** Art. 2250 c. 3: a company in liquidation says so. */
  readonly inLiquidation?: boolean | null
  readonly pec?: string | null
  /** The company's own footer text (Company.documentFooter): printed under the legal line. */
  readonly documentFooter?: string | null
  /** B-W2b-161: the company's logo from its branding, printed above its name; absent: the name alone (as before). Never
   *  enumerable (attachDocumentLogo): the legal data stays plain data. */
  readonly logo?: DocumentLogo | null
  /** The company's clock (IANA), the one of every time on its papers and in its mails; read it with `clockOf`. Never enumerable (attachClock). */
  readonly clock?: string
}

/**
 * Puts the company's clock beside its legal data without making it data: no fingerprint, no receipt and no kept copy changes by it, and a paper
 * of a company in Italy is the same paper as before. Returns the target.
 */
export function attachClock<T extends object>(target: T, timeZone: string | null | undefined): T {
  if (timeZone) Object.defineProperty(target, 'clock', { value: timeZone, enumerable: false, configurable: true, writable: false })
  return target
}
/** The clock a company's papers and mails are written on; without one (made-up data, a kept copy) Italy's. */
export const clockOf = (company: object): string => (company as { readonly clock?: string }).clock ?? BUSINESS_TIME_ZONE

/**
 * B-W2b-161 (PLT-228): a company's logo on its documents, a PNG or JPEG of its branding. The API's documents module puts it
 * here when it reads the company (platform/documents companyLegalOf); `load` reads the picture's bytes when the PDF is
 * painted (outside any transaction: every PDF is painted before it is stored), null when it cannot be read: the document
 * is then printed without it, never refused for it. A stored file never changes, so the same logo gives the same bytes.
 */
export interface DocumentLogo {
  /** The stored file's id. */
  readonly fileId: string
  readonly load: () => Promise<Uint8Array | null>
}

/**
 * Puts a logo on a company's legal data (or a composed issuer) without making it data: the property is not enumerable, so
 * JSON, spreads, command receipts and audit rows never carry the loader, and a document without a logo is the same value
 * as before. Returns the target.
 */
export function attachDocumentLogo<T extends object>(target: T, logo: DocumentLogo | null | undefined): T {
  if (logo) Object.defineProperty(target, 'logo', { value: logo, enumerable: false, configurable: true, writable: false })
  return target
}

/** The other party: the customer of a quote, DDT or invoice; the supplier of a purchase order. */
export interface DocumentParty {
  readonly name: string
  readonly address: PostalAddress | null
  readonly vatNumber?: string | null
  readonly fiscalCode?: string | null
  /** FatturaPA codice destinatario (invoice copy). */
  readonly sdiCode?: string | null
  readonly pec?: string | null
  readonly email?: string | null
}

/** One line. The type's layout decides which columns it shows. */
export interface DocumentLine {
  readonly code?: string | null
  /** For a DDT: the nature and quality of the goods (DPR 472/1996). */
  readonly description: string
  /** Decimal(18,4). */
  readonly quantity: DecimalString
  /** Unit of measure code (PCS, M2, PAIR…), printed as given. */
  readonly uom: string
  /** Decimal(18,6), in the document's currency. */
  readonly unitPrice?: DecimalString | null
  /** Its price is still to come (an order confirmation): neither a price nor an amount is printed, never a 0. */
  readonly priceToFollow?: true | undefined
  /** A line discount in percent, e.g. "10" or "12.5". */
  readonly discountPercent?: DecimalString | null
  /** The line's amount after discount, minor units. */
  readonly amountMinor?: MinorUnits | null
  /** VAT rate in percent ("22", "0"); with `vatNature` (FatturaPA Natura, N3.2…) when no VAT applies. */
  readonly vatRate?: DecimalString | null
  readonly vatNature?: string | null
  /** A purchase order line's requested delivery date. */
  readonly deliveryDate?: BusinessDate | null
  /** PACKING_LIST: the parcel (collo) the line is packed in, as printed ("1", "2"). */
  readonly parcel?: string | null
  /** B-W2b-374 (XF3:03): the options the garment is sold with, printed after the description where the layout says so. */
  readonly options?: readonly PrintedOption[] | null
  // What a bill knows of the goods it bills, for the columns and the sums of a look (look/papers.ts): the size, the colour, the
  // customs code, the delivery note and the customer's order it belongs to.
  readonly size?: string | null
  /** Made to measure: the size is the customer's body, so no size of the scale is printed. */
  readonly madeToMeasure?: boolean
  /** The description does not name the size: the paper says it in its own language after it, where it has no column for it. */
  readonly sizeApart?: boolean
  readonly colour?: string | null
  readonly hsCode?: string | null
  readonly ddtNumber?: string | null
  readonly orderNumber?: string | null
  /** A person's own words for this line, by the id of the look's own column (`own:…`). */
  readonly own?: Readonly<Record<string, string>> | null
  /** false: a charge or a deduction, not goods: not counted among the pieces. Absent: goods. */
  readonly counts?: boolean
}

/** One VAT rate of the totals. */
export interface VatSummary {
  readonly rate: DecimalString
  /** FatturaPA Natura when the rate is 0 (N3.2 intra-EU, N3.1 export…). */
  readonly nature?: string | null
  readonly taxableMinor: MinorUnits
  readonly vatMinor: MinorUnits
  /** Why no VAT applies, in words (the law the lines name: RiferimentoNormativo), printed under the totals. */
  readonly reason?: string | null
}

/** Money paid before this invoice, without an invoice of its own (a company outside Italy). */
export interface PaidBefore {
  readonly day: BusinessDate
  readonly amountMinor: MinorUnits
  /** False: this invoice cannot take it whole; it is said, and not taken off. */
  readonly takenOff: boolean
  /** Not taken off: what becomes of it (absent: it stays for the next invoice). */
  readonly stays?: DepositStays | undefined
}

/** Money of a deposit that is on no invoice: it waits for the next one; no goods are left and all is paid, it is more than the orders ask; or it is not on an invoice that is still open. */
export const DEPOSIT_STAYS = ['NEXT', 'OVER', 'NOT_HERE'] as const
export type DepositStays = (typeof DEPOSIT_STAYS)[number]

/** The totals, computed by the issuing module (one rounding point, A1 §2.1); the layout only prints them. */
export interface DocumentTotals {
  readonly netMinor: MinorUnits
  readonly vat: readonly VatSummary[]
  readonly grossMinor: MinorUnits
  /** The customer has no tax details yet: `vat` is empty, the total is without VAT, and the document says that VAT is added later. */
  readonly vatLater?: boolean
  /** A deposit already invoiced and deducted (invoice copy). */
  readonly depositMinor?: MinorUnits | null
  /** Deposits paid before, each with its day. */
  readonly paidBefore?: readonly PaidBefore[] | undefined
  /** What is left to pay, when it differs from the gross. */
  readonly dueMinor?: MinorUnits | null
}

/** Why the goods travel (causale del trasporto). OTHER needs its words in `reasonText`. */
export const DDT_REASONS = ['SALE', 'WORK_ON_ACCOUNT', 'RETURN_FROM_WORK', 'RETURN', 'ON_APPROVAL', 'REPAIR', 'SAMPLE', 'TRANSFER', 'OTHER'] as const
export type DdtReason = (typeof DDT_REASONS)[number]

/** Who carries the goods (trasporto a cura del). CARRIER needs the carrier. */
export const DDT_TRANSPORT_BY = ['SENDER', 'RECIPIENT', 'CARRIER'] as const
export type DdtTransportBy = (typeof DDT_TRANSPORT_BY)[number]

/** Porto: free (franco, the sender pays the carriage) or forward (assegnato, the recipient pays). */
export const DDT_FREIGHT = ['FREE', 'FORWARD'] as const
export type DdtFreight = (typeof DDT_FREIGHT)[number]

/**
 * The transport of a DDT (DPR 472/1996 art. 1 c. 3, with DPR 627/1978): beside the number, the date, the sender, the
 * recipient and the goods (nature, quality, quantity), the reason, who carries them (and the carrier's identity), the
 * start of the transport, the external appearance of the goods, the number of packages and the weight.
 */
export interface DdtTransport {
  readonly reason: DdtReason
  readonly reasonText?: string | null
  readonly transportBy: DdtTransportBy
  readonly carrier?: { readonly name: string; readonly address?: PostalAddress | null; readonly vatNumber?: string | null } | null
  /**
   * When the transport starts (data e ora di inizio trasporto): an instant, printed in the zone of the place it leaves. Null: the goods
   * have not left yet, and the paper has a line where whoever takes them writes it.
   */
  readonly startAt: string | null
  /** External appearance of the goods (aspetto esteriore dei beni): boxes, pallets, rolls… */
  readonly appearance: string
  /** Number of packages (numero colli), at least 1. */
  readonly packages: number
  /** Gross weight in kilograms, Decimal(18,4). */
  readonly grossWeightKg: DecimalString
  readonly netWeightKg?: DecimalString | null
  readonly freight?: DdtFreight | null
  /** The place of delivery when it is not the recipient's address (luogo di destinazione). */
  readonly destination?: (PostalAddress & { readonly name?: string | null }) | null
}

/** What a packing list says beside its lines (B-W1-46, LOG-039). */
export interface PackingFacts {
  /** Number of parcels, at least 1. */
  readonly packages: number
  /** The parcels' gross weight in kilograms, Decimal(18,4); null while a parcel is not weighed. */
  readonly grossWeightKg?: DecimalString | null
  /** Where the parcels go, when it is not the party's address. */
  readonly shipTo?: (PostalAddress & { readonly name?: string | null }) | null
}

/**
 * References to other documents, printed in the header facts. W2b (B-W2b-19, the B-W2a-17 note): a DDT for another
 * reason names its own record: the subcontract order (ordine di lavorazione) its kit travels with, the supplier claim,
 * the repair or the return authorisation (RMA) whose goods go back.
 */
// B-W2b-391: a proforma names its shipment or its sample round.
export const REFERENCE_KINDS = ['CUSTOMER_ORDER', 'QUOTE', 'SALES_ORDER', 'PURCHASE_ORDER', 'SUPPLIER_QUOTE', 'DDT', 'INVOICE', 'SUBCONTRACT_ORDER', 'SUPPLIER_CLAIM', 'REPAIR_ORDER', 'RETURN_AUTHORISATION', 'SHIPMENT', 'SAMPLE_ROUND'] as const
export type ReferenceKind = (typeof REFERENCE_KINDS)[number]

export interface DocumentReference {
  readonly kind: ReferenceKind
  /** The other document's number, with its date when known ("2026/0101 del 05/10/2026" is composed from both). */
  readonly number: string
  readonly date?: BusinessDate | null
}

/** The FatturaPA document kinds an invoice copy names (TipoDocumento); TD16-TD19, the self-invoices, since W2b-6 (wave 49/57). */
export const INVOICE_KINDS = ['TD01', 'TD02', 'TD04', 'TD05', 'TD24', 'TD16', 'TD17', 'TD18', 'TD19'] as const
export type InvoiceKind = (typeof INVOICE_KINDS)[number]

/**
 * B-W2b-391 (LOG-058): why a proforma is made. CUSTOMS: the goods of a shipment going abroad, priced as sold; SAMPLES: a
 * sample shipment (no commercial value unless its round is charged); PREPAYMENT: the payment a deposit request asks before
 * the goods are made or leave. A proforma is never a tax document (the invoice follows on delivery or payment).
 */
export const PROFORMA_PURPOSES = ['CUSTOMS', 'SAMPLES', 'PREPAYMENT'] as const
export type ProformaPurpose = (typeof PROFORMA_PURPOSES)[number]

/** B-W2b-391: what a proforma says beside its lines. */
export interface ProformaFacts {
  readonly purpose: ProformaPurpose
  /** SAMPLES whose round is not charged: the values are for customs only (the notice says so). */
  readonly noCommercialValue?: boolean | null
  /** PREPAYMENT: the day the payment is asked by. */
  readonly dueDate?: BusinessDate | null
  /** PREPAYMENT: the deposit gets no invoice of its own; what is paid comes off the invoice of the goods. */
  readonly noDepositInvoice?: boolean | null
  /** CUSTOMS: the number of parcels (at least 1), their gross weight and the goods' net weight in kilograms (Decimal(18,4)). */
  readonly packages?: number | null
  readonly grossWeightKg?: DecimalString | null
  readonly netWeightKg?: DecimalString | null
  /** The goods' countries of origin (ISO 3166-1 alpha-2), each once. */
  readonly origin?: readonly string[] | null
}

/**
 * B-W2b-409 (LOG-086, LOG-095): what a commercial invoice says beside its lines: the exporter's EORI (the company's), why the
 * goods travel, where they go, the parcels, weights and origin, and the issued invoice when there is one (the tax invoice is
 * the FatturaPA XML; this paper declares the goods to customs).
 */
export interface CustomsFacts {
  /** The exporting company's EORI (Company.eori), printed on every customs paper. */
  /** Null: the goods leave from a country that knows no EORI. */
  readonly exporterEori: string | null
  readonly reason: ExportReason
  /** OTHER: the reason in words. */
  readonly reasonText?: string | null
  /** The country the goods go to (ISO 3166-1 alpha-2). */
  readonly destinationCountry: string
  /** The number of parcels (at least 1), their gross weight and the goods' net weight in kilograms (Decimal(18,4)). */
  readonly packages?: number | null
  readonly grossWeightKg?: DecimalString | null
  readonly netWeightKg?: DecimalString | null
  /** The goods' countries of origin (ISO 3166-1 alpha-2), each once. */
  readonly origin?: readonly string[] | null
  /** Outside the EU: the export is non-taxable (art. 8 c. 1 lett. a DPR 633/1972) and the paper says so. */
  readonly nonTaxableExport: boolean
}

/** The account a customer pays to. */
export interface PaperBank {
  readonly accountHolder?: string | null
  readonly iban: string | null
  /** The account of a bank without IBANs (then `iban` is null). */
  readonly accountNumber?: string | null
  readonly bic?: string | null
  readonly bankName?: string | null
}

/**
 * How a document that asks for money is paid: the way (FatturaPA ModalitaPagamento, MP05 = bank transfer), the account of a bank
 * transfer, and what falls due when. The issuing module reads all of it (an invoice: from its own frozen terms); no look and no
 * template can change or invent any of it.
 */
export interface DocumentPayment {
  readonly method?: string | null
  readonly bank?: PaperBank | null
  /** What to write in the transfer; absent: the paper's own number. */
  readonly reference?: string | null
  readonly instalments?: readonly { readonly dueDate?: BusinessDate | null; readonly amountMinor: MinorUnits }[]
}

/** A document to compose. */
export interface DocumentInput {
  readonly type: DocumentType
  readonly language: DocumentLanguage
  /** The issued number (allocateNumber's formatted number). */
  readonly number: string
  readonly date: BusinessDate
  readonly currency: CurrencyCode
  /** The company's time zone, for the transport start (default Europe/Rome). */
  readonly timeZone?: string
  readonly company: CompanyLegal
  readonly party: DocumentParty
  readonly references?: readonly DocumentReference[]
  readonly lines: readonly DocumentLine[]
  /** Required on every type but the DDT, which shows no prices. */
  readonly totals?: DocumentTotals | null
  /** QUOTE: valid until. */
  readonly validUntil?: BusinessDate | null
  /** PURCHASE_ORDER: the delivery date asked for the whole order; the delivery address. */
  readonly deliveryDate?: BusinessDate | null
  readonly deliverTo?: (PostalAddress & { readonly name?: string | null }) | null
  readonly paymentTerms?: string | null
  /** Incoterms or delivery terms ("EXW Milano", "Franco destino"). */
  readonly deliveryTerms?: string | null
  /** DDT only, required there. */
  readonly transport?: DdtTransport | null
  /** PACKING_LIST only, required there: the parcels, their gross weight when every one is weighed, and where they go. */
  readonly packing?: PackingFacts | null
  /** INVOICE_COPY: the FatturaPA document kind (default TD01), the SDI file id once known, the due date. */
  readonly invoice?: { readonly kind?: InvoiceKind | null; readonly sdiId?: string | null; readonly dueDate?: BusinessDate | null } | null
  /** How it is paid ("How to pay"); null or absent: the paper asks for no money. */
  readonly payment?: DocumentPayment | null
  /** B-W2b-391: PROFORMA only, required there: why it is made, the payment's day, the parcels, weights and origin. */
  readonly proforma?: ProformaFacts | null
  /** B-W2b-409: COMMERCIAL_INVOICE only, required there: the EORI, the reason, the destination, parcels, weights and origin. */
  readonly customs?: CustomsFacts | null
  /** A bill: how its goods were sent, for the words of a look (the day, the courier, the parcel's number). */
  readonly sent?: { readonly day?: BusinessDate | null; readonly courier?: string | null; readonly tracking?: string | null } | null
  readonly notes?: string | null
  /** A preview: printed with a "sample, not a valid document" banner, never stored. */
  readonly sample?: boolean
}
