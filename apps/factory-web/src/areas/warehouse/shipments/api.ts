import { z } from 'zod'
import { BOX_STATES } from '@nexus/factory-domain/shipping/box-receipt/rules'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { bothWords, readersOwn } from '../../../lib/api/readers-own'
import { presignedSchema } from '../../../record-panels/api'
import { putToStore, sha256Hex } from '../../../record-panels/store'
// F-OP-121: the join verdict's codes.
import { JOIN_PROBLEM_CODES } from '@nexus/factory-domain/shipping/shipments'
import { ORDER_WARNING_KINDS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds' // owb-ss3

/**
 * Every call of the shipping office screens (SCR-066 the shipments list, SCR-067 a shipment), with the answer's shape
 * checked (zod; unknown fields are dropped, so a new API field never breaks a page). The shapes mirror
 * apps/factory-api modules/shipping: shipments (what is released and not shipped, the list, the record, lines, cancel,
 * the packing list), packing (parcels, garments into parcels, DRAFT ⇄ PACKED), the DDT (preview, issue, read, PDF,
 * annul), carrier labels and tracking (Sendcloud, FAKE locally), the documents that travel (the DDT, the DoC and the
 * user information) and the customer's document link, and the site's shipping settings (the cut-off). B-W2a-48/71 (every
 * day): the order's backorder, the packing list's versions, the freight charged (the one price a shipment carries:
 * money.price, ABSENT for a reader without the grain — never drawn as 0), void every label, print the DDTs, and the
 * intra-EU transport evidence. The API's English words (problems, refusals) are never drawn as they are when the screen
 * has its own words for the case.
 */

export const SHIPMENT_STATUSES = ['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED'] as const
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number]
export const TRANSPORT_BY = ['SENDER', 'RECIPIENT', 'CARRIER'] as const
export type TransportBy = (typeof TRANSPORT_BY)[number]
/** The DDT reasons a shipment to a customer may carry (factory-domain shipping/ddt SHIPMENT_DDT_REASONS). */
export const DDT_REASONS = ['SALE', 'RETURN_FROM_WORK', 'ON_APPROVAL', 'REPAIR', 'SAMPLE', 'OTHER'] as const
export type DdtReason = (typeof DDT_REASONS)[number]
/**
 * owb-ss3 (settle L5; server owb-ss1 step 1.3): the first leg of a shipment to our own warehouse travels with a DDT of reason TRANSFER
 * (the goods stay ours; the server allows it ONLY on a shipment with a leg). Never offered in the reason choice: preset, read only.
 */
