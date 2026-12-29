import { z } from 'zod'
import { defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { DOCUMENT_LANGUAGES } from '@nexus/factory-domain/documents/model'
import { JOIN_PROBLEM_CODES, MAX_LINES_PER_REQUEST } from '@nexus/factory-domain/shipping/shipments'
import { fileView } from '../../../platform/files/contract'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { TRANSPORT_EVIDENCE_STATUSES } from '@nexus/factory-domain/shipping/evidence/evidence'
import { FREIGHT_RULES, MAX_FREIGHT } from '@nexus/factory-domain/shipping/shipments/freight'
import { CARRIER_RETURN_STATES } from '@nexus/factory-domain/shipping/shipments/stock'
import { TRANSPORT_MODES } from '@nexus/factory-domain/shipping/shipments/transport'
import { LEG_STATES } from '@nexus/factory-domain/shipping/warehouse-leg/rules'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { freightSchema, oneShipment, shipmentOrdersSchema, shipmentSchema, statusSchema, transportBySchema } from '../views'
// B-W2b-386: the ready list's ship-by day, cut-off and risk.
import { businessDate as businessDateSchema } from '@nexus/factory-domain/core/contracts'
import { AT_RISK_MINUTES_RANGE, QUEUE_RISKS } from '@nexus/factory-domain/shipping/queue/risk'
import { queueCutOffSchema } from '../queue/contract'
import { lineShipToView } from '../../sales/portal-ordering/grid-schemas' // s2-lines-tabs (D8)

/**
 * The office's shipments (LOG-001, LOG-002, LOG-039; A2 SCR-066, SCR-067): what is released and not yet shipped, the
 * shipments list and record, planning a DRAFT from a sales order, its lines and delivery details, cancelling it, and its
 * packing list. A version is the edit-conflict guard (COL-078): the shipment's version as read.
 */

const version = z.number().int().min(1).optional()
const garments = () => z.number().int().min(1).max(100_000)
const lineInput = input({ workOrderSizeId: id(), quantity: garments() })

/** B-OP-040 / B-OP-070: may it join (ship together): allowed, or why not (factory-domain joinProblems, the first reason). */
export const joinVerdictSchema = output({
  allowed: z.boolean(),
  /** F-OP-121 (lead addition): the first reason's code — the screens word it (it + en); `why` stays the API's English sentence. */
  code: z.enum(JOIN_PROBLEM_CODES).nullable(),
  why: z.string().nullable(),
})

export const readyContract = defineContract({
  querystring: input({
    siteId: id().optional(),
    salesOrderId: id().optional(),
    /**
     * B-OP-070 (order page N6, "ship together"): with salesOrderId, beside that order the SAME customer's other open orders
     * with released garments, each with `shipsWith` (never another customer's order).
     */
    together: z.enum(['1', '0']).optional(),
    /**
     * owr-b-68 (BLOCKS D22, D45): '1' — also the garments of a BATCH style not released yet (each cell's `beforeRelease`), for a
     * person with shipping.unreleased.override over the cell; without the right it is never answered (no such garment listed).
     */
    unreleased: z.enum(['1', '0']).optional(),
    partyId: id().optional(),
    /** B-W2a-48: a page of orders at a time (by number); the cursor is the last order of the page before. */
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
    // B-W2b-386: minutes before the cut-off from which garments due today and on no shipment are at risk (default 120).
    warnMinutes: z.coerce.number().int().min(AT_RISK_MINUTES_RANGE.min).max(AT_RISK_MINUTES_RANGE.max).optional(),
    /** N33: the filter bar of Ready to ship. */
    f: filterTerm(),
  }),
  response: {
    200: output({
      orders: z.array(
        output({
          // B-W2b-386 (LOG-018, LOG-110): the earliest ship-by day of its released garments, at the site of those garments,
          // with that site's cut-off today; its risk against them (released garments due and on no shipment yet).
          shipBy: output({ day: businessDateSchema(), siteId: id(), cutOff: queueCutOffSchema.nullable() }).nullable(),
          risk: z.enum(QUEUE_RISKS),
          salesOrderId: id(),
          number: z.string(),
          customerRef: z.string().nullable(),
          status: z.string(),
          companyId: id(),
          partyId: id(),
          // F1 (owr-f1-a): + the trade name (additive) — the ship window says the customer's SHORT name, as every order screen does.
          party: output({ code: z.string(), legalName: z.string(), tradeName: z.string().nullable() }),
          /** owb-ss-lm1a (look match, ship.js "2 of 2 pieces ready"): every garment the order asks for (its goods lines; a fee is none). */
          ordered: z.number().int(),
          /** Where its shipments go: the name and the town of the order's own delivery address. */
          goesTo: output({ name: z.string().nullable(), city: z.string().nullable() }).nullable(),
          /** B-OP-070: with together=1, may this order ship with the asked one (joinProblems against it); null: the asked order itself, or no together. */
          shipsWith: joinVerdictSchema.nullable(),
          cells: z.array(
            output({
              workOrderSizeId: id(),
              workOrderId: id(),
              workOrderNumber: z.string(),
              batchNumber: z.string().nullable(),
              siteId: id(),
              salesOrderLineId: id(),
              lineSeq: z.number().int(),
              /** s2-lines-tabs (D8): its line's own delivery address ("line 2 → Rider 7 Milano"); null: as the order. No split is made by it. */
              lineShipTo: lineShipToView.nullable().optional(),
              styleCode: z.string(),
              styleName: z.string(),
              colourwayCode: z.string(),
              colourwayName: z.string(),
              size: z.string(),
              /** The cell's pieces (the work order's plan). */
              pieces: z.number().int(),
              released: z.number().int(),
              reversed: z.number().int(),
              /** On shipments that are not CANCELLED (DRAFT and PACKED ones too). */
              onShipments: z.number().int(),
              /** Released less reversed less on shipments: what a new line can take. */
              shippable: z.number().int(),
              /** B-W2a-48: of those, garments its work order has in finished goods (they leave from stock). */
              inStock: z.number().int(),
              /**
               * owr-b-68 (BLOCKS D22, D45): with unreleased=1 and the right, a BATCH cell's garments not released yet and on no shipment
               * (its pieces less the larger of its releases and what shipments hold): they ship before their release with a reason
               * (SHIP_UNRELEASED). 0 otherwise.
               */
              beforeRelease: z.number().int(),
              serialTracked: z.boolean(),
              /** B-W2b-386: the current promise of its line and size (null: none known). */
              shipBy: businessDateSchema().nullable(),
              /** Pieces of this line and size a customer asked for as a package and that lie on no shipment yet (`seq`: "Package 7"). */
              promised: z.array(output({ packageId: id(), seq: z.number().int().nullable(), quantity: z.number().int() })),
            }),
          ),
        }),
      ),
      nextCursor: id().nullable(),
    }),
  },
})

export const listShipmentsContract = defineContract({
  querystring: input({
    status: statusSchema.optional(),
    /** The ship-today queue (SCR-066): the shipments that have not left yet (DRAFT and PACKED). */
    open: z.enum(['true', 'false']).optional(),
    /** Part of the shipment's or its sales order's number, the customer PO, the customer's name, or a tracking number. */
    q: z.string().trim().max(64).optional(),
    siteId: id().optional(),
    salesOrderId: id().optional(),
    partyId: id().optional(),
    /** B-W2a-48 (LOG-090): the transport evidence's state; `open` = AWAITED or PARTIAL. */
    evidence: z.enum([...TRANSPORT_EVIDENCE_STATUSES, 'open']).optional(),
    /** N33: the filter bar. */
    f: filterTerm(),
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: {
    200: output({
      shipments: z.array(
        output({
          id: id(),
          number: z.string(),
          status: statusSchema,
          version: z.number().int(),
          companyId: id(),
          siteId: id(),
          partyId: id(),
          partyName: z.string(),
          /** owr-s3-fin2 (prototype ship.js:56 "To Seed Racing"): the customer's short name; null: none. */
          partyTradeName: z.string().nullable(),
          salesOrderId: id(),
          salesOrderNumber: z.string(),
          /** B-OP-041 (N6): every order it carries (its lines' orders), the first (salesOrderId) first. */
          salesOrders: shipmentOrdersSchema,
          transportBy: transportBySchema,
          carrierCode: z.string().nullable(),
          carrierName: z.string().nullable(),
          serviceCode: z.string().nullable(),
          /** Where it goes, as sent (the ship-to snapshot): city and country; B-W2b-GF2: and the postal code. */
          shipTo: output({ city: z.string().nullable(), country: z.string().nullable(), postalCode: z.string().nullable(), /* owr-s3-fin2: the name on the parcel */ name: z.string().nullable() }),
          /** The country it leaves from (its site's). */
          leavesFrom: z.string(),
          lines: z.number().int(),
          garments: z.number().int(),
          parcels: z.number().int(),
          /** The parcels' gross weights added up (kg, a decimal string); null while a parcel is not weighed. */
          grossWeightKg: z.string().nullable(),
          /** Parcels with a carrier label, and the first tracking numbers (by parcel). */
          labelled: z.number().int(),
          trackingNumbers: z.array(z.string()),
          /** B-OS-023: the numbers typed by hand where no label tracks it — the shipment's, then its parcels' (the first three). */
          typedTrackingNumbers: z.array(z.string()),
          /** The courier's page that follows it (https only); null: none is known. */
          trackingLink: z.string().nullable(),
          /** The live DDT (none: not issued, or cancelled and not replaced yet). */
          ddt: output({ id: id(), number: z.string() }).nullable(),
          /** Whether a DDT travels with it (false: an immediate invoice does, or none is needed). */
          ddtRequired: z.boolean(),
          /** It travels with its invoice instead of a note, and the invoice is made: once it left it is not taken back. */
          invoiceTravels: z.boolean(),
          /** Packed, and its note says another day than today at the site: a new one is offered when it leaves. */
          noteDay: z.string().nullable(),
          /** The package a customer asked for that it carries, by the customer's own number; null: the office planned it. */
          package: output({ id: id(), seq: z.number().int().nullable() }).nullable(),
          packedAt: instant().nullable(),
          shippedAt: instant().nullable(),
          cancelledAt: instant().nullable(),
          createdAt: instant(),
          /** B-W2a-48 (LOG-105): the freight charged (the order's currency, minor units; null: not decided yet). */
          freightCharge: money.price(z.number().int().nullable()),
          currency: z.string(),
          /** B-W2a-48 (LOG-090). */
          transportEvidence: z.enum(TRANSPORT_EVIDENCE_STATUSES),
          /** owr-s3-fin2 (prototype ship.js:136-140 shRow): a hold in force (the red "On hold" flag). */
          held: z.boolean(),
          /** That hold is the system's own for the credit limit, and no other: "It left" asks for the yes, or says who said no. */
          waitsForCredit: z.boolean(),
          deliveredAt: instant().nullable(),
          expectedDeliveryAt: instant().nullable(),
          /** owr-s3-fin2: the leg to our warehouse (its name, where it is now, when it arrived, when it was sent on); null: none. */
          leg: output({ warehouseName: z.string(), state: z.enum(LEG_STATES), /** Pieces of it left our warehouse on their own: each arrives by itself. */ apart: z.boolean(), arrivedAt: instant().nullable(), forwardedAt: instant().nullable() }).nullable(),
          /** owr-s3-fin2 (ship.js:56 "Directly to X"): it goes straight to the brand's own customer (the order's delivery address). */
          deliverDirectly: z.boolean(),
          /** Sent on from our warehouse: the boxes whose new label, with the customer's address, did not come out. */
          newLabelsMissing: z.array(z.number().int()),
        }),
      ),
      nextCursor: id().nullable(),
    }),
  },
})

const shipmentParams = input({ shipmentId: id() })
const lineParams = input({ shipmentId: id(), lineId: id() })

export const getShipmentContract = defineContract({ params: shipmentParams, response: { 200: oneShipment } })

export const createShipmentContract = defineContract({
  body: input({
    salesOrderId: id(),
    /**
     * B-OP-040 (order page N6): every order of the new shipment, the first = salesOrderId; the others are orders of the same
     * customer that may join it (by the join rules; B-OP-047: N6 on).
     */
    salesOrderIds: z.array(id()).min(1).max(20).optional(),
    /** The site the goods leave from; default the one site of the lines' work order cells. */
    siteId: id().optional(),
    /** A delivery address of the order's party; default the order's ship-to. */
    shipToAddressId: id().optional(),
    /** Defaults: the site's shipping settings. */
    transportBy: transportBySchema.optional(),
    carrierCode: z.string().trim().max(64).nullish(),
    serviceCode: z.string().trim().max(128).nullish(),
    internalNote: z.string().trim().max(2000).nullish(),
    lines: z.array(lineInput).max(MAX_LINES_PER_REQUEST).optional(),
    /**
     * owb- (order workflow, S3 ss1 step 1.2; settle L5): where it goes — the customer (default: the order's ship-to, or
     * shipToAddressId), or one of OUR warehouses first (a WAREHOUSE site of the order's company; then no shipToAddressId): the
     * shipment's ship-to is the warehouse's address and its leg is planned in the same command.
     */
    destination: z.discriminatedUnion('kind', [input({ kind: z.literal('CUSTOMER') }), input({ kind: z.literal('OUR_WAREHOUSE'), siteId: id() })]).optional(),
    /** owr-ov-d2 (BLOCKS D23): overs — more of a size than its order line ordered — with the reason (the override kit). */
    override: overrideField().optional(),
  }),
  // owb- (S3 ss1): + the leg planned with it (null: straight to the customer).
  response: { 201: output({ shipment: shipmentSchema, leg: output({ warehouseSiteId: id() }).nullable() }) },
})

export const updateShipmentContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    shipToAddressId: id().optional(),
    transportBy: transportBySchema.optional(),
    carrierCode: z.string().trim().max(64).nullish(),
    serviceCode: z.string().trim().max(128).nullish(),
    internalNote: z.string().trim().max(2000).nullish(),
    /** B-W2b-19 (Intrastat): the mode of transport, until the shipment is cancelled (after it left too); null clears it. */
    transportMode: z.enum(TRANSPORT_MODES).nullish(),
  }),
  response: { 200: oneShipment },
})

