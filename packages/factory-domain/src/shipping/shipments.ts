import { said, saidAlways, inWords, type Issue } from '../core/errors'
import { fitsDecimal } from '../core/money'
// owr-ov-d (BLOCKS D22, D45): the release cap of a batch style as a warning of the override kit.
import type { CheckResult } from '../core/overrides'
import { defineMachine } from '../state/machine'
import { parseDecimal } from '../tax/decimal'

/**
 * Shipments (B-W1-46; features LOG-001, LOG-002, LOG-039, GAP-002, PLT-097; A1 §2.5 "Shipment"; Reg. (EU) 2016/425
 * art. 8: only released garments leave). Pure rules; apps/factory-api's modules/shipping loads the facts and writes
 * through command(), and the …_quality_shipping_guards triggers hold the same rules for every login.
 *
 *   status     DRAFT → PACKED → SHIPPED → DELIVERED | RETURNED; PACKED → DRAFT (unpacked); CANCELLED from DRAFT or
 *              PACKED. SHIPPED needs a live DDT (B-W1-47), DELIVERED and RETURNED come from tracking (B-W1-48).
 *   a cell     (a work order's colourway x size) ships at most what quality released, less the reversals, over every
 *              shipment that is not CANCELLED: `shippable`.
 *   a line     garments of one cell of a work order that makes a line of the shipment's sales order, for the
 *              shipment's party, made at the shipment's site; changed only while the shipment is a DRAFT.
 *   a parcel   a place from 1, a weight (kg, Decimal(18,4)) and sizes (cm, Decimal(10,2)) above 0 when given.
 *   packed     lines, each in a parcel; parcels, each weighed and holding garments; a serial-tracked line holds a serial
 *              for each garment (Q31).
 */

export const SHIPMENT_STATUSES = ['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED'] as const
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number]

/** Who carries the goods (DPR 472/1996 "trasporto a cura del"): the sender's van, the customer, a carrier. */
export const TRANSPORT_BY = ['SENDER', 'RECIPIENT', 'CARRIER'] as const
export type TransportBy = (typeof TRANSPORT_BY)[number]

/** The statuses whose lines count against a cell's released garments (every one but CANCELLED). */
export const HOLDING_STATUSES: readonly ShipmentStatus[] = Object.freeze(['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED'])

/** Most lines one request adds; most parcels a shipment has. */
export const MAX_LINES_PER_REQUEST = 100
export const MAX_PARCELS = 99

// ---- what a cell can still ship (LOG-001, LOG-002) ---------------------------------------------------------------

/** A cell's garments: released by quality, taken back by reversals, and on shipments that are not CANCELLED. */
export interface CellCount {
  readonly released: number
  readonly reversed: number
  readonly onShipments: number
  /** They came back (a parcel opened on its way, a garment that is ours) and lie on a hold place until Quality says that they are good (default none). */
  readonly onHold?: number | undefined
  /** Of those, the ones that were scrapped since: nobody waits for them. */
  readonly scrapped?: number | undefined
}

/** Released less reversed: what quality lets leave the factory. */
export const netReleased = (cell: CellCount): number => cell.released - cell.reversed

/** What a cell can still put on a shipment (never below 0). */
export const shippable = (cell: CellCount): number => Math.max(0, netReleased(cell) - cell.onShipments - (cell.onHold ?? 0))

/**
 * Why `more` garments of a cell cannot go on a shipment now (empty: they can). Only released garments ship (QHS-058,
 * LOG-002): the cell's lines over every shipment that is not CANCELLED never pass its releases less their reversals.
 */
export function shippableProblems(cell: CellCount & { readonly label: string }, more: number): string[] {
  if (more <= shippable(cell)) return []
  const scrapped = cell.scrapped ?? 0
  const waits = (cell.onHold ?? 0) - scrapped
  return [
    `Only released garments ship: ${cell.label} has ${netReleased(cell)} released (less reversals)${waits > 0 ? `, ${waits} came back and ${waits === 1 ? 'waits' : 'wait'} for Quality` : ''}${scrapped > 0 ? `, ${scrapped} came back and ${scrapped === 1 ? 'was' : 'were'} scrapped` : ''} and ${cell.onShipments} on shipments, so ${shippable(cell)} can still ship; ${more} asked.`,
  ]
}

