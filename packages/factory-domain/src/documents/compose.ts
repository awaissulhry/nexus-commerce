import { inWords, ValidationError, type Issue } from '../core/errors'
import { fitsDecimal, isCurrencyCode, isMinorUnits, type MinorUnits } from '../core/money'
import { businessDayStart, isBusinessDate, parseInstant, toUtcIso } from '../core/time'
import { Dec, parseDecimal, type Decimal } from '../tax/decimal'
import { formatDate, formatDateTime, formatDecimal, formatMoney, formatPercent, formatQuantity, formatUnitPrice } from './format'
import { countryName, DOCUMENT_WORDS, ddtPartyHeading, type DocumentWords } from './i18n'
// B-W2b-422 (PLT-231): layoutFor, layoutTemplateOf: the company's document template in use is read first; its words fill their placeholders.
import { DOCUMENT_LAYOUTS, layoutFor, layoutTemplateOf, type ColumnKey, type LayoutColumn } from './layouts'
import { documentPlaceholderValues } from '../templates/documents'
import { fillPlaceholders, type PlaceholderValues } from '../templates/placeholders'
import { optionWords, withOptions } from './options-block'
// B-W2b-409: the commercial invoice's reasons and EORI.
import { EORI_PATTERN, EXPORT_REASONS } from '../shipping/customs/rules'
import { abroadReasonWords, isTaxName, taxNumberName, type TaxNumberField } from '../tax/abroad'
import { sizeOnPaper } from '../product/styles/to-measure'
import { abroadWords, sizeInWords, unitInWords } from './abroad'
import { addressComplete, addressLine, companyCountry, inItaly, legalFooter, legalLines, legalName, legalProblems } from './legal'
import { isPaymentMethod, PAYMENT_METHODS } from '../sales/terms/terms'
import { lookOf, type AttachedLook } from './look/attached'
import { withRequired, type DesignColumn } from './look/design'
import { isOwnColumn, paperOf, type LookColumnKey, type Paper } from './look/papers'
import { isPieceUnit, LOOK_WORDS } from './look/words'
import { unitShort } from '../product/units/words'
import {
  DDT_FREIGHT,
  DDT_REASONS,
  DDT_TRANSPORT_BY,
  INVOICE_KINDS,
  // B-W2b-391
  PROFORMA_PURPOSES,
  isDocumentLanguage,
  isDocumentType,
  REFERENCE_KINDS,
  attachDocumentLogo,
  clockOf,
  type DocumentInput,
  type DocumentLanguage,
  type DocumentLine,
  type DocumentLogo,
  type DocumentParty,
  type DocumentType,
  type PostalAddress,
} from './model'

/**
 * composeDocument (GAP-008): a document model → its fixed layout's content, every word resolved in the document's
 * language and every number formatted. Pure and deterministic: the same input gives the same composition, and the
 * API's PDF painter (apps/factory-api platform/documents/pdf.ts) gives the same bytes from it. What a type must say is
 * checked first; a document that would be incomplete on paper is refused with every problem at once:
 *
 *   every type     the company's art. 2250 data (legal.ts), the number, the date, the party's name, at least one line
 *   priced types   the currency, each line's amount, the totals (net = sum of the VAT bases, gross = net + VAT)
 *   DDT            DPR 472/1996: the recipient's address, the goods' description and quantity per line, and the
 *                  transport: reason, who carries it (the carrier's name when a carrier does), the start date and
 *                  time, the goods' appearance, the number of packages and the gross weight
 *   INVOICE_COPY   the buyer's address and each line's VAT rate; a company in Italy: always the courtesy-copy notice (the
 *                  legal invoice is the FatturaPA XML sent through SDI); a company in another country: none, the paper is the
 *                  invoice. A credit note and a debit note carry their own name. It says how it is paid (`pay`)
 *   PACKING_LIST   the number of parcels and, per line, the parcel it is packed in (no prices)
 *   PROFORMA       (B-W2b-391) the party's address, why it is made; it always carries the notice that it is no tax
 *                  document, and the purpose's notice (values for customs, samples of no commercial value, a payment request)
 *   COMMERCIAL_INVOICE (B-W2b-409) the buyer's address, the exporter's EORI, the reason, the destination; it always says its
 *                  values are for customs, and an export outside the EU that it is non-taxable (art. 8 DPR 633/1972)
 */

export interface ComposedFact {
  readonly label: string
  readonly value: string
}

export interface ComposedBlock {
  readonly heading: string
  readonly lines: readonly string[]
}

export interface ComposedColumn extends Omit<LayoutColumn, 'key' | 'align'> {
  /** The layout's column, or a look's own (`own:…`). */
  readonly key: LookColumnKey
  readonly align: 'left' | 'center' | 'right'
  readonly label: string
}

export interface ComposedTotal extends ComposedFact {
  readonly strong: boolean
}

export interface ComposedDocument {
  readonly type: DocumentType
  readonly language: DocumentLanguage
  /** The layout id and version (`DDT/1`). */
  readonly layout: string
  /** Which of the nine papers it is; absent: a document of another module, printed as it always was. */
  readonly paper?: Paper
  /** The company's look for it (look/design.ts); absent or null: the paper as it was before there were looks. */
  readonly look?: AttachedLook | null
  /** The document's values a look's words may name. */
  readonly values?: PlaceholderValues
  readonly title: string
  /** The company's name as printed, and the legal lines under it (art. 2250). */
  readonly issuer: ComposedBlock & { readonly name: string; readonly logo?: DocumentLogo | null }
  /** Number and date, at the top right. */
  readonly identity: readonly ComposedFact[]
  /** A preview's banner, or null. */
  readonly banner: string | null
  /** The party, then a place of delivery or a carrier, in print order. */
  readonly blocks: readonly ComposedBlock[]
  readonly facts: readonly ComposedFact[]
  readonly table: {
    readonly columns: readonly ComposedColumn[]
    readonly rows: readonly (readonly string[])[]
    /** With a look: the line under the description (a garment's options), per row; null: none. */
    readonly details?: readonly (string | null)[]
    /** With a look: the sum of an order's or a delivery note's lines, after its last one. */
    readonly sums?: readonly { readonly after: number; readonly label: string; readonly value: string }[]
    /** With a look: the row with all pieces. */
    readonly count?: { readonly label: string; readonly value: string } | null
  }
  readonly totals: readonly ComposedTotal[]
  /** Why no VAT applies, one sentence per nature, printed under the totals; absent or empty: none. */
  readonly vatReasons?: readonly string[]
  /** "How to pay": the account (or the way), what to write, the instalments; absent or null: the paper asks for no money. */
  readonly pay?: ComposedBlock | null
  readonly notes: ComposedFact | null
  /** B-W2b-422: the template's words printed above the lines, placeholders filled; absent or null: none (the code's layout). */
  readonly intro?: string | null
  /** B-W2b-422: the template's terms, printed after the totals, placeholders filled; absent or null: none. */
  readonly terms?: string | null
  /** Fixed notices of the type, printed boxed above the footer (the invoice copy's courtesy-copy notice). */
  readonly notices: readonly string[]
  /** Signature boxes' captions (DDT). */
  readonly signatures: readonly string[]
  /** Every page's footer: the legal line, the company's own footer text, and the page label (`{page}`, `{pages}`). */
  readonly footer: { readonly legal: string; readonly text: string | null; readonly page: string; readonly continued: string }
  /** The PDF's metadata: fixed by the input, so the same document gives the same file. */
  readonly meta: { readonly title: string; readonly author: string; readonly subject: string; readonly createdAt: string; readonly keywords: string }
}