export const addLinesContract = defineContract({
  params: shipmentParams,
  // owr-ov-d2 (BLOCKS D23): `override` — overs, with the reason (the override kit).
  body: input({ version, lines: z.array(lineInput).min(1).max(MAX_LINES_PER_REQUEST), override: overrideField().optional() }),
  response: { 200: oneShipment },
})

export const changeLineContract = defineContract({
  params: lineParams,
  // owr-ov-d2 (BLOCKS D23): `override` — overs, with the reason (the override kit).
  body: input({ version, quantity: garments(), override: overrideField().optional() }),
  response: { 200: oneShipment },
})

export const removeLineContract = defineContract({
  params: lineParams,
  querystring: input({ version: z.coerce.number().int().min(1).optional() }),
  response: { 200: oneShipment },
})

export const cancelShipmentContract = defineContract({
  params: shipmentParams,
  body: input({ version, reason: z.string().trim().min(1).max(500) }),
  response: { 200: oneShipment },
})

export const packingListContract = defineContract({
  params: shipmentParams,
  body: input({ language: z.enum(DOCUMENT_LANGUAGES).optional() }),
  response: {
    201: output({
      file: fileView,
      layout: z.string(),
      /** B-W2a-48 (LOG-012): the packing list's version and number; `reused` when these contents were printed already. */
      version: z.number().int(),
      number: z.string(),
      reused: z.boolean(),
    }),
  },
})