/**
 * owr-ov-d (BLOCKS D22, D45; the lead's decision 3): a BATCH style's garments planned or shipped before quality released them — a
 * WARNING ("Ship before the release", with a reason; quality is told) for who holds shipping.unreleased.override. A
 * serial-tracked style's garments stay a stop: only RELEASED serials are packed (traceability, BLOCKS D12).
 */
export const SHIP_UNRELEASED = 'SHIP_UNRELEASED'

/** The garments of `more` beyond what the cell can still ship (0: none). */
export const beyondReleased = (cell: CellCount, more: number): number => Math.max(0, Math.min(more, more - shippable(cell)))

const unreleasedIt = (cell: CellCount & { readonly label: string }, more: number): string => {
  const scrapped = cell.scrapped ?? 0
  const waits = (cell.onHold ?? 0) - scrapped
  const back = `${waits > 0 ? `, ${waits} ${waits === 1 ? 'è tornato e aspetta' : 'sono tornati e aspettano'} la Qualità` : ''}${scrapped > 0 ? `, ${scrapped} ${scrapped === 1 ? 'è tornato ed è stato scartato' : 'sono tornati e sono stati scartati'}` : ''}`
  return `Partono solo i capi rilasciati dalla Qualità. ${cell.label}: rilasciati ${netReleased(cell)} (meno gli storni)${back}, già in spedizione ${cell.onShipments}. Possono ancora partire: ${shippable(cell)}; ne chiedi ${more}.`
}

/** The release cap of one cell as a check of the kit (null: within its releases). */
export function unreleasedCheck(cell: CellCount & { readonly label: string; readonly tracking: 'BATCH' | 'SERIAL' }, more: number, may: boolean): CheckResult | null {
  const problems = shippableProblems(cell, more)
  if (problems.length === 0) return null
  // What came back opened waits for Quality: no reason sends it out before their word.
  return { code: SHIP_UNRELEASED, words: problems.join(' '), said: { en: problems.join(' '), it: unreleasedIt(cell, more) }, overridable: may && cell.tracking === 'BATCH' && !cell.onHold }
}

// ---- lines ------------------------------------------------------------------------------------------------------

/** What a new line needs of its cell (read from the work order cell, its order line and its work order). */
export interface LineCell {
  readonly siteId: string
  readonly partyId: string
  /** The sales order of the cell's order line. */
  readonly salesOrderId: string
}

/** The shipment a line is added to. */
export interface LineShipment {
  readonly siteId: string
  readonly partyId: string
  /** The first order (Shipment.salesOrderId). */
  readonly salesOrderId: string
  readonly status: ShipmentStatus
  /** B-OP-040 (N6): the orders whose garments it carries now (ordersOfShipment), the first order first; default the first only. */
  readonly salesOrderIds?: readonly string[] | undefined
}

/** B-OP-040: the words of a cell the caller cannot use, the same as an unknown id's (another customer's garments are never named). */
export const NOT_A_CELL = saidAlways('Not a work order cell.', 'Non è una riga di un ordine di lavoro.')

/** B-OP-040: the orders a shipment carries now: its lines' orders, the first order first (one, before any line of another order). */
export const ordersOn = (shipment: Pick<LineShipment, 'salesOrderId' | 'salesOrderIds'>): readonly string[] => (shipment.salesOrderIds && shipment.salesOrderIds.length > 0 ? shipment.salesOrderIds : [shipment.salesOrderId])

/**
 * Why a cell's garments cannot be a line of this shipment (empty: they can): of the shipment's customer (another
 * customer's cell is answered as an unknown one, B-OP-040), of an order the shipment carries or one that may join it
 * (`joining`: the words of joinProblems for the cell's order when it is not on the shipment yet), made at the shipment's
 * site (the goods leave from where they were made), the shipment a DRAFT, from 1 garment.
 */