const filled = (value: string | null | undefined): value is string => typeof value === 'string' && value.trim() !== ''
const PRICED_ONLY: readonly ColumnKey[] = ['unitPrice', 'discount', 'vat', 'amount']

/** A day and an hour nobody knows yet: a line to write them by hand. */
const WRITE_IT_HERE = '____ / ____ / ________    ____ : ____'

/** The Italian law of the delivery note, named only on an Italian company's. */
const ddtLaw = (input: Pick<DocumentInput, 'company'>): string => (inItaly(input.company) ? ' (DPR 472/1996)' : '')

function addressProblems(address: PostalAddress | null | undefined, at: string, message: string): Issue[] {
  return addressComplete(address) ? [] : [{ path: at, message }]
}

function lineProblems(input: DocumentInput, priced: boolean): Issue[] {
  const problems: Issue[] = []
  if (!Array.isArray(input.lines) || input.lines.length === 0) return [{ path: 'document/lines', ...inWords('A document has at least one line.', 'Un documento ha almeno una riga.') }]
  input.lines.forEach((line: DocumentLine, index) => {
    const at = `document/lines/${index}`
    if (!filled(line.description)) problems.push({ path: `${at}/description`, ...inWords(input.type === 'DDT' ? `Describe the goods: their nature and quality${ddtLaw(input)}.` : 'A line needs a description.', input.type === 'DDT' ? `Descrivi la merce: che cos’è e di che qualità${ddtLaw(input)}.` : 'Una riga ha bisogno di una descrizione.') })
    if (!fitsDecimal(line.quantity, 18, 4)) problems.push({ path: `${at}/quantity`, ...inWords('Expected a quantity with at most 4 decimals.', 'Qui va una quantità con al massimo 4 decimali.') })
    if (!filled(line.uom)) problems.push({ path: `${at}/uom`, ...inWords('A line needs its unit of measure.', 'Una riga ha la sua unità di misura.') })
    if (line.unitPrice !== null && line.unitPrice !== undefined && !fitsDecimal(line.unitPrice, 18, 6)) problems.push({ path: `${at}/unitPrice`, ...inWords('Expected a unit price with at most 6 decimals.', 'Qui va un prezzo unitario con al massimo 6 decimali.') })
    if (line.discountPercent !== null && line.discountPercent !== undefined && !fitsDecimal(line.discountPercent, 5, 2)) problems.push({ path: `${at}/discountPercent`, ...inWords('Expected a percentage.', 'Qui va una percentuale.') })
    if (line.deliveryDate !== null && line.deliveryDate !== undefined && !isBusinessDate(line.deliveryDate)) problems.push({ path: `${at}/deliveryDate`, ...inWords('Expected YYYY-MM-DD.', 'Qui va un giorno.') })
    if (priced && line.priceToFollow !== true && !isMinorUnits(line.amountMinor)) problems.push({ path: `${at}/amountMinor`, ...inWords('A priced line needs its amount in minor units.', 'Una riga con un prezzo ha il suo importo.') })
    if (input.type === 'INVOICE_COPY' && !fitsDecimal(line.vatRate, 5, 2)) problems.push({ path: `${at}/vatRate`, ...inWords('An invoice line needs its VAT rate.', 'Una riga di fattura ha la sua aliquota IVA.') })
  })
  return problems
}

function totalsProblems(input: DocumentInput): Issue[] {
  const totals = input.totals
  if (!totals) return [{ path: 'document/totals', ...inWords('This document needs its totals.', 'A questo documento mancano i totali.') }]
  const amounts: [string, unknown][] = [
    ['netMinor', totals.netMinor],
    ['grossMinor', totals.grossMinor],
    ...(totals.depositMinor === null || totals.depositMinor === undefined ? [] : [['depositMinor', totals.depositMinor] as [string, unknown]]),
    ...(totals.dueMinor === null || totals.dueMinor === undefined ? [] : [['dueMinor', totals.dueMinor] as [string, unknown]]),
  ]
  const problems: Issue[] = amounts.filter(([, value]) => !isMinorUnits(value)).map(([key]) => ({ path: `document/totals/${key}`, ...inWords('Expected an amount in minor units.', 'Qui va un importo.') }))
  if (!Array.isArray(totals.vat)) return [...problems, { path: 'document/totals/vat', ...inWords('Expected the VAT per rate (an empty list when there is none).', 'Qui va l’IVA per ogni aliquota.') }]
  totals.vat.forEach((entry, index) => {
    if (!fitsDecimal(entry.rate, 5, 2)) problems.push({ path: `document/totals/vat/${index}/rate`, ...inWords('Expected a VAT rate.', 'Qui va un’aliquota IVA.') })
    if (!isMinorUnits(entry.taxableMinor) || !isMinorUnits(entry.vatMinor)) problems.push({ path: `document/totals/vat/${index}`, ...inWords('Expected the base and the VAT in minor units.', 'Qui vanno l’imponibile e l’IVA.') })
  })
  if (problems.length > 0) return problems
  // The issuing module computed them (one rounding point); a total that does not add up is a bug, never printed.
  const bases = totals.vat.reduce((sum, entry) => sum + entry.taxableMinor, 0)
  const vat = totals.vat.reduce((sum, entry) => sum + entry.vatMinor, 0)
  if (totals.vat.length > 0 && bases !== totals.netMinor) problems.push({ path: 'document/totals/vat', ...inWords('The VAT bases do not add up to the net amount.', 'Gli imponibili insieme non fanno il totale netto.') })
  if (totals.vatLater === true && totals.vat.length > 0) problems.push({ path: 'document/totals/vatLater', ...inWords('A total whose VAT is added later names no VAT.', 'Un totale con l’IVA aggiunta dopo non dice l’IVA.') })
  if (totals.paidBefore?.some((paid) => !isMinorUnits(paid.amountMinor) || paid.amountMinor <= 0)) problems.push({ path: 'document/totals/paidBefore', ...inWords('Expected what was paid before in minor units.', 'Qui va ciò che è già stato pagato.') })
  else if (totals.paidBefore && totals.paidBefore.length > 0 && totals.dueMinor !== totals.grossMinor - totals.paidBefore.reduce((sum, paid) => sum + (paid.takenOff ? paid.amountMinor : 0), 0)) problems.push({ path: 'document/totals/dueMinor', ...inWords('What is still to pay is not the total less what was paid before.', 'Ciò che resta da pagare non è il totale meno ciò che è già stato pagato.') })
  if (totals.netMinor + vat !== totals.grossMinor) problems.push({ path: 'document/totals/grossMinor', ...inWords('The gross is not the net amount plus the VAT.', 'Il totale lordo non è il netto più l’IVA.') })
  return problems
}