// ---- B-W2a-48: shipping every day -----------------------------------------------------------------------------------

const packingListVersion = output({
  fileId: id(),
  version: z.number().int(),
  number: z.string(),
  language: z.enum(DOCUMENT_LANGUAGES),
  /** It lists the shipment's parcels and garments as they are now. */
  current: z.boolean(),
  parcels: z.number().int(),
  garments: z.number().int(),
  createdAt: instant(),
})

export const packingListsContract = defineContract({
  params: shipmentParams,
  response: { 200: output({ shipmentId: id(), number: z.string(), packingLists: z.array(packingListVersion) }) },
})

const sizeBackorder = output({
  size: z.string(),
  ordered: z.number().int(),
  closedShort: z.boolean(),
  closed: z.number().int(),
  shipped: z.number().int(),
  open: z.number().int(),
  thisShipment: z.number().int(),
  netReleased: z.number().int(),
  onShipments: z.number().int(),
  backorder: z.number().int(),
  readyNow: z.number().int(),
  inProduction: z.number().int(),
})

const backorderTotals = output({
  ordered: z.number().int(),
  closed: z.number().int(),
  shipped: z.number().int(),
  open: z.number().int(),
  thisShipment: z.number().int(),
  backorder: z.number().int(),
  readyNow: z.number().int(),
  inProduction: z.number().int(),
})

