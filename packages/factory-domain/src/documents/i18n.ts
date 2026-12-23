import type { DdtFreight, DdtReason, DdtTransportBy, DocumentLanguage, DocumentType, InvoiceKind, ProformaPurpose, ReferenceKind } from './model'
// B-W2b-409: the commercial invoice's reasons.
import type { ExportReason } from '../shipping/customs/rules'

/**
 * The words of the fixed layouts, in Italian and English (GAP-008). One table per language with the same keys, so a
 * missing translation is a type error, not a blank on paper. The legal wording (the courtesy copy, the art. 2250
 * labels, the DDT's fields) is fixed here and never comes from a request.
 */

export interface DocumentWords {
  readonly title: Readonly<Record<DocumentType, string>>
  /** An invoice paper's own name by its kind (a credit note is never called an invoice), alone and as the copy of an e-invoice. */
  readonly invoiceNames: { readonly invoice: string; readonly creditNote: string; readonly debitNote: string; readonly depositInvoice: string; readonly courtesyCopy: (name: string) => string }
  /** The delivery note of a company outside Italy (the DDT is Italian law). */
  readonly deliveryNoteAbroad: string
  readonly number: string
  readonly date: string
  /** The page label, with `{page}` and `{pages}`. */
  readonly page: string
  readonly continued: string
  readonly headings: {
    readonly issuer: Readonly<Record<DocumentType, string>>
    readonly party: Readonly<Record<DocumentType, string>>
    /** W2b (B-W2b-19): the DDT's party when the goods are not sold (see `ddtPartyHeading`). */
    readonly ddtPartyNotSold: string
    readonly destination: string
    readonly deliverTo: string
    readonly carrier: string
  }
  readonly legal: {
    readonly registeredOffice: string
    readonly vat: string
    readonly fiscalCode: string
    readonly register: (office: string, number: string) => string
    readonly rea: (office: string, number: string) => string
    readonly shareCapital: string
    readonly soleShareholder: string
    readonly inLiquidation: string
    readonly pec: string
    /** A company outside Italy: its tax number at home, its register entry. */
    readonly registerAbroad: string
  }
  /** "How to pay": the account, what to write on the transfer, the instalments. */
  readonly pay: {
    readonly heading: string
    readonly holder: (name: string) => string
    readonly reference: (number: string) => string
    readonly instalment: (amount: string, date: string) => string
    readonly method: (method: string) => string
  }
  /** Why no VAT applies, under the totals: "N3.2: …". */
  readonly vatReason: (nature: string, reason: string) => string
  readonly party: { readonly vat: string; readonly fiscalCode: string; readonly sdiCode: string; readonly pec: string }
  readonly columns: {
    readonly code: string
    readonly description: string
    readonly goods: string
    readonly quantity: string
    readonly uom: string
    readonly unitPrice: string
    readonly discount: string
    readonly vat: string
    readonly amount: string
    readonly delivery: string
    readonly parcel: string
    readonly no: string
    readonly size: string
    readonly colour: string
    readonly ddt: string
    readonly hs: string
  }
  readonly facts: {
    readonly validUntil: string
    readonly paymentTerms: string
    readonly deliveryTerms: string
    readonly deliveryDate: string
    // B-W2b-303: the delivery date an order confirmation promises.
    readonly promiseDate: string
    readonly reference: Readonly<Record<ReferenceKind, string>>
    readonly referenceDated: (number: string, date: string) => string
    readonly reason: string
    readonly transportBy: string
    readonly startAt: string
    readonly appearance: string
    readonly packages: string
    readonly grossWeight: string
    readonly netWeight: string
    readonly freight: string
    readonly invoiceKind: string
    readonly sdiId: string
    readonly dueDate: string
  }
  readonly reasons: Readonly<Record<DdtReason, string>>
  readonly transportBy: Readonly<Record<DdtTransportBy, string>>
  readonly freight: Readonly<Record<DdtFreight, string>>
  readonly invoiceKinds: Readonly<Record<InvoiceKind, string>>
  readonly totals: {
    readonly net: string
    readonly vat: (rate: string) => string
    readonly vatExempt: (nature: string) => string
    /** DocumentTotals.vatLater: the VAT row (label, value) and the total's label. */
    readonly vatLater: { readonly label: string; readonly value: string; readonly total: string }
    readonly gross: Readonly<Record<DocumentType, string>>
    readonly deposit: string
    readonly due: string
  }
  readonly notes: string
  readonly notices: {
    readonly courtesyCopy: string
    /** To a customer outside Italy, who has no reserved area there. */
    readonly courtesyCopyAbroad: string
    readonly proformaAbroad: string
    readonly customsValuesAbroad: string
    readonly purchaseOrder: string
    readonly sample: string
  }
  readonly signatures: { readonly driver: string; readonly carrier: string; readonly recipient: string }
  /** B-W2b-391 (LOG-058): the proforma's facts and its fixed notices (never a tax document). */
  readonly proforma: {
    readonly purpose: string
    readonly purposes: Readonly<Record<ProformaPurpose, string>>
    readonly origin: string
    readonly notice: string
    readonly customs: string
    readonly noCommercialValue: string
    readonly prepayment: string
    /** A deposit without an invoice of its own: from a company outside Italy, or for a business of the EU. */
    readonly prepaymentAbroad: string
  }
  /** B-W2b-409 (LOG-086, LOG-095): the commercial invoice's facts and its fixed notices. */
  readonly customs: {
    readonly eori: string
    readonly reason: string
    readonly reasons: Readonly<Record<ExportReason, string>>
    readonly destination: string
    readonly origin: string
    readonly customsValues: string
    readonly nonTaxable: string
  }
}