function transportProblems(input: DocumentInput): Issue[] {
  const transport = input.transport
  const at = 'document/transport'
  if (!transport) return [{ path: at, ...inWords(`A DDT needs its transport: reason, who carries it, start, appearance, packages and weight${ddtLaw(input)}.`, `A un DDT serve il trasporto: causale, chi lo fa, inizio, aspetto, colli e peso${ddtLaw(input)}.`) }]
  const problems: Issue[] = []
  if (!(DDT_REASONS as readonly string[]).includes(transport.reason)) problems.push({ path: `${at}/reason`, ...inWords('Give the reason for the transport (causale).', 'Scrivi la causale del trasporto.') })
  if (transport.reason === 'OTHER' && !filled(transport.reasonText)) problems.push({ path: `${at}/reasonText`, ...inWords('Say the reason for the transport in words.', 'Scrivi la causale del trasporto a parole.') })
  if (!(DDT_TRANSPORT_BY as readonly string[]).includes(transport.transportBy)) problems.push({ path: `${at}/transportBy`, ...inWords('Say who carries the goods.', 'Scrivi chi trasporta la merce.') })
  if (transport.transportBy === 'CARRIER' && !filled(transport.carrier?.name)) problems.push({ path: `${at}/carrier`, ...inWords(inItaly(input.company) ? 'Name the carrier (DPR 472/1996: the carrier\'s identity).' : 'Name the carrier.', inItaly(input.company) ? 'Scrivi il vettore (DPR 472/1996: i dati di chi trasporta).' : 'Scrivi il vettore.') })
  if (transport.startAt !== null && parseInstant(transport.startAt) === null) problems.push({ path: `${at}/startAt`, ...inWords('Give the date and time the transport starts (ISO 8601 with a zone).', 'Scrivi il giorno e l’ora in cui inizia il trasporto.') })
  if (!filled(transport.appearance)) problems.push({ path: `${at}/appearance`, ...inWords('Describe the external appearance of the goods.', 'Descrivi l’aspetto esteriore dei beni.') })
  if (!Number.isSafeInteger(transport.packages) || transport.packages < 1) problems.push({ path: `${at}/packages`, ...inWords('Give the number of packages (at least 1).', 'Scrivi il numero dei colli (almeno 1).') })
  const gross = fitsDecimal(transport.grossWeightKg, 18, 4) ? parseDecimal(transport.grossWeightKg) : null
  if (gross === null || !gross.greaterThan(0)) problems.push({ path: `${at}/grossWeightKg`, ...inWords('Give the gross weight in kilograms.', 'Scrivi il peso lordo in chilogrammi.') })
  if (transport.netWeightKg !== null && transport.netWeightKg !== undefined && !fitsDecimal(transport.netWeightKg, 18, 4)) problems.push({ path: `${at}/netWeightKg`, ...inWords('Expected a weight in kilograms.', 'Qui va un peso in chilogrammi.') })
  if (transport.freight !== null && transport.freight !== undefined && !(DDT_FREIGHT as readonly string[]).includes(transport.freight)) problems.push({ path: `${at}/freight`, ...inWords('Expected FREE or FORWARD.', 'Scegli il porto: franco o assegnato.') })
  if (transport.destination) problems.push(...addressProblems(transport.destination, `${at}/destination`, 'The place of delivery needs its street, postal code, city and country.'))
  return problems
}

/** A packing list (B-W1-46, LOG-039): the number of parcels, a weight when given, the parcel of every line. */
function packingListProblems(input: DocumentInput): Issue[] {
  const packing = input.packing
  const at = 'document/packing'
  if (!packing) return [{ path: at, ...inWords('A packing list says how many parcels there are.', 'Una distinta di imballo dice quanti sono i colli.') }]
  const problems: Issue[] = []
  if (!Number.isSafeInteger(packing.packages) || packing.packages < 1) problems.push({ path: `${at}/packages`, ...inWords('Give the number of parcels (at least 1).', 'Scrivi il numero dei colli (almeno 1).') })
  if (packing.grossWeightKg !== null && packing.grossWeightKg !== undefined) {
    const gross = fitsDecimal(packing.grossWeightKg, 18, 4) ? parseDecimal(packing.grossWeightKg) : null
    if (gross === null || !gross.greaterThan(0)) problems.push({ path: `${at}/grossWeightKg`, ...inWords('Expected the gross weight in kilograms.', 'Qui va il peso lordo in chilogrammi.') })
  }
  if (packing.shipTo) problems.push(...addressProblems(packing.shipTo, `${at}/shipTo`, 'The place of delivery needs its street, postal code, city and country.'))
  if (Array.isArray(input.lines)) {
    input.lines.forEach((line: DocumentLine, index) => {
      if (!filled(line.parcel)) problems.push({ path: `document/lines/${index}/parcel`, ...inWords('Say which parcel the line is packed in.', 'Scegli in quale collo è la riga.') })
    })
  }
  return problems
}

/** B-W2b-391: a proforma's facts (why it is made; a due day, parcels, weights and origin when given). */
function proformaProblems(input: DocumentInput): Issue[] {
  const proforma = input.proforma
  const at = 'document/proforma'
  if (!proforma || !(PROFORMA_PURPOSES as readonly string[]).includes(proforma.purpose)) return [{ path: `${at}/purpose`, ...inWords('Say why the proforma is made: customs, samples or a prepayment request.', 'Scegli perché si fa la proforma: dogana, campioni o richiesta di pagamento anticipato.') }]
  const problems: Issue[] = []
  if (proforma.dueDate !== null && proforma.dueDate !== undefined && !isBusinessDate(proforma.dueDate)) problems.push({ path: `${at}/dueDate`, ...inWords('Expected YYYY-MM-DD.', 'Qui va un giorno.') })
  if (proforma.packages !== null && proforma.packages !== undefined && (!Number.isSafeInteger(proforma.packages) || proforma.packages < 1)) problems.push({ path: `${at}/packages`, ...inWords('Give the number of parcels (at least 1).', 'Scrivi il numero dei colli (almeno 1).') })
  for (const key of ['grossWeightKg', 'netWeightKg'] as const) {
    const value = proforma[key]
    if (value === null || value === undefined) continue
    const weight = fitsDecimal(value, 18, 4) ? parseDecimal(value) : null
    if (weight === null || !weight.greaterThan(0)) problems.push({ path: `${at}/${key}`, ...inWords('Expected a weight in kilograms.', 'Qui va un peso in chilogrammi.') })
  }
  for (const [index, code] of (proforma.origin ?? []).entries()) if (!/^[A-Z]{2}$/.test(code)) problems.push({ path: `${at}/origin/${index}`, ...inWords('Expected a country code (ISO 3166-1 alpha-2).', 'Scegli il paese dall’elenco.') })
  return problems
}

/** B-W2b-409: a commercial invoice's facts (the exporter's EORI, the reason, the destination; parcels, weights, origin when given). */
function customsProblems(input: DocumentInput): Issue[] {
  const customs = input.customs
  const at = 'document/customs'
  if (!customs) return [{ path: at, ...inWords("A commercial invoice says the exporter's EORI, why the goods travel and where they go.", 'Una fattura commerciale dice il codice EORI di chi esporta, perché la merce viaggia e dove va.') }]
  const problems: Issue[] = []
  // Goods that leave from outside the EU have no EORI to say (shipping/customs).
  if (customs.exporterEori !== null && (typeof customs.exporterEori !== 'string' || !EORI_PATTERN.test(customs.exporterEori))) problems.push({ path: `${at}/exporterEori`, ...inWords("Give the exporter's EORI.", 'Scrivi il codice EORI di chi esporta.') })
  if (!(EXPORT_REASONS as readonly string[]).includes(customs.reason)) problems.push({ path: `${at}/reason`, ...inWords('Say why the goods travel.', 'Scrivi perché la merce viaggia.') })
  if (customs.reason === 'OTHER' && !filled(customs.reasonText)) problems.push({ path: `${at}/reasonText`, ...inWords('Say the reason in words.', 'Scrivi il motivo a parole.') })
  if (typeof customs.destinationCountry !== 'string' || !/^[A-Z]{2}$/.test(customs.destinationCountry)) problems.push({ path: `${at}/destinationCountry`, ...inWords('Expected the country of destination (ISO 3166-1 alpha-2).', 'Scegli il paese di destinazione.') })
  if (customs.packages !== null && customs.packages !== undefined && (!Number.isSafeInteger(customs.packages) || customs.packages < 1)) problems.push({ path: `${at}/packages`, ...inWords('Give the number of parcels (at least 1).', 'Scrivi il numero dei colli (almeno 1).') })
  for (const key of ['grossWeightKg', 'netWeightKg'] as const) {
    const value = customs[key]
    if (value === null || value === undefined) continue
    const weight = fitsDecimal(value, 18, 4) ? parseDecimal(value) : null
    if (weight === null || !weight.greaterThan(0)) problems.push({ path: `${at}/${key}`, ...inWords('Expected a weight in kilograms.', 'Qui va un peso in chilogrammi.') })
  }
  for (const [index, code] of (customs.origin ?? []).entries()) if (!/^[A-Z]{2}$/.test(code)) problems.push({ path: `${at}/origin/${index}`, ...inWords('Expected a country code (ISO 3166-1 alpha-2).', 'Scegli il paese dall’elenco.') })
  return problems
}