export function lineProblems(shipment: LineShipment, cell: LineCell, quantity: number, at: string, /* B-OP-040 */ joining?: readonly string[]): Issue[] {
  const problems: Issue[] = []
  if (shipment.status !== 'DRAFT') problems.push({ path: at, ...inWords(`The shipment is ${shipment.status}; its lines change only while it is a DRAFT.`, 'Le righe si cambiano solo finché la spedizione non è imballata.') })
  if (!Number.isSafeInteger(quantity) || quantity < 1) problems.push({ path: `${at}/quantity`, ...inWords('A line ships at least one garment.', 'Una riga spedisce almeno un capo.') })
  // B-OP-040 (N6): another customer's garments are never named (the line's FK carries the party too); another order of
  // the customer joins only as joinProblems allows (B-OP-047: N6 is on, the real reasons alone).
  if (cell.partyId !== shipment.partyId) {
    problems.push({ path: `${at}/workOrderSizeId`, message: NOT_A_CELL })
    return problems
  }
  if (!ordersOn(shipment).includes(cell.salesOrderId)) {
    const words = joining ?? [said("These garments are not of the shipment's sales order.", 'Questi capi non sono dell’ordine di questa spedizione.')]
    for (const message of words) problems.push({ path: `${at}/workOrderSizeId`, message })
    if (words.length > 0) return problems
  }
  if (cell.siteId !== shipment.siteId) {
    problems.push({ path: `${at}/workOrderSizeId`, ...inWords('These garments are made at another site; a shipment sends the goods of its own site.', 'Questi capi si fanno in un altro stabilimento; una spedizione manda la merce del suo.') })
  }
  return problems
}

// ---- B-OP-040 (order page N6, lines-derived): several orders of one customer on one shipment --------------------------

/** The states of an order whose garments may join a shipment (the DRAFT line guard's list). */
export const JOIN_ORDER_STATUSES = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const

export const JOIN_PROBLEM_CODES = ['CUSTOMER', 'COMPANY', 'SITE', 'SHIP_TO', 'CURRENCY', 'TAX_MODE', 'INCOTERM', 'BILL_TO_VAT', 'ORDER_STATE', 'SHIPMENT_STATE'] as const // B-OP-047: MULTI_ORDER_OFF deleted (N6 on); owr-s3-12: CUSTOMER_HOLD deleted (owr-s2-21: a customer hold stops only new orders)
export type JoinProblemCode = (typeof JOIN_PROBLEM_CODES)[number]

export interface JoinProblem {
  readonly code: JoinProblemCode
  readonly message: string
}

/** The shipment an order would join, with what its first order fixes for all of them (one address, one currency …). */
export interface JoinShipment {
  /** Its number; null for a shipment not made yet (POST /shipping/shipments). */
  readonly number: string | null
  readonly status: ShipmentStatus
  readonly partyId: string
  readonly companyId: string
  readonly siteId: string
  /** The company of the site the goods leave from. */
  readonly siteCompanyId: string
  /** The ship-to snapshot it goes to (SalesOrder.shipTo's shape). */
  readonly shipTo: unknown
  /** Of its first order. */
  readonly currency: string
  /** Null: undecided (the customer had no tax details when the order was made). */
  readonly taxMode: string | null
  readonly incoterm: string | null
  readonly billTo: unknown
  /**
   * A customer's package (../packages) names ONE address for all of its pieces, whatever address each order has: then the orders'
   * own addresses are not compared. Left out: they are.
   */
  readonly oneAddressGiven?: boolean | undefined
}

/** The order that would join. */
export interface JoinOrder {
  readonly id: string
  readonly number: string
  readonly partyId: string
  readonly companyId: string
  readonly status: string
  /** Null: the order was taken before anybody knew where it goes. */
  readonly shipTo: unknown
  readonly currency: string
  /** Null: undecided (the customer had no tax details when the order was made). */
  readonly taxMode: string | null
  readonly incoterm: string | null
  readonly billTo: unknown
  /** The sites its garments that can ship wait at (B-OP-070's ready read); not given: not checked. */
  readonly siteIds?: readonly string[] | undefined
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const squeezed = (value: unknown): string => text(value).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const field = (value: unknown, key: string): unknown => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined)

/** A ship-to as compared: country, postal code (no spaces), town and street, each normalised (case, spaces). */
export function shipToKey(shipTo: unknown): string {
  return [squeezed(field(shipTo, 'country')).toUpperCase(), squeezed(field(shipTo, 'postalCode')).replace(/ /g, '').toUpperCase(), squeezed(field(shipTo, 'city')), squeezed(field(shipTo, 'line1'))].join('|')
}

/** Two ship-tos are one address (B-OP-040: normalised country, postal code, town and street). */
export const sameShipTo = (a: unknown, b: unknown): boolean => shipToKey(a) === shipToKey(b)

const taxedAs = (taxMode: string | null): string => (taxMode === null ? 'has no VAT decided yet' : `is taxed as ${taxMode}`)
const vatOf = (billTo: unknown): string => squeezed(field(billTo, 'vatNumber')).replace(/[ .-]/g, '').toUpperCase()
const townOf = (shipTo: unknown): string => text(field(shipTo, 'city')).trim()
const streetOf = (shipTo: unknown): string => text(field(shipTo, 'line1')).trim()