const backorderOrder = output({
  salesOrderId: id(),
  number: z.string(),
  status: z.string(),
  companyId: id(),
  partyId: id(),
  party: output({ code: z.string(), legalName: z.string() }),
  customerRef: z.string().nullable(),
  promiseDate: z.iso.date().nullable(),
})

export const orderBackorderContract = defineContract({
  params: input({ salesOrderId: id() }),
  querystring: input({ shipmentId: id().optional() }),
  response: {
    200: output({
      order: backorderOrder,
      shipmentId: id().nullable(),
      lines: z.array(
        output({
          lineId: id(),
          seq: z.number().int(),
          kind: z.string(),
          styleCode: z.string(),
          styleName: z.string(),
          colourwayCode: z.string(),
          colourwayName: z.string(),
          closedShort: z.boolean(),
          closeShortReason: z.string().nullable(),
          /**
           * s2-lines-tabs (D8): the line's own delivery address, when it does not go where the order goes ("line 2 → Rider 7 Milano"); null: as
           * the order. Said only: no shipment is split by it (Split does that by hand).
           */
          shipTo: lineShipToView.nullable().optional(),
          sizes: z.array(sizeBackorder),
          totals: notMoney(backorderTotals),
        }),
      ),
      totals: notMoney(backorderTotals),
      words: z.string().nullable(),
      shipments: z.array(output({ id: id(), number: z.string(), status: statusSchema, shippedAt: instant().nullable() })),
    }),
  },
})

