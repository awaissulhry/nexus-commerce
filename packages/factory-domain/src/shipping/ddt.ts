import type { BothWords, Issue } from '../core/errors'
import { fitsDecimal } from '../core/money'
import { inItaly } from '../documents/legal'
import { hasPostalCodes } from '../parties/postal-codes'
import { businessDate, isBusinessDate, parseInstant, toUtcIso, type BusinessDate } from '../core/time'
import { legalProblems } from '../documents/legal'
import {
  DDT_FREIGHT,
  DDT_REASONS,
  type CompanyLegal,
  type DdtFreight,
  type DdtReason,
  type DocumentInput,
  type DocumentLanguage,
  type DocumentLine,
  type DocumentParty,
  type DocumentReference,
  type PostalAddress,
} from '../documents/model'
import { customerOrderRefOf } from '../sales/customer-numbers'
import { Dec, parseDecimal, sum } from '../tax/decimal'
import { TRANSPORT_BY, type ShipmentStatus, type TransportBy } from './shipments'
import { sizeSaid } from '../product/styles/to-measure'

/**
 * The DDT of a shipment (B-W1-47; LOG-054; DPR 472/1996 art. 1 c. 3 with DPR 627/1978; PLAN §2.8 "DDT"). Pure rules;
 * apps/factory-api's modules/shipping/ddt reads the facts, numbers the DDT from the company's DDT series inside the
 * issuing command and stores the frozen row (Ddt, append-only) and its PDF (FISCAL_ARCHIVE, ten years).
 *
 *   contents    number and date; the sender (the company's c.c. art. 2250 data) and the recipient (the order's buyer)
 *               with their addresses, and the place of delivery when it is another; the reason for the transport
 *               (causale); the goods: nature, quality and quantity (style, colourway, size, PPE category, batch,
 *               serials; no price); the number of packages (= the shipment's parcels), their appearance and gross
 *               weight (= the parcels' weights); who carries them and the carrier's identity; the date and time the
 *               transport starts. The PDF adds the signature boxes (driver, carrier, recipient).
 *   moments     a DDT is issued for a PACKED shipment, before the goods leave (carrier labels are bought after it,
 *               SCR-067); the goods then leave (SHIPPED), at once (`ship`) or later; the transport's start on the DDT
 *               is when they leave (planned: from the issue on, at most DDT_START_MAX_DAYS later). A SHIPPED shipment
 *               whose DDT was cancelled takes a replacement, which keeps the start of the transport that happened.
 *   one live    a shipment has at most one DDT that no cancellation names (the API, under the shipment's lock).
 *   cancelling  with its reason, while the goods are packed or travelling and no issued invoice bills them (a DRAFT
 *               invoice that names it is only a warning: the money guards never issue it while it names a cancelled
 *               DDT); the cancelled DDT keeps its number (no gap) and a new DDT takes a new one.
 */

/** A start typed a little before the issue (the clock on the wall, a slow click) still counts as "now". */
export const DDT_START_GRACE_MINUTES = 10
/** A planned start at most this many days after the DDT is issued (a DDT is printed for goods about to leave). */
export const DDT_START_MAX_DAYS = 7

/**
 * The reasons a shipment to the order's party can travel for. TRANSFER is a transfer between the company's own sites
 * (the transfers module, W2b), WORK_ON_ACCOUNT goods sent out to be worked on (subcontracting), RETURN goods sent back
 * to a supplier: none is a delivery of a sales order.
 */
export const SHIPMENT_DDT_REASONS: readonly DdtReason[] = Object.freeze(['SALE', 'RETURN_FROM_WORK', 'ON_APPROVAL', 'REPAIR', 'SAMPLE', 'OTHER'])

const NOT_FOR_A_SHIPMENT: Readonly<Partial<Record<DdtReason, string>>> = {
  TRANSFER: "A transfer between sites travels with the transfer's own DDT, not a shipment to a customer.",
  WORK_ON_ACCOUNT: "Goods sent out to be worked on travel with the subcontracting delivery's DDT, not a shipment to a customer.",
  RETURN: "Goods sent back to a supplier travel with the return's DDT, not a shipment to a customer.",
}

// ── owb- (order workflow, S3 ss1 step 1.3; settle L5, PL-review § 5, law F-42): a shipment through OUR warehouse first ────────────
/**
 * A shipment that goes to one of our warehouses first (factory-db ShipmentWarehouseLeg) travels there with a TRANSFER DDT: the goods
 * stay ours, so its recipient is the company itself at the warehouse (a transfer has no buyer). TRANSFER is a shipment's reason
 * ONLY then, and only until the goods arrived. Once they arrived, "Send on to the customer" takes a SALE DDT to the customer's
 * delivery address: a second live DDT of the shipment, allowed only while the live one is the TRANSFER (issueStateProblems). The
 * sale DDT's transport starts when it is issued (it is a new transport), a replacement of it when the goods were sent on.
 */