/** Every reason the document cannot be printed as it stands (empty when it can). */
export function documentProblems(input: DocumentInput): Issue[] {
  if (!isDocumentType(input?.type)) return [{ path: 'document/type', ...inWords('Unknown document type.', 'Questo tipo di documento non c’è.') }]
  if (!isDocumentLanguage(input.language)) return [{ path: 'document/language', ...inWords('Documents are printed in it or en.', 'I documenti si stampano in italiano o in inglese.') }]
  const layout = DOCUMENT_LAYOUTS[input.type]
  const problems: Issue[] = [...legalProblems(input.company)]
  if (!filled(input.number)) problems.push({ path: 'document/number', ...inWords('An issued document has its number.', 'Un documento emesso ha il suo numero.') })
  if (!isBusinessDate(input.date)) problems.push({ path: 'document/date', ...inWords('Expected the document date, YYYY-MM-DD.', 'Qui va la data del documento.') })
  if (layout.priced && !isCurrencyCode(input.currency)) problems.push({ path: 'document/currency', ...inWords('Expected the document currency (ISO 4217).', 'Qui va la valuta del documento.') })
  if (!filled(input.party?.name)) problems.push({ path: 'document/party/name', ...inWords('Name the other party.', 'Scegli l’altra parte del documento.') })
  if (input.type === 'DDT' || input.type === 'INVOICE_COPY') {
    problems.push(...addressProblems(input.party?.address, 'document/party/address', input.type === 'DDT' ? `The recipient's address is printed on a DDT${ddtLaw(input)}.` : 'The buyer\'s address is printed on the invoice.'))
  }
  // B-W2b-391: a proforma names its party in full and says why it is made.
  if (input.type === 'PROFORMA') problems.push(...addressProblems(input.party?.address, 'document/party/address', "The customer's address is printed on a proforma."), ...proformaProblems(input))
  // B-W2b-409: a commercial invoice names its buyer in full, the exporter's EORI, the reason and the destination.
  if (input.type === 'COMMERCIAL_INVOICE') problems.push(...addressProblems(input.party?.address, 'document/party/address', "The buyer's address is printed on a commercial invoice."), ...customsProblems(input))
  for (const [index, reference] of (input.references ?? []).entries()) {
    if (!(REFERENCE_KINDS as readonly string[]).includes(reference.kind) || !filled(reference.number)) problems.push({ path: `document/references/${index}`, ...inWords('A reference has a kind and a number.', 'Un riferimento ha un tipo e un numero.') })
    if (reference.date !== null && reference.date !== undefined && !isBusinessDate(reference.date)) problems.push({ path: `document/references/${index}/date`, ...inWords('Expected YYYY-MM-DD.', 'Qui va un giorno.') })
  }
  for (const key of ['validUntil', 'deliveryDate'] as const) {
    const value = input[key]
    if (value !== null && value !== undefined && !isBusinessDate(value)) problems.push({ path: `document/${key}`, ...inWords('Expected YYYY-MM-DD.', 'Qui va un giorno.') })
  }
  if (input.type === 'INVOICE_COPY') {
    const kind = input.invoice?.kind
    if (kind !== null && kind !== undefined && !(INVOICE_KINDS as readonly string[]).includes(kind)) problems.push({ path: 'document/invoice/kind', ...inWords('Expected a FatturaPA document kind.', 'Scegli un tipo di documento della fattura elettronica.') })
    const due = input.invoice?.dueDate
    if (due !== null && due !== undefined && !isBusinessDate(due)) problems.push({ path: 'document/invoice/dueDate', ...inWords('Expected YYYY-MM-DD.', 'Qui va un giorno.') })
  }
  if (input.timeZone !== undefined && !validZone(input.timeZone)) problems.push({ path: 'document/timeZone', ...inWords('Unknown time zone.', 'Questo fuso orario non c’è.') })
  problems.push(...lineProblems(input, layout.priced))
  if (layout.priced) problems.push(...totalsProblems(input))
  if (input.type === 'DDT') problems.push(...transportProblems(input))
  if (input.type === 'PACKING_LIST') problems.push(...packingListProblems(input))
  return problems
}

function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

function partyLines(party: DocumentParty, type: DocumentType, words: DocumentWords, language: DocumentLanguage, abroad: boolean, home: string | null): string[] {
  const lines = [party.name.trim()]
  if (party.address) lines.push(addressLine(party.address, language, home))
  // The paper of a company outside Italy names a tax number as its own country does, not as an Italian one.
  const nameOf = (field: TaxNumberField): string => (abroad ? taxNumberName(party.address?.country ?? '', field, party[field] ?? '', language) : field === 'vatNumber' ? words.party.vat : words.party.fiscalCode)
  const tax = [filled(party.vatNumber) ? `${nameOf('vatNumber')} ${party.vatNumber.trim()}` : null, filled(party.fiscalCode) ? `${nameOf('fiscalCode')} ${party.fiscalCode.trim()}` : null].filter(
    (part): part is string => part !== null,
  )
  if (tax.length > 0) lines.push(tax.join(' · '))
  if (type === 'INVOICE_COPY' && !abroad) {
    if (filled(party.sdiCode)) lines.push(`${words.party.sdiCode}: ${party.sdiCode.trim()}`)
    if (filled(party.pec)) lines.push(`${words.party.pec}: ${party.pec.trim()}`)
  }
  return lines
}

const namedAddress = (place: PostalAddress & { readonly name?: string | null }, language: DocumentLanguage, home: string | null): string[] => [
  ...(filled(place.name) ? [place.name.trim()] : []),
  addressLine(place, language, home),
]

/** What a line is, with its size in words where the description does not name it and no column does. */
const described = (line: DocumentLine, language: DocumentLanguage, sizeColumn: boolean): string => [line.description.trim(), ...(line.sizeApart && !sizeColumn ? [sizeInWords(line, language)] : [])].filter(filled).join(', ')