export const backordersContract = defineContract({
  querystring: input({
    siteId: id().optional(),
    partyId: id().optional(),
    q: z.string().trim().max(64).optional(),
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: { 200: output({ orders: z.array(backorderOrder.extend({ totals: notMoney(backorderTotals), words: z.string().nullable() })), nextCursor: id().nullable() }) },
})

const freightRuleView = output({
  rule: z.enum(FREIGHT_RULES),
  /** In the company's currency, minor units. */
  amount: money.price(z.number().int().nullable()),
  /** The order's net value from which it ships free; null: never free. */
  freeFrom: money.price(z.number().int().nullable()),
  currency: z.string(),
  version: z.number().int(),
  updatedAt: instant(),
})

const siteFreight = output({ site: output({ id: id(), companyId: id(), code: z.string(), name: z.string() }), freight: freightRuleView.nullable() })

export const getFreightRuleContract = defineContract({ params: input({ siteId: id() }), response: { 200: siteFreight } })

export const saveFreightRuleContract = defineContract({
  params: input({ siteId: id() }),
  body: input({
    /** The site's shipping settings' version as read. */
    version: z.number().int().min(1).optional(),
    rule: z.enum(FREIGHT_RULES),
    amount: money.price(z.number().int().min(0).max(MAX_FREIGHT).nullish()),
    freeFrom: money.price(z.number().int().min(0).max(MAX_FREIGHT).nullish()),
  }),
  response: { 200: siteFreight },
})

export const setFreightContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    /** Minor units in the order's currency; null: back to the site's rule. */
    freightCharge: money.price(z.number().int().min(0).max(MAX_FREIGHT).nullable()),
  }),
  response: { 200: output({ shipmentId: id(), number: z.string(), status: statusSchema, version: z.number().int(), freight: freightSchema }) },
})