/** Where a ship-to goes, in the words of the refusal: the town, or the street when both are in one town. */
function placeWords(order: unknown, shipment: unknown): { readonly order: string; readonly shipment: string } {
  const towns = { order: townOf(order), shipment: townOf(shipment) }
  if (towns.order !== '' && towns.shipment !== '' && squeezed(towns.order) !== squeezed(towns.shipment)) return towns
  const streets = { order: [streetOf(order), towns.order].filter((part) => part !== '').join(', '), shipment: [streetOf(shipment), towns.shipment].filter((part) => part !== '').join(', ') }
  return { order: streets.order || 'another address', shipment: streets.shipment || 'another address' }
}

/**
 * Why an order cannot join a shipment (empty: it can), in words (B-OP-047: N6 is on — these are the only reasons): of the
 * same customer (another customer's order is answered as an unknown one), company and site's company, the same ship-to (an order
 * whose address is still to follow goes where the shipment goes, and takes that address),
 * currency, tax mode, Incoterm and bill-to VAT number as the shipment's first order, an open order, the shipment a DRAFT
 * (owr-s2-21: a customer hold stops only new orders, never a join).
 */
export function joinProblems(shipment: JoinShipment, order: JoinOrder): JoinProblem[] {
  const problems: JoinProblem[] = []
  const push = (code: JoinProblemCode, message: string) => problems.push({ code, message })
  if (order.partyId !== shipment.partyId) {
    // The FK refuses it for every login; the words are those of an unknown order.
    push('CUSTOMER', 'Sales order not found.')
    return problems
  }
  const shipmentName = shipment.number ? `shipment ${shipment.number}` : 'this shipment'
  if (order.companyId !== shipment.companyId) push('COMPANY', `${order.number} is sold by another company than ${shipmentName}: one shipment carries the goods of one company.`)
  else if (order.companyId !== shipment.siteCompanyId) push('COMPANY', `${order.number} is sold by another company than the site the goods leave from.`)
  if (order.siteIds && order.siteIds.length > 0 && !order.siteIds.includes(shipment.siteId)) push('SITE', `${order.number}'s garments wait at another site: a shipment sends the goods of its own site.`)
  if (shipment.oneAddressGiven !== true && order.shipTo !== null && !sameShipTo(order.shipTo, shipment.shipTo)) {
    const place = placeWords(order.shipTo, shipment.shipTo)
    push('SHIP_TO', `${order.number} goes to ${place.order}, ${shipmentName} to ${place.shipment}: one shipment goes to one address.`)
  }
  if (order.currency !== shipment.currency) push('CURRENCY', `${order.number} is in ${order.currency}, ${shipmentName} in ${shipment.currency}: one shipment is in one currency.`)
  if (order.taxMode !== shipment.taxMode) push('TAX_MODE', `${order.number} ${taxedAs(order.taxMode)}, ${shipmentName} ${taxedAs(shipment.taxMode)}: one shipment has one tax treatment.`)
  if ((order.incoterm ?? '') !== (shipment.incoterm ?? '')) push('INCOTERM', `${order.number} ships ${order.incoterm ?? 'with no Incoterm'}, ${shipmentName} ${shipment.incoterm ?? 'with no Incoterm'}: one shipment has one Incoterm.`)
  if (vatOf(order.billTo) !== vatOf(shipment.billTo)) push('BILL_TO_VAT', `${order.number} bills another VAT number than ${shipmentName}: one DDT names one recipient.`)
  if (!(JOIN_ORDER_STATUSES as readonly string[]).includes(order.status)) push('ORDER_STATE', `${order.number} is ${order.status}: only an open order (confirmed, in production, ready or partly shipped) joins a shipment.`)
  if (shipment.status !== 'DRAFT') push('SHIPMENT_STATE', `${shipmentName[0]!.toUpperCase()}${shipmentName.slice(1)} is ${shipment.status}: orders join a shipment only while it is a DRAFT.`)
  // B-OP-047 (R-6): the N6 switch — the MULTI_ORDER_OFF refusal is deleted; every reader reads a shipment's orders through its lines.
  return problems
}

/**
 * A verdict as the API answers it: allowed, or why not — the first reason's `code` (F-OP-121: the screens word it in it + en,
 * never the API's English sentence) and its words.
 */
export interface JoinVerdict {
  readonly allowed: boolean
  readonly code: JoinProblemCode | null
  readonly why: string | null
}