export interface DdtLegFacts {
  /** The goods arrived at our warehouse (ShipmentWarehouseLeg.arrivedAt set). */
  readonly arrived: boolean
  /** When they were sent on to the customer (ShipmentWarehouseLeg.forwardedAt); null: not yet. */
  readonly forwardedAt: Date | null
  /** Where Send on takes them: the customer's delivery address (the first order's ship-to snapshot, SalesOrder.shipTo's shape). */
  readonly customerShipTo: unknown
}

const LEG_DDT_WORDS = Object.freeze({
  transferFirst: 'Goods going to our own warehouse travel with a transfer DDT (TRANSFER): the sale DDT follows when they are sent on to the customer.',
  transferAfterArrival: 'The goods are at our warehouse: they are sent on to the customer with a sale DDT (SALE).',
})

/** The DDT's reason: the one asked, else TRANSFER while the goods go to our warehouse (not arrived yet), else SALE. */
export const ddtReasonOf = (facts: Pick<DdtFacts, 'warehouseLeg'>, request: Pick<DdtRequest, 'reason'>): DdtReason =>
  request.reason ?? (facts.warehouseLeg && !facts.warehouseLeg.arrived ? 'TRANSFER' : 'SALE')

/** The second live DDT a shipment may take: the sale DDT of Send on, while the live one is the transfer and the goods arrived. */
export interface SendOnState {
  readonly legArrived: boolean
  /** The reason of the shipment's newest live DDT (null: none live). */
  readonly liveDdtReason: DdtReason | null
  /** The reason of the DDT asked (ddtReasonOf). */
  readonly reason: DdtReason
}
// ── end owb- ──

// ---- the shapes the Ddt row keeps (as printed) --------------------------------------------------------------------

/** A party as printed: the sender (the company) or the recipient (the order's buyer). */
export interface DdtPartySnapshot {
  readonly name: string
  readonly address: PostalAddress | null
  readonly vatNumber?: string | null
  readonly fiscalCode?: string | null
}

/** The carrier's identity (DPR 472/1996: "generalità" of whoever carries the goods). */
export interface DdtCarrier {
  readonly name: string
  readonly address?: PostalAddress | null
  readonly vatNumber?: string | null
}

/** The place of delivery when it is not the recipient's address. */
export type DdtDestination = PostalAddress & { readonly name?: string | null }

/** One line of goods as printed (no price). */
export interface DdtLine {
  readonly seq: number
  readonly code: string | null
  readonly description: string
  readonly quantity: string
  readonly uom: string
  readonly workOrderSizeId: string
  readonly salesOrderLineId: string
  readonly size: string
  readonly batchNumber: string | null
  readonly serials: readonly string[]
}

/** What a DDT says, before its number: the printed columns of the Ddt row. */
export interface DdtDraft {
  readonly documentDate: BusinessDate
  readonly reason: DdtReason
  readonly reasonText: string | null
  readonly transportBy: TransportBy
  readonly carrier: DdtCarrier | null
  /** ISO 8601 UTC. */
  readonly startAt: string
  readonly appearance: string
  readonly packages: number
  /** Kilograms, Decimal(18,4) as a string. */
  readonly grossWeightKg: string
  readonly netWeightKg: string | null
  readonly freight: DdtFreight | null
  readonly sender: DdtPartySnapshot
  readonly recipient: DdtPartySnapshot
  readonly destination: DdtDestination | null
  readonly lines: readonly DdtLine[]
  readonly documentRefs: readonly DocumentReference[]
  readonly remarks: string | null
}

// ---- the facts and the request ------------------------------------------------------------------------------------

/** The PPE marking of a style (Reg. (EU) 2016/425): printed with the goods' nature and quality. */
export interface PpeMarking {
  readonly category: 'NOT_PPE' | 'CATEGORY_I' | 'CATEGORY_II' | 'CATEGORY_III'
  readonly standard: string | null
  readonly class: string | null
}

/** Garments of one work order cell on the shipment (its lines over every parcel), names already in the DDT's language. */
export interface DdtGoods {
  readonly workOrderSizeId: string
  readonly salesOrderLineId: string
  readonly styleCode: string
  readonly styleName: string
  readonly colourway: string
  readonly size: string
  readonly quantity: number
  readonly batchNumber: string | null
  readonly serials: readonly string[]
  /** Null: nobody of ours said yet if it protects its rider: the paper says nothing about it. */
  readonly ppe: PpeMarking | null
  /** B-OP-042 (order page N6): the place of its order among the shipment's orders (0: the first); default 0. */
  readonly orderSeq?: number | undefined
}

/** B-OP-042 (order page N6, lines-derived): an order a DDT carries goods of (the first order first). */
export interface DdtOrder {
  /** The office's number: for the office's own words (a problem), never printed. */
  readonly number: string
  readonly orderDate: BusinessDate
  readonly customerRef: string | null
  /** The customer's own running number: how the DDT names an order without a PO ("#12"). */
  readonly customerSeq: number | null
  /** Its buyer as accepted: one DDT names one recipient, so every order bills the same VAT number. */
  readonly billTo?: unknown
}