function cell(key: ColumnKey, line: DocumentLine, currency: string, language: DocumentLanguage, printsOptions = false, abroad = false, sizeColumn = false): string {
  switch (key) {
    case 'code':
      return line.code?.trim() ?? ''
    case 'description':
    case 'goods':
      // B-W2b-374 (XF3:03): the options after the description, where the layout prints them.
      return printsOptions ? withOptions(described(line, language, sizeColumn), line.options, language) : described(line, language, sizeColumn)
    case 'quantity':
      return formatQuantity(line.quantity, language)
    case 'uom':
      // Never a code: whole words on a paper from abroad (it has the room), the short ones on ours.
      return abroad ? unitInWords(line.uom, line.quantity, language) : unitShort(line.uom, language, line.quantity)
    case 'unitPrice':
      return line.unitPrice === null || line.unitPrice === undefined ? '' : formatUnitPrice(line.unitPrice, language)
    case 'discount':
      return line.discountPercent === null || line.discountPercent === undefined || parseDecimal(line.discountPercent)?.isZero() ? '' : formatPercent(line.discountPercent, language)
    case 'vat':
      return filled(line.vatNature) ? line.vatNature.trim() : line.vatRate === null || line.vatRate === undefined ? '' : formatPercent(line.vatRate, language)
    case 'delivery':
      return line.deliveryDate ? formatDate(line.deliveryDate, language) : ''
    case 'amount':
      return line.amountMinor === null || line.amountMinor === undefined ? '' : formatMoney(line.amountMinor, currency, language)
    case 'parcel':
      return line.parcel?.trim() ?? ''
    // A look's columns: "–" where the line has none, so a gap is never read as forgotten.
    case 'size':
      return (line.sizeApart && line.madeToMeasure ? sizeInWords(line, language) : line.size ? sizeOnPaper(line.size.trim(), language) : undefined) || '–'
    case 'colour':
      return line.colour?.trim() || '–'
    case 'ddt':
      return line.ddtNumber?.trim() || '–'
    case 'hs':
      return line.hsCode?.trim() || '–'
    case 'no':
      return ''
  }
}

/** The sheet of a look: its columns with their names, every cell, what stands under a description, the sums and the pieces. */
function lookTable(input: DocumentInput, paper: Paper, look: AttachedLook, words: DocumentWords): ComposedDocument['table'] {
  const { language, currency } = input
  const said = LOOK_WORDS[language]
  const other = language === 'it' ? 'en' : 'it'
  const sheet = withRequired(look.design, paper).lines
  const has = (key: string): boolean => sheet.columns.some((entry) => entry.key === key)
  const inPieces = input.lines.every((line) => isPieceUnit(line.uom))
  const abroad = !inItaly(input.company)
  const layout = DOCUMENT_LAYOUTS[input.type]
  const nameOf = (entry: DesignColumn): string => {
    const own = entry.label?.[language].trim() || entry.label?.[other].trim()
    if (own) return own
    const key = entry.key as ColumnKey
    return key === 'quantity' && !inPieces ? said.amountOf : key === 'vat' && abroad ? abroadWords(language).tax : (said.columns[key] ?? words.columns[key])
  }
  const right: readonly string[] = ['quantity', 'unitPrice', 'discount', 'vat', 'amount']
  const alignOf = (entry: DesignColumn): ComposedColumn['align'] => (entry.align === 'LEFT' ? 'left' : entry.align === 'RIGHT' ? 'right' : entry.align === 'CENTRE' ? 'center' : right.includes(entry.key) ? 'right' : 'left')
  const plain = sheet.columns.filter((entry) => layout.priced || !(PRICED_ONLY as readonly string[]).includes(entry.key)).map((entry): ComposedColumn => ({ key: entry.key as LookColumnKey, width: entry.width, align: alignOf(entry), label: nameOf(entry) }))
  const columns = abroad ? withRoomForWords(plain) : plain
  const cellOf = (key: LookColumnKey, line: DocumentLine, index: number): string => {
    if (isOwnColumn(key)) return line.own?.[key]?.trim() ?? ''
    if (key === 'no') return String(index + 1)
    const text = cell(key, line, currency, language, false, abroad, has('size'))
    // What a column left out would say stands beside the number it changes: a unit that is no piece, a discount.
    if (key === 'quantity' && !has('uom') && !isPieceUnit(line.uom)) return `${text} ${cell('uom', line, currency, language, false, abroad)}`
    if (key === 'unitPrice' && text !== '' && !has('discount')) {
      const discount = cell('discount', line, currency, language)
      return discount === '' ? text : `${text} ${said.lessDiscount(discount)}`
    }
    return text
  }
  const sums: { after: number; label: string; value: string }[] = []
  if (layout.priced) {
    for (const by of sheet.sums) {
      const groups = new Map<string, { after: number; amount: MinorUnits }>()
      input.lines.forEach((line, index) => {
        const name = (by === 'ORDER' ? line.orderNumber : line.ddtNumber)?.trim()
        if (name) groups.set(name, { after: index, amount: (groups.get(name)?.amount ?? 0) + (line.amountMinor ?? 0) })
      })
      for (const [name, group] of groups) sums.push({ after: group.after, label: by === 'ORDER' ? said.order(name) : said.deliveryNote(name), value: formatMoney(group.amount, currency, language) })
    }
    sums.sort((a, b) => a.after - b.after)
  }
  return {
    columns,
    rows: input.lines.map((line, index) => columns.map((entry) => cellOf(entry.key, line, index))),
    details: input.lines.map((line) => (layout.printsOptions && line.options && line.options.length > 0 ? line.options.map(optionWords).join(' · ') : null)),
    ...(sums.length > 0 ? { sums } : {}),
    ...(sheet.count ? { count: { label: said.allPieces, value: piecesOf(input.lines, language) } } : {}),
  }
}

/** All pieces of a paper's goods; goods counted in several units: one sum for each. */
function piecesOf(lines: readonly DocumentLine[], language: DocumentLanguage): string {
  const byUnit = new Map<string, { typed: string; sum: Decimal }>()
  for (const line of lines) {
    if (line.counts === false) continue
    // One sum for one unit, however it was typed (MQ and M2).
    const unit = isPieceUnit(line.uom) ? '' : unitShort(line.uom, language)
    const before = byUnit.get(unit)
    byUnit.set(unit, { typed: before?.typed ?? line.uom, sum: (before?.sum ?? new Dec(0)).plus(new Dec(line.quantity)) })
  }
  return [...byUnit].map(([unit, { typed, sum }]) => `${formatQuantity(sum.toFixed(4), language)}${unit ? ` ${unitShort(typed, language, sum.toFixed(4))}` : ''}`).join(' + ')
}

function referenceFacts(input: DocumentInput, words: DocumentWords, look = false): ComposedFact[] {
  return (input.references ?? []).map((reference) => ({
    label: reference.kind === 'DDT' && !inItaly(input.company) ? words.deliveryNoteAbroad : look && reference.kind === 'DDT' ? LOOK_WORDS[input.language].columns.ddt! : words.facts.reference[reference.kind],
    value: reference.date ? words.facts.referenceDated(reference.number.trim(), formatDate(reference.date, input.language)) : reference.number.trim(),
  }))
}