export const joinVerdict = (problems: readonly JoinProblem[]): JoinVerdict => ({ allowed: problems.length === 0, code: problems[0]?.code ?? null, why: problems[0]?.message ?? null })

/** The facts of a shipment an order would join, from its first order (a new shipment, or B-OP-070's "ship together"). */
export function joinShipmentOf(
  first: Pick<JoinOrder, 'partyId' | 'companyId' | 'shipTo' | 'currency' | 'taxMode' | 'incoterm' | 'billTo'>,
  shipment: { readonly number: string | null; readonly status: ShipmentStatus; readonly siteId: string; readonly siteCompanyId: string; readonly shipTo?: unknown },
): JoinShipment {
  return {
    number: shipment.number,
    status: shipment.status,
    partyId: first.partyId,
    companyId: first.companyId,
    siteId: shipment.siteId,
    siteCompanyId: shipment.siteCompanyId,
    shipTo: shipment.shipTo === undefined ? first.shipTo : shipment.shipTo,
    currency: first.currency,
    taxMode: first.taxMode,
    incoterm: first.incoterm,
    billTo: first.billTo,
  }
}

/** A line as packing sees it. */
export interface PackLine {
  readonly id: string
  readonly workOrderSizeId: string
  readonly parcelId: string | null
  readonly quantity: number
  /** The serials packed into it. */
  readonly serials: number
  /** Its style traces each garment by serial (Q31 (b)). */
  readonly serialTracked: boolean
}

/** A new quantity for a line (the office): from 1, never below the serials it holds. */
export function lineQuantityProblems(line: PackLine, quantity: number): string[] {
  if (!Number.isSafeInteger(quantity) || quantity < 1) return [said('A line ships at least one garment; remove it instead.', 'Una riga spedisce almeno un capo: toglila, invece.')]
  if (quantity < line.serials) return [said(`The line holds ${line.serials} serial(s); unpack ${line.serials - quantity} of them first.`, `Capi con un numero su questa riga: ${line.serials}. Prima tirane fuori ${line.serials - quantity}.`)]
  return []
}

/**
 * How `quantity` garments of a line get into a parcel (or out of every parcel, `parcelId` null), keeping one line per
 * cell and parcel:
 *
 *   none    they are there already
 *   move    the whole line moves (no line of its cell is in the target)
 *   merge   into the target's line of the same cell: the source shrinks (or goes, with its serials moved over)
 *   split   part of the line moves: the source shrinks, a new line in the target takes the rest
 *
 * A line that holds serials moves whole: its serials go with it (pack and unpack serials one by one otherwise).
 */
export type Placement =
  | { readonly kind: 'none' }
  | { readonly kind: 'move'; readonly lineId: string; readonly parcelId: string | null }
  | { readonly kind: 'merge'; readonly fromLineId: string; readonly intoLineId: string; readonly quantity: number; readonly removesSource: boolean; readonly movesSerials: boolean }
  | { readonly kind: 'split'; readonly fromLineId: string; readonly keeps: number; readonly quantity: number; readonly parcelId: string | null }

export type PlacementResult = { readonly ok: true; readonly placement: Placement } | { readonly ok: false; readonly problem: string }

export function placementOf(line: PackLine, parcelId: string | null, quantity: number, lines: readonly PackLine[]): PlacementResult {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > line.quantity) {
    return { ok: false, problem: said(`Move from 1 to ${line.quantity} garment(s) of this line.`, `Di questa riga si spostano da 1 a ${line.quantity} capi.`) }
  }
  if (line.parcelId === parcelId) return { ok: true, placement: { kind: 'none' } }
  const whole = quantity === line.quantity
  if (!whole && line.serials > 0) {
    return { ok: false, problem: said(`The line holds ${line.serials} serial(s): move it whole, or unpack its serials and pack them one by one.`, `Capi con un numero su questa riga: ${line.serials}. Spostala tutta, oppure tirali fuori e imballali uno per uno.`) }
  }
  const target = lines.find((other) => other.id !== line.id && other.workOrderSizeId === line.workOrderSizeId && other.parcelId === parcelId)
  if (target) {
    return { ok: true, placement: { kind: 'merge', fromLineId: line.id, intoLineId: target.id, quantity, removesSource: whole, movesSerials: whole && line.serials > 0 } }
  }
  if (whole) return { ok: true, placement: { kind: 'move', lineId: line.id, parcelId } }
  return { ok: true, placement: { kind: 'split', fromLineId: line.id, keeps: line.quantity - quantity, quantity, parcelId } }
}