export const TRANSFER_REASON = 'TRANSFER' as const
export type ShipmentDdtReason = DdtReason | typeof TRANSFER_REASON
export const DDT_FREIGHT = ['FREE', 'FORWARD'] as const
export const TRACKING_STATUSES = ['LABEL_CREATED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'EXCEPTION', 'RETURNED'] as const
export type TrackingStatus = (typeof TRACKING_STATUSES)[number]
export const DOCUMENT_KINDS = ['DDT', 'PACKING_LIST', 'DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] as const
export const DOCUMENT_STATES = ['ATTACHED', 'ON_FILE', 'MISSING', 'NOT_REQUIRED'] as const
export const LINK_STATES = ['LIVE', 'REVOKED', 'USED_UP', 'EXPIRED'] as const
/** B-W2a-48 (LOG-090): factory-domain shipping/evidence TRANSPORT_EVIDENCE_STATUSES and EVIDENCE_KINDS. */
export const EVIDENCE_STATUSES = ['NOT_NEEDED', 'AWAITED', 'PARTIAL', 'COMPLETE'] as const
export type EvidenceStatus = (typeof EVIDENCE_STATUSES)[number]
export const EVIDENCE_KINDS = ['CMR', 'CARRIER_INVOICE', 'POD', 'OTHER'] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]
/** B-W2a-48 (LOG-105): factory-domain shipping/shipments/freight FREIGHT_BASES (why the site's rule gives what it gives). */
export const FREIGHT_BASES = ['NO_SETTINGS', 'CUSTOMER_COLLECTS', 'BUYER_INCOTERM', 'PRICE_TO_FOLLOW', 'NO_PRICE', 'OTHER_CURRENCY', 'RULE_NONE', 'FREE_FROM', 'PER_SHIPMENT', 'PER_PARCEL', 'NO_PARCELS'] as const
export type FreightBasis = (typeof FREIGHT_BASES)[number]
/** DOCUMENT_VIEW's longest (packages/factory-domain links/purposes). */
export const LINK_EXPIRY_DAYS = 365

const instant = z.string()
/** What is missing, or to be known, inside a good answer: read in the reader's own language. */
const sentence = z.object({ path: z.string(), message: z.string(), words: bothWords.optional() }).transform(readersOwn)
const status = z.enum(SHIPMENT_STATUSES)
const transportBy = z.enum(TRANSPORT_BY)
const enc = encodeURIComponent

// ---- F-OP-132 (order page N6, R-5): a shipment's orders ------------------------------------------------------------------

/**
 * F-OP-132 (order page N6, lines-derived; B-OP-040/041): an order a shipment carries. A shipment's orders are the orders of its
 * lines, the first (salesOrderId, the one it was made for) first; always of the shipment's own customer (the line's FK carries
 * the party); several since the N6 switch (B-OP-047). Absent from an older
 * answer: the first order alone (shipmentOrders / rowOrders say it).
 */
export const shipmentOrderSchema = z.object({ id: z.string(), number: z.string(), customerRef: z.string().nullable() })
export type ShipmentOrder = z.infer<typeof shipmentOrderSchema>

/** F-OP-132: may an order join a shipment (ship together): allowed, or why not — the API's words (the real reason first). */
export const joinVerdictSchema = z.object({
  allowed: z.boolean(),
  /** F-OP-121 (lead addition): the first reason's code, worded by the screen (it + en); `why` stays the API's English sentence, never shown. */
  code: z.enum(JOIN_PROBLEM_CODES).nullable().optional(),
  why: z.string().nullable(),
})
export type JoinVerdict = z.infer<typeof joinVerdictSchema>

// ---- the list -----------------------------------------------------------------------------------------------------------

export const shipmentRowSchema = z.object({
  id: z.string(),
  number: z.string(),
  status,
  version: z.number(),
  companyId: z.string(),
  siteId: z.string(),
  partyId: z.string(),
  partyName: z.string(),
  salesOrderId: z.string(),
  salesOrderNumber: z.string(),
  /** F-OP-132 (N6): every order it carries, the first (salesOrderId) first. */
  salesOrders: z.array(shipmentOrderSchema).optional(),
  transportBy,
  carrierCode: z.string().nullable(),
  carrierName: z.string().nullable(),
  serviceCode: z.string().nullable(),
  // B-W2b-GF2: the postal code tells a special fiscal territory apart (the Export column).
  shipTo: z.object({ city: z.string().nullable(), country: z.string().nullable(), postalCode: z.string().nullable().optional(), /* owr-s3-fin2: the name on the parcel */ name: z.string().nullable().optional() }),
  /** The country it leaves from (its site's); absent in an older answer. */
  leavesFrom: z.string().optional(),
  lines: z.number(),
  garments: z.number(),
  parcels: z.number(),
  grossWeightKg: z.string().nullable(),
  labelled: z.number(),
  trackingNumbers: z.array(z.string()),
  /** Typed by hand where no label tracks it. */
  typedTrackingNumbers: z.array(z.string()).optional(),
  /** The courier's own page of it. */
  trackingLink: z.string().nullable().optional(),
  ddt: z.object({ id: z.string(), number: z.string() }).nullable(),
  /** Whether a delivery note travels with it, and the customer's package it carries; absent from an older server. */
  ddtRequired: z.boolean().optional(),
  /** Its invoice travels with it and is made: once it left it is not taken back. */
  invoiceTravels: z.boolean().optional(),
  /** Packed, and its note says another day than today. */
  noteDay: z.string().nullable().optional(),
  package: z.object({ id: z.string(), seq: z.number().nullable() }).nullable().optional(),
  packedAt: instant.nullable(),
  shippedAt: instant.nullable(),
  cancelledAt: instant.nullable(),
  createdAt: instant,
  /** B-W2a-48: the freight charged (minor units, the order's currency; null: not decided yet). ABSENT without money.price. */
  freightCharge: z.number().int().nullable().optional(),
  currency: z.string(),
  transportEvidence: z.enum(EVIDENCE_STATUSES),
  // owr-s3-fin2 (finish audit rows 24, 25; prototype ship.js:136-140 shRow): absent from an older server
  /** The customer's short name ("To Seed Racing"). */
  partyTradeName: z.string().nullable().optional(),
  /** A hold in force: the red "On hold" flag; every next step waits. */
  held: z.boolean().optional(),
  /** Only the system's own hold for the credit limit is in force: "It left" asks for the yes. */
  waitsForCredit: z.boolean().optional(),
  deliveredAt: instant.nullable().optional(),
  expectedDeliveryAt: instant.nullable().optional(),
  /** The leg to our warehouse: its name, where it is now, when it arrived there and was sent on. */
  leg: z.object({ warehouseName: z.string(), state: z.enum(['ON_THE_WAY', 'AT_OUR_WAREHOUSE', 'SENT_ON']), apart: z.boolean().optional(), arrivedAt: instant.nullable(), forwardedAt: instant.nullable() }).nullable().optional(),
  /** It goes straight to the brand's own customer (the order's delivery address). */
  deliverDirectly: z.boolean().optional(),
  newLabelsMissing: z.array(z.number()).optional(),
})
export type ShipmentRow = z.infer<typeof shipmentRowSchema>

const pageSchema = z.object({ shipments: z.array(shipmentRowSchema), nextCursor: z.string().nullable() })
export type ShipmentPage = z.infer<typeof pageSchema>

/** The list's filters as the API reads them. */
export interface ShipmentQuery {
  status?: ShipmentStatus | null
  /** The ship-today queue: DRAFT and PACKED. */
  open?: boolean | null
  q?: string
  /** B-W2a-48: `open` = the intra-EU transport evidence still awaited or partial. */
  evidence?: EvidenceStatus | 'open' | null
  /** N33: the filter bar. */
  f?: string | undefined
  cursor?: string | null
  limit?: number
}

export function listShipments(api: ApiClient, query: ShipmentQuery, signal?: AbortSignal): Promise<ShipmentPage> {
  return api.get('/shipping/shipments', {
    query: {
      status: query.status ?? undefined,
      open: query.open === true ? 'true' : query.open === false ? 'false' : undefined,
      q: query.q?.trim() || undefined,
      evidence: query.evidence ?? undefined,
      f: query.f || undefined,
      cursor: query.cursor ?? undefined,
      limit: query.limit ?? 50,
    },
    schema: pageSchema,
    signal,
  })
}

// ---- the site's shipping settings (the cut-off) ------------------------------------------------------------------------

const siteSettingsSchema = z.object({
  site: z.object({ id: z.string(), companyId: z.string(), code: z.string(), name: z.string() }),
  settings: z
    .object({
      integrationAccountId: z.string().nullable(),
      defaultCarrierCode: z.string().nullable(),
      defaultServiceCode: z.string().nullable(),
      defaultTransportBy: transportBy,
      labelPrinterId: z.string().nullable(),
      documentPrinterId: z.string().nullable(),
      cutOffTime: z.string().nullable(),
    })
    .nullable(),
})
export type SiteSettings = z.infer<typeof siteSettingsSchema>

/** Every site the person reaches with its shipping settings (shipping.settings.view). */
export function listSiteSettings(api: ApiClient, signal?: AbortSignal): Promise<SiteSettings[]> {
  return api.get('/shipping/settings', { schema: z.object({ sites: z.array(siteSettingsSchema) }), signal }).then((answer) => answer.sites)
}

// ---- what is released and not shipped yet ----------------------------------------------------------------------------

export const readyCellSchema = z.object({
  workOrderSizeId: z.string(),
  workOrderId: z.string(),
  workOrderNumber: z.string(),
  batchNumber: z.string().nullable(),
  siteId: z.string(),
  salesOrderLineId: z.string(),
  lineSeq: z.number(),
  styleCode: z.string(),
  styleName: z.string(),
  colourwayCode: z.string(),
  colourwayName: z.string(),
  size: z.string(),
  pieces: z.number(),
  released: z.number(),
  reversed: z.number(),
  onShipments: z.number(),
  shippable: z.number(),
  /**
   * owr-b-68 (BLOCKS D22, D45): asked with `unreleased` by a person with shipping.unreleased.override, a BATCH style's garments not
   * released yet and on no shipment — they may ship before their release with a reason (SHIP_UNRELEASED). 0 or absent otherwise.
   */
  beforeRelease: z.number().optional(),
  serialTracked: z.boolean(),
  /** The line's own delivery address: a shipment goes to the order's. */
  lineShipTo: z.object({ name: z.string().nullish(), city: z.string().nullish() }).nullish(),
})
export type ReadyCell = z.infer<typeof readyCellSchema>

export const readyOrderSchema = z.object({
  salesOrderId: z.string(),
  number: z.string(),
  customerRef: z.string().nullable(),
  status: z.string(),
  companyId: z.string(),
  partyId: z.string(),
  // F1 (owr-f1-a): + the trade name (additive; absent in an older answer) — the customer's short name is `customerNameOf`'s.
  party: z.object({ code: z.string(), legalName: z.string(), tradeName: z.string().nullable().optional() }),
  /**
   * F-OP-132 (B-OP-070 "ship together"): asked with `together`, may this order ship with the asked one (null: the asked order
   * itself, or not asked). Only ever the same customer's orders.
   */
  shipsWith: joinVerdictSchema.nullable().optional(),
  // owb-ss-lm1a (look match, ship.js officeShip "2 of 2 pieces ready · promised 02/12/2026"): every garment the order asks for, and
  // the earliest promised day of its released garments (the read's ship-by day). Absent on an older answer.
  ordered: z.number().nullable().optional(),
  shipBy: z.object({ day: z.string() }).nullable().optional(),
  /** The order's own delivery address: where its shipments go. */
  goesTo: z.object({ name: z.string().nullish(), city: z.string().nullish() }).nullish(),
  cells: z.array(readyCellSchema),
})
export type ReadyOrder = z.infer<typeof readyOrderSchema>

/**
 * What is released and not on a shipment yet. F-OP-132 (B-OP-070): with `together` and an order, beside it the SAME customer's
 * other open orders with released garments, each with `shipsWith` (never another customer's order). owr-b-68 (BLOCKS D22, D45):
 * `unreleased` (only for a person with shipping.unreleased.override) — a batch style's garments not released yet too (`beforeRelease`).
 */
export function readyToShip(api: ApiClient, query: { salesOrderId?: string | null; together?: boolean; unreleased?: boolean } = {}, signal?: AbortSignal): Promise<ReadyOrder[]> {
  return api
    .get('/shipping/ready', { query: { salesOrderId: query.salesOrderId ?? undefined, together: query.together && query.salesOrderId ? '1' : undefined, unreleased: query.unreleased ? '1' : undefined }, schema: z.object({ orders: z.array(readyOrderSchema) }), signal })
    .then((answer) => answer.orders)
}

// F-CW-301 (customer Work tab; 13-backend §5): the ship-together read ONE PAGE at a time with its cursor — the read gives 100 orders
// a page (by number), so an order of a selection may sit on a later page. `readyToShip` above keeps the first page, as before.
export function readyToShipPage(api: ApiClient, query: { salesOrderId: string; cursor?: string | null }, signal?: AbortSignal): Promise<{ orders: ReadyOrder[]; nextCursor: string | null }> {
  return api
    .get('/shipping/ready', { query: { salesOrderId: query.salesOrderId, together: '1', cursor: query.cursor ?? undefined }, schema: z.object({ orders: z.array(readyOrderSchema), nextCursor: z.string().nullable().optional() }), signal })
    .then((answer) => ({ orders: answer.orders, nextCursor: answer.nextCursor ?? null }))
}

// N33: Ready to ship reads every order the filter bar matches, page after page (it showed the first 100 as if they were all).
export async function readyOrders(api: ApiClient, f?: string): Promise<ReadyOrder[]> {
  const orders: ReadyOrder[] = []
  let cursor: string | null = null
  do {
    const answer: { orders: ReadyOrder[]; nextCursor?: string | null | undefined } = await api.get('/shipping/ready', { query: { f: f || undefined, cursor: cursor ?? undefined, limit: 200 }, schema: z.object({ orders: z.array(readyOrderSchema), nextCursor: z.string().nullable().optional() }) })
    orders.push(...answer.orders)
    cursor = answer.nextCursor ?? null
  } while (cursor)
  return orders
}

// ---- the record -----------------------------------------------------------------------------------------------------------

export const lineSchema = z.object({
  id: z.string(),
  version: z.number(),
  parcelId: z.string().nullable(),
  workOrderId: z.string(),
  workOrderNumber: z.string(),
  batchNumber: z.string().nullable(),
  workOrderSizeId: z.string(),
  salesOrderLineId: z.string(),
  /** F-OP-121 (lead addition): the line's order, on the office's read only (the floor's contents never carry it). */
  salesOrderId: z.string().optional(),
  styleId: z.string(),
  styleCode: z.string(),
  styleName: z.string(),
  colourwayId: z.string(),
  colourwayCode: z.string(),
  colourwayName: z.string(),
  size: z.string(),
  quantity: z.number(),
  serialTracked: z.boolean(),
  serials: z.array(z.object({ id: z.string(), serial: z.string() })),
})
export type ShipmentLine = z.infer<typeof lineSchema>

export const parcelSchema = z.object({
  id: z.string(),
  version: z.number(),
  seq: z.number(),
  grossWeightKg: z.string().nullable(),
  lengthCm: z.string().nullable(),
  widthCm: z.string().nullable(),
  heightCm: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  labelledAt: instant.nullable(),
  garments: z.number(),
})
export type Parcel = z.infer<typeof parcelSchema>

/**
 * B-W2a-48 (LOG-105): the freight charged to the customer — the charge (null: not decided yet, the site's rule sets it
 * when the goods leave), whether the office typed it, and what the site's rule gives now (its basis says why; the API's
 * `words` are English and hold no figure: the screen says the basis in its own words). Charges ABSENT without money.price.
 */
export const freightSchema = z.object({
  charge: z.number().int().nullable().optional(),
  currency: z.string(),
  byHand: z.boolean(),
  byRule: z.object({ charge: z.number().int().nullable().optional(), basis: z.enum(FREIGHT_BASES), words: z.string() }),
})
export type Freight = z.infer<typeof freightSchema>

export const shipmentSchema = z.object({
  id: z.string(),
  number: z.string(),
  status,
  version: z.number(),
  companyId: z.string(),
  siteId: z.string(),
  partyId: z.string(),
  party: z.object({ code: z.string(), legalName: z.string() }),
  salesOrderId: z.string(),
  salesOrder: z.object({ number: z.string(), customerRef: z.string().nullable(), status: z.string() }),
  /** F-OP-132 (N6): every order it carries (its lines' orders), the first (salesOrder) first. */
  salesOrders: z.array(shipmentOrderSchema.extend({ status: z.string() })).optional(),
  shipToAddressId: z.string().nullable(),
  shipTo: z.record(z.string(), z.unknown()),
  transportBy,
  carrierCode: z.string().nullable(),
  carrierName: z.string().nullable(),
  serviceCode: z.string().nullable(),
  ddtRequired: z.boolean(),
  /** Each time its leaving was taken back: when, the moment it had left, and why. */
  cameBack: z.array(z.object({ at: instant, leftAt: instant.nullable(), reason: z.string().nullable() })).optional(),
  openedAgain: z.array(z.object({ packedAt: instant.nullable(), at: instant })).optional(),
  invoiceTravels: z.boolean().optional(),
  noteDay: z.string().nullable().optional(),
  packedAt: instant.nullable(),
  shippedAt: instant.nullable(),
  deliveredAt: instant.nullable(),
  returnedAt: instant.nullable(),
  cancelledAt: instant.nullable(),
  cancelReason: z.string().nullable(),
  internalNote: z.string().nullable(),
  createdAt: instant,
  updatedAt: instant,
  lines: z.array(lineSchema),
  parcels: z.array(parcelSchema),
  garments: z.number(),
  /** Of them, how many quality released; absent in an older answer. */
  releasedGarments: z.number().optional(),
  /** The numbers typed by hand to follow it by, and the country it leaves from (its site's). */
  typedTrackingNumbers: z.array(z.string()).optional(),
  leavesFrom: z.string().optional(),
  packingProblems: z.array(z.string()),
  /** B-W2a-48 (LOG-105): the freight charged; `charge` and `byRule.charge` ABSENT without money.price. */
  freight: freightSchema,
  /** B-W2a-48 (LOG-090): the intra-EU transport evidence's state (GET …/evidence has the papers). */
  transportEvidence: z.object({ status: z.enum(EVIDENCE_STATUSES), completedAt: instant.nullable() }),
  // ---- F-OP-123 (order page N5, B-OP-032): recorded as made elsewhere, with the paper DDT it left with (Nexus issues no DDT of it) ----
  origin: z.enum(['NEXUS', 'ELSEWHERE']).optional(),
  externalDdt: z.object({ number: z.string(), date: z.string() }).nullable().optional(),
  // ---- end F-OP-123
  /**
   * owr-s3-5 (shipment window; ship.js shipModal `payWarn`; server owr-s3-4): a payment step due before shipping is still open on an
   * order it carries, and the goods would leave to the customer — the window's yellow line BEFORE Ship it (absent: the 409 says it).
   */
  paymentDue: z.boolean().optional(),
  leavingAsks: z.array(z.enum(ORDER_WARNING_KINDS)).optional(),
})
export type Shipment = z.infer<typeof shipmentSchema>
const oneShipment = z.object({ shipment: shipmentSchema })

export function getShipment(api: ApiClient, id: string, signal?: AbortSignal): Promise<Shipment> {
  return api.get(`/shipping/shipments/${enc(id)}`, { schema: oneShipment, signal }).then((answer) => answer.shipment)
}

/**
 * owb-ss3 (server Shape owb-ss1, settles L4 + L5): where a new shipment goes — the customer (as today), or one of the company's own
 * warehouses first (a site of kind WAREHOUSE: its address is the shipment's ship-to, and the leg row is made with the DRAFT).
 */
export type ShipmentDestination = { kind: 'CUSTOMER' } | { kind: 'OUR_WAREHOUSE'; siteId: string }

export interface NewShipmentBody {
  salesOrderId: string
  /** F-OP-132 (B-OP-040): every order of the new shipment, the first = salesOrderId (each checked against it; B-OP-047: N6 on). */
  salesOrderIds?: string[]
  /** owb-ss3: where it goes; absent: the customer (today's create). */
  destination?: ShipmentDestination
  /** One of the customer's addresses; absent: the order's own. */
  shipToAddressId?: string
  transportBy?: TransportBy
  carrierCode?: string | null
  serviceCode?: string | null
  internalNote?: string | null
  lines: { workOrderSizeId: string; quantity: number }[]
  /** owr-b-68 (BLOCKS D22): the warnings passed with the reason — a batch style's garments before their release (SHIP_UNRELEASED), overs. */
  override?: OverrideInput
}

export function createShipment(api: ApiClient, body: NewShipmentBody, idempotencyKey: string): Promise<Shipment> {
  return api.post('/shipping/shipments', { body, schema: oneShipment, idempotencyKey }).then((answer) => answer.shipment)
}

// ---- F-OP-132 (order page N6, B-OP-040): several orders of one customer on one DRAFT shipment ----------------------------

export const orderCandidatesSchema = z.object({
  shipmentId: z.string(),
  number: z.string(),
  /** The shipment's customer's other open orders (never another customer's), each with its verdict. */
  orders: z.array(z.object({ salesOrderId: z.string(), number: z.string(), customerRef: z.string().nullable(), status: z.string(), joinable: joinVerdictSchema })),
})
export type OrderCandidates = z.infer<typeof orderCandidatesSchema>
export type OrderCandidate = OrderCandidates['orders'][number]

/** The orders that may join this shipment (shipping.view): its own customer's other open orders, each `joinable {allowed, why}`. */
export function orderCandidates(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<OrderCandidates> {
  return api.get(`/shipping/shipments/${enc(shipmentId)}/orders/candidates`, { schema: orderCandidatesSchema, signal })
}

export const joinableShipmentsSchema = z.object({
  salesOrderId: z.string(),
  number: z.string(),
  /** The order's customer's DRAFT shipments it is not on yet, each with its verdict. */
  shipments: z.array(z.object({ shipmentId: z.string(), number: z.string(), status, siteId: z.string(), joinable: joinVerdictSchema })),
})
export type JoinableShipments = z.infer<typeof joinableShipmentsSchema>

/** The DRAFT shipments an order may join (shipping.view): its customer's, each `joinable {allowed, why}`; another customer's order as an unknown one. */
export function joinableShipments(api: ApiClient, salesOrderId: string, signal?: AbortSignal): Promise<JoinableShipments> {
  return api.get('/shipping/shipments/joinable', { query: { salesOrderId }, schema: joinableShipmentsSchema, signal })
}

export interface DeliveryBody {
  version: number
  transportBy?: TransportBy
  carrierCode?: string | null
  serviceCode?: string | null
  internalNote?: string | null
}

export function updateShipment(api: ApiClient, id: string, body: DeliveryBody): Promise<Shipment> {
  return api.request('PATCH', `/shipping/shipments/${enc(id)}`, { body, schema: oneShipment }).then((answer) => answer.shipment)
}

/** owr-ov-d2 (BLOCKS D23): `override` — overs (more of a size than its order line ordered), with the reason (the override kit). */
export function addLines(api: ApiClient, id: string, version: number, lines: { workOrderSizeId: string; quantity: number }[], override?: OverrideInput): Promise<Shipment> {
  return api.post(`/shipping/shipments/${enc(id)}/lines`, { body: { version, lines, ...(override ? { override } : {}) }, schema: oneShipment }).then((answer) => answer.shipment)
}

/** owr-ov-d2 (BLOCKS D23): `override` — overs, with the reason (the override kit). */
export function changeLine(api: ApiClient, id: string, lineId: string, version: number, quantity: number, override?: OverrideInput): Promise<Shipment> {
  return api.request('PATCH', `/shipping/shipments/${enc(id)}/lines/${enc(lineId)}`, { body: { version, quantity, ...(override ? { override } : {}) }, schema: oneShipment }).then((answer) => answer.shipment)
}

export function removeLine(api: ApiClient, id: string, lineId: string, version: number): Promise<Shipment> {
  return api.request('DELETE', `/shipping/shipments/${enc(id)}/lines/${enc(lineId)}`, { query: { version }, schema: oneShipment }).then((answer) => answer.shipment)
}

export function cancelShipment(api: ApiClient, id: string, version: number, reason: string): Promise<Shipment> {
  return api.post(`/shipping/shipments/${enc(id)}/cancel`, { body: { version, reason }, schema: oneShipment }).then((answer) => answer.shipment)
}

const storedFileSchema = z.object({ id: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number(), createdAt: instant })

/**
 * The packing list PDF (stored on the shipment, shared with the site's floor, which prints it at the packing station).
 * B-W2a-48 (LOG-012): its number and version; `reused` when these contents were printed already (the same file again).
 */
const packingListAnswer = z.object({ file: storedFileSchema, version: z.number(), number: z.string(), reused: z.boolean() })
export type PackingListAnswer = z.infer<typeof packingListAnswer>

export function makePackingList(api: ApiClient, id: string): Promise<PackingListAnswer> {
  return api.post(`/shipping/shipments/${enc(id)}/packing-list`, { body: {}, schema: packingListAnswer })
}

// ---- packing in the office (the same routes as the floor's) --------------------------------------------------------------

const packingAnswer = z.object({ shipment: z.object({ id: z.string(), version: z.number(), status }) })

export interface Measures {
  grossWeightKg?: string | null
  lengthCm?: string | null
  widthCm?: string | null
  heightCm?: string | null
}

export function addParcel(api: ApiClient, id: string, version: number, measures: Measures = {}): Promise<{ parcelId: string }> {
  return api.post(`/shipping/packing/${enc(id)}/parcels`, { body: { version, ...measures }, schema: z.object({ parcelId: z.string() }) })
}

export function changeParcel(api: ApiClient, id: string, parcelId: string, version: number, measures: Measures): Promise<unknown> {
  return api.request('PATCH', `/shipping/packing/${enc(id)}/parcels/${enc(parcelId)}`, { body: { version, ...measures }, schema: packingAnswer })
}

export function removeParcel(api: ApiClient, id: string, parcelId: string, version: number): Promise<unknown> {
  return api.request('DELETE', `/shipping/packing/${enc(id)}/parcels/${enc(parcelId)}`, { query: { version }, schema: packingAnswer })
}

export function placeLine(api: ApiClient, id: string, lineId: string, version: number, parcelId: string | null, quantity?: number): Promise<unknown> {
  return api.request('PUT', `/shipping/packing/${enc(id)}/lines/${enc(lineId)}/parcel`, { body: { version, parcelId, ...(quantity ? { quantity } : {}) }, schema: packingAnswer })
}

/** Mark packed; owr-b-68 (BLOCKS D26, D27): with `override`, "Pack without weights" / "Pack anyway, the customer needs no marks". */
export function markPacked(api: ApiClient, id: string, version: number, override?: OverrideInput): Promise<unknown> {
  return api.post(`/shipping/packing/${enc(id)}/pack`, { body: { version, ...(override ? { override } : {}) }, schema: packingAnswer })
}

export function unpack(api: ApiClient, id: string, version: number): Promise<unknown> {
  return api.post(`/shipping/packing/${enc(id)}/unpack`, { body: { version }, schema: packingAnswer })
}

// ---- the DDT ------------------------------------------------------------------------------------------------------------------

const addressSchema = z.object({ line1: z.string(), line2: z.string().nullable().optional(), postalCode: z.string(), city: z.string(), province: z.string().nullable().optional(), country: z.string() })
const partySchema = z.object({ name: z.string(), address: addressSchema.nullable(), vatNumber: z.string().nullable().optional(), fiscalCode: z.string().nullable().optional() })

const printedSchema = {
  documentDate: z.string(),
  reason: z.string(),
  reasonText: z.string().nullable(),
  transportBy,
  carrier: z.object({ name: z.string(), address: addressSchema.nullable().optional(), vatNumber: z.string().nullable().optional() }).nullable(),
  startAt: instant,
  appearance: z.string(),
  packages: z.number(),
  grossWeightKg: z.string(),
  netWeightKg: z.string().nullable(),
  freight: z.enum(DDT_FREIGHT).nullable(),
  sender: partySchema,
  recipient: partySchema,
  destination: addressSchema.extend({ name: z.string().nullable().optional() }).nullable(),
  lines: z.array(
    z.object({
      seq: z.number(),
      code: z.string().nullable(),
      description: z.string(),
      quantity: z.string(),
      uom: z.string(),
      size: z.string(),
      batchNumber: z.string().nullable(),
      serials: z.array(z.string()),
    }),
  ),
  documentRefs: z.array(z.object({ kind: z.string(), number: z.string(), date: z.string().nullable().optional() })),
  remarks: z.string().nullable(),
}
export const draftSchema = z.object(printedSchema)
export type DdtDraft = z.infer<typeof draftSchema>

export const ddtSchema = z.object({
  id: z.string(),
  number: z.string(),
  status: z.enum(['LIVE', 'CANCELLED']),
  ...printedSchema,
  shipmentId: z.string(),
  shipmentNumber: z.string(),
  issuedAt: instant,
  cancellation: z.object({ id: z.string(), reason: z.string(), cancelledAt: instant }).nullable(),
  fileId: z.string().nullable(),
})
export type Ddt = z.infer<typeof ddtSchema>

/** What the office says on a DDT; everything else comes from the shipment, its order, its parcels and the company. */
export interface DdtRequest {
  version?: number
  reason?: ShipmentDdtReason
  reasonText?: string | null
  carrier?: { name: string; vatNumber?: string | null } | null
  startAt?: string | null
  appearance?: string | null
  netWeightKg?: string | null
  freight?: 'FREE' | 'FORWARD' | null
  remarks?: string | null
  /** The goods leave now: PACKED → SHIPPED in the same command (own van, customer pickup). */
  ship?: boolean
}

export const previewSchema = z.object({
  draft: draftSchema,
  problems: z.array(sentence),
  expectedNumber: z.string().nullable(),
  language: z.string(),
})
export type DdtPreview = z.infer<typeof previewSchema>

export function previewDdt(api: ApiClient, shipmentId: string, body: DdtRequest, signal?: AbortSignal): Promise<DdtPreview> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/ddt/preview`, { body, schema: previewSchema, signal })
}

/** The draft as a PDF with the "SAMPLE" banner: stored nowhere, no number used. */
export function previewDdtPdf(api: ApiClient, shipmentId: string, body: DdtRequest, signal?: AbortSignal): Promise<Uint8Array> {
  return api.bytes(`/shipping/shipments/${enc(shipmentId)}/ddt/preview/pdf`, { method: 'POST', body, signal })
}

export const issueAnswerSchema = z.object({
  ddt: ddtSchema,
  shipment: z.object({ id: z.string(), number: z.string(), status, version: z.number() }),
  file: z.object({ id: z.string() }).nullable(),
  pdfProblem: z.string().nullable(),
})
export type IssueAnswer = z.infer<typeof issueAnswerSchema>

export function issueDdt(api: ApiClient, shipmentId: string, body: DdtRequest, idempotencyKey: string): Promise<IssueAnswer> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/ddt`, { body, schema: issueAnswerSchema, idempotencyKey })
}