/** What the API reads for a DDT, under the shipment's lock. */
export interface DdtFacts {
  readonly shipment: {
    readonly status: ShipmentStatus
    readonly transportBy: TransportBy
    readonly carrierName: string | null
    /** The ship-to snapshot (SalesOrder.shipTo's shape). */
    readonly shipTo: unknown
    readonly shippedAt: Date | null
  }
  /** The live DDT's number, if the shipment has one. */
  readonly liveDdtNumber: string | null
  /** The company's legal data, from its Company row. */
  readonly company: CompanyLegal
  /** The order's buyer as accepted (SalesOrder.billTo: { legalName, vatNumber?, fiscalCode?, address }). */
  readonly billTo: unknown
  readonly order: DdtOrder
  /**
   * B-OP-042 (order page N6): every order the shipment carries (its lines' orders), the first (= `order`) first; not given:
   * the first alone. The recipient stays the first order's buyer.
   */
  readonly orders?: readonly DdtOrder[] | undefined
  /** What the goods look like from outside when nobody says it: the site's usual words, else plain ones (usualAppearance). */
  readonly defaultAppearance: string | null
  readonly parcels: readonly { readonly seq: number; readonly grossWeightKg: string | null }[]
  readonly goods: readonly DdtGoods[]
  readonly language: DocumentLanguage
  /** The zone of the place the goods leave: the paper says its day and its hour. */
  readonly timeZone?: string | undefined
  /**
   * B-W2b-386 (LQ1:02): the customer's requirements on the shipping checklist, as remarks (shipping/queue/ddt-remarks): the
   * DDT's remarks when the office does not type its own (null: none applies).
   */
  readonly requirementRemarks?: string | null
  /** owb- (S3 ss1): the shipment goes through our warehouse first (its leg); null or absent: straight to the customer. */
  readonly warehouseLeg?: DdtLegFacts | null
  /** owb- (S3 ss1): the reason of the shipment's newest live DDT (null or absent: none live). */
  readonly liveDdtReason?: DdtReason | null
}

/** What the goods look like from outside when a site has no usual words of its own: the paper is never stopped for them. */
export const usualAppearance = (settings: { readonly defaultGoodsAppearance: string | null } | null | undefined, language: DocumentLanguage): string => settings?.defaultGoodsAppearance?.trim() || (language === 'it' ? 'scatole di cartone' : 'cardboard boxes')

/** What the office says when it issues (or previews) a DDT; everything else comes from the shipment. */
export interface DdtRequest {
  /** Default SALE. */
  readonly reason?: DdtReason | undefined
  readonly reasonText?: string | null | undefined
  /** Default (a carrier carries it): the shipment's carrier name. Who carries the goods is the shipment's transportBy. */
  readonly carrier?: DdtCarrier | null | undefined
  /** When the transport starts (ISO 8601 with a zone). Default: now; for a replacement, when the goods left. */
  readonly startAt?: string | null | undefined
  /** Default: the site's default appearance. */
  readonly appearance?: string | null | undefined
  readonly netWeightKg?: string | null | undefined
  readonly freight?: DdtFreight | null | undefined
  readonly remarks?: string | null | undefined
  /** The goods leave now: the shipment moves to SHIPPED in the same command. */
  readonly ship?: boolean | undefined
}

// ---- state: may a DDT be issued now? --------------------------------------------------------------------------------

/**
 * Why no DDT can be issued for the shipment now (empty: it can). A PACKED shipment takes its DDT before the goods leave;
 * a SHIPPED one only a replacement for a cancelled DDT (and never "ships" again); one live DDT per shipment.
 */
// ── B-OS-017 (order shipments tab; O7 B, L13, Owner D6): "This shipment travels without a DDT" (and back) ──
/**
 * A Nexus shipment that has not left may travel without a DDT, set by hand with a reason (an immediate invoice travels instead,
 * DPR 633/1972 art. 21 c.4, or the company issues no DDT): only while DRAFT or PACKED, never while a DDT of it is live (cancel the
 * DDT first), never on one made elsewhere (its own choice). While it travels without one, no DDT is issued for it (DDT_NOT_NEEDED:
 * else the goods could be billed from the DDT and from the list of shipments without a DDT). Reads no country.
 */
export const DDT_REQUIRED_REFUSALS = ['ELSEWHERE', 'LEFT', 'CANCELLED', 'DDT_LIVE', 'SAME'] as const
export type DdtRequiredRefusalCode = (typeof DDT_REQUIRED_REFUSALS)[number]

export const DDT_REQUIRED_REASON = Object.freeze({ min: 3, max: 500 })