// ---- parcels (LOG-039) ------------------------------------------------------------------------------------------

/** A parcel's measures as sent: decimal strings, null to clear, undefined to keep. */
export interface ParcelMeasures {
  readonly grossWeightKg?: string | null | undefined
  readonly lengthCm?: string | null | undefined
  readonly widthCm?: string | null | undefined
  readonly heightCm?: string | null | undefined
}

const positive = (value: string, precision: number, scale: number): boolean => fitsDecimal(value, precision, scale) && (parseDecimal(value)?.greaterThan(0) ?? false)

/** A weight in kilograms above 0 (Decimal(18,4)); sizes in centimetres above 0 (Decimal(10,2)). */
export function parcelMeasureProblems(measures: ParcelMeasures, at = 'body'): Issue[] {
  const problems: Issue[] = []
  const weight = measures.grossWeightKg
  if (weight !== null && weight !== undefined && !positive(weight, 18, 4)) problems.push({ path: `${at}/grossWeightKg`, ...inWords('Expected a weight in kilograms above 0, with at most 4 decimals.', 'Serve un peso in chilogrammi sopra 0, con al massimo 4 decimali.') })
  for (const key of ['lengthCm', 'widthCm', 'heightCm'] as const) {
    const value = measures[key]
    if (value !== null && value !== undefined && !positive(value, 10, 2)) problems.push({ path: `${at}/${key}`, ...inWords('Expected centimetres above 0, with at most 2 decimals.', 'Servono centimetri sopra 0, con al massimo 2 decimali.') })
  }
  return problems
}

/** The place a new parcel takes: one after the highest. */
export const nextParcelSeq = (parcels: readonly { readonly seq: number }[]): number => parcels.reduce((highest, parcel) => Math.max(highest, parcel.seq), 0) + 1

/** The parcels' new places after one is removed: 1, 2, 3 … in their order (only the ones that move). */
export function renumberedParcels(parcels: readonly { readonly id: string; readonly seq: number }[]): { readonly id: string; readonly seq: number }[] {
  return [...parcels]
    .sort((a, b) => a.seq - b.seq)
    .map((parcel, index) => ({ id: parcel.id, seq: index + 1, was: parcel.seq }))
    .filter((parcel) => parcel.seq !== parcel.was)
    .map(({ id, seq }) => ({ id, seq }))
}

// ---- packing complete (DRAFT → PACKED), unpacking and cancelling -------------------------------------------------

/** A parcel as packing sees it. */
export interface PackParcel {
  readonly id: string
  readonly seq: number
  readonly grossWeightKg: string | null
  /** A carrier label was bought for it (B-W1-48). */
  readonly labelled: boolean
}

export interface ShipmentFacts {
  readonly lines: readonly PackLine[]
  readonly parcels: readonly PackParcel[]
  /** DDTs of the shipment that no cancellation names (B-W1-47). */
  readonly liveDdts: number
  /** False only when an immediate invoice travels with the goods instead of a DDT (DPR 633/1972 art. 21 c. 4). */
  readonly ddtRequired?: boolean
  /** owr-ov-d (BLOCKS D26): parcels not weighed were passed with a reason (pack-anyway.ts PACK_WITHOUT_WEIGHTS): not a stop. */
  readonly weightsWaived?: boolean
}

/**
 * What a shipment still needs before it is PACKED (empty: nothing), in words for the packer (PLT-097): lines, each in a
 * parcel; parcels, each weighed and holding garments (an empty box is not a package); a serial for each garment of a
 * serial-tracked line (Q31).
 */
export function packingProblems(facts: Pick<ShipmentFacts, 'lines' | 'parcels' | 'weightsWaived'>): string[] {
  const problems: string[] = []
  if (facts.lines.length === 0) problems.push('at least one line of released garments')
  const unpacked = facts.lines.filter((line) => line.parcelId === null).reduce((garments, line) => garments + line.quantity, 0)
  if (unpacked > 0) problems.push(`every garment in a parcel (${unpacked} not packed)`)
  if (facts.parcels.length === 0) problems.push('at least one parcel')
  const sorted = [...facts.parcels].sort((a, b) => a.seq - b.seq)
  const unweighed = sorted.filter((parcel) => parcel.grossWeightKg === null).map((parcel) => parcel.seq)
  if (unweighed.length > 0 && facts.weightsWaived !== true) problems.push(`every parcel weighed (parcel ${unweighed.join(', ')} not weighed)`)
  const filled = new Set(facts.lines.map((line) => line.parcelId))
  const empty = sorted.filter((parcel) => !filled.has(parcel.id)).map((parcel) => parcel.seq)
  if (empty.length > 0) problems.push(`garments in every parcel (parcel ${empty.join(', ')} is empty: remove it)`)
  const missing = facts.lines.filter((line) => line.serialTracked && line.serials < line.quantity).reduce((garments, line) => garments + line.quantity - line.serials, 0)
  if (missing > 0) problems.push(`a serial for each garment of a serial-tracked style (${missing} missing)`)
  return problems
}