/** What became of "Ask again": a new yes is asked · one is asked already · nothing holds the goods any more. */
export const CREDIT_ASKED = ['ASKED', 'WAITS', 'FREE'] as const
export type CreditAsked = (typeof CREDIT_ASKED)[number]
/** POST /shipping/shipments/:id/ask-credit (shipping.manage): goods held for credit, the yes asked; again after a no with a word (null: the first time). */
export const askCredit = (api: ApiClient, shipmentId: string, note: string | null, idempotencyKey: string): Promise<CreditAsked> =>
  api.post(`/shipping/shipments/${enc(shipmentId)}/ask-credit`, { body: note === null ? {} : { note }, schema: z.object({ answer: z.enum(CREDIT_ASKED) }), idempotencyKey }).then(({ answer }) => answer)

// F-OS-203 (B-OS-014): + the time the goods really left and why, when it is not now (record/hand-over.ts handOverBody).
// owb-ss3 (settle L2): + the warnings the person read and goes on with (`overrides`: a payment due before shipping is still open);
// without them such a hand-over answers 409 WARNINGS (record/doors.ts handOverWarningsOf).
// owr-ov-d1 (BLOCKS D15): `override` — "The papers travel": PPE papers not on file passed with the reason (the override kit).
export function shipShipment(api: ApiClient, shipmentId: string, version: number, at: { readonly shippedAt?: string; readonly reason?: string; readonly overrides?: readonly OrderWarningKind[]; readonly override?: OverrideInput } = {}): Promise<Shipment> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/ship`, { body: { version, ...at }, schema: oneShipment }).then((answer) => answer.shipment)
}

// ---- owr-b-69 (BLOCKS D44, D47; the Owner 12-04: everything may be overridden, with a reason) -----------------------------------------
// "Undo shipped…" (SHIPPED → PACKED, shipping.ship.undo) and "Undo delivered / returned…" (DELIVERED or RETURNED → SHIPPED,
// shipping.delivery.undo). Without `override` the API answers 409 override/SHIP_UNDO or override/DELIVERY_UNDO ("Do it anyway…"); a hard
// stop (made elsewhere, the next day, an invoiced DDT, a carrier scan, a day's sheet signed, a received return) is a plain 409 in its words.

const undoAnswerSchema = z.object({ shipment: z.object({ id: z.string(), number: z.string(), status, version: z.number() }), words: z.string() })
export type UndoAnswer = z.infer<typeof undoAnswerSchema>

/** One undo door before the press: offered (the person's right and a status it undoes); held: the act's own first stop in the API's words. */
const undoDoorSchema = z.object({ offered: z.boolean(), held: z.string().nullable() })
/** Of the leaving: the day it left when that is not today, and whether the customer was told that it left. */
const leftDoorSchema = undoDoorSchema.extend({ stop: z.string().nullable().optional(), leftOn: z.string().nullable().optional(), told: z.boolean().optional(), filed: z.string().optional() })
export const undoReadSchema = z.object({ shipped: leftDoorSchema, delivered: undoDoorSchema.extend({ /* fetched goods: what stops them from being here again */ here: z.object({ stop: z.string().nullable() }).nullable().optional() }) })
export type UndoRead = z.infer<typeof undoReadSchema>

/** GET …/undo: the two undo doors of the shipment as they stand now (shipping.view). */
export function readUndo(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<UndoRead> {
  return api.get(`/shipping/shipments/${enc(shipmentId)}/undo`, { schema: undoReadSchema, signal })
}

/** Undo shipped: back to PACKED (the same day or later); `override` — the reason, sent again after "Do it anyway…". A new key for each send. */
export function undoShipped(api: ApiClient, shipmentId: string, version: number | null, override?: OverrideInput, idempotencyKey: string = newIdempotencyKey()): Promise<UndoAnswer> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/undo-shipped`, { body: { ...(version === null ? {} : { version }), ...(override ? { override } : {}) }, schema: undoAnswerSchema, idempotencyKey })
}