function facts(input: DocumentInput, words: DocumentWords, look = false): ComposedFact[] {
  const language = input.language
  const fact = (label: string, value: string | null | undefined): ComposedFact[] => (filled(value) ? [{ label, value: value.trim() }] : [])
  const date = (label: string, value: string | null | undefined): ComposedFact[] => (value ? [{ label, value: formatDate(value, language) }] : [])
  switch (input.type) {
    case 'QUOTE':
      return [...referenceFacts(input, words), ...date(words.facts.validUntil, input.validUntil), ...fact(words.facts.paymentTerms, input.paymentTerms), ...fact(words.facts.deliveryTerms, input.deliveryTerms)]
    // B-W2b-303: the order, the customer's PO, the quote it came from; the delivery promised, the terms.
    case 'ORDER_CONFIRMATION':
      return [...referenceFacts(input, words), ...date(words.facts.promiseDate, input.deliveryDate), ...fact(words.facts.paymentTerms, input.paymentTerms), ...fact(words.facts.deliveryTerms, input.deliveryTerms)]
    case 'PURCHASE_ORDER':
      return [...referenceFacts(input, words), ...date(words.facts.deliveryDate, input.deliveryDate), ...fact(words.facts.deliveryTerms, input.deliveryTerms), ...fact(words.facts.paymentTerms, input.paymentTerms)]
    case 'DDT': {
      const transport = input.transport!
      const zone = input.timeZone ?? clockOf(input.company)
      const reason = transport.reason === 'OTHER' ? transport.reasonText!.trim() : transport.reasonText?.trim() ? `${words.reasons[transport.reason]} - ${transport.reasonText.trim()}` : words.reasons[transport.reason]
      return [
        ...referenceFacts(input, words),
        { label: words.facts.reason, value: reason },
        { label: words.facts.transportBy, value: words.transportBy[transport.transportBy] },
        { label: words.facts.startAt, value: transport.startAt === null ? WRITE_IT_HERE : formatDateTime(parseInstant(transport.startAt)!, zone, language) },
        { label: words.facts.appearance, value: transport.appearance.trim() },
        { label: words.facts.packages, value: String(transport.packages) },
        { label: words.facts.grossWeight, value: formatDecimal(transport.grossWeightKg, language, 0, 3) },
        ...(transport.netWeightKg ? [{ label: words.facts.netWeight, value: formatDecimal(transport.netWeightKg, language, 0, 3) }] : []),
        ...(transport.freight ? [{ label: words.facts.freight, value: words.freight[transport.freight] }] : []),
      ]
    }
    case 'INVOICE_COPY':
      return [
        // The FatturaPA kind and the SdI file id are Italian: a company in another country prints the paper's name only.
        ...(inItaly(input.company) && !look ? [{ label: words.facts.invoiceKind, value: words.invoiceKinds[input.invoice?.kind ?? 'TD01'] }] : []),
        ...(inItaly(input.company) ? fact(words.facts.sdiId, input.invoice?.sdiId) : []),
        ...referenceFacts(input, words, look),
        // A look says the terms where it says how to pay.
        ...(look && payBlock(input, words) ? [] : fact(words.facts.paymentTerms, input.paymentTerms)),
        ...date(look ? LOOK_WORDS[language].payBy : words.facts.dueDate, input.invoice?.dueDate),
      ]
    case 'PACKING_LIST': {
      const packing = input.packing!
      return [
        ...referenceFacts(input, words),
        { label: words.facts.packages, value: String(packing.packages) },
        ...(packing.grossWeightKg ? [{ label: words.facts.grossWeight, value: formatDecimal(packing.grossWeightKg, language, 0, 3) }] : []),
      ]
    }
    // B-W2b-391: why it is made, what it refers to, the payment, the parcels, the weights and the origin.
    case 'PROFORMA': {
      const proforma = input.proforma!
      return [
        { label: words.proforma.purpose, value: words.proforma.purposes[proforma.purpose] },
        ...referenceFacts(input, words),
        ...fact(words.facts.paymentTerms, input.paymentTerms),
        ...date(words.facts.dueDate, proforma.dueDate),
        ...fact(words.facts.deliveryTerms, input.deliveryTerms),
        ...(proforma.packages ? [{ label: words.facts.packages, value: String(proforma.packages) }] : []),
        ...(proforma.grossWeightKg ? [{ label: words.facts.grossWeight, value: formatDecimal(proforma.grossWeightKg, language, 0, 3) }] : []),
        ...(proforma.netWeightKg ? [{ label: words.facts.netWeight, value: formatDecimal(proforma.netWeightKg, language, 0, 3) }] : []),
        ...((proforma.origin ?? []).length > 0 ? [{ label: words.proforma.origin, value: proforma.origin!.map((code) => countryName(code, language)).join(', ') }] : []),
      ]
    }
    // B-W2b-409: the exporter's EORI, the reason, the references, the terms, where it goes, the parcels, weights and origin.
    case 'COMMERCIAL_INVOICE': {
      const customs = input.customs!
      const reason = customs.reason === 'OTHER' ? customs.reasonText!.trim() : words.customs.reasons[customs.reason]
      return [
        ...(customs.exporterEori === null ? [] : [{ label: words.customs.eori, value: customs.exporterEori }]),
        { label: words.customs.reason, value: reason },
        ...referenceFacts(input, words),
        ...fact(words.facts.deliveryTerms, input.deliveryTerms),
        ...fact(words.facts.paymentTerms, input.paymentTerms),
        { label: words.customs.destination, value: countryName(customs.destinationCountry, language) },
        ...(customs.packages ? [{ label: words.facts.packages, value: String(customs.packages) }] : []),
        ...(customs.grossWeightKg ? [{ label: words.facts.grossWeight, value: formatDecimal(customs.grossWeightKg, language, 0, 3) }] : []),
        ...(customs.netWeightKg ? [{ label: words.facts.netWeight, value: formatDecimal(customs.netWeightKg, language, 0, 3) }] : []),
        ...((customs.origin ?? []).length > 0 ? [{ label: words.customs.origin, value: customs.origin!.map((code) => countryName(code, language)).join(', ') }] : []),
      ]
    }
  }
}

// ---- B-W2b-GB02 (G150; B-W2b-401's gap "the self-invoice's PDF copy prints the supplier as the party"): a self-invoice
// (TD16-TD19) is issued by the company as the BUYER (cessionario / committente) of the supplier's goods or services; its
// XML names the supplier as the seller (CedentePrestatore). The copy prints them so: the company under the buyer's
// heading, the supplier under the seller's.
const SELF_INVOICE_KINDS: readonly string[] = ['TD16', 'TD17', 'TD18', 'TD19']
const isSelfInvoiceCopy = (input: Pick<DocumentInput, 'type' | 'invoice'>): boolean => input.type === 'INVOICE_COPY' && SELF_INVOICE_KINDS.includes(input.invoice?.kind ?? '')
// ---- end B-W2b-GB02

/** An order to a supplier in another country, or for goods that go to one: whoever drives there needs every country on it. */
const orderOverBorder = (input: Pick<DocumentInput, 'type' | 'company' | 'party' | 'deliverTo'>): boolean =>
  input.type === 'PURCHASE_ORDER' && [input.party.address?.country, input.deliverTo?.country].some((country) => filled(country) && country.trim().toUpperCase() !== companyCountry(input.company))