/** Labels and a live DDT tie the packed goods to what was declared: undo them before the shipment changes. */
function declaredProblems(facts: Pick<ShipmentFacts, 'parcels' | 'liveDdts'>): string[] {
  const problems: string[] = []
  const labelled = facts.parcels.filter((parcel) => parcel.labelled).length
  if (labelled > 0) problems.push(`no carrier label (${labelled} parcel(s) labelled: void the labels first)`)
  if (facts.liveDdts > 0) problems.push('no live DDT (cancel the DDT first)')
  return problems
}

/** What unpacking (PACKED → DRAFT) needs: no carrier label and no live DDT. */
export const unpackProblems = (facts: Pick<ShipmentFacts, 'parcels' | 'liveDdts'>): string[] => declaredProblems(facts)

/** What cancelling (from DRAFT or PACKED) needs: no carrier label and no live DDT. */
export const cancelProblems = (facts: Pick<ShipmentFacts, 'parcels' | 'liveDdts'>): string[] => declaredProblems(facts)

// ── B-OS-014 (order shipments tab; 13-backend §2): the goods handed over at a time the office types ──
/**
 * When the goods were handed over, typed (the driver left before it was recorded): not more than 5 minutes ahead of now, at most
 * 60 days back (as a shipment made elsewhere), never before they were packed nor before their live DDT was issued; more than 15
 * minutes back it says why (3 to 500 characters). Stock and cost of sales still post at the command's time.
 */
export const HAND_OVER_LIMITS = Object.freeze({ futureSkewMs: 5 * 60_000, pastDays: 60, reasonAfterMs: 15 * 60_000, reasonMin: 3, reasonMax: 500 })

export function handOverTimeProblems(at: Date, facts: { readonly now: Date; readonly packedAt: Date | null; readonly ddtIssuedAt: Date | null; readonly reason: string | null | undefined }): Issue[] {
  const problems: Issue[] = []
  const reason = (facts.reason ?? '').trim()
  if (at.getTime() > facts.now.getTime() + HAND_OVER_LIMITS.futureSkewMs) problems.push({ path: 'body/shippedAt', ...inWords('The time is in the future.', 'L’ora è nel futuro.') })
  else if (at.getTime() < facts.now.getTime() - HAND_OVER_LIMITS.pastDays * 86_400_000) problems.push({ path: 'body/shippedAt', ...inWords(`At most ${HAND_OVER_LIMITS.pastDays} days back.`, `Al massimo ${HAND_OVER_LIMITS.pastDays} giorni indietro.`) })
  else if (facts.packedAt && at.getTime() < facts.packedAt.getTime()) problems.push({ path: 'body/shippedAt', ...inWords('The time is before the goods were packed.', 'L’ora è prima dell’imballaggio della merce.') })
  else if (facts.ddtIssuedAt && at.getTime() < facts.ddtIssuedAt.getTime()) problems.push({ path: 'body/shippedAt', ...inWords('The time is before the DDT was issued.', 'L’ora è prima dell’emissione del DDT.') })
  if (reason.length > HAND_OVER_LIMITS.reasonMax) problems.push({ path: 'body/reason', ...inWords(`A reason is at most ${HAND_OVER_LIMITS.reasonMax} characters.`, `Il motivo ha al massimo ${HAND_OVER_LIMITS.reasonMax} caratteri.`) })
  else if (facts.now.getTime() - at.getTime() > HAND_OVER_LIMITS.reasonAfterMs && reason.length < HAND_OVER_LIMITS.reasonMin) problems.push({ path: 'body/reason', ...inWords('Say why the goods are recorded as handed over at another time (3 to 500 characters).', 'Scrivi perché la merce risulta consegnata al corriere in un altro momento (da 3 a 500 caratteri).') })
  return problems
}
// ── end B-OS-014 ──