// ---- B-W2b-19: shipping follow-ups ---------------------------------------------------------------------------------

export const setFreightCostContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    /** What the carrier charged us (its invoice), minor units of `currency`; null clears it. A cost: the grain wall refuses it without money.cost. */
    freightCost: money.cost(z.number().int().min(0).max(MAX_FREIGHT).nullable()),
    /** ISO 4217; default the company's currency. */
    currency: z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 currency code.').optional(),
  }),
  response: { 200: output({ shipmentId: id(), number: z.string(), status: statusSchema, version: z.number().int(), freight: freightSchema }) },
})

const carrierReturnView = output({
  shipmentId: id(),
  number: z.string(),
  status: statusSchema,
  version: z.number().int(),
  returnedAt: instant().nullable(),
  /** NOT_RETURNED; AWAITED once the carrier's tracking says RETURNED; RECEIVED once its garments are back in finished goods. */
  state: z.enum(CARRIER_RETURN_STATES),
  garments: z.number().int(),
  cells: z.array(output({ cellId: id(), label: z.string(), garments: z.number().int() })),
  receivedAt: instant().nullable(),
  receivedById: id().nullable(),
  /** The finished-goods place they went back into (null: none did). */
  locationId: id().nullable(),
  /** The protective garments of an opened parcel, and the hold place where they wait for Quality. */
  onHold: output({ garments: z.number().int(), locationId: id() }).nullable(),
  /** The protective garments in it: with one, the write asks if the parcel came back closed and whole. */
  protective: z.number().int(),
  holdPlaces: z.array(output({ id: id(), code: z.string(), name: z.string() })),
  defaultHoldLocationId: id().nullable(),
  moveIds: z.array(id()),
  /** The site's finished-goods places, and its one finished-goods location (the default). */
  places: z.array(output({ id: id(), code: z.string(), name: z.string() })),
  defaultLocationId: id().nullable(),
})

export const getCarrierReturnContract = defineContract({ params: shipmentParams, response: { 200: output({ carrierReturn: carrierReturnView }) } })

export const receiveCarrierReturnContract = defineContract({
  params: shipmentParams,
  body: input({
    version,
    /** A finished-goods place of the shipment's site; default its one finished-goods location. */
    locationId: id().optional(),
    /** Closed and whole? Required when a protective garment is in it; false: those go to `holdLocationId` and wait for Quality. */
    whole: z.boolean().optional(),
    /** A hold place of the site; default its usual one. */
    holdLocationId: id().optional(),
    note: z.string().trim().max(500).nullish(),
    /** B-W2a-F8: why the moves go into a SOFT-locked month. */
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 201: output({ carrierReturn: carrierReturnView, valued: z.boolean() }) },
})

// ---- B-OP-040 (order page N6, lines-derived): several orders of one customer on one shipment (on: B-OP-047) ---------

export const shipmentOrderCandidatesContract = defineContract({
  params: shipmentParams,
  response: {
    200: output({
      shipmentId: id(),
      number: z.string(),
      /** The shipment's customer's other open orders (never another customer's), each with its verdict. */
      orders: z.array(output({ salesOrderId: id(), number: z.string(), customerRef: z.string().nullable(), status: z.string(), joinable: joinVerdictSchema })),
    }),
  },
})

export const joinableShipmentsContract = defineContract({
  querystring: input({ salesOrderId: id() }),
  response: {
    200: output({
      salesOrderId: id(),
      number: z.string(),
      /** The order's customer's DRAFT shipments it is not on yet, each with its verdict. */
      shipments: z.array(output({ shipmentId: id(), number: z.string(), status: statusSchema, siteId: id(), joinable: joinVerdictSchema })),
    }),
  },
})