export function ddtRequiredRefusal(facts: { readonly status: ShipmentStatus; readonly origin: string; readonly ddtRequired: boolean; readonly liveDdtNumber: string | null }, required: boolean): { readonly code: DdtRequiredRefusalCode; readonly message: string } | null {
  if (facts.origin !== 'NEXUS') return { code: 'ELSEWHERE', message: 'A shipment made elsewhere says whether its DDT travelled when it is recorded.' }
  if (facts.status === 'CANCELLED') return { code: 'CANCELLED', message: 'The shipment is cancelled.' }
  if (facts.status !== 'DRAFT' && facts.status !== 'PACKED') return { code: 'LEFT', message: 'The goods left: whether a DDT travelled with them no longer changes.' }
  if (facts.ddtRequired === required) return { code: 'SAME', message: required ? 'A DDT travels with this shipment already.' : 'This shipment travels without a DDT already.' }
  if (!required && facts.liveDdtNumber !== null) return { code: 'DDT_LIVE', message: `DDT ${facts.liveDdtNumber} is live for this shipment: cancel the DDT first.` }
  return null
}

/** Issuing a DDT for a shipment set to travel without one (null: it may be issued; byte-identical while a DDT is required). */
export const ddtNotNeededWords = (ddtRequired: boolean): string | null =>
  ddtRequired ? null : 'This shipment travels without a DDT: put the DDT back on it first (Put back the DDT), then issue it.'
// ── end B-OS-017 ──

// owb- (S3 ss1 step 1.3): `sendOn` — a shipment through our warehouse takes the sale DDT of Send on as a SECOND live DDT, only while
// it left (SHIPPED), the goods arrived, the live one (the newest) is the TRANSFER and the one asked is a SALE. Without it, as before.
export function issueStateProblems(status: ShipmentStatus, liveDdtNumber: string | null, ship: boolean, sendOn: SendOnState | null = null): string[] {
  if (status === 'DRAFT') return ['The shipment is a DRAFT: pack it first (a DDT is issued for packed goods).']
  if (status !== 'PACKED' && status !== 'SHIPPED') return [`The shipment is ${status}: no DDT is issued for it.`]
  const problems: string[] = []
  const saleAfterTransfer = status === 'SHIPPED' && sendOn !== null && sendOn.legArrived && sendOn.liveDdtReason === 'TRANSFER' && sendOn.reason === 'SALE'
  if (liveDdtNumber !== null && !saleAfterTransfer) problems.push(`DDT ${liveDdtNumber} is live for this shipment: cancel it first (a shipment has one live DDT).`)
  if (status === 'SHIPPED' && ship) problems.push('The goods left already: a replacement DDT does not ship them again.')
  return problems
}

/** An invoice whose lines name a DDT (InvoiceLine.ddtId): its number once issued, and its status. */
export interface InvoiceOfDdt {
  readonly id: string
  readonly number: string | null
  readonly status: string
}

/**
 * The invoices that name a DDT, split: `issued` (ISSUED or later: their numbers; a DDT they bill is never cancelled) and
 * `drafts` (DRAFT: their ids; cancelling is allowed with a warning, since a draft naming a cancelled DDT is never
 * issued: the …_money_guards).
 */
export function invoicesOfDdt(invoices: readonly InvoiceOfDdt[]): { readonly issued: string[]; readonly drafts: string[] } {
  const sorted = [...invoices].sort((a, b) => (a.number ?? a.id).localeCompare(b.number ?? b.id))
  return {
    issued: sorted.filter((invoice) => invoice.status !== 'DRAFT').map((invoice) => invoice.number ?? invoice.id),
    drafts: sorted.filter((invoice) => invoice.status === 'DRAFT').map((invoice) => invoice.id),
  }
}

/** The warning a cancellation answers with when DRAFT invoices name the DDT (null: none does). */
export const draftInvoicesWarning = (drafts: readonly string[]): string | null =>
  drafts.length === 0 ? null : `${drafts.length} draft invoice(s) name this DDT: they cannot be issued until their lines name the DDT that replaces it.`

/**
 * Why a DDT cannot be cancelled (empty: it can): once; while the goods are packed or travelling (a replacement can
 * still be issued: the database takes a DDT only for a PACKED or SHIPPED shipment); never once an issued invoice (ISSUED
 * or later; B-W1-51's deferred invoice, TD24, refers to its DDTs) bills its goods: `invoiceNumbers`.
 */
export function cancelDdtProblems(facts: { readonly cancelled: boolean; readonly shipmentStatus: ShipmentStatus; readonly invoiceNumbers: readonly string[] }): string[] {
  if (facts.cancelled) return ['This DDT is cancelled already.']
  const problems: string[] = []
  if (facts.shipmentStatus !== 'PACKED' && facts.shipmentStatus !== 'SHIPPED') {
    problems.push(`The shipment is ${facts.shipmentStatus}: its transport is over, so its DDT stays as issued.`)
  }
  if (facts.invoiceNumbers.length > 0) {
    problems.push(`Invoice ${facts.invoiceNumbers.join(', ')} bills the goods of this DDT: an invoiced DDT stays as issued (a credit note corrects the invoice).`)
  }
  return problems
}

// ---- the draft ------------------------------------------------------------------------------------------------------

const filled = (value: string | null | undefined): value is string => typeof value === 'string' && value.trim() !== ''
const trimmed = (value: string | null | undefined): string | null => (filled(value) ? value.trim() : null)