/** Undo delivered / returned: back to SHIPPED; `override` — the reason, sent again after "Do it anyway…". A new key for each send. */
export function undoDelivered(api: ApiClient, shipmentId: string, version: number | null, override?: OverrideInput, idempotencyKey: string = newIdempotencyKey()): Promise<UndoAnswer> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/undo-delivered`, { body: { ...(version === null ? {} : { version }), ...(override ? { override } : {}) }, schema: undoAnswerSchema, idempotencyKey })
}

/** Goods the customer fetched: their delivery and their leaving undone with one command, they are here again. `override` names both codes. */
export function undoFetched(api: ApiClient, shipmentId: string, override: OverrideInput, idempotencyKey: string = newIdempotencyKey()): Promise<UndoAnswer> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/undo-delivered`, { body: { here: true, override }, schema: undoAnswerSchema, idempotencyKey })
}

const ddtRowSchema = z.object({ id: z.string(), number: z.string(), documentDate: z.string(), status: z.enum(['LIVE', 'CANCELLED']), issuedAt: instant, cancelledAt: instant.nullable(), fileId: z.string().nullable() })
export type DdtRow = z.infer<typeof ddtRowSchema>

export function listDdts(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<DdtRow[]> {
  return api.get('/shipping/ddts', { query: { shipmentId, limit: 50 }, schema: z.object({ ddts: z.array(ddtRowSchema) }), signal }).then((answer) => answer.ddts)
}

export function getDdt(api: ApiClient, ddtId: string, signal?: AbortSignal): Promise<Ddt> {
  return api.get(`/shipping/ddts/${enc(ddtId)}`, { schema: z.object({ ddt: ddtSchema }), signal }).then((answer) => answer.ddt)
}

/** The issued DDT's PDF: a presigned GET (files.read too). */
export function ddtPdfLink(api: ApiClient, ddtId: string): Promise<z.infer<typeof presignedSchema>> {
  return api.get(`/shipping/ddts/${enc(ddtId)}/pdf`, { schema: z.object({ download: presignedSchema }) }).then((answer) => answer.download)
}

/** Prints a missing PDF of an issued DDT again (the DDT itself never changes). */
export function printDdtAgain(api: ApiClient, ddtId: string): Promise<unknown> {
  return api.post(`/shipping/ddts/${enc(ddtId)}/pdf`, { body: {}, schema: z.object({ file: z.object({ id: z.string() }) }) })
}

export const cancelAnswerSchema = z.object({
  ddt: ddtSchema,
  shipment: z.object({ id: z.string(), status, version: z.number(), needsDdt: z.boolean() }),
  draftInvoiceIds: z.array(z.string()),
  warning: z.string().nullable(),
})

export function annulDdt(api: ApiClient, ddtId: string, version: number, reason: string): Promise<z.infer<typeof cancelAnswerSchema>> {
  return api.post(`/shipping/ddts/${enc(ddtId)}/cancel`, { body: { version, reason }, schema: cancelAnswerSchema })
}

// ---- carrier labels and tracking -----------------------------------------------------------------------------------------------

const labelParcelSchema = z.object({
  parcelId: z.string(),
  seq: z.number(),
  version: z.number(),
  grossWeightKg: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  labelledAt: instant.nullable(),
  // B-W2b-F50 (B-W2b-390, LOG-035): a TEST label of test mode (made by the test carrier: sent to no carrier, not charged).
  test: z.boolean(),
  files: z.array(z.object({ fileId: z.string(), format: z.enum(['PDF', 'ZPL']), name: z.string() })),
  print: z.object({ jobId: z.string(), status: z.string(), createdAt: instant }).nullable(),
})
export const labelsSchema = z.object({
  labelPrinterId: z.string().nullable(),
  // B-W2b-F50: the site is in test mode (the buy makes TEST labels).
  testMode: z.boolean(),
  cutOff: z.object({ time: z.string(), at: instant, passed: z.boolean() }).nullable(),
  toLabel: z.number(),
  // owr-gh-s2-typed-tracking (glitch hunt C4, C5): the carrier is booked by hand (a tracking number typed): nothing to label.
  byHand: z.boolean().optional(),
  parcels: z.array(labelParcelSchema),
})
export type Labels = z.infer<typeof labelsSchema>

export function getLabels(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<Labels> {
  return api.get(`/shipping/shipments/${enc(shipmentId)}/labels`, { schema: labelsSchema, signal })
}

export const boughtSchema = labelsSchema.extend({
  outcomes: z.array(z.object({ parcelId: z.string(), seq: z.number(), ok: z.boolean(), problem: z.string().optional() })),
  problem: z.string().nullable(),
})
export type Bought = z.infer<typeof boughtSchema>

/** owr-ov-d1 (BLOCKS D41): `override` — "Buy anyway, the carrier decides": our carrier pre-check passed with the reason. */
export function buyLabels(api: ApiClient, shipmentId: string, version: number, idempotencyKey: string, override?: OverrideInput): Promise<Bought> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/labels`, { body: { version, ...(override ? { override } : {}) }, schema: boughtSchema, idempotencyKey })
}

export function printLabels(api: ApiClient, shipmentId: string): Promise<{ jobs: { jobId: string; parcelId: string; seq: number; status: string }[] }> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/labels/print`, { body: {}, schema: z.object({ jobs: z.array(z.object({ jobId: z.string(), parcelId: z.string(), seq: z.number(), status: z.string() })) }) })
}