function blocks(input: DocumentInput, words: DocumentWords, look = false): ComposedBlock[] {
  const language = input.language
  // W2b (B-W2b-19): a DDT's party is the "cessionario" only when the goods are sold to it (i18n ddtPartyHeading).
  const abroad = !inItaly(input.company)
  // B-W2b-GB02 (G150): a self-invoice's party is its supplier, the seller.
  const heading = input.type === 'DDT' ? ddtPartyHeading(words, input.transport!.reason) : isSelfInvoiceCopy(input) ? words.headings.issuer.INVOICE_COPY : look && input.type === 'INVOICE_COPY' ? (input.invoice?.kind === 'TD04' ? LOOK_WORDS[language].creditNoteTo : LOOK_WORDS[language].invoiceTo) : words.headings.party[input.type]
  // A company abroad names Italy too; a paper of the customs and an order over a border name every country.
  const home = input.type === 'COMMERCIAL_INVOICE' || orderOverBorder(input) ? null : companyCountry(input.company)
  const result: ComposedBlock[] = [{ heading, lines: partyLines(input.party, input.type, words, language, abroad, home) }]
  if ((input.type === 'PURCHASE_ORDER' || input.type === 'ORDER_CONFIRMATION' /* B-W2b-303 */ || input.type === 'PROFORMA' /* B-W2b-391 */ || input.type === 'COMMERCIAL_INVOICE' /* B-W2b-409 */) && input.deliverTo) result.push({ heading: words.headings.deliverTo, lines: namedAddress(input.deliverTo, language, home) })
  if (input.type === 'DDT') {
    const transport = input.transport!
    if (transport.destination) result.push({ heading: words.headings.destination, lines: namedAddress(transport.destination, language, home) })
    if (transport.transportBy === 'CARRIER' && transport.carrier) {
      const carrier = transport.carrier
      result.push({
        heading: words.headings.carrier,
        lines: [carrier.name.trim(), ...(carrier.address ? [addressLine(carrier.address, language, home)] : []), ...(filled(carrier.vatNumber) ? [`${words.party.vat} ${carrier.vatNumber.trim()}`] : [])],
      })
    }
  }
  // A look says on a bill where the goods went, when that is another place.
  if (look && input.type === 'INVOICE_COPY' && input.deliverTo) result.push({ heading: LOOK_WORDS[language].goodsTo, lines: namedAddress(input.deliverTo, language, home) })
  if (input.type === 'PACKING_LIST' && input.packing?.shipTo) result.push({ heading: words.headings.destination, lines: namedAddress(input.packing.shipTo, language, home) })
  return result
}

function totals(input: DocumentInput, words: DocumentWords, look = false): ComposedTotal[] {
  const totalsOf = input.totals
  if (!DOCUMENT_LAYOUTS[input.type].priced || !totalsOf) return []
  const money = (amount: MinorUnits): string => formatMoney(amount, input.currency, input.language)
  const rows: ComposedTotal[] = [{ label: words.totals.net, value: money(totalsOf.netMinor), strong: false }]
  for (const entry of totalsOf.vat) {
    if (!inItaly(input.company)) {
      // A zero says why under the totals; a rate is called by the name of its tax.
      const name = filled(entry.reason) && isTaxName(entry.reason) ? abroadReasonWords(entry.reason, input.language) : abroadWords(input.language).tax
      rows.push({ label: `${name} ${formatPercent(entry.rate, input.language)}`, value: money(entry.vatMinor), strong: false })
      continue
    }
    const exempt = filled(entry.nature) && parseDecimal(entry.rate)?.isZero() === true
    rows.push({ label: exempt ? words.totals.vatExempt(entry.nature!.trim()) : words.totals.vat(formatPercent(entry.rate, input.language)), value: money(entry.vatMinor), strong: false })
  }
  if (totalsOf.vatLater === true) rows.push({ label: inItaly(input.company) ? words.totals.vatLater.label : abroadWords(input.language).tax, value: words.totals.vatLater.value, strong: false })
  rows.push({ label: totalsOf.vatLater === true ? (inItaly(input.company) ? words.totals.vatLater.total : abroadWords(input.language).noTax) : look && input.type === 'INVOICE_COPY' ? LOOK_WORDS[input.language].total : words.totals.gross[input.type], value: money(totalsOf.grossMinor), strong: true })
  if (totalsOf.depositMinor !== null && totalsOf.depositMinor !== undefined && totalsOf.depositMinor !== 0) rows.push({ label: words.totals.deposit, value: money(-totalsOf.depositMinor), strong: false })
  const paidBefore = totalsOf.paidBefore ?? []
  for (const paid of paidBefore) {
    const said = abroadWords(input.language)
    rows.push({ label: `${paid.takenOff ? said.paid : paid.stays === 'OVER' ? said.over : paid.stays === 'NOT_HERE' ? said.notHere : said.kept} · ${formatDate(paid.day, input.language)}`, value: money(paid.takenOff ? -paid.amountMinor : paid.amountMinor), strong: false })
  }
  if (totalsOf.dueMinor !== null && totalsOf.dueMinor !== undefined) rows.push({ label: paidBefore.length > 0 ? abroadWords(input.language).toPay : words.totals.due, value: money(totalsOf.dueMinor), strong: true })
  return rows
}

/** B-W2b-391: a proforma is never a tax document; then what its purpose says (values for customs, no commercial value, a payment request). */
function proformaNotices(input: DocumentInput, words: DocumentWords): string[] {
  const proforma = input.proforma!
  const purpose = proforma.purpose === 'PREPAYMENT' ? (inItaly(input.company) && proforma.noDepositInvoice !== true ? words.proforma.prepayment : words.proforma.prepaymentAbroad) : proforma.noCommercialValue === true ? words.proforma.noCommercialValue : words.proforma.customs
  return [words.proforma.notice, purpose]
}

/** An IBAN as people read it: groups of four. */
const ibanText = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase().replace(/(.{4})(?=.)/g, '$1 ')

/**
 * "How to pay": the bank and its IBAN (a bank transfer), who holds the account, what to write on the transfer, and each
 * instalment when there are several (one falls due on the fact "Due date" already). Another way of paying: its name. Null while
 * the document asks for no money (a credit note, a deposit already paid) or names neither a way nor an account.
 */
function payBlock(input: DocumentInput, words: DocumentWords): ComposedBlock | null {
  const payment = input.payment
  if (!payment) return null
  const transfer = !payment.method || payment.method === 'MP05'
  const bank = transfer && payment.bank && (filled(payment.bank.iban) || filled(payment.bank.accountNumber)) ? payment.bank : null
  const own = inItaly(input.company) ? null : abroadWords(input.language)
  const lines: string[] = []
  if (bank) {
    lines.push([bank.bankName?.trim(), filled(bank.iban) ? ibanText(bank.iban) : `${abroadWords(input.language).account} ${bank.accountNumber!.trim()}`].filter(filled).join(' · '))
    const holder = [filled(bank.accountHolder) ? words.pay.holder(bank.accountHolder.trim()) : null, filled(bank.bic) ? `${own ? own.swift : 'BIC'}: ${bank.bic.trim()}` : null].filter((part): part is string => part !== null)
    if (holder.length > 0) lines.push(holder.join(' · '))
    lines.push(words.pay.reference(payment.reference?.trim() || input.number.trim()))
  } else if (!transfer && isPaymentMethod(payment.method)) {
    lines.push(words.pay.method(PAYMENT_METHODS[payment.method][input.language]))
  }
  if (lines.length === 0) return null
  const parts = payment.instalments ?? []
  if (parts.length > 1) for (const part of parts) if (part.dueDate) lines.push(words.pay.instalment(formatMoney(part.amountMinor, input.currency, input.language), formatDate(part.dueDate, input.language)))
  return { heading: words.pay.heading, lines }
}

/** Why no VAT applies, once per nature that has its words (the law its lines name). */
function vatReasons(input: DocumentInput, words: DocumentWords): string[] {
  if (!DOCUMENT_LAYOUTS[input.type].priced) return []
  if (!inItaly(input.company)) return [...new Set((input.totals?.vat ?? []).flatMap((entry) => (filled(entry.reason) && !isTaxName(entry.reason) ? [abroadReasonWords(entry.reason.trim(), input.language)] : [])))]
  const said = (input.totals?.vat ?? []).filter((entry) => filled(entry.nature) && filled(entry.reason)).map((entry) => words.vatReason(entry.nature!.trim(), entry.reason!.trim()))
  return [...new Set(said)]
}