const IT: DocumentWords = {
  title: { QUOTE: 'Offerta', PURCHASE_ORDER: 'Ordine di acquisto', DDT: 'Documento di trasporto (DDT)', INVOICE_COPY: 'Fattura - copia di cortesia', PACKING_LIST: 'Distinta colli', ORDER_CONFIRMATION: "Conferma d'ordine" /* B-W2b-303 */, PROFORMA: 'Fattura proforma' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Fattura commerciale (uso doganale)' /* B-W2b-409 */ },
  invoiceNames: { invoice: 'Fattura', creditNote: 'Nota di credito', debitNote: 'Nota di debito', depositInvoice: 'Fattura di acconto', courtesyCopy: (name) => `${name} - copia di cortesia` },
  deliveryNoteAbroad: 'Bolla di consegna',
  number: 'Numero',
  date: 'Data',
  page: 'Pagina {page} di {pages}',
  continued: 'segue',
  headings: {
    issuer: { QUOTE: 'Emittente', PURCHASE_ORDER: 'Committente', DDT: 'Mittente (cedente)', INVOICE_COPY: 'Cedente / prestatore', PACKING_LIST: 'Mittente', ORDER_CONFIRMATION: 'Emittente' /* B-W2b-303 */, PROFORMA: 'Emittente' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Esportatore' /* B-W2b-409 */ },
    party: { QUOTE: 'Cliente', PURCHASE_ORDER: 'Fornitore', DDT: 'Destinatario (cessionario)', INVOICE_COPY: 'Cessionario / committente', PACKING_LIST: 'Destinatario', ORDER_CONFIRMATION: 'Cliente' /* B-W2b-303 */, PROFORMA: 'Cliente / destinatario' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Acquirente / destinatario' /* B-W2b-409 */ },
    ddtPartyNotSold: 'Destinatario',
    destination: 'Luogo di destinazione',
    deliverTo: 'Consegnare a',
    carrier: 'Vettore',
  },
  legal: {
    registeredOffice: 'Sede legale',
    vat: 'P. IVA',
    fiscalCode: 'C.F.',
    register: (office, number) => `Registro Imprese di ${office} n. ${number}`,
    rea: (office, number) => `REA ${office}-${number}`,
    shareCapital: 'Capitale sociale versato',
    soleShareholder: 'Società con socio unico',
    inLiquidation: 'in liquidazione',
    pec: 'PEC',
    registerAbroad: 'Registro delle società',
  },
  pay: {
    heading: 'Come pagare',
    holder: (name) => `Intestatario: ${name}`,
    reference: (number) => `Causale: ${number}`,
    instalment: (amount, date) => `${amount} entro il ${date}`,
    method: (method) => `Pagamento: ${method}`,
  },
  vatReason: (nature, reason) => `${nature}: ${reason}`,
  party: { vat: 'P. IVA', fiscalCode: 'C.F.', sdiCode: 'Codice destinatario', pec: 'PEC' },
  columns: {
    code: 'Codice',
    description: 'Descrizione',
    goods: 'Descrizione dei beni (natura e qualità)',
    quantity: 'Q.tà',
    uom: 'U.M.',
    unitPrice: 'Prezzo unit.',
    discount: 'Sconto',
    vat: 'IVA',
    amount: 'Importo',
    delivery: 'Consegna',
    parcel: 'Collo',
    no: 'N.',
    size: 'Taglia',
    colour: 'Colore',
    ddt: 'DDT',
    hs: 'Codice doganale',
  },
  facts: {
    validUntil: 'Valida fino al',
    paymentTerms: 'Pagamento',
    deliveryTerms: 'Resa',
    deliveryDate: 'Data di consegna richiesta',
    promiseDate: 'Consegna prevista', // B-W2b-303
    reference: {
      CUSTOMER_ORDER: 'Vs. ordine',
      QUOTE: 'Ns. offerta',
      SALES_ORDER: 'Ns. ordine',
      PURCHASE_ORDER: 'Ordine di acquisto',
      SUPPLIER_QUOTE: 'Vs. offerta',
      DDT: 'DDT',
      INVOICE: 'Fattura',
      SUBCONTRACT_ORDER: 'Ordine di lavorazione',
      SUPPLIER_CLAIM: 'Reclamo al fornitore',
      REPAIR_ORDER: 'Riparazione',
      RETURN_AUTHORISATION: 'Autorizzazione al reso (RMA)',
      // B-W2b-391
      SHIPMENT: 'Spedizione',
      SAMPLE_ROUND: 'Campionatura',
    },
    referenceDated: (number, date) => `${number} del ${date}`,
    reason: 'Causale del trasporto',
    transportBy: 'Trasporto a cura del',
    startAt: 'Inizio trasporto (data e ora)',
    appearance: 'Aspetto esteriore dei beni',
    packages: 'Numero colli',
    grossWeight: 'Peso lordo (kg)',
    netWeight: 'Peso netto (kg)',
    freight: 'Porto',
    invoiceKind: 'Tipo documento',
    sdiId: 'Identificativo SdI',
    dueDate: 'Scadenza',
  },
  reasons: {
    SALE: 'Vendita',
    WORK_ON_ACCOUNT: 'Conto lavorazione',
    RETURN_FROM_WORK: 'Reso da lavorazione',
    RETURN: 'Reso',
    ON_APPROVAL: 'Conto visione',
    REPAIR: 'Riparazione',
    SAMPLE: 'Campionatura',
    TRANSFER: 'Trasferimento tra sedi',
    OTHER: 'Altro',
  },
  transportBy: { SENDER: 'Mittente', RECIPIENT: 'Destinatario', CARRIER: 'Vettore' },
  freight: { FREE: 'Franco', FORWARD: 'Assegnato' },
  invoiceKinds: {
    TD01: 'TD01 Fattura',
    TD02: 'TD02 Acconto / anticipo su fattura',
    TD04: 'TD04 Nota di credito',
    TD05: 'TD05 Nota di debito',
    TD24: 'TD24 Fattura differita',
    TD16: 'TD16 Integrazione fattura reverse charge interno',
    TD17: 'TD17 Integrazione/autofattura per acquisto servizi dall\'estero',
    TD18: 'TD18 Integrazione per acquisto di beni intracomunitari',
    TD19: 'TD19 Integrazione/autofattura per acquisto di beni ex art. 17 c.2 DPR 633/72',
  },
  totals: {
    net: 'Imponibile',
    vat: (rate) => `IVA ${rate}`,
    vatExempt: (nature) => `Senza IVA (${nature})`,
    vatLater: { label: 'IVA', value: 'Con la fattura', total: 'Totale senza IVA' },
    gross: { QUOTE: 'Totale offerta', PURCHASE_ORDER: 'Totale ordine', DDT: 'Totale', INVOICE_COPY: 'Totale documento', PACKING_LIST: 'Totale', ORDER_CONFIRMATION: 'Totale ordine' /* B-W2b-303 */, PROFORMA: 'Totale proforma' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Valore totale' /* B-W2b-409 */ },
    deposit: 'Acconto già fatturato',
    due: 'Netto a pagare',
  },
  notes: 'Note',
  notices: {
    courtesyCopy:
      "Copia di cortesia, priva di valore fiscale. L'originale è la fattura elettronica trasmessa tramite il Sistema di " +
      "Interscambio (SdI), consultabile nell'area riservata del sito dell'Agenzia delle Entrate.",
    courtesyCopyAbroad: "Copia di cortesia, priva di valore fiscale. L'originale è la fattura elettronica trasmessa tramite il Sistema di Interscambio (SdI).",
    proformaAbroad: 'Fattura proforma: questo documento non è una fattura. La fattura sarà emessa alla partenza della merce.',
    customsValuesAbroad: 'Valori dichiarati ai fini doganali.',
    purchaseOrder: "Indicare il numero di questo ordine sul documento di trasporto e sulla fattura.",
    sample: 'ESEMPIO - documento non valido',
  },
  signatures: { driver: 'Firma del conducente', carrier: 'Firma del vettore', recipient: 'Firma del destinatario' },
  // B-W2b-391 (LOG-058)
  proforma: {
    purpose: 'Scopo',
    purposes: { CUSTOMS: 'Dogana (esportazione)', SAMPLES: 'Campionatura', PREPAYMENT: 'Richiesta di pagamento anticipato' },
    origin: 'Origine delle merci',
    notice:
      "Fattura proforma: documento privo di valore fiscale, non costituisce fattura ai sensi dell'art. 21 del DPR 633/1972. " +
      'La fattura sarà emessa alla consegna o al pagamento.',
    customs: 'Valori indicati ai fini doganali.',
    noCommercialValue: 'Campioni senza valore commerciale: valore indicato ai soli fini doganali.',
    prepayment: "Richiesta di pagamento: la fattura d'acconto sarà emessa al ricevimento del pagamento.",
    prepaymentAbroad: 'Richiesta di pagamento: quanto pagato sarà tolto dalla fattura della merce.',
  },
  // B-W2b-409 (LOG-086, LOG-095)
  customs: {
    eori: 'EORI esportatore',
    reason: "Motivo dell'esportazione",
    reasons: { SALE_OF_GOODS: 'Vendita di merci', COMMERCIAL_SAMPLE: 'Campione commerciale', RETURNED_GOODS: 'Merce resa', GIFT: 'Regalo', DOCUMENTS: 'Documenti', OTHER: 'Altro' },
    destination: 'Paese di destinazione',
    origin: 'Origine delle merci',
    customsValues: 'Valori dichiarati ai fini doganali. La fattura ai fini IVA è la fattura elettronica trasmessa tramite il Sistema di Interscambio (SdI).',
    nonTaxable: "Operazione non imponibile IVA ai sensi dell'art. 8, comma 1, lettera a) del DPR 633/1972 (cessione all'esportazione).",
  },
}

const EN: DocumentWords = {
  title: { QUOTE: 'Quotation', PURCHASE_ORDER: 'Purchase order', DDT: 'Transport document (DDT)', INVOICE_COPY: 'Invoice - courtesy copy', PACKING_LIST: 'Packing list', ORDER_CONFIRMATION: 'Order confirmation' /* B-W2b-303 */, PROFORMA: 'Proforma invoice' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Commercial invoice (for customs)' /* B-W2b-409 */ },
  invoiceNames: { invoice: 'Invoice', creditNote: 'Credit note', debitNote: 'Debit note', depositInvoice: 'Deposit invoice', courtesyCopy: (name) => `${name} - courtesy copy` },
  deliveryNoteAbroad: 'Delivery note',
  number: 'Number',
  date: 'Date',
  page: 'Page {page} of {pages}',
  continued: 'continued',
  headings: {
    issuer: { QUOTE: 'Issued by', PURCHASE_ORDER: 'Buyer', DDT: 'Sender (consignor)', INVOICE_COPY: 'Seller', PACKING_LIST: 'Sender', ORDER_CONFIRMATION: 'Issued by' /* B-W2b-303 */, PROFORMA: 'Issued by' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Exporter' /* B-W2b-409 */ },
    party: { QUOTE: 'Customer', PURCHASE_ORDER: 'Supplier', DDT: 'Recipient (consignee)', INVOICE_COPY: 'Buyer', PACKING_LIST: 'Recipient', ORDER_CONFIRMATION: 'Customer' /* B-W2b-303 */, PROFORMA: 'Customer / consignee' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Buyer / consignee' /* B-W2b-409 */ },
    ddtPartyNotSold: 'Recipient',
    destination: 'Place of delivery',
    deliverTo: 'Deliver to',
    carrier: 'Carrier',
  },
  legal: {
    registeredOffice: 'Registered office',
    vat: 'VAT no.',
    fiscalCode: 'Tax code',
    register: (office, number) => `Companies Register of ${office} no. ${number}`,
    rea: (office, number) => `REA ${office}-${number}`,
    shareCapital: 'Paid-up share capital',
    soleShareholder: 'Single-shareholder company',
    inLiquidation: 'in liquidation',
    pec: 'Certified email (PEC)',
    registerAbroad: 'Company register',
  },
  pay: {
    heading: 'How to pay',
    holder: (name) => `Account holder: ${name}`,
    reference: (number) => `Please write: ${number}`,
    instalment: (amount, date) => `${amount} by ${date}`,
    method: (method) => `Payment: ${method}`,
  },
  vatReason: (nature, reason) => `${nature}: ${reason}`,
  party: { vat: 'VAT no.', fiscalCode: 'Tax code', sdiCode: 'SDI recipient code', pec: 'PEC' },
  columns: {
    code: 'Code',
    description: 'Description',
    goods: 'Description of the goods (nature and quality)',
    quantity: 'Qty',
    uom: 'Unit',
    unitPrice: 'Unit price',
    discount: 'Disc.',
    vat: 'VAT',
    amount: 'Amount',
    delivery: 'Delivery',
    parcel: 'Parcel',
    no: 'No.',
    size: 'Size',
    colour: 'Colour',
    ddt: 'Delivery note',
    hs: 'Customs code',
  },
  facts: {
    validUntil: 'Valid until',
    paymentTerms: 'Payment',
    deliveryTerms: 'Delivery terms',
    deliveryDate: 'Requested delivery date',
    promiseDate: 'Delivery planned for', // B-W2b-303
    reference: {
      CUSTOMER_ORDER: 'Your order',
      QUOTE: 'Our quotation',
      SALES_ORDER: 'Our order',
      PURCHASE_ORDER: 'Purchase order',
      SUPPLIER_QUOTE: 'Your quotation',
      DDT: 'DDT',
      INVOICE: 'Invoice',
      SUBCONTRACT_ORDER: 'Processing order',
      SUPPLIER_CLAIM: 'Supplier claim',
      REPAIR_ORDER: 'Repair',
      RETURN_AUTHORISATION: 'Return authorisation (RMA)',
      // B-W2b-391
      SHIPMENT: 'Shipment',
      SAMPLE_ROUND: 'Sample round',
    },
    referenceDated: (number, date) => `${number} of ${date}`,
    reason: 'Reason for transport',
    transportBy: 'Transport by',
    startAt: 'Start of transport (date and time)',
    appearance: 'External appearance of the goods',
    packages: 'Number of packages',
    grossWeight: 'Gross weight (kg)',
    netWeight: 'Net weight (kg)',
    freight: 'Freight',
    invoiceKind: 'Document type',
    sdiId: 'SdI file id',
    dueDate: 'Due date',
  },
  reasons: {
    SALE: 'Sale',
    WORK_ON_ACCOUNT: 'Goods sent for processing',
    RETURN_FROM_WORK: 'Return from processing',
    RETURN: 'Return',
    ON_APPROVAL: 'On approval',
    REPAIR: 'Repair',
    SAMPLE: 'Samples',
    TRANSFER: 'Transfer between sites',
    OTHER: 'Other',
  },
  transportBy: { SENDER: 'Sender', RECIPIENT: 'Recipient', CARRIER: 'Carrier' },
  freight: { FREE: 'Free (prepaid)', FORWARD: 'Carriage forward' },
  invoiceKinds: {
    TD01: 'TD01 Invoice',
    TD02: 'TD02 Advance or deposit invoice',
    TD04: 'TD04 Credit note',
    TD05: 'TD05 Debit note',
    TD24: 'TD24 Deferred invoice',
    TD16: 'TD16 Domestic reverse-charge integration',
    TD17: 'TD17 Self-invoice for services bought abroad',
    TD18: 'TD18 Integration for goods bought in the EU',
    TD19: 'TD19 Self-invoice for goods in Italy (art. 17 c.2 DPR 633/72)',
  },
  totals: {
    net: 'Net amount',
    vat: (rate) => `VAT ${rate}`,
    vatExempt: (nature) => `No VAT (${nature})`,
    vatLater: { label: 'VAT', value: 'With the invoice', total: 'Total without VAT' },
    gross: { QUOTE: 'Quotation total', PURCHASE_ORDER: 'Order total', DDT: 'Total', INVOICE_COPY: 'Document total', PACKING_LIST: 'Total', ORDER_CONFIRMATION: 'Order total' /* B-W2b-303 */, PROFORMA: 'Proforma total' /* B-W2b-391 */, COMMERCIAL_INVOICE: 'Total value' /* B-W2b-409 */ },
    deposit: 'Deposit already invoiced',
    due: 'Amount due',
  },
  notes: 'Notes',
  notices: {
    courtesyCopy:
      'Courtesy copy with no fiscal value. The original is the electronic invoice sent through the Italian exchange ' +
      'system (SdI), available in your reserved area of the Agenzia delle Entrate website.',
    courtesyCopyAbroad: 'Courtesy copy with no fiscal value. The original is the electronic invoice sent through the Italian exchange system (SdI).',
    proformaAbroad: 'Proforma invoice: this document is not an invoice. The invoice is issued when the goods leave.',
    customsValuesAbroad: 'Values declared for customs purposes.',
    purchaseOrder: 'Please quote this order number on your delivery note and invoice.',
    sample: 'SAMPLE - not a valid document',
  },
  signatures: { driver: "Driver's signature", carrier: "Carrier's signature", recipient: "Recipient's signature" },
  // B-W2b-391 (LOG-058)
  proforma: {
    purpose: 'Purpose',
    purposes: { CUSTOMS: 'Customs (export)', SAMPLES: 'Samples', PREPAYMENT: 'Prepayment request' },
    origin: 'Country of origin',
    notice: 'Proforma invoice: a document with no fiscal value; it is not an invoice under art. 21 of DPR 633/1972. The invoice is issued on delivery or on payment.',
    customs: 'Values stated for customs purposes.',
    noCommercialValue: 'Samples of no commercial value: value stated for customs purposes only.',
    prepayment: 'Payment request: the advance invoice is issued when the payment is received.',
    prepaymentAbroad: 'Payment request: what is paid is taken off the invoice of the goods.',
  },
  // B-W2b-409 (LOG-086, LOG-095)
  customs: {
    eori: "Exporter's EORI",
    reason: 'Reason for export',
    reasons: { SALE_OF_GOODS: 'Sale of goods', COMMERCIAL_SAMPLE: 'Commercial sample', RETURNED_GOODS: 'Returned goods', GIFT: 'Gift', DOCUMENTS: 'Documents', OTHER: 'Other' },
    destination: 'Country of destination',
    origin: 'Country of origin',
    customsValues: 'Values declared for customs purposes. The invoice for VAT is the electronic invoice sent through the Italian exchange system (SdI).',
    nonTaxable: 'Non-taxable for VAT under art. 8(1)(a) of Italian DPR 633/1972 (export supply).',
  },
}

export const DOCUMENT_WORDS: Readonly<Record<DocumentLanguage, DocumentWords>> = Object.freeze({ it: IT, en: EN })

/**
 * W2b (B-W2b-19; the B-W2a-17 note; GATE-ACCOUNTANT): the DDT names its party "Destinatario (cessionario)" only when the
 * goods are sold to it. Goods sent for processing (conto lavorazione), back from processing, returned, sent on approval,
 * for repair, as samples, between sites or for another reason are not a sale: the party is the "Destinatario" only. The
 * lead's wording, shipped behind this ONE switch until the accountant confirms it: `false` prints W1's
 * "Destinatario (cessionario)" on every DDT again.
 */
export const DDT_PARTY_WORDS_PER_REASON = true

/** The reasons whose goods are sold to the DDT's party (the only ones that print "cessionario"). */
export const DDT_SOLD_REASONS: readonly DdtReason[] = Object.freeze(['SALE'])

/** The heading of a DDT's party block for its reason (the switch above decides whether the reason matters). */
export function ddtPartyHeading(words: DocumentWords, reason: DdtReason, perReason: boolean = DDT_PARTY_WORDS_PER_REASON): string {
  return !perReason || DDT_SOLD_REASONS.includes(reason) ? words.headings.party.DDT : words.headings.ddtPartyNotSold
}

/** The country names printed in addresses abroad; Italian addresses print no country. */
const COUNTRIES: Readonly<Record<string, Readonly<Record<DocumentLanguage, string>>>> = {
  IT: { it: 'Italia', en: 'Italy' },
  DE: { it: 'Germania', en: 'Germany' },
  FR: { it: 'Francia', en: 'France' },
  ES: { it: 'Spagna', en: 'Spain' },
  AT: { it: 'Austria', en: 'Austria' },
  CH: { it: 'Svizzera', en: 'Switzerland' },
  GB: { it: 'Regno Unito', en: 'United Kingdom' },
  US: { it: 'Stati Uniti', en: 'United States' },
  NL: { it: 'Paesi Bassi', en: 'Netherlands' },
  BE: { it: 'Belgio', en: 'Belgium' },
  PT: { it: 'Portogallo', en: 'Portugal' },
  PL: { it: 'Polonia', en: 'Poland' },
  RO: { it: 'Romania', en: 'Romania' },
}

/** Every other country by its usual name; the code only where there is none. */
function regionName(country: string, language: DocumentLanguage): string {
  if (!/^[A-Z]{2}$/.test(country)) return country
  return new Intl.DisplayNames([language], { type: 'region' }).of(country) ?? country
}

/** A country's name in the language. */
export function countryName(code: string, language: DocumentLanguage): string {
  const country = code.toUpperCase()
  return COUNTRIES[country]?.[language] ?? regionName(country, language)
}

/** The same for any country of the world: the table's word, else the name the runtime knows, else the code (a box label goes everywhere). */
export function countryNameAnywhere(code: string, language: DocumentLanguage): string {
  const upper = code.toUpperCase()
  const own = COUNTRIES[upper]?.[language]
  if (own) return own
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(upper) ?? upper
  } catch {
    return upper
  }
}