/**
 * What leaving (PACKED → SHIPPED, B-W1-47) needs: a live DDT (DPR 472/1996), unless an immediate invoice travels with
 * the goods instead (ddtRequired false). The …_quality_shipping_guards trigger checks the same at commit.
 */
export const shipProblems = (facts: Pick<ShipmentFacts, 'liveDdts' | 'ddtRequired'>): string[] =>
  facts.ddtRequired !== false && facts.liveDdts === 0 ? ['a live DDT (DPR 472/1996: issue the DDT first)'] : []

/**
 * The shipment's state machine (A1 §2.5; the …_quality_shipping_guards trigger holds the same moves). Guards: PACKED
 * (packing complete), DRAFT from PACKED (unpacking), CANCELLED, SHIPPED (a live DDT, B-W1-47). DELIVERED and RETURNED
 * (tracking, B-W1-48) get their guards with their step.
 */
export const shipmentMachine = defineMachine<ShipmentStatus, ShipmentFacts>({
  name: 'shipment',
  states: SHIPMENT_STATUSES,
  transitions: {
    DRAFT: ['PACKED', 'CANCELLED'],
    PACKED: ['DRAFT', 'SHIPPED', 'CANCELLED'],
    SHIPPED: ['DELIVERED', 'RETURNED'],
  },
  guards: {
    PACKED: (facts) => packingProblems(facts),
    DRAFT: (facts) => unpackProblems(facts),
    CANCELLED: (facts) => cancelProblems(facts),
    SHIPPED: (facts) => shipProblems(facts),
  },
})

/** The statuses a shipment's lines and parcels may be added to, removed from or moved in. */
export const isPackable = (status: ShipmentStatus): boolean => status === 'DRAFT'

/**
 * A labelled parcel (B-W1-48) keeps the weight, sizes and contents its carrier label was bought for: they change again
 * only once the label is voided (empty: the parcel is not labelled).
 */
export function labelledParcelProblems(parcel: { readonly seq: number; readonly labelled: boolean } | null | undefined): string[] {
  return parcel?.labelled ? [said(`Parcel ${parcel.seq} has a carrier label: void the label first (it was bought for this weight, size and contents).`, `Il collo ${parcel.seq} ha un’etichetta del corriere: prima annullala (è comprata per questo peso, queste misure e questo contenuto).`)] : []
}

/**
 * A parcel's weight and sizes change until the shipment leaves (DRAFT or PACKED); a PACKED parcel keeps a weight; a
 * labelled parcel keeps them until its label is voided.
 */
export function parcelChangeProblems(status: ShipmentStatus, measures: ParcelMeasures, parcel?: { readonly seq: number; readonly labelled: boolean } | null): string[] {
  if (status !== 'DRAFT' && status !== 'PACKED') return [said(`The shipment is ${status}; its parcels change only until it leaves.`, 'I colli si cambiano solo finché la spedizione non è partita.')]
  const labelled = labelledParcelProblems(parcel)
  if (labelled.length > 0) return labelled
  if (status === 'PACKED' && measures.grossWeightKg === null) return [said('The shipment is PACKED: every parcel keeps a weight (unpack it first).', 'La spedizione è imballata: ogni collo tiene un peso (prima riaprila).')]
  return []
}

// ---- the ready-to-ship list (SCR-066) -----------------------------------------------------------------------------

/** One cell with its counts, as the ready-to-ship list reads it. */
export interface ReadyCell extends CellCount {
  readonly workOrderSizeId: string
  readonly salesOrderId: string
}

/**
 * The cells that can still ship something, grouped by sales order (orders in the given order, cells as given). `alsoKeep`
 * (owr-b-68, BLOCKS D22): a cell with nothing released to ship that is kept all the same (a batch style's garments that may ship
 * before their release, for a person with the right).
 */
export function readyBySalesOrder<Cell extends ReadyCell>(cells: readonly Cell[], alsoKeep: (cell: Cell) => boolean = () => false): { readonly salesOrderId: string; readonly cells: readonly (Cell & { readonly shippable: number })[] }[] {
  const groups = new Map<string, (Cell & { readonly shippable: number })[]>()
  for (const cell of cells) {
    const can = shippable(cell)
    if (can <= 0 && !alsoKeep(cell)) continue
    const group = groups.get(cell.salesOrderId) ?? []
    group.push({ ...cell, shippable: can })
    groups.set(cell.salesOrderId, group)
  }
  return [...groups.entries()].map(([salesOrderId, entries]) => ({ salesOrderId, cells: entries }))
}