const string = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/** A postal address from a JSON snapshot, or null when a required part is missing (the postal code only where the country has one). */
export function postalAddressOf(value: unknown): PostalAddress | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const line1 = string(record.line1)
  const postalCode = string(record.postalCode)
  const city = string(record.city)
  const country = string(record.country)
  if (!line1 || !city || !country || (!postalCode && hasPostalCodes(country))) return null
  return { line1, line2: string(record.line2), postalCode: postalCode ?? '', city, province: string(record.province), country }
}

const inWords = (path: string, words: BothWords): Issue => ({ path, message: words.en, words })

/** The customer has no address yet: where the document gets it from, once it is there. */
const buyerWithoutAddress = (law: string): BothWords => ({
  en: `The customer has no complete address (street, postal code, city, country): the transport document prints it${law}. Add it to the customer.`,
  it: `Il cliente non ha un indirizzo completo (via, CAP, città, paese): il documento di trasporto lo stampa${law}. Aggiungilo al cliente.`,
})
const DELIVERY_NOT_COMPLETE: BothWords = {
  en: 'The delivery address is not complete (street, postal code, city, country).',
  it: "L'indirizzo di consegna non è completo (via, CAP, città, paese).",
}

const sameAddress = (a: PostalAddress, b: PostalAddress): boolean => {
  const key = (address: PostalAddress) => [address.line1, address.line2 ?? '', address.postalCode, address.city, address.country].map((part) => part.trim().toLowerCase().replace(/\s+/g, ' ')).join('|')
  return key(a) === key(b)
}

/** Whether a printed note names the place these goods go to now: its place of delivery, else its recipient's address. An address that is not complete is judged elsewhere. */
export function noteGoesTo(note: { readonly recipient: unknown; readonly destination: unknown }, shipTo: unknown): boolean {
  const to = postalAddressOf(shipTo)
  const printed = postalAddressOf(note.destination) ?? postalAddressOf((note.recipient as Record<string, unknown> | null)?.address)
  if (to === null || printed === null) return true
  // Two shops at one street number: the names say which. A note that names no place of its own is compared by the address alone.
  const [said, asked] = [string((note.destination as Record<string, unknown> | null)?.name), string((shipTo as Record<string, unknown> | null)?.name)].map((name) => (name ?? '').trim().toLowerCase().replace(/\s+/g, ' '))
  return sameAddress(to, printed) && (!said || !asked || said === asked)
}

const WORDS: Readonly<Record<DocumentLanguage, { readonly size: string; readonly batch: string; readonly serials: string; readonly ppe: (category: string) => string; readonly class: string; /* B-OP-042 */ readonly order: string }>> = {
  it: { size: 'taglia', batch: 'lotto', serials: 'matricole', ppe: (category) => `DPI cat. ${category}`, class: 'classe', order: 'vs. ordine' },
  en: { size: 'size', batch: 'batch', serials: 'serials', ppe: (category) => `PPE cat. ${category}`, class: 'class', order: 'your order' },
}

const PPE_ROMAN: Readonly<Record<PpeMarking['category'], string | null>> = { NOT_PPE: null, CATEGORY_I: 'I', CATEGORY_II: 'II', CATEGORY_III: 'III' }

/** The nature and quality of one cell's garments, in the DDT's language: style, colourway, size, PPE, batch, serials. */
export function goodsDescription(goods: DdtGoods, language: DocumentLanguage): string {
  const words = WORDS[language]
  const marking = goods.ppe
  const roman = marking ? PPE_ROMAN[marking.category] : null
  const ppe = marking && roman ? [words.ppe(roman), ...(filled(marking.standard) ? [marking.standard.trim()] : []), ...(filled(marking.class) ? [`${words.class} ${marking.class.trim()}`] : [])].join(', ') : null
  return [
    `${goods.styleName.trim()}, ${goods.colourway.trim()}, ${sizeSaid(words.size, goods.size, language)}${ppe ? ` (${ppe})` : ''}`,
    ...(filled(goods.batchNumber) ? [`${words.batch} ${goods.batchNumber.trim()}`] : []),
    ...(goods.serials.length > 0 ? [`${words.serials} ${[...goods.serials].sort().join(', ')}`] : []),
  ].join(' - ')
}

/**
 * The goods' lines: one per work order cell, by style, colourway and size. B-OP-042 (N6): grouped by order first (the
 * first order's goods first); with several orders each line names its order as the customer does, in the DDT's language.
 */