/** A label file (PDF) to download: the generic files route (files.read). */
export function fileLink(api: ApiClient, fileId: string): Promise<z.infer<typeof presignedSchema>> {
  return api.get(`/files/${enc(fileId)}/download`, { schema: z.object({ download: presignedSchema }) }).then((answer) => answer.download)
}

export const trackingSchema = z.object({
  shipment: z.object({
    status,
    carrierName: z.string().nullable(),
    shippedAt: instant.nullable(),
    deliveredAt: instant.nullable(),
    returnedAt: instant.nullable(),
    /** B-W2b-F14: when the carrier expects to deliver (said at the label's purchase, moved by its tracking). */
    expectedDeliveryAt: instant.nullable().optional(),
  }),
  parcels: z.array(
    z.object({
      parcelId: z.string(),
      seq: z.number(),
      trackingNumber: z.string().nullable(),
      /** B-W2b-F14: the carrier's tracking page (https only). */
      trackingUrl: z.string().nullable().optional(),
      labelledAt: instant.nullable(),
      status: z.enum(TRACKING_STATUSES).nullable(),
      lastEventAt: instant.nullable(),
      // owr-gh-s2-test-carrier (glitch hunt C6): a TEST label: no carrier tracks it.
      test: z.boolean().optional(),
      /** A person received this box: `status` stays the carrier's. */
      received: z.boolean().optional(),
    }),
  ),
  // The boxes people received (box labels with a QR); absent: a server before it.
  boxes: z.object({ state: z.enum(BOX_STATES), received: z.number(), total: z.number() }).optional(),
  events: z.array(
    z.object({
      id: z.string(),
      parcelId: z.string().nullable(),
      seq: z.number().nullable(),
      status: z.enum(TRACKING_STATUSES),
      carrierStatusCode: z.string().nullable().optional(),
      description: z.string().nullable(),
      location: z.string().nullable(),
      occurredAt: instant,
      source: z.enum(['WEBHOOK', 'POLL', 'MANUAL']),
    }),
  ),
  problem: z.string().nullable(),
})
export type Tracking = z.infer<typeof trackingSchema>