/**
 * The paper's own name: an invoice by its kind (TD04 credit note, TD05 debit note), as the copy of the e-invoice when the
 * company is in Italy (with a look the notice alone says so, in its own box); the delivery note of a company in another country without the Italian "DDT"; else its type's.
 */
function titleOf(input: DocumentInput, words: DocumentWords, look = false): string {
  const italian = inItaly(input.company)
  if (input.type === 'DDT' && !italian) return words.deliveryNoteAbroad
  if (input.type !== 'INVOICE_COPY') return words.title[input.type]
  const kind = input.invoice?.kind
  // The kind of the e-invoice stands among the facts of a paper without a look; with one a deposit invoice says it in its name.
  const name = kind === 'TD04' ? words.invoiceNames.creditNote : kind === 'TD05' ? words.invoiceNames.debitNote : look && kind === 'TD02' ? words.invoiceNames.depositInvoice : words.invoiceNames.invoice
  return italian && !look ? words.invoiceNames.courtesyCopy(name) : name
}

/** The fixed notices of the type; those that name Italian law or the SdI only for a company in Italy. */
function noticesOf(input: DocumentInput, words: DocumentWords): string[] {
  const italian = inItaly(input.company)
  switch (input.type) {
    case 'INVOICE_COPY':
      return italian ? [(input.party.address?.country ?? 'IT').trim().toUpperCase() === 'IT' ? words.notices.courtesyCopy : words.notices.courtesyCopyAbroad] : []
    case 'PURCHASE_ORDER':
      return [words.notices.purchaseOrder]
    case 'PROFORMA':
      return italian ? proformaNotices(input, words) : [words.notices.proformaAbroad, ...proformaNotices(input, words).slice(1)]
    // B-W2b-409
    case 'COMMERCIAL_INVOICE':
      return italian ? [words.customs.customsValues, ...(input.customs!.nonTaxableExport ? [words.customs.nonTaxable] : [])] : [words.notices.customsValuesAbroad]
    default:
      return []
  }
}

/** What a unit in words ("pieces") and the long name of a discount need, so that no word breaks. */
const ROOM_FOR_WORDS: Readonly<Record<string, number>> = { uom: 90, discount: 95 }
/** The columns of a paper abroad with that room: it comes from the column that says what a line is. */
function withRoomForWords<T extends { readonly key: string; readonly width: number }>(columns: readonly T[]): T[] {
  const more = (entry: T): number => Math.max(0, (ROOM_FOR_WORDS[entry.key] ?? 0) - entry.width)
  const main = columns.find((entry) => entry.key === 'description' || entry.key === 'goods')
  const taken = columns.reduce((sum, entry) => sum + more(entry), 0)
  if (!main || main.width - taken < 150) return [...columns]
  return columns.map((entry) => ({ ...entry, width: entry === main ? entry.width - taken : entry.width + more(entry) }))
}

/** The document's fixed layout with every word and number in place. Throws a ValidationError listing every problem. */
export function composeDocument(input: DocumentInput): ComposedDocument {
  const problems = documentProblems(input)
  if (problems.length > 0) throw new ValidationError('The document cannot be printed as it stands.', problems, 'Il documento così non si può stampare.')
  const words = DOCUMENT_WORDS[input.language]
  // The company's look for this paper first (for this customer or for everybody); without one the paper as it always was: the
  // template in use of the company for this type and language (B-W2b-422), else the fixed layout.
  const paper = paperOf(input)
  // A self-invoice holds what a supplier asks of us: no paper to a customer, so no look (its title, its two parties) is meant for it.
  const look = isSelfInvoiceCopy(input) ? null : lookOf(input.company, paper)
  const template = look ? null : layoutTemplateOf(input.company, input.type, input.language)
  const layout = layoutFor(input.type, template)
  const layoutId = look ? `${layout.id}+l${look.revision}` : layout.id
  const values = template || look ? documentPlaceholderValues(input) : {}
  const templateWords = (value: string | null | undefined): string | null => (filled(value) ? fillPlaceholders(value, values) || null : null)
  const footerText = template && filled(template.footer) ? templateWords(template.footer) : filled(input.company.documentFooter) ? input.company.documentFooter.trim() : null
  const language = input.language
  const name = legalName(input.company, language)
  const abroad = !inItaly(input.company)
  const plain = layout.columns.filter((entry) => layout.priced || !PRICED_ONLY.includes(entry.key)).map((entry) => ({ ...entry, label: entry.key === 'vat' && abroad ? abroadWords(language).tax : words.columns[entry.key] }))
  const columns = abroad ? withRoomForWords(plain) : plain
  const dressed = look !== null
  const title = titleOf(input, words, dressed)
  const notices = noticesOf(input, words)
  const plainPay = payBlock(input, words)
  const pay = plainPay && dressed && input.type === 'INVOICE_COPY' && filled(input.paymentTerms) ? { ...plainPay, lines: [...plainPay.lines, input.paymentTerms.trim()] } : plainPay
  const reasons = vatReasons(input, words)
  return {
    type: input.type,
    language,
    layout: layoutId,
    paper,
    ...(look ? { look, values } : {}),
    title,
    // B-W2b-161: the company's logo above its name, when its branding has one (model.ts attachDocumentLogo: not data).
    // B-W2b-GB02 (G150): the company issues a self-invoice as the buyer.
    issuer: attachDocumentLogo({ heading: isSelfInvoiceCopy(input) ? words.headings.party.INVOICE_COPY : words.headings.issuer[input.type], name, lines: legalLines(input.company, language, orderOverBorder(input) ? null : undefined) }, input.company.logo),
    identity: [
      { label: words.number, value: input.number.trim() },
      { label: words.date, value: formatDate(input.date, language) },
    ],
    banner: input.sample === true ? words.notices.sample : null,
    blocks: blocks(input, words, dressed),
    facts: facts(input, words, dressed),
    table: look ? lookTable(input, paper, look, words) : { columns, rows: input.lines.map((line) => columns.map((entry) => cell(entry.key, line, input.currency, language, layout.printsOptions === true, abroad))) },
    totals: totals(input, words, dressed),
    ...(reasons.length > 0 ? { vatReasons: reasons } : {}),
    ...(pay ? { pay } : {}),
    notes: filled(input.notes) ? { label: words.notes, value: input.notes.trim() } : null,
    ...(template ? { intro: templateWords(template.header), terms: templateWords(template.terms) } : {}),
    notices,
    signatures: layout.signatures ? [words.signatures.driver, words.signatures.carrier, words.signatures.recipient] : [],
    footer: {
      legal: legalFooter(input.company, language, orderOverBorder(input) ? null : undefined),
      // B-W2b-422: the template's footer text, else the company's own.
      text: footerText,
      page: words.page,
      continued: words.continued,
    },
    meta: {
      title: `${title} ${input.number.trim()}`,
      author: name,
      subject: `${layoutId} ${language}`,
      createdAt: toUtcIso(businessDayStart(input.date, input.timeZone ?? clockOf(input.company))),
      keywords: [input.type, input.number.trim(), input.date].join(' '),
    },
  }
}

/** A page label from the footer's template: "Pagina 2 di 3". */
export const pageLabel = (template: string, page: number, pages: number): string => template.replace('{page}', String(page)).replace('{pages}', String(pages))