export function ddtLines(goods: readonly DdtGoods[], language: DocumentLanguage, /* B-OP-042 */ orders: readonly DdtOrder[] = []): DdtLine[] {
  const several = orders.length > 1
  const orderWords = (entry: DdtGoods): string => {
    const order = orders[entry.orderSeq ?? 0]
    const ref = several && order ? customerOrderRefOf(order) : null
    return ref ? ` - ${WORDS[language].order} ${ref}` : ''
  }
  return [...goods]
    .sort((a, b) => (a.orderSeq ?? 0) - (b.orderSeq ?? 0) || a.styleCode.localeCompare(b.styleCode) || a.colourway.localeCompare(b.colourway) || a.size.localeCompare(b.size, undefined, { numeric: true }) || a.workOrderSizeId.localeCompare(b.workOrderSizeId))
    .map((entry, index) => ({
      seq: index + 1,
      code: trimmed(entry.styleCode),
      description: `${goodsDescription(entry, language)}${orderWords(entry)}`,
      quantity: String(entry.quantity),
      uom: 'PCS',
      workOrderSizeId: entry.workOrderSizeId,
      salesOrderLineId: entry.salesOrderLineId,
      size: entry.size,
      batchNumber: trimmed(entry.batchNumber),
      serials: [...entry.serials].sort(),
    }))
}

/** The Italian law a refusal rests on, said only of an Italian company: another country's delivery note rests on its own. */
const byLaw = (facts: Pick<DdtFacts, 'company'>, words: string): string => (inItaly(facts.company) ? words : '')

/** The start of the transport: the default and the rule of each moment (see the file's comment). */
function startOf(facts: DdtFacts, request: DdtRequest, now: Date, problems: Issue[]): Date {
  const at = 'body/startAt'
  const given = request.startAt === undefined || request.startAt === null ? null : parseInstant(request.startAt)
  if (request.startAt !== undefined && request.startAt !== null && given === null) {
    problems.push({ path: at, message: 'Give the date and time the transport starts, ISO 8601 with a zone.' })
    return now
  }
  const grace = DDT_START_GRACE_MINUTES * 60_000
  // owb- (S3 ss1): the sale DDT of Send on is a new transport (from our warehouse to the customer): it starts when it is issued,
  // as a packed shipment's DDT does; a replacement of it once the goods were sent on keeps the time they were sent on.
  const leg = facts.warehouseLeg ?? null
  const sendOn = leg !== null && leg.arrived && ddtReasonOf(facts, request) !== 'TRANSFER'
  if (facts.shipment.status === 'SHIPPED' && !(sendOn && leg.forwardedAt === null)) {
    // A replacement: the transport started when the goods left (owb-: or, for the sale DDT of Send on, when they were sent on).
    const start = given ?? (sendOn ? leg.forwardedAt : null) ?? facts.shipment.shippedAt ?? now
    if (start.getTime() > now.getTime() + grace) problems.push({ path: at, message: 'The goods left already: the transport started before now.' })
    return start
  }
  const start = given ?? now
  if (request.ship === true) {
    if (Math.abs(start.getTime() - now.getTime()) > grace) problems.push({ path: at, message: `The goods leave now: leave the start out, or give a time within ${DDT_START_GRACE_MINUTES} minutes of now.` })
    return start
  }
  if (start.getTime() < now.getTime() - grace) problems.push({ path: at, message: `The transport starts once the DDT is issued${byLaw(facts, ' (DPR 472/1996: the DDT travels with the goods)')}, not before.` })
  if (start.getTime() > now.getTime() + DDT_START_MAX_DAYS * 86_400_000) problems.push({ path: at, message: `Give a start at most ${DDT_START_MAX_DAYS} days ahead: a DDT is issued for goods about to leave.` })
  return start
}

function carrierProblems(facts: DdtFacts, carrier: DdtCarrier, problems: Issue[]): void {
  if (!filled(carrier.name)) problems.push({ path: 'body/carrier/name', message: `Name the carrier${byLaw(facts, ' (DPR 472/1996: the identity of whoever carries the goods)')}.` })
  if (carrier.address !== null && carrier.address !== undefined && postalAddressOf(carrier.address) === null) {
    problems.push({ path: 'body/carrier/address', message: "The carrier's address needs its street, postal code, city and country." })
  }
}

const positiveKg = (value: string): boolean => fitsDecimal(value, 18, 4) && (parseDecimal(value)?.greaterThan(0) ?? false)

/**
 * The DDT the shipment would get now, and every problem (paths `body/…` for what the office says, `company/…` for the
 * company's legal data, `shipment/…` for what the shipment lacks). Pure: the API reads the facts under the shipment's
 * lock and calls it again inside the issuing command, so what is numbered is what was checked.
 */