export function getTracking(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<Tracking> {
  return api.get(`/shipping/shipments/${enc(shipmentId)}/tracking`, { schema: trackingSchema, signal })
}

// ---- the documents that travel, and the customer's link ------------------------------------------------------------------------

const travelFileSchema = z.object({ id: z.string(), originalName: z.string(), sizeBytes: z.number() })

export const travelDocumentSchema = z.object({
  key: z.string(),
  kind: z.enum(DOCUMENT_KINDS),
  state: z.enum(DOCUMENT_STATES),
  byLink: z.boolean(),
  style: z.object({ id: z.string(), code: z.string(), name: z.string(), revision: z.number().nullable() }).nullable(),
  wantedLanguage: z.string().nullable(),
  language: z.string().nullable(),
  fallback: z.boolean(),
  number: z.string().nullable(),
  date: z.string().nullable(),
  source: travelFileSchema.nullable(),
  copy: travelFileSchema.nullable(),
  message: z.string(),
})
export type TravelDocument = z.infer<typeof travelDocumentSchema>

const checkSchema = z.object({ code: z.string(), state: z.string(), blocks: z.array(z.string()), message: z.string(), words: bothWords.optional(), problems: z.array(sentence) }).transform(readersOwn)

export const documentLinkSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  state: z.enum(LINK_STATES),
  expiresAt: instant,
  maxUses: z.number(),
  uses: z.number(),
  lastUsedAt: instant.nullable(),
  revokedAt: instant.nullable(),
  createdAt: instant,
  automatic: z.boolean(),
})
export type DocumentLink = z.infer<typeof documentLinkSchema>