export function draftDdt(facts: DdtFacts, request: DdtRequest, now: Date): { readonly draft: DdtDraft; readonly problems: readonly Issue[] } {
  const problems: Issue[] = []
  // owb- (S3 ss1): TRANSFER by default while the goods go to our warehouse (ddtReasonOf); before, SALE always.
  const reason = ddtReasonOf(facts, request)
  const leg = facts.warehouseLeg ?? null
  if (!(DDT_REASONS as readonly string[]).includes(reason)) problems.push({ path: 'body/reason', message: 'Give the reason for the transport (causale).' })
  // ── owb- (S3 ss1 step 1.3): TRANSFER only for a shipment to our warehouse, until it arrived; until then no other reason ──
  else if (reason === 'TRANSFER' && leg !== null) {
    if (leg.arrived) problems.push({ path: 'body/reason', message: LEG_DDT_WORDS.transferAfterArrival })
  } else if (leg !== null && !leg.arrived && SHIPMENT_DDT_REASONS.includes(reason)) problems.push({ path: 'body/reason', message: LEG_DDT_WORDS.transferFirst })
  // ── end owb- ──
  else if (!SHIPMENT_DDT_REASONS.includes(reason)) problems.push({ path: 'body/reason', message: NOT_FOR_A_SHIPMENT[reason] ?? 'Not a reason a shipment to a customer travels for.' })
  const reasonText = trimmed(request.reasonText)
  if (reason === 'OTHER' && reasonText === null) problems.push({ path: 'body/reasonText', message: 'Say the reason for the transport in words.' })

  // Who carries the goods is the shipment's (its delivery details): the DDT declares it, never another.
  const transportBy = facts.shipment.transportBy
  if (!(TRANSPORT_BY as readonly string[]).includes(transportBy)) problems.push({ path: 'shipment/transportBy', message: 'Say who carries the goods on the shipment: SENDER, RECIPIENT or CARRIER.' })
  let carrier: DdtCarrier | null = null
  if (transportBy === 'CARRIER') {
    const given = request.carrier ?? (filled(facts.shipment.carrierName) ? { name: facts.shipment.carrierName } : null)
    if (given === null) problems.push({ path: 'body/carrier', message: `Name the carrier${byLaw(facts, ' (DPR 472/1996: the identity of whoever carries the goods)')}.` })
    else {
      carrierProblems(facts, given, problems)
      carrier = { name: given.name.trim(), address: given.address ? postalAddressOf(given.address) : null, vatNumber: trimmed(given.vatNumber) }
    }
  } else if (request.carrier !== undefined && request.carrier !== null) {
    problems.push({ path: 'body/carrier', message: 'A carrier is named only when a carrier carries the goods (the shipment says who: transportBy).' })
  }

  const startAt = startOf(facts, request, now, problems)
  const appearance = trimmed(request.appearance) ?? trimmed(facts.defaultAppearance)
  if (appearance === null) problems.push({ path: 'body/appearance', message: inItaly(facts.company) ? "Describe the goods' external appearance, e.g. 'scatole di cartone' (aspetto esteriore dei beni, DPR 472/1996)." : "Say what the goods look like from outside, e.g. 'cardboard boxes'." })

  const parcels = [...facts.parcels].sort((a, b) => a.seq - b.seq)
  if (parcels.length === 0) problems.push({ path: 'shipment/parcels', message: 'The shipment has no parcels: the DDT states the number of packages.' })
  const unweighed = parcels.filter((parcel) => parcel.grossWeightKg === null || !positiveKg(parcel.grossWeightKg)).map((parcel) => parcel.seq)
  if (unweighed.length > 0) problems.push({ path: 'shipment/parcels', message: `Weigh parcel ${unweighed.join(', ')}: the DDT states the gross weight.` })
  const gross = unweighed.length === 0 && parcels.length > 0 ? sum(parcels.map((parcel) => new Dec(parcel.grossWeightKg!))) : null
  const netWeightKg = trimmed(request.netWeightKg)
  if (netWeightKg !== null) {
    if (!positiveKg(netWeightKg)) problems.push({ path: 'body/netWeightKg', message: 'Expected a net weight in kilograms above 0, with at most 4 decimals.' })
    else if (gross !== null && new Dec(netWeightKg).greaterThan(gross)) problems.push({ path: 'body/netWeightKg', message: `The net weight is at most the gross weight (${gross.toFixed(4)} kg).` })
  }
  const freight = request.freight ?? null
  if (freight !== null && !(DDT_FREIGHT as readonly string[]).includes(freight)) problems.push({ path: 'body/freight', message: 'Expected FREE or FORWARD.' })

  problems.push(...legalProblems(facts.company))
  const sender: DdtPartySnapshot = { name: facts.company.legalName, address: facts.company.address, vatNumber: facts.company.vatNumber, fiscalCode: facts.company.fiscalCode }
  const buyer = (facts.billTo ?? {}) as Record<string, unknown>
  // owb- (S3 ss1): the transfer to our warehouse names the company itself, at the warehouse (the shipment's ship-to), as its
  // recipient; the sale DDT of Send on goes to the customer's delivery address (the leg's), not to the warehouse.
  const transfer = reason === 'TRANSFER' && leg !== null
  const deliverTo = leg !== null && leg.arrived && !transfer ? leg.customerShipTo : facts.shipment.shipTo
  const recipient: DdtPartySnapshot = transfer
    ? { name: facts.company.legalName, address: postalAddressOf(facts.shipment.shipTo) ?? facts.company.address, vatNumber: facts.company.vatNumber, fiscalCode: facts.company.fiscalCode }
    : { name: string(buyer.legalName) ?? '', address: postalAddressOf(buyer.address), vatNumber: string(buyer.vatNumber), fiscalCode: string(buyer.fiscalCode) }
  if (recipient.name === '') problems.push({ path: 'shipment/recipient', message: `The order's buyer has no name: the DDT names the recipient${byLaw(facts, ' (DPR 472/1996)')}.` })
  if (recipient.address === null) problems.push(inWords('shipment/recipient/address', buyerWithoutAddress(byLaw(facts, ' (DPR 472/1996)'))))
  const shipTo = postalAddressOf(deliverTo)
  if (shipTo === null) problems.push(inWords('shipment/shipTo', DELIVERY_NOT_COMPLETE))
  const destinationName = string((deliverTo as Record<string, unknown> | null)?.name)
  const destination: DdtDestination | null = shipTo && !(recipient.address && sameAddress(shipTo, recipient.address)) ? { ...(destinationName ? { name: destinationName } : {}), ...shipTo } : null

  // B-OP-042 (order page N6, lines-derived): every order the shipment carries, the first first; one recipient (the first
  // order's buyer), so every other order bills the same VAT number.
  const orders: readonly DdtOrder[] = facts.orders && facts.orders.length > 0 ? facts.orders : [facts.order]
  const vatOf = (billTo: unknown): string => (string((billTo as Record<string, unknown> | null)?.vatNumber) ?? '').replace(/[\s.-]/g, '').toUpperCase()
  for (const other of orders.slice(1)) {
    if (other.billTo !== undefined && vatOf(other.billTo) !== vatOf(facts.billTo)) problems.push({ path: 'shipment/recipient', message: `${other.number} bills another VAT number than ${orders[0]!.number}: one DDT names one recipient.` })
  }
  const lines = ddtLines(facts.goods, facts.language, orders)
  if (lines.length === 0) problems.push({ path: 'shipment/lines', message: 'The shipment has no goods: a DDT lists at least one line.' })
  // One CUSTOMER_ORDER reference per order (no schema change: documentRefs is a list), as the customer names it; never the office's number.
  const documentRefs: DocumentReference[] = orders.flatMap((order): DocumentReference[] => {
    const ref = customerOrderRefOf(order)
    return ref ? [{ kind: 'CUSTOMER_ORDER', number: ref, ...(isBusinessDate(order.orderDate) ? { date: order.orderDate } : {}) }] : []
  })

  return {
    draft: {
      documentDate: businessDate(now, facts.timeZone),
      reason,
      reasonText,
      transportBy,
      carrier,
      startAt: toUtcIso(startAt),
      appearance: appearance ?? '',
      packages: parcels.length,
      grossWeightKg: gross === null ? '0.0000' : gross.toFixed(4),
      netWeightKg: netWeightKg !== null && positiveKg(netWeightKg) ? new Dec(netWeightKg).toFixed(4) : netWeightKg,
      freight,
      sender,
      recipient,
      destination,
      lines,
      documentRefs,
      // B-W2b-386 (LQ1:02): not given → the customer's requirements; given (null or blank: none) → as typed.
      remarks: request.remarks === undefined ? (facts.requirementRemarks ?? null) : trimmed(request.remarks),
    },
    problems,
  }
}