export const documentsSchema = z.object({
  languages: z.array(z.string()),
  documents: z.array(travelDocumentSchema),
  checks: z.array(checkSchema),
  blockers: z.array(checkSchema),
  warnings: z.array(sentence),
  counts: z.object({ attached: z.number(), toAttach: z.number(), missing: z.number() }),
  recipients: z.array(z.object({ contactId: z.string(), name: z.string(), email: z.string() })),
  links: z.array(documentLinkSchema),
})
export type Documents = z.infer<typeof documentsSchema>

export function getDocuments(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<Documents> {
  return api.get(`/shipping/shipments/${enc(shipmentId)}/documents`, { schema: z.object({ documents: documentsSchema }), signal }).then((answer) => answer.documents)
}

export function attachDocuments(api: ApiClient, shipmentId: string): Promise<{ attached: number; documents: Documents }> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/documents/attach`, { body: {}, schema: z.object({ attached: z.number(), documents: documentsSchema }) })
}

export const sentLinksSchema = z.object({
  links: z.array(z.object({ linkId: z.string(), email: z.string().nullable(), expiresAt: instant, maxUses: z.number(), delivery: z.string(), url: z.string().nullable() })),
  skipped: z.array(z.object({ email: z.string(), reason: z.enum(['SUPPRESSED', 'ALREADY_SENT', 'ASKED_RECENTLY']) })),
  attached: z.number(),
  documents: documentsSchema,
})
export type SentLinks = z.infer<typeof sentLinksSchema>

export function sendDocumentLink(api: ApiClient, shipmentId: string, body: { contactIds?: string[]; expiresInDays?: number }, idempotencyKey: string): Promise<SentLinks> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/documents/link`, { body, schema: sentLinksSchema, idempotencyKey })
}

// ---- B-W2a-48 (shipping every day): the backorder, the packing list's versions, the freight, void all, print, evidence ----

/** One size of an order line: ordered, closed short, shipped before, on other open shipments, on this one, still to ship. */
const sizeBackorderSchema = z.object({
  size: z.string(),
  ordered: z.number(),
  closedShort: z.boolean(),
  closed: z.number(),
  shipped: z.number(),
  open: z.number(),
  thisShipment: z.number(),
  netReleased: z.number(),
  onShipments: z.number(),
  backorder: z.number(),
  readyNow: z.number(),
  inProduction: z.number(),
})
export type SizeBackorder = z.infer<typeof sizeBackorderSchema>

const backorderTotalsSchema = z.object({ ordered: z.number(), closed: z.number(), shipped: z.number(), open: z.number(), thisShipment: z.number(), backorder: z.number(), readyNow: z.number(), inProduction: z.number() })
export type BackorderTotals = z.infer<typeof backorderTotalsSchema>

export const backorderSchema = z.object({
  order: z.object({ salesOrderId: z.string(), number: z.string(), status: z.string(), customerRef: z.string().nullable(), promiseDate: z.string().nullable() }),
  shipmentId: z.string().nullable(),
  lines: z.array(
    z.object({
      lineId: z.string(),
      seq: z.number(),
      styleCode: z.string(),
      styleName: z.string(),
      colourwayCode: z.string(),
      colourwayName: z.string(),
      closedShort: z.boolean(),
      closeShortReason: z.string().nullable(),
      sizes: z.array(sizeBackorderSchema),
      totals: backorderTotalsSchema,
    }),
  ),
  totals: backorderTotalsSchema,
  shipments: z.array(z.object({ id: z.string(), number: z.string(), status, shippedAt: instant.nullable() })),
})
export type Backorder = z.infer<typeof backorderSchema>