// ---- the document ---------------------------------------------------------------------------------------------------

/** A frozen DDT as the Ddt row keeps it (its number, date and what was printed). */
export interface IssuedDdt extends Omit<DdtDraft, 'documentDate'> {
  readonly number: string
  readonly documentDate: BusinessDate
}

/**
 * The DDT as a document (factory-domain documents, type DDT) for the PDF: everything from the frozen row, so a copy
 * printed again says what was issued. The company's letterhead comes from its Company row (the API). `at`: the zone of the place it leaves,
 * and when the transport starts, or null while nobody knows (default: as the row says).
 */
export function ddtDocument(ddt: IssuedDdt, language: DocumentLanguage, currency: string, at: { readonly timeZone?: string | undefined; readonly startAt?: string | null } = {}): Omit<DocumentInput, 'company' | 'sample'> {
  const recipient: DocumentParty = { name: ddt.recipient.name, address: ddt.recipient.address, vatNumber: ddt.recipient.vatNumber ?? null, fiscalCode: ddt.recipient.fiscalCode ?? null }
  const lines: DocumentLine[] = ddt.lines.map((line) => ({ code: line.code, description: line.description, quantity: line.quantity, uom: line.uom }))
  return {
    type: 'DDT',
    language,
    number: ddt.number,
    date: ddt.documentDate,
    currency,
    party: recipient,
    references: ddt.documentRefs,
    lines,
    ...(at.timeZone ? { timeZone: at.timeZone } : {}),
    transport: {
      reason: ddt.reason,
      reasonText: ddt.reasonText,
      transportBy: ddt.transportBy,
      carrier: ddt.carrier,
      startAt: at.startAt === undefined ? ddt.startAt : at.startAt,
      appearance: ddt.appearance,
      packages: ddt.packages,
      grossWeightKg: ddt.grossWeightKg,
      netWeightKg: ddt.netWeightKg,
      freight: ddt.freight,
      destination: ddt.destination,
    },
    notes: ddt.remarks,
  }
}