/** What of each order line and size this shipment takes, what left before and what stays behind (GET …/backorder?shipmentId=). */
export function orderBackorder(api: ApiClient, salesOrderId: string, shipmentId: string, signal?: AbortSignal): Promise<Backorder> {
  return api.get(`/shipping/orders/${enc(salesOrderId)}/backorder`, { query: { shipmentId }, schema: backorderSchema, signal })
}

export const packingListVersionSchema = z.object({ fileId: z.string(), version: z.number(), number: z.string(), language: z.string(), current: z.boolean(), parcels: z.number(), garments: z.number(), createdAt: instant })
export type PackingListVersion = z.infer<typeof packingListVersionSchema>

/** Every packing list printed for the shipment, newest first (`current`: it lists the parcels as they are now). */
export function listPackingLists(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<PackingListVersion[]> {
  return api.get(`/shipping/shipments/${enc(shipmentId)}/packing-lists`, { schema: z.object({ packingLists: z.array(packingListVersionSchema) }), signal }).then((answer) => answer.packingLists)
}

/** The freight charged, typed (minor units in the order's currency), or null: back to the site's rule (shipping.freight.manage + money.price). */
export function setFreight(api: ApiClient, shipmentId: string, version: number, freightCharge: number | null, idempotencyKey: string): Promise<{ version: number; freight: Freight }> {
  return api.request('PUT', `/shipping/shipments/${enc(shipmentId)}/freight`, { body: { version, freightCharge }, schema: z.object({ version: z.number(), freight: freightSchema }), idempotencyKey })
}

export const voidOutcomeSchema = z.object({ parcelId: z.string(), seq: z.number(), ok: z.boolean(), carrier: z.enum(['CANCELLED', 'QUEUED', 'NOT_SENT']).nullable(), problem: z.string().nullable() })
export const voidedSchema = labelsSchema.extend({ outcomes: z.array(voidOutcomeSchema), problem: z.string().nullable() })
export type Voided = z.infer<typeof voidedSchema>

/** Void every labelled parcel of the shipment (the carrier voids parcel by parcel; a parcel it already has keeps its label). */
export function voidLabels(api: ApiClient, shipmentId: string, version: number, reason: string, idempotencyKey: string): Promise<Voided> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/labels/void`, { body: { version, reason }, schema: voidedSchema, idempotencyKey })
}

const voidOneSchema = labelsSchema.extend({
  shipment: z.object({ version: z.number() }),
  voided: z.object({ parcelId: z.string(), seq: z.number(), carrier: z.enum(['CANCELLED', 'QUEUED', 'NOT_SENT']) }),
})
export type VoidedOne = z.infer<typeof voidOneSchema>

/** owr-b-68 (BLOCKS D42): ONE parcel's label voided — after the goods left (a label never scanned) with the override's reason. */
export function voidLabel(api: ApiClient, shipmentId: string, parcelId: string, version: number, reason: string, override: OverrideInput | undefined, idempotencyKey: string): Promise<VoidedOne> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/parcels/${enc(parcelId)}/label/void`, { body: { version, reason, ...(override ? { override } : {}) }, schema: voidOneSchema, idempotencyKey })
}

/** The live DDT's PDF on the site's document printer (shipping.pack; the printer is the site's shipping settings'). */
export function printDdtOf(api: ApiClient, shipmentId: string, idempotencyKey: string): Promise<{ jobs: { jobId: string; document: string; status: string }[] }> {
  return api.post(`/shipping/packing/${enc(shipmentId)}/documents/print`, { body: { documents: ['DDT'] }, schema: z.object({ jobs: z.array(z.object({ jobId: z.string(), document: z.string(), status: z.string() })) }), idempotencyKey })
}

export const evidencePaperSchema = z.object({ fileId: z.string(), kind: z.enum(EVIDENCE_KINDS), originalName: z.string(), contentType: z.string(), sizeBytes: z.number(), status: z.string(), createdAt: instant })
export type EvidencePaper = z.infer<typeof evidencePaperSchema>

/** The intra-EU transport evidence (art. 41 DL 331/1993): its state, the papers on file. The API's `need`/`missing` are English. */
export const evidenceSchema = z.object({
  shipmentId: z.string(),
  number: z.string(),
  shipmentStatus: z.string(),
  version: z.number(),
  status: z.enum(EVIDENCE_STATUSES),
  completedAt: instant.nullable(),
  completedById: z.string().nullable(),
  note: z.string().nullable(),
  neededBySale: z.boolean(),
  toCountry: z.string().nullable().optional(),
  /** Asked again for goods that left later: papers filed until then prove nothing of them. */
  papersCountSince: z.string().nullable().optional(),
  /** Pieces that went on their own and are not proven yet: of whom a paper is still to come. */
  toProve: z.array(z.object({ partId: z.string(), name: z.string().nullable(), city: z.string().nullable(), country: z.string().nullable(), pieces: z.number(), sentAt: z.string() })).optional(),
  papers: z.array(evidencePaperSchema),
})
export type Evidence = z.infer<typeof evidenceSchema>
const oneEvidence = z.object({ evidence: evidenceSchema })

export function getEvidence(api: ApiClient, shipmentId: string, signal?: AbortSignal): Promise<Evidence> {
  return api.get(`/shipping/shipments/${enc(shipmentId)}/evidence`, { schema: oneEvidence, signal }).then((answer) => answer.evidence)
}

/** One paper (a signed CMR, the carrier's invoice, its proof of delivery, another): announce, send the bytes, confirm. */
export async function filePaper(api: ApiClient, shipmentId: string, kind: EvidenceKind, file: File, idempotencyKey: string): Promise<Evidence> {
  const bytes = await file.arrayBuffer()
  const announced = await api.post(`/shipping/shipments/${enc(shipmentId)}/evidence/papers`, {
    body: { kind, originalName: file.name || 'paper.pdf', contentType: file.type || 'application/pdf', sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) },
    schema: z.object({ file: z.object({ id: z.string() }), upload: presignedSchema }),
    idempotencyKey,
  })
  await putToStore(announced.upload, bytes)
  return api.post(`/shipping/shipments/${enc(shipmentId)}/evidence/papers/${enc(announced.file.id)}/complete`, { body: {}, schema: z.object({ evidence: evidenceSchema }), idempotencyKey: `${idempotencyKey}:complete` }).then((answer) => answer.evidence)
}

export function completeEvidence(api: ApiClient, shipmentId: string, version: number, note: string | null): Promise<Evidence> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/evidence/complete`, { body: { version, note }, schema: oneEvidence }).then((answer) => answer.evidence)
}

export function reopenEvidence(api: ApiClient, shipmentId: string, version: number, reason: string): Promise<Evidence> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/evidence/reopen`, { body: { version, reason }, schema: oneEvidence }).then((answer) => answer.evidence)
}

export function setEvidenceNeeded(api: ApiClient, shipmentId: string, version: number, needed: boolean, reason: string): Promise<Evidence> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/evidence/needed`, { body: { version, needed, reason }, schema: oneEvidence }).then((answer) => answer.evidence)
}
