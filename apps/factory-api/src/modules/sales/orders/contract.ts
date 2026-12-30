import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { z } from 'zod'
import { lineLayoutView, lineShipToRead, lineStateOut } from '../portal-ordering/grid-schemas' // s2-grid, s2-lines-tabs
import { businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { LINK_STATES } from '@nexus/factory-domain/links/purposes'
import { PARTY_TAX_MODES } from '@nexus/factory-domain/parties/tax'
import { DAILY_ORDER_ACTIONS } from '@nexus/factory-domain/sales/orders/daily'
import { MAX_REASON, ORDER_ACTIONS, SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
// B-TH-017: None / Part / All (rule C8).
import { INVOICED_STATES } from '@nexus/factory-domain/sales/orders/invoiced'
import { MAX_TEXT, ORDER_FEE_KINDS, SALES_LINE_KINDS, STORED_DEPOSIT_KINDS } from '@nexus/factory-domain/sales/quotes/quotes' // owr-s2-9b: + ORDER_FEE_KINDS
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules' // owr-a-f15b (W10): a line's kind
import { ORDER_SORTS } from './sort' // B-TH-057
// B-TH-058 / B-TH-059: the office's priority levels, the customer's own urgency (read-only).
import { SALES_ORDER_PRIORITY_LEVELS } from '@nexus/factory-domain/sales/orders-depth/rules'
// B-SA-012: why a waiting order waits.
import { WAIT_WORDS, type WaitReason } from '@nexus/factory-domain/sales/orders-depth/rules'
import { CUSTOMER_URGENCIES } from './customer-urgency'
import { pictureIds, smallPicturesView } from '../../product/images/small-pictures-answer' // B-SA-011
// B-SA-070: the production columns of a row (the customer's Work tab).
import { BRAND_HEALTHS } from '@nexus/factory-domain/production-brand/health'
import { BRAND_STAGES } from '@nexus/factory-domain/production-brand/stages'
import { ORDER_PHASES } from '@nexus/factory-domain/production-brand/stages' // B-CW-002 / B-CW-003
import { CUSTOMER_URGENCY_STATES } from '@nexus/factory-domain/production-brand/urgency-state' // B-CW-010
import { SUPERVISOR_MARKS } from '@nexus/factory-domain/production-brand/supervisor'
import { WAITING_ON } from '@nexus/factory-domain/production-brand/waiting'
import { IDS_TERM_MAX, PRODUCTION_WITHHELD } from './production-withheld'
import { APPROVAL_TASK_KINDS } from '@nexus/factory-domain/approvals/rules' // B-OP-020
// B-OP-023: how a shipment travels and why its tracking number may not be typed.
import { OWN_TRANSPORT_REFUSALS } from '@nexus/factory-domain/shipping/own-transport/rules'
import { TRANSPORT_BY } from '@nexus/factory-domain/shipping/shipments'
import { SHIPMENT_HOLD_REASONS } from '@nexus/factory-domain/shipping/holds/holds' // B-OS-001
import { PRICE_MATCHES } from '@nexus/factory-domain/sales/brand-prices/match' // B-CP-018
import { PROMISE_REASON_CODES } from '@nexus/factory-domain/sales/portal-orders/promise' // B-OO-009
import { PROMISE_MOVE_KINDS } from '@nexus/factory-domain/sales/orders/promise-moves' // B-PT-011
import { recordOwnColumns } from '../own-columns/schemas' // owr-s2-f2a (finish row 5): schemas only, no import cycle
import { CUSTOMER_FILE_ACTS } from '@nexus/factory-domain/sales/orders/change-notes' // s3-files (N31)
import { HAND_STEPS } from '@nexus/factory-domain/sales/orders/step-set' // N16
import { messageCard, orderWaits, pictureSet } from './page-contract' // s3-page (N9, N14, N32)
import { lateView } from '../../production/late-view'
import { stepByHandView } from './step-read' // N16: the step by hand (no import cycle: step-read imports no contract)

/**
 * The sales orders' contracts (B-W1-25; A2 SCR-038 "Orders", SCR-039 "Order record"). Money is marked: prices and totals
 * money.price, costs money.cost; the API drops a marked field the caller's grains do not reach. Per-size progress
 * carries no money. Every write sends the order's `version` (COL-078: a stale one is a 409 naming the current one).
 */

const version = z.number().int().min(1)
/** B-SA-012: why a waiting order waits (factory-domain orders-depth WAIT_WORDS' codes). */
const WAIT_REASONS = Object.keys(WAIT_WORDS) as [WaitReason, ...WaitReason[]]
const reason = z.string().trim().min(1).max(MAX_REASON)
const json = z.record(z.string(), z.unknown())
const status = z.enum(SALES_ORDER_STATUSES)
const flag = z.enum(['true', 'false'])
const orderParams = input({ orderId: id() })

// ── B-OS-001 (order shipments tab): pieces of one order line and size on a shipment or in a parcel (no money) ──
const shipmentPieces = output({ lineId: id(), size: z.string().nullable(), pieces: z.number().int() })
// ── end B-OS-001 ──

/** Ordered, in work orders, made (null until the floor's scans), released by quality, shipped, invoiced, still to ship. */
const progressView = output({
  ordered: z.number().int(),
  inWorkOrders: z.number().int(),
  made: z.null(),
  released: z.number().int(),
  shipped: z.number().int(),
  /** A decimal string: issued invoices less issued credit notes. */
  invoiced: z.string(),
  toShip: z.number().int(),
  /** B-W2a-30: pieces closed short (will not be made or shipped). */
  closedShort: z.number().int(),
  // ── B-OS-002 (order shipments tab; H1, O8): by Warehouse's backorder rule (factory-domain shipping/shipments sizeBackorder) ──
  /** On shipments that have not left yet (DRAFT, PACKED). */
  planned: z.number().int(),
  /** Released by quality and on no shipment yet (a carrier return holds its garments until received back): could go today. */
  readyNow: z.number().int(),
  // ── end B-OS-002 ──
})

/** owr-s2-16b: where an order line's unit price came from (the schema's LinePriceSource; null on the line = the list price). */
export const LINE_PRICE_SOURCES = ['AGREED', 'HAND'] as const

const lineView = output({
  /** s2-grid (D8): the line's own delivery address (the order's shipTo shape; null: as the order) and its address-book entry. */
  shipTo: lineShipToRead.nullable().optional(), // N22: or the marker that it is hidden from this reader
  shipToAddressId: id().nullable().optional(),
  /**
   * s2-lines-tabs (plan item 11): the Status column (./line-states.ts) with the values a waiting change asks; the customer's own note on the
   * line (never `note`, the floor's), its material and its size in words when they are none of the product's; how many files sit on the line
   * that this reader is shown (a locked one counted, as its list shows it).
   */
  status: lineStateOut.optional(),
  customerNote: z.string().nullable().optional(),
  materialText: z.string().nullable().optional(),
  sizeText: z.string().nullable().optional(),
  filesCount: z.number().int().optional(),
  id: id(),
  seq: z.number().int(),
  kind: z.enum(SALES_LINE_KINDS),
  /** owr-s2-9b (G3): what a FEE line charges for (DEVELOPMENT · SAMPLE · TOOLING · CHARGE — a CHARGE's words are its description); null on goods. */
  feeKind: z.enum(ORDER_FEE_KINDS).nullable(),
  quoteLineId: id().nullable(),
  styleId: id(),
  /**
   * owr-a-f15b (F15 W10; prototype rec.js:61 `lineLabel`, "Race suit 1"): + the style's `productType` — the kind the web names a line
   * by, in the products' own words. The same Style row as its code and name (no new reach).
   */
  style: output({ code: z.string(), name: z.string(), productType: z.enum(PRODUCT_TYPES) }).nullable(),
  /** The RELEASED revision it is made to, when the order fixes one (else the work order chooses). */
  styleRevisionId: id().nullable(),
  styleRevision: output({ revision: z.number().int(), status: z.string() }).nullable(),
  colourwayId: id(),
  colourway: output({ code: z.string(), name: z.string() }).nullable(),
  /**
   * owr-s2-2 (web B's ask, Order facts › Material; prototype rec.js:118 leatherWord): the line's material — its chosen option of a
   * MATERIAL group (S4's ONE reader, pricing/agreed-or-list orderLineLeathers): the value's id and name; null: not decided yet.
   */
  material: output({ valueId: id(), name: z.string() }).nullable().optional(),
  measurementProfileId: id().nullable(),
  baseSize: z.string().nullable(),
  description: z.string().nullable(),
  note: z.string().nullable(),
  quantity: z.number().int(),
  /** On the order's price basis (net for a business, VAT included for a consumer), as accepted. */
  unitPrice: money.price(z.string()),
  /**
   * owr-s2-16b (web B's ask, shared-asks 2026-11-30 12:20; prototype rec.js:68 / :378 the "agreed" · "by hand" tag beside the unit price):
   * where the line's unit price came from — AGREED (the customer's agreed price, S4's agreedOrListPrice), HAND (typed by a price holder);
   * null: the list price. The price grain only (a seller, a designer and the floor never read it: the serializer drops it).
   */
  priceSource: money.price(z.enum(LINE_PRICE_SOURCES).nullable()),
  /** owr-s4-ov4c (BLOCKS A19; S2's yes): saved with its price to follow — unit price 0 until a price holder sets it; not invoiced before. */
  priceToFollow: notMoney(z.boolean()),
  netAmount: money.price(z.number().int()),
  /** Null: undecided (the customer had no tax details; the invoice decides the VAT). */
  vatRatePct: z.string().nullable(),
  vatNature: z.string().nullable(),
  vatAmount: money.price(z.number().int()),
  unitCost: money.cost(z.string().nullable()),
  costAmount: money.cost(z.number().int().nullable()),
  /** The line's own dates and priority; null: the order's. */
  requestedDate: z.string().nullable(),
  promiseDate: z.string().nullable(),
  priority: z.number().int().nullable(),
  siteId: id().nullable(),
  /** B-W2a-30 (SAL-210): closed short — the pieces that will not be made or shipped, when, by whom, why; null: open. */
  /** B-W2b-16: `reasonCode` = the CANCEL reason code chosen at the close (null for a line closed before W2b). */
  closedShort: output({ quantity: z.number().int(), at: instant().nullable(), byId: id().nullable(), reason: z.string().nullable(), reasonCode: z.string().nullable() }).nullable(),
  /** s2-lines-tabs (R6): a change of the order took it out — shown for "Put it back", its money 0, in no total and no count of the order. */
  takenOut: z.boolean(),
  version: z.number().int(),
  /** Its size grid in the style's range order (a made-to-measure unit: one entry, size null), with the progress of each. */
  sizes: z.array(output({ size: z.string().nullable(), quantity: z.number().int(), unitPrice: money.price(z.string().nullable()), progress: progressView })),
  progress: progressView,
  // ── B-SA-035 (Sales page plan N2, N8): the line's picture and its artwork ──
  /**
   * The colour line's picture — the colourway's own, else the style's main picture — only with files.read over the file's
   * company: its file and the ~320 px small preview's presigned GET (60 seconds; null until the preview exists). null: no picture
   * the reader may open (the page draws its placeholder).
   */
  picture: output({ fileId: id(), contentType: z.string(), small: output({ url: z.string(), expiresAt: instant() }).nullable() }).nullable(),
  /** The artwork files the line shows (its own and its quote line's) that the reader may open. */
  artworkCount: z.number().int(),
  // ── end B-SA-035 ──
  // ── B-SA-035b: the artwork files themselves (files.read; the same files artworkCount counts), newest first — the Lines tab opens
  // them in the thread's ONE viewer; and a made-to-measure line's rider, only with sales.measurements.view over the customer (null
  // otherwise, and on every other line): the rider's name, the garment type, the profile's revision — never a measurement.
  artwork: z.array(output({ fileId: id(), name: z.string(), contentType: z.string(), sizeBytes: z.number().int(), /** No newer version of it is there. */ current: z.boolean(), /** A page of the approved drawing: it goes to the customer with that drawing, never beside it. */ cutPage: z.boolean() })),
  rider: output({ profileId: id(), name: z.string(), garmentType: z.string(), revision: z.number().int() }).nullable(),
  /** For whom the line is, as the customer typed the people on its row (the first names and how many in all): only with sales.measurements.view, null otherwise. */
  madeFor: output({ names: z.array(z.string()), count: z.number().int() }).nullable(),
  // ── end B-SA-035b ──
  /**
   * owr-s2-f3b (finish plan-S2-f3 rows 12 + 34; prototype rec.js:511 "… still waits for a mockup", files.js:25-31): whether the line has
   * a mockup — any AVAILABLE ARTWORK file of the line or of the quote line it was made from (the files `artwork` lists), read WITHOUT the
   * reader's files.read: a yes / no only, never a file. The OFFICE order read only (the lead's word 2026-12-04 Q3): no portal read names it.
   */
  hasMockup: z.boolean(),
  /** Something of the line must be drawn (sales/before-work mustBeDrawn): only such a line waits for a mockup. The office order read only. */
  mustBeDrawn: z.boolean(),
})

const depositView = output({
  id: id(),
  quoteVersionId: id().nullable(),
  orderId: id().nullable(),
  kind: z.enum(STORED_DEPOSIT_KINDS),
  depositPct: z.string().nullable(),
  currency: z.string(),
  amount: money.price(z.number().int()),
  dueDate: z.string(),
  fiscalDocument: z.enum(['TD02', 'NONE']),
  fiscalRule: z.string(),
  status: z.enum(['OPEN', 'PAID', 'WAIVED', 'CANCELLED']),
  paidAt: instant().nullable(),
  createdAt: instant(),
  /** What payments placed on it so far (allocations less their reversals). */
  paidAmount: money.price(z.number().int()),
  /**
   * Its latest bank-details page sent to the customer (DEPOSIT_INFO link), or null when none was sent. B-OM-022 (order money tab):
   * + `id`, the page's own id (the web's "Stop the page": POST /links/:linkId/revoke, links.manage); this read is office only.
   */
  link: output({ id: id(), sentAt: instant(), to: z.string().nullable(), expiresAt: instant(), state: z.enum(LINK_STATES) }).nullable(),
  /**
   * B-W2a-F2: the payment-schedule step that names it — DEPOSIT (the deposit production waits for) or BEFORE_SHIPPING
   * (the balance paid before the goods leave, invoiced as an advance); null: no step names it (an order made before the
   * schedule existed: its deposit).
   */
  stepKind: z.enum(['DEPOSIT', 'BEFORE_SHIPPING']).nullable(),
  /** WAIVED because the invoice of the goods asks for it: nobody gave it away. */
  onInvoice: z.boolean(),
  /** B-W2b-16: its version (the owner's waive of a request no step names is sent at it). */
  version: z.number().int(),
})

const settlementView = output({
  /** Every line shipped, invoiced and paid (the money module's answer). */
  settled: z.boolean(),
  /** B-OP-020 (B3): the words may name amounts — with the price grain only; without it the codes alone (as the invoicing read). */
  missing: z.array(output({ code: z.string(), message: money.price(z.string()) })),
  source: z.string(),
})

// ── B-OP-020 (order page plan N1; 13-backend §2; review R-22): the yes in place, and the tabs' counts ──────────────────────────
const decisionView = output({ allowed: z.boolean(), why: z.string().nullable() })
/**
 * One open request for a yes of the order (its own, an old change's, its credit hold's), as the approval engine's list builds its
 * row (platform/approvals views openTaskRows): who asked and who decides (by name; "me"), its version, whether the yes asks a fresh
 * step-up, and the yes, the no and taking it back for this reader — never one's own yes. No money: the decide window reads
 * GET /approvals/tasks/:id (its facts by grain).
 */
const openApprovalView = output({
  taskId: id(),
  kind: z.enum(APPROVAL_TASK_KINDS),
  kindLabel: output({ en: z.string(), it: z.string() }),
  requestedAt: instant(),
  requester: output({ name: z.string(), me: z.boolean() }),
  approver: output({ kind: z.enum(['ROLE', 'PERSON']), name: z.string(), me: z.boolean() }),
  version: z.number().int(),
  requireStepUp: z.boolean(),
  approve: decisionView,
  reject: decisionView,
  withdraw: decisionView,
})
// ── end B-OP-020 ──

// ── B-SA-034: the parts of the order page a live message re-reads, and those whose last change the order read names ──
// B-PT-017 (order production tab C3): + `materials` (the Production tab's Materials re-read on customer_material.changed); the web
// reads parts as strings and drops one it does not know.
export const ORDER_PAGE_PARTS = ['order', 'headline', 'lines', 'work', 'dates', 'quality', 'people', 'changes', 'money', 'shipments', 'files', 'materials'] as const
export type OrderPagePart = (typeof ORDER_PAGE_PARTS)[number]
export const LAST_CHANGE_PARTS = ['order', 'changes', 'work', 'shipments', 'money'] as const
export type LastChangePart = (typeof LAST_CHANGE_PARTS)[number]
const lastChangeView = output({
  by: output({ kind: z.enum(['OFFICE', 'CUSTOMER', 'FLOOR', 'SYSTEM']), name: z.string().nullable(), words: output({ it: z.string(), en: z.string() }) }),
  at: instant(),
})
// ── end B-SA-034 ──

export const orderView = output({
  /** s2-grid (D4): the lines grid's layout (hidden columns, order, labels of built-in and own columns; null: the grid's own). */
  lineLayout: lineLayoutView.nullable().optional(),
  id: id(),
  number: z.string(),
  companyId: id(),
  partyId: id(),
  /** owr-s2-30: + tradeName — the customer's short name (null: none; the band then says the legal name). */
  party: output({ code: z.string(), legalName: z.string(), tradeName: z.string().nullable() }).nullable(),
  customerRef: z.string().nullable(),
  /** B-SA-070b: the customer's own number of the order ("Your order 12", the portal's own count; null: none given yet). Office only. */
  customerSeq: z.number().int().nullable(),
  status,
  orderDate: z.string(),
  currency: z.string(),
  language: z.string(),
  /** Null: undecided (the customer had no tax details; the invoice decides the VAT). */
  taxMode: z.enum(PARTY_TAX_MODES).nullable(),
  /** NET for a business, GROSS (VAT included) for a consumer: the basis of every unit price. */
  priceBasis: notMoney(z.enum(['NET', 'GROSS'])),
  /** The buyer and the delivery address as accepted. */
  billTo: json,
  /** owr-s2-ov3 (BLOCKS A18): null — the delivery address is still to follow (the order was made with "Address later"). */
  shipTo: json.nullable(),
  // ── B-OO-013 (order overview §7): the delivery terms, read only (office only: the portal's order read has none) ──
  /** The Incoterms 2020 rule (three capitals: EXW, FCA, DAP …), as accepted from the quote or typed; null: none agreed. */
  incoterm: z.string().nullable(),
  /** Its named place (one line); null with no Incoterm (both or neither). */
  incotermPlace: z.string().nullable(),
  /** Ship complete (true) or each delivery as it is ready (false). */
  shipComplete: z.boolean(),
  // ── end B-OO-013 ──
  paymentTerms: z.string().nullable(),
  /** B-W2a-30: the library terms its payment schedule comes from. */
  paymentTermsId: id().nullable(),
  requestedDate: z.string().nullable(),
  promiseDate: z.string().nullable(),
  /** The first promise: never changes. */
  originalPromiseDate: z.string().nullable(),
  /** Days past the promise while not shipped (0 on time; null without a promise or once shipped). */
  daysLate: z.number().int().nullable(),
  /** Late by the one rule of every page: the promised day is over, or the floor says it will be; null: neither, or it has left. */
  late: lateView.nullable(),
  priority: z.number().int(),
  noWithdrawal: z.boolean(),
  /** Production waits for a PAID or WAIVED deposit request (the work orders' deposit gate). */
  /** null: this person does not hear that the order waits for money (./money-waits.ts). */
  depositRequired: z.boolean().nullable(),
  netAmount: money.price(z.number().int()),
  vatAmount: money.price(z.number().int()),
  grossAmount: money.price(z.number().int()),
  costAmount: money.cost(z.number().int().nullable()),
  /** The estimated margin % of the net from the accepted costs (null without a complete cost). */
  marginPct: money.margin(z.string().nullable()),
  /**
   * B-OM-002 (order money tab M1-B3): the order's money by the ONE rule the orders list and the settlement's `thisOrder` read
   * (factory-domain sales/orders/later-columns orderMoneyPartsOf): still to pay (its gross less what will never be billed, its
   * share of the credit notes, what is paid and its share of the small differences written off; never below 0; a cancelled order
   * owes 0), paid (deposits and its share of its invoices' payments, less refunds), never billed, credited, written off, the
   * deposits received. Price grain: absent (null) for a reader without it.
   */
  money: money.price(
    output({
      stillToPay: z.number().int(),
      paid: z.number().int(),
      neverBilled: z.number().int(),
      /** Next round 2026-12-18 (Q1 = A): the credited charges' part of `neverBilled` (neverBilledPartsOf); the rest is pieces closed short. */
      neverBilledFees: z.number().int(),
      credited: z.number().int(),
      writtenOff: z.number().int(),
      depositsPaid: z.number().int(),
      /** An order without tax details: the VAT its invoices added to its net total, and whether more is still to come. */
      vatInvoiced: z.number().int(),
      /** What its invoices ask beside its lines (transport, packing, a change's fee), VAT included. */
      charged: z.number().int(),
      /** The transport no invoice asks yet, without VAT: a known sum (ALL), or the site's price for each delivery or box. Null: none is to come. */
      transport: output({ amount: money.price(z.number().int()), per: z.enum(['ALL', 'DELIVERY', 'BOX']) }).nullable(),
      vatLater: z.boolean(),
    }).nullable(),
  ),
  reapprovalNeededAt: instant().nullable(),
  cancelReason: z.string().nullable(),
  closedAt: instant().nullable(),
  internalNote: z.string().nullable(),
  version: z.number().int(),
  createdAt: instant(),
  updatedAt: instant(),
  createdById: id().nullable(),
  lines: z.array(lineView),
  progress: progressView,
  /** The record chain: quote and version → order → deposit requests → work orders → shipments → invoices. */
  chain: output({
    quote: output({ id: id(), number: z.string(), versionId: id(), revision: z.number().int() }).nullable(),
    /** B-OC-016 (order changes tab R12): the customer's portal order it was made from — its number, when and by which of the customer's own people it was sent; null: none (a quote's order, the office's own). */
    portalOrder: output({ id: id(), number: z.string().nullable(), /** The name the customer gave it; null: none. */ subject: z.string().nullable(), sentAt: instant().nullable(), sentBy: z.string().nullable() }).nullable(),
    depositRequests: z.array(depositView),
    workOrders: z.array(output({ id: id(), number: z.string(), status: z.string(), siteId: id(), releasedAt: instant().nullable() })),
    /**
     * owr-s2-reprint (the lead's door fault 2026-12-02, SO-2026-0004; the Owner's end list 22, M-118 "Print again knows if it was
     * printed"): when the order's FIRST print was made (OrderPrint kind FIRST) — the ONE fact "it was printed", the same row the print
     * window's PRINTED (production/print-start preview) and Print again's NOT_PRINTED refusal (production/prints/again.ts) read. Work
     * orders are no proof: the planner's Make work orders makes them before any print. null: never printed.
     */
    printedAt: instant().nullable(),
    shipments: z.array(
      output({
        id: id(),
        number: z.string(),
        status: z.string(),
        shippedAt: instant().nullable(),
        deliveredAt: instant().nullable(),
        // ── B-OP-023 (order page plan N5; review R-7: read by Shipment.salesOrderId today, set C reads the orders of its lines) ──
        version: z.number().int(),
        siteId: id(),
        transportBy: z.enum(TRANSPORT_BY),
        /** With shipping.view over its site (else null, named in `withheld`): who carries it, as booked. */
        carrier: output({ code: z.string().nullable(), name: z.string().nullable() }).nullable(),
        /**
         * With shipping.view over its site (else null): the number typed for a carrier booked by hand (TYPED: no carrier feeds it,
         * `live` false), or its parcels' carrier labels (PARCELS: each number and the carrier's https page; a TEST label is not
         * tracked and not listed); null: nothing to track yet.
         */
        tracking: output({
          number: z.string().nullable(),
          source: z.enum(['TYPED', 'PARCELS']),
          parcels: z.array(output({ number: z.string(), url: z.string().nullable() })),
          live: z.boolean(),
          /** F-OP-135 (B-OP-034): TYPED — the tracking link typed beside the number ("Track ›", https only); null otherwise. */
          url: z.string().nullable(),
        }).nullable(),
        expectedDeliveryAt: instant().nullable(),
        /** Its live DDT (the newest one not cancelled). */
        ddt: output({ number: z.string(), date: businessDate() }).nullable(),
        /**
         * Whether this reader may type its tracking number in place (PUT /shipping/shipments/:id/own-transport/tracking): the
         * shipment's own refusal first (NOT_A_CARRIER, LABELLED, CANCELLED), then the right (NO_RIGHT: shipping.manage over its
         * site — "a warehouse person adds it"); `why` in words.
         */
        mayTypeTracking: output({ allowed: z.boolean(), code: z.enum([...OWN_TRANSPORT_REFUSALS, 'NO_RIGHT']).nullable(), why: z.string().nullable() }),
        /** A packed shipment by carrier whose label is bought here (a connection to a carrier). false: the carrier brings its own label. */
        buysLabels: z.boolean(),
        withheld: z.array(z.enum(['shipments.detail'])),
        // ── end B-OP-023 ──
        // ── B-OP-043 (order page N6, lines-derived): a shipment is on the order when it carries its garments (or was made for it) ──
        /** Every order it carries, the first (the one it was made for) first; all of this order's customer. */
        orders: z.array(output({ id: id(), number: z.string(), customerRef: z.string().nullable() })),
        /** NEXUS, or ELSEWHERE (recorded as made outside Nexus, with its paper DDT). */
        origin: z.enum(['NEXUS', 'ELSEWHERE']),
        /** The paper DDT of a shipment made elsewhere (Nexus issued none); null otherwise. */
        externalDdt: output({ number: z.string(), date: z.iso.date() }).nullable(),
        // ── end B-OP-043 ──
        // ── B-OS-001 (order shipments tab; 13-backend §1): what it carries, why it waits, where it came from, its parcels, the rights ──
        /** What it carries of THIS order (every status), by line and size (a made-to-measure line: size null). */
        contents: z.array(shipmentPieces),
        /** The pieces it carries of the customer's other orders (a shared shipment; 0: none). */
        otherPieces: z.number().int(),
        /** With shipping.view over its site (else empty, `withheld` says so): its holds in force, oldest first; no person is named. */
        holds: z.array(output({ id: id(), reason: z.enum(SHIPMENT_HOLD_REASONS), words: z.string().nullable(), bySystem: z.boolean(), placedAt: instant() })),
        /** Why it was cancelled, and when (null: not cancelled). */
        cancelReason: z.string().nullable(),
        cancelledAt: instant().nullable(),
        /** The shipment it was split from, and why (a split reason code); null: not split from one. */
        splitFrom: output({ id: id(), number: z.string(), reason: z.string() }).nullable(),
        /** A cancelled shipment merged into another: that one; null otherwise. */
        mergedInto: output({ id: id(), number: z.string() }).nullable(),
        /** False: it travels without a DDT (an immediate invoice, or set by hand). */
        ddtRequired: z.boolean(),
        packedAt: instant().nullable(),
        /**
         * B-OS-001 (os-fx3): the customer's delivery address it goes to (a PartyAddress id, as Warehouse's record reads it: the Split's
         * "Another delivery address" leaves it out); null: the order's own address as sent, or no shipping.view over its site.
         */
        shipToAddressId: id().nullable(),
        /** B-OS-022 (os-fx3): when the shipping notice last went to the customer ("Customer told {day}"); null: never, or no shipping.view. */
        noticeSentAt: instant().nullable(),
        /**
         * With shipping.view over its site (else empty): its parcels in order — the label's number and the carrier's https page
         * (`source` LABEL, `live`: a carrier tracks it); a TEST label or none: no number, `source` null — and what each holds.
         */
        parcels: z.array(
          output({
            id: id(),
            seq: z.number().int(),
            number: z.string().nullable(),
            url: z.string().nullable(),
            source: z.enum(['LABEL', 'TYPED']).nullable(),
            live: z.boolean(),
            contents: z.array(shipmentPieces),
            otherPieces: z.number().int(),
            /** B-OS-022 (os-fx3): its weight in kilograms (four places, as Warehouse's parcels); null: not weighed yet. */
            grossWeightKg: z.string().nullable(),
          }),
        ),
        /** What this reader may do on it, each by its right over its company, site and customer (the doors are hidden without). */
        may: output({ manage: z.boolean(), pack: z.boolean(), ddt: z.boolean(), holdsManage: z.boolean(), holdsRelease: z.boolean() }),
        // ── end B-OS-001 ──
      }),
    ),
    invoices: z.array(output({ id: id(), number: z.string().nullable(), docType: z.string(), status: z.string(), issueDate: z.string().nullable(), /** A TD02: the deposit request it bills. */ depositRequestId: id().nullable() })),
  }),
  /** Every promise change, newest first: who, when, from → to, which lines (none: the order), why. */
  /**
   * Every promise change, newest first. B-PT-011: + `kind` SET (the order's first promise: never a move) or MOVED, by the production
   * read's own rule (factory-domain sales/orders/promise-moves), and `fromByLine` — a lines' move: each line's own day before it
   * (null: a move of the whole order) — so a move of lines on different days never reads "— → 19 Dec".
   */
  promiseHistory: z.array(
    output({
      at: instant(),
      actorId: id(),
      from: z.string().nullable(),
      to: z.string(),
      lineIds: z.array(id()),
      reason: z.string().nullable(),
      // ── B-PT-011 ──
      kind: z.enum(PROMISE_MOVE_KINDS),
      fromByLine: z.array(output({ lineId: id(), from: businessDate().nullable() })).nullable(),
      // ── end B-PT-011 ──
    }),
  ),
  /** The names of the people the record names (promise changes, who made it). */
  people: z.array(output({ id: id(), name: z.string() })),
  settlement: settlementView,
  /** What may be done next, held with the first reason in words. */
  actions: z.array(output({ action: z.enum(ORDER_ACTIONS), allowed: z.boolean(), needsReason: z.boolean(), held: z.string().nullable() })),
  /** B-W2a-30: amend, close and reopen lines, copy as a new quote — each held with its reason in words. */
  dailyActions: z.array(output({ action: z.enum(DAILY_ORDER_ACTIONS), allowed: z.boolean(), held: z.string().nullable() })),
  /** B-W2a-30 (SAL-217): its amendments so far (GET …/amendments has them whole). */
  amendments: output({ count: z.number().int(), latestRevision: z.number().int().nullable(), latestAt: instant().nullable() }),
  /** SAL-209: a confirmed order's lines change only through an amendment. */
  locked: z.boolean(),
  // ── B-SA-034 (Sales page plan P17): the order page's live watch list, the server's, and who changed each part last ──
  live: output({
    /** Each declared event type the page listens to, and the parts it re-reads on it (matched by the ids below). */
    events: z.array(output({ type: z.string(), parts: z.array(z.enum(ORDER_PAGE_PARTS)) })),
    /** The order's own records (work orders: only those the reader reaches). No party id ever. */
    ids: output({
      workOrderIds: z.array(id()),
      shipmentIds: z.array(id()),
      invoiceIds: z.array(id()),
      depositRequestIds: z.array(id()),
      requestIds: z.array(id()),
      changeIds: z.array(id()),
      /** B-OP-020: the open requests for a yes the read lists to this reader (`openApprovals`). */
      approvalTaskIds: z.array(id()),
      /** B-OC-008: the product change requests this order's DESIGN requests raised (change_request.changed re-reads Still to do). */
      styleChangeIds: z.array(id()),
      /** B-OM-008 (order money tab): the credit notes (TD04) of its invoices and deposit invoices, drafts included. */
      creditNoteIds: z.array(id()),
      /** B-OM-008: the refunds of those credit notes (refund.* re-reads Money). */
      refundIds: z.array(id()),
      /** B-OF-004 (order files tab): the order's lines (a file event that names a line re-reads Files). */
      lineIds: z.array(id()),
    }),
  }),
  /** Per part, the newest change: an office person or the order's own customer by name, "the floor" or "Nexus"; null: none. */
  lastChange: output({ order: lastChangeView.nullable(), changes: lastChangeView.nullable(), work: lastChangeView.nullable(), shipments: lastChangeView.nullable(), money: lastChangeView.nullable() }),
  // ── end B-SA-034 ──
  // ── B-OP-020 (order page plan N1; 13-backend §2, §3; review R-22) ──
  /**
   * The order's open requests for a yes (its own SALES_ORDER, an old SALES_ORDER_CHANGE, a CREDIT_OVERRIDE of its credit hold),
   * oldest first — only those the approval engine's list shows this reader (approvals.view: asked by them, addressed to them, or
   * of a kind they see over the order's company and customer); the others are counted in `openApprovalsHidden`, never named.
   * Decided with POST /approvals/tasks/:id/approve | reject | withdraw at `version`.
   */
  openApprovals: z.array(openApprovalView),
  openApprovalsHidden: z.number().int(),
  // F-OO-206 (order overview §6; review F5; Owner D8): no tab counts of its own — the page's tabs and its Linked records card count
  // `chain` by ONE rule (factory-domain sales/orders/linked-counts `orderLinkCountsOf`: live records only).
  // ── end B-OP-020 ──
  // ── owb-of1 (order workflow, PL-schema § 3, § 5A row 1; settle L6) ──
  /** The picture chosen for the order (null: the first line's design picture); set with POST /sales/orders/:orderId/picture. */
  pictureFileId: id().nullable(),
  /** Restricted on the floor (a worker opens its baskets only when given them by name): who restricted it and since when; null: open. */
  restricted: output({ by: z.string(), at: instant() }).nullable(),
  /** owr-s2-f1 (finish rows 2, 3): the customer's Factory designer (or backup) follows the order or its request (designer-helps.ts). */
  withDesigner: z.boolean(),
  /** owr-s2-f2a (finish row 5): the customer's own columns on the order and their values by line (own-columns/read.ts). */
  ownColumns: recordOwnColumns,
  // ── end owb-of1 ──
  /**
   * owr-buildc-f5f6s (OFFICE-ORDERS row 13): the past order of the same customer this order remakes (portal-orders/remakes.ts, the ONE
   * rule), by its office number — only when the reader may see that order; null: none, or not seen.
   */
  remakeOf: output({ id: id(), number: z.string() }).nullable(),
  /**
   * owr-buildc-f5f6s (walk W15 "since dd/mm"): when the order was confirmed — the move on from waiting for a yes, else its making (made
   * confirmed); null while it waits, or a cancelled order with no such move.
   */
  confirmedAt: instant().nullable(),
  /**
   * s3-files (N31; contract § 5): the customer replaced, removed or put back one of the order's files from its portal after the order was
   * printed, while it is still being made — the newest such change, until an office person says "Seen" (POST /sales/orders/:orderId/
   * file-change-seen). `fileName`: null for a priced file and a reader who does not see prices; `by`: the customer's person. Null: none.
   */
  customerFileChangedAfterPrint: output({ at: instant(), act: z.enum(CUSTOMER_FILE_ACTS), fileId: id(), fileName: z.string().nullable(), by: z.string().nullable() }).nullable(),
  /** N16 (owner round 2026-12-17): the step shown, set by hand while it stands (./step-read officeStepOf); null: the facts show. */
  stepByHand: stepByHandView.nullable(),
  // ── s3-page (owner round 2026-12-17, Session 3 PR 2): who chose the picture (N9) · what the customer wrote (N32) · what waits, for whom (N14) ──
  ...pictureSet,
  message: messageCard,
  waits: orderWaits,
  // ── end s3-page ──
})

const one = output({ order: orderView })

const filterFields = {
  companyId: id().optional(),
  partyId: id().optional(),
  promiseFrom: businessDate().optional(),
  promiseTo: businessDate().optional(),
  /** Number or customer reference, case-insensitive. */
  q: z.string().trim().min(1).max(100).optional(),
  // ── B-TH-225 (threads plan TH-1a, picture 23: Brand narrows the sheet) ──
  /** The label on the garment: orders with a line of a style of this brand party, or `own` (our own collection). */
  brand: z.union([id(), z.literal('own')]).optional(),
  // ── end B-TH-225 ──
  // ── B-TH-057 (threads plan TH-4, SHEET-G05: screen = file) ──
  /** The custom fields' filter (`code:A,B;code>=X`, platform/fields filters): the list, its counts and its file keep the same rows. */
  cf: z.string().trim().min(1).max(2000).optional(),
  // ── end B-TH-057 ──
  // ── B-TH-058 / B-TH-059 (threads plan TH-4: every total of the overall view opens exactly its rows) ──
  /** None / Part / All by pieces on issued invoices less issued credit notes (the row's Invoiced, rule C8). */
  invoiced: z.enum(INVOICED_STATES).optional(),
  /** The ORDER_LATE_RISK rule calls it at risk now: still being made, promised within the rule's days for its company. */
  atRisk: flag.optional(),
  /** The customer's own mark (Urgent / Regular), read-only; none until the production lane's reader is registered. */
  customerUrgency: z.enum(CUSTOMER_URGENCIES).optional(),
  /** The order's currency (ISO 4217): a money total per currency opens its own rows. */
  currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
  // ── end B-TH-058 / B-TH-059 ──
  /** B-TH-244: shipped goods no issued invoice bills yet (the Orders sheet's built-in view "Shipped, not invoiced"). */
  shippedNotInvoiced: flag.optional(),
  // ── B-SA-020 (sales page plan N7, pick P12): made-to-measure orders — the list, the board's counts, the tiles, the totals and the file alike ──
  /** `mtm`: orders with a made-to-measure unit (a line of kind MADE_TO_MEASURE). */
  kind: z.enum(['mtm']).optional(),
  // ── B-SA-021: a rider's orders — a unit of any revision of the rider's garment profile; only with sales.measurements.view (403 in words) ──
  profile: id().optional(),
  // ── B-SA-070 (sales page plan R5): the customer's Work tab's "Waiting on us" — the keeper says the order waits on us, or a customer
  // request on it is still OPEN; the list, the board's counts, the totals and the file alike ──
  waiting: z.enum(['us']).optional(),
  /** N33: the filter bar (views/filters/lists/sales SALES_ORDER_FILTERS): the list, the board's counts, the totals and the file alike. */
  f: filterTerm(),
}

/** B-TH-058: the list's every row term (the overall view's totals take the same, so each total opens exactly its rows). */
const viewTermFields = {
  status: status.optional(),
  /** Only orders not shipped yet. */
  open: flag.optional(),
  /** The promise passed and the order is not shipped yet. */
  late: flag.optional(),
  /** The order needs a deposit and a request of it is still OPEN. */
  deposit: z.enum(['OPEN']).optional(),
  /** B-W2b-323: a change waits for the customer to accept it — the order page's ACCEPT row (an OPEN ask; waits.ts waitingForTheYes). */
  reaccept: flag.optional(),
  /** The orders that wait for OUR yes: not confirmed, less those that wait only for more of the customer's measures (they are in `reaccept`). */
  ours: flag.optional(),
  // ── B-CP-018 (customer page plan C2d): the price check term — a price holder's only (403 in words otherwise, in viewWhere) ──
  /** The orders whose price check reads so (Not equal, No customer price yet, Equal); never a sort by a price field. */
  priceMatch: z.enum(PRICE_MATCHES).optional(),
  // ── end B-CP-018 ──
  // ── B-CW-002 (customer Work tab plan §1): the orders in one phase — the list, the totals and the file alike (the board counts
  // every phase in `byPhase`, so it takes no phase, as it takes no status); another value is a 400 ──
  /** NOT_SENT, NOT_STARTED, IN_PRODUCTION, READY, SHIPPED, DONE or CANCELLED (factory-domain production-brand/stages orderPhaseOf). */
  phase: z.enum(ORDER_PHASES).optional(),
  // ── end B-CW-002 ──
  // ── B-CL-005 (customers list): the door of a customer's "Top n" / "High n" — the orders at this level of OUR priority (office only);
  // the list, the totals and the file alike (the board counts no level, as it takes no phase); another value is a 400 ──
  /** LOW, NORMAL, HIGH or URGENT (on screen "Top"): SalesOrder.priorityLevel. */
  priority: z.enum(SALES_ORDER_PRIORITY_LEVELS).optional(),
  // ── end B-CL-005 ──
  ...filterFields,
}

export const listOrdersContract = defineContract({
  querystring: input({
    ...viewTermFields, // B-TH-058: the same terms as before, named once
    // ── B-TH-057 (SHEET-G15): the server sort; with it the cursor is the page before's sort key and id (opaque) ──
    /**
     * customer, brand, promise, daysLate, ordered; `-` in front: the other way round. None: newest first.
     * B-CW-030: + `urgent` — "Most urgent first": our priority, then the customer's urgent order, then the promise date; the orders
     * that left follow, newest first. Office only (the customer's portal never reads this key).
     */
    sort: z.enum(ORDER_SORTS).optional(),
    cursor: z.string().trim().min(1).max(600).optional(),
    // ── end B-TH-057 ──
    /** B-TH-059: count each row's production progress (the Progress column is shown): it reads the floor's records of the page's work orders. */
    progress: flag.optional(),
    // ── B-SA-070: the production columns (stage, health, waiting on, held, supervisor mark, open requests and issues), and the rows in
    // view read again (≤ 50 order ids, comma separated; ids the reader may not see are left out) ──
    production: flag.optional(),
    ids: z.string().trim().min(36).max(IDS_TERM_MAX * 37).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: {
    200: output({
      orders: z.array(
        output({
          id: id(),
          number: z.string(),
          companyId: id(),
          partyId: id(),
          partyName: z.string(),
          customerRef: z.string().nullable(),
          /** B-SA-070b: the customer's own number of the order (the Discuss chip, Reply to N's preview: "Your order 12"). */
          customerSeq: z.number().int().nullable(),
          /**
           * owr-s2-29 (look round 3, C-O10a: the customer's Work tab, prototype rec.js ordersGrid "WHAT · Subject"): the subject of the
           * customer's Draft/Sent order this order was confirmed from — the ONE rule of the portal's rows (portal-orders/store.ts
           * orderSubjects). The customer's own words, never a price; null: none (an order made in the office has none).
           */
          subject: z.string().nullable(),
          status,
          /**
           * Not needed, missing (needed, no request), open (with its due date), paid or waived. B-CW-012: `extraOpenDue` — the due
           * day of an EXTRA deposit still open on an order that needs none (the state stays NOT_NEEDED: money to collect, never a
           * production gate); null otherwise. A day, never an amount.
           */
          deposit: output({ state: z.enum(['NOT_NEEDED', 'MISSING', 'OPEN', 'PAID', 'WAIVED']), dueDate: z.string().nullable(), extraOpenDue: z.string().nullable() }).nullable(),
          /** B-CW-011: a change waits for the customer's new yes — the order page's ACCEPT row: an OPEN ask of its customer, the order not closed or cancelled (waits.ts waitingForTheYes): the `reaccept` term's rows. */
          reaccept: z.boolean(),
          /** N16 (owner round 2026-12-17): the step shown, set by hand while it stands; null: the facts (`status`). */
          stepByHand: output({ step: z.enum(HAND_STEPS) }).nullable(),
          lineCount: z.number().int(),
          units: z.number().int(),
          shippedUnits: z.number().int(),
          orderDate: z.string(),
          requestedDate: z.string().nullable(),
          promiseDate: z.string().nullable(),
          daysLate: z.number().int().nullable(),
          late: lateView.nullable(),
          currency: z.string(),
          netAmount: money.price(z.number().int()),
          grossAmount: money.price(z.number().int()),
          quote: output({ id: id(), number: z.string(), versionId: id(), revision: z.number().int() }).nullable(),
          version: z.number().int(),
          updatedAt: instant(),
          // ── B-TH-017 (threads plan TH-1a, pictures 23 + 24): the sheet's columns and the ids its doors open ─────────────
          /**
           * The main picture of the first line's style: its file only with files.read (null: the placeholder); `small`: its
           * ~320 px preview exists (POST /sales/orders/pictures serves it, B-SA-011; the sheet never loads the original).
           */
          picture: output({ styleId: id(), styleCode: z.string(), styleName: z.string(), fileId: id().nullable(), contentType: z.string().nullable(), small: z.boolean() }).nullable(),
          /** The order's distinct styles ("+2" beside the picture). */
          styleCount: z.number().int(),
          /**
           * The label on the garment (the style's brand), one entry per label across the lines: `own` = our own collection;
           * a label of a party the reader may not see has neither id nor name.
           */
          brands: z.array(output({ partyId: id().nullable(), name: z.string().nullable(), own: z.boolean() })),
          /** None / Part / All by pieces on issued invoices less issued credit notes (drafts and deposit invoices left out). */
          invoiced: output({ state: z.enum(INVOICED_STATES), pieces: z.string(), toInvoice: z.number().int(), amount: money.price(z.number().int()) }),
          /** The ids each cell opens, only those the reader may open (null: no right; the row's own words stay). */
          doors: output({
            quote: output({ id: id(), versionId: id() }).nullable(),
            depositInvoice: output({ id: id(), number: z.string().nullable() }).nullable(),
            deliveryNotes: output({ count: z.number().int(), only: output({ id: id(), number: z.string() }).nullable(), shipmentId: id().nullable() }).nullable(),
            invoices: output({ count: z.number().int(), only: output({ id: id(), number: z.string().nullable(), docType: z.string() }).nullable() }).nullable(),
          }),
          // ── end B-TH-017 ──────────────────────────────────────────────────────────────────────────────────────────────
          // ── B-TH-059 (threads plan TH-4; N23, ORD-G08): the later columns ─────────────────────────────────────────────
          /** Pieces it still owes: an open order's pieces less those closed short and those that left (0 once shipped, closed or cancelled). */
          openUnits: z.number().int(),
          /**
           * Only with `progress=true`: its lines' cells in work orders past DRAFT (not REPAIR, not cancelled), summed over every
           * work order and site — `inWork` their pieces, `cut` from the cutting log, `sewn` and `finished` from the floor's scans
           * (the work order record's counts; a step no cell counts: null). null: no work order past DRAFT yet. Totals only.
           * B-CW-015: `ordered` — the order's pieces ordered (its lines' quantities, fees left out): the order page's base
           * ("Sewn 152 of 244"), so the row and the page say the same.
           */
          progress: output({ inWork: z.number().int(), cut: z.number().int().nullable(), sewn: z.number().int().nullable(), finished: z.number().int().nullable(), ordered: z.number().int() }).nullable().optional(),
          /** Received for the order: its deposit requests' payments and its share of its invoices' payments, less refunds (price grain). */
          paid: money.price(z.number().int()),
          /** Still to pay: its gross less what will never be billed, its credit notes and what is paid; never below 0 (price grain). */
          balance: money.price(z.number().int()),
          /** The sites that make it (its lines' sites and its work orders'), each once. */
          sites: z.array(output({ id: id(), code: z.string(), name: z.string() })),
          /** The order note: the office's own, the customer never sees it. */
          internalNote: z.string().nullable(),
          /** The office's own priority: its level (with its words), number within the level and urgent reason. */
          priority: output({ level: z.enum(SALES_ORDER_PRIORITY_LEVELS), words: output({ en: z.string(), it: z.string() }), number: z.number().int(), urgentReason: z.string().nullable() }),
          /** The ORDER_LATE_RISK rule calls it at risk: days left to the promise and the rule's threshold; null: not at risk or no rule. */
          atRisk: output({ daysLeft: z.number().int(), daysBeforePromise: z.number().int() }).nullable(),
          /** The customer's own mark, read-only (Sales › Orders' Priority stays the office's); null: none known. */
          customerUrgency: z.enum(CUSTOMER_URGENCIES).nullable(),
          /**
           * B-CW-010 (customer Work tab plan §2): the same mark as the chip says it — URGENT with `urgentRank` (its place in the
           * customer's OWN Urgent list at the order's company, 1 first; never a place in our plan), ASKED (an "Urgent – asked" waits:
           * `requestId` is that open request, so the chip opens its review), REGULAR, SET_BACK (set to Regular by us); `locked`: we
           * locked it at Regular. null: none counts (the order is not kept in production, or the customer's urgency switch is off).
           * Office only: who set it is never sent.
           */
          customerUrgencyState: output({ state: z.enum(CUSTOMER_URGENCY_STATES), urgentRank: z.number().int().nullable(), locked: z.boolean(), requestId: id().nullable() }).nullable(),
          // ── end B-TH-059 ──────────────────────────────────────────────────────────────────────────────────────────────
          /** B-SA-012: why a PENDING_APPROVAL order waits (a yes asked, credit, the factory review, a yes nobody asked); null otherwise. */
          waits: z.array(z.enum(WAIT_REASONS)).nullable(),
          /**
           * B-SA-020: its made-to-measure units (null: none) — the units still owed (closed short left out), those whose measures the
           * factory review has not confirmed, and the riders ONLY for a reader of measurements (sales.measurements.view over the
           * customer: the first two names and how many riders in all; null without it). Never a measurement, a base size or a photo.
           */
          madeToMeasure: output({ units: z.number().int(), waitingReview: z.number().int(), riders: output({ names: z.array(z.string()), count: z.number().int() }).nullable() }).nullable(),
          /**
           * B-SA-070: only with `production=true` — the keeper's stored state (no facts read per row): the plain stage and since when,
           * the shown health (a standing raise counts), who it waits on and since when, a live work order of it on hold, the supervisor
           * mark (Me / Someone else / Not set, never a name) and the open production issues only with workorders.view over the order
           * (else null, named in `withheld`), and the customer requests still OPEN.
           */
          production: output({
            stage: z.enum(BRAND_STAGES).nullable(),
            stageSince: businessDate().nullable(),
            /** B-MS-006 (R17): the stage was set by hand and stands, since when — the list's mark, the Work tab's and the file's; null: none. */
            stageByHand: output({ since: instant() }).nullable(),
            health: z.enum(BRAND_HEALTHS).nullable(),
            waitingOn: z.enum(WAITING_ON).nullable(),
            since: instant().nullable(),
            held: z.boolean(),
            supervisorMark: z.enum(SUPERVISOR_MARKS).nullable(),
            openRequests: z.number().int(),
            openIssues: z.number().int().nullable(),
            /** B-CW-014: when the oldest open production issue was raised; null: none open, or withheld with `openIssues` (that name in `withheld` covers both). */
            openIssuesSince: instant().nullable(),
            /**
             * B-CW-013: the garments ready to ship now (released by quality, on no shipment yet): the order read's own number, for
             * every reader of the order. B-CW-020: 0 unless the order's stage is current — and then `stage`, `stageSince`,
             * `stageByHand`, `health`, `waitingOn` and `since` are null and `held` is false (nothing is "now" for an order waiting for
             * a yes, shipped, delivered, closed or cancelled).
             */
            readyNow: z.number().int(),
            withheld: z.array(z.enum(PRODUCTION_WITHHELD)),
          }).optional(),
          // ── owr-s2-34 (look round 5, C-O10a: the customer's Work tab as the design, prototype rec.js ordersGrid; additive) ──
          /**
           * The order is restricted on the floor (only named workers make it): the design's Urgency column says "Restricted" when the
           * order is not late. An office fact (the portal never reads this answer); every reader of the row reads it.
           */
          restricted: z.boolean(),
          /**
           * Only with `production=true` — the departments of the order's route in order, each DONE, here NOW or TO_COME: the ONE rule of
           * the orders sheet and the portal (portal-orders/departments.ts orderDepartmentsIn), behind the sheet's production wall
           * (orders.view or workorders.view over the row, else null). Department numbers only — never a worker, a team or a basket.
           * null: no route, a cancelled order, or the wall. "Where it is" draws them as the department bar after the chip.
           */
          departments: z.array(output({ no: z.number().int(), state: z.enum(['DONE', 'NOW', 'TO_COME']) })).nullable().optional(),
          // ── end owr-s2-34 ──
          // ── B-CP-018 (customer page plan C2d): the price check, read only for a price holder (absent without the price grain) ──
          /** The customer's price of the order: its total row, else the sum of its line prices when every line has one; null: none yet. */
          brandPrice: money.price(z.number().int().nullable()),
          /** Equal / Not equal / No customer price yet (never Equal without the customer's price). */
          priceMatch: money.price(z.enum(PRICE_MATCHES)),
          /** Our price − the customer's (+ we ask more); null: the customer's is not known. */
          priceDiff: money.price(z.number().int().nullable()),
          /** How many lines differ ("Not equal · 2 lines"). */
          priceNotEqualLines: money.price(z.number().int()),
          /** B-OM-020 (order money tab; Owner D4): a "Not equal" accepted by hand (in force): the "Not equal" filter and counts leave it out. */
          priceAccepted: money.price(z.boolean()),
          // ── end B-CP-018 ──
        }),
      ),
      /** B-TH-057: the next page's cursor (an id newest first; an opaque sort key and id in a server sort). */
      nextCursor: z.string().nullable(),
    }),
  },
})

export const boardContract = defineContract({
  querystring: input(filterFields),
  response: {
    200: output({
      /** N16: by the step SHOWN (a standing hand step's, else the facts), as the list's `status` term keeps its rows; each order once. */
      byStatus: z.array(output({ status, count: z.number().int() })),
      /** N16 (additive): the orders not shipped yet, by the facts: the list's `open=true` (not the sum of the open states of `byStatus`). */
      open: z.number().int(),
      // ── B-CW-003 (customer Work tab plan §1): the big picture — counts only, never a value per phase (that would be price grain) ──
      /** The seven phases in order, each with its count (0 is sent as 0): every order is in exactly one, so they add up to byStatus. */
      byPhase: z.array(output({ phase: z.enum(ORDER_PHASES), count: z.number().int() })),
      /** Inside NOT_SENT, the exact why: waiting for a yes (PENDING_APPROVAL). owr-s2-f15dep: an open deposit is never a why. */
      notSent: output({ waitsForYes: z.number().int() }),
      // ── end B-CW-003 ──
      /** The board's lanes, in order (closed and cancelled are counted in byStatus). */
      lanes: z.array(status),
      /** Each tile's count is the list's total under its filter (the same query parameters). */
      // B-W2b-323: + waitingForCustomer (design sec:orders.tiles "Waiting for the customer to accept a change").
      // B-SA-012: + waitingForApproval (status PENDING_APPROVAL: the board's first lane).
      tiles: z.array(output({ key: z.enum(['late', 'waitingForApproval', 'waitingForDeposit', 'inProduction', 'readyToShip', 'waitingForCustomer']), count: z.number().int(), filter: z.record(z.string(), z.string()) })),
      /** owr-s2-32 step 3b (additive): the customer's "I paid" notices that wait on the orders under the view — a count, never an amount. Next round 2026-12-18: the order page's PAYMENT_NOTICE rows (OPEN, or RECORDED while its step is asked), 0 without the price right. */
      saysPaid: z.number().int(),
      asOf: instant(),
    }),
  },
})

export const getOrderContract = defineContract({ params: orderParams, response: { 200: one } })

export const makeOrderContract = defineContract({
  // B-W2b-290 (SAL-013): the customer's PO number, when its terms with the company require one and the quote had none.
  // owr-s2-ov3 (BLOCKS A16, A17; the override kit): the customer on hold, the PO number to follow — passed with a reason.
  body: input({ quoteVersionId: id(), customerRef: z.string().trim().max(MAX_TEXT.customerRef).nullish(), override: overrideField().optional() }),
  response: { 200: output({ created: z.boolean(), order: orderView }), 201: output({ created: z.boolean(), order: orderView }) },
})

export const promiseContract = defineContract({
  params: orderParams,
  body: input({
    version,
    promiseDate: businessDate(),
    // ── B-OO-009 (order overview N10): why, as one of the curated reasons the customer reads, and/or the office's own note ──
    /** The curated reason (its words are what the customer reads); an unknown code is a 400. */
    reasonCode: z.enum(PROMISE_REASON_CODES).optional(),
    /** The office's note (never shown to the customer); may be left out or empty when a code is sent; neither is a 400. */
    reason: z.string().trim().max(MAX_REASON).optional(),
    // ── end B-OO-009 ──
    /** Only these lines get the new promise; none: the whole order. */
    lineIds: z.array(id()).max(200).optional(),
    /** owr-s4-f7 (OFFICE-ORDERS row 33): a day in the past passes with a reason (the kit's PROMISE_DAY_PAST); absent: a 409. */
    override: overrideField().optional(),
  }),
  response: { 200: one },
})

export const readyContract = defineContract({ params: orderParams, body: input({ version, reason }), response: { 200: one } })


export const closeContract = defineContract({
  params: orderParams,
  /** A reason is needed when the order is not settled (and the right to close it then, orders.close). */
  body: input({ version, reason: z.string().trim().max(MAX_REASON).nullish() }),
  response: { 200: one },
})

// ── B-SA-011 (sales page plan N8): the small pictures of a page of orders in ONE read (modules/product/images/small-pictures.ts) ──
export const orderPicturesReadContract = defineContract({ body: input({ orderIds: pictureIds() }), response: { 200: smallPicturesView } })
// ── end B-SA-011 ──

// ── B-TH-019: the Customer switcher's numbers ─────────────────────────────────────────────────────────────────────────
export const customersContract = defineContract({
  querystring: input({
    /** A customer's name or code, case-insensitive. */
    q: z.string().trim().min(1).max(100).optional(),
    companyId: id().optional(),
    /** B-SA-020: the counts of made-to-measure orders only (the sheet's `kind=mtm`: "3 open · 1 late" counts what the rows show). */
    kind: z.enum(['mtm']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: {
    200: output({
      /** The customers with orders the reader may see, most recent order first. */
      customers: z.array(
        output({
          id: id(),
          code: z.string(),
          name: z.string(),
          archived: z.boolean(),
          /** Orders in all, open (not shipped yet) and late (the promise passed, not shipped yet). */
          orders: z.number().int(),
          open: z.number().int(),
          late: z.number().int(),
          lastOrderDate: z.string().nullable(),
        }),
      ),
      /** How many customers match (the picker says "type to find" beyond the first `limit`): a count, not money. */
      total: notMoney(z.number().int()),
      // ── B-TH-226: every grant of the reader's orders.view names its customers ("All my customers (3)", a fixed label for one) ──
      limited: z.boolean(),
      asOf: instant(),
    }),
  },
})
// ── end B-TH-019 ──────────────────────────────────────────────────────────────────────────────────────────────────────

// ── B-CL-003 (customers list, 13-backend §4): where each customer's work stands, for a page of the list (./customer-work) ──
export const customersWorkContract = defineContract({
  querystring: input({
    /** 1 to 50 customer ids, comma separated (./customer-work partyIdsTermOf: 400 in words otherwise). */
    partyIds: z.string().trim().min(36).max(50 * 37),
  }),
  response: {
    200: output({
      /** The asked customers the reader reaches (parties.view AND orders.view), in the order asked; an id outside is absent. Counts only. */
      customers: z.array(
        output({
          partyId: id(),
          /** Every order of the customer the reader sees. */
          orders: z.number().int(),
          /** The seven phases in order, 0 as 0 (cw's byPhase shape): they add up to `orders`. */
          phases: z.array(output({ phase: z.enum(ORDER_PHASES), count: z.number().int() })),
          /** The promise passed, not shipped yet (door late=true). */
          late: z.number().int(),
          /** Waiting for a yes (door status=PENDING_APPROVAL). */
          waitsForYes: z.number().int(),
          /** The deposit still open, in every state (door deposit=OPEN). */
          depositOpen: z.number().int().nullable(),
          /** The customer requests still OPEN, and the oldest one (the review window's door). */
          requests: output({ open: z.number().int(), firstId: id().nullable() }),
          /** Conversations whose customer wrote last; null: withheld (no threads.read). */
          replies: z.number().int().nullable(),
          /** The customer's own Urgent marks (door customerUrgency=URGENT), per company: ranks and quota are per company. */
          customerUrgent: output({ count: z.number().int(), byCompany: z.array(output({ companyId: id(), count: z.number().int() })) }),
          /** OUR levels URGENT ("Top") and HIGH among the open orders (door rows=open&priority=URGENT|HIGH). Office only. */
          priority: output({ top: z.number().int(), high: z.number().int() }),
          /** The earliest promise from today on over every company (a passed promise is said by `late` only); business dates. */
          nextPromise: z.string().nullable(),
          lastOrderDate: z.string().nullable(),
          /** The newest order (order date, then made): the row's picture. */
          newestOrder: output({ id: id(), number: z.string() }).nullable(),
          // ── B-CL-009 (settle T19): the Quotes & incoming lane's ONE rule (GET /sales/before-order/counts' numbers); a part the reader
          // holds no right of is absent, never 0 ──
          /** "to answer" (requests NEW / ASSIGNED + portal orders SENT) and "open quotes" (DRAFT, PENDING_APPROVAL, APPROVED, SENT). */
          beforeOrder: output({ toAnswer: z.number().int().optional(), openQuotes: z.number().int().optional(), /* owr-s4-f3 (row 13): price holders only; a count */ priceAsks: notMoney(z.number().int().optional()) }),
          // ── end B-CL-009 ──
          /**
           * owr-s2-21 (design P/rec.js:263, the list's red "On hold" chip): a hold of the customer is in force that the reader may read —
           * of every company, or of a company where the reader reads the customer (parties.view; the holds read's own rule). A yes/no:
           * never the reason, the words or who placed it.
           */
          onHold: z.boolean(),
        }),
      ),
      /** Every waiting reply was read (false: beyond the threads' read cap; the web says so in words). */
      repliesComplete: z.boolean(),
      /** The parts this reader does not get (null in each row). */
      withheld: z.array(z.enum(['replies'])),
      /** Every grant of the reader's orders.view names its customers ("Your customers"). */
      limited: z.boolean(),
      asOf: instant(),
    }),
  },
})
// ── end B-CL-003 ──

// ── B-TH-058 (threads plan TH-4; SHEET-G08; features SHEET.overall-F02, -F03, -F08, -F11; wall W30 / T30): the overall view ──
/** A number that opens its rows: the list's terms (GET /sales/orders) that read exactly what it counts; null: none (it counts nothing). */
const door = output({ count: z.number().int(), filter: z.record(z.string(), z.string()).nullable() })

/** The figures of a view or of one customer of it, each a door; `net` per currency only with the price grain (never summed across). */
const figuresView = output({
  /** The orders. */
  orders: door,
  /** Pieces ordered and shipped (the rows' `units` and `shippedUnits` sum to them) and still owed (open orders: `openUnits`). */
  pieces: output({ ordered: door, shipped: door, open: door }),
  /** The promise passed, not shipped yet (the list's one definition of late). */
  late: door,
  /** The ORDER_LATE_RISK rule calls them at risk (the row's `atRisk`). */
  atRisk: door,
  /** Invoiced None / Part / All (rule C8). */
  invoiced: output({ NONE: door, PART: door, ALL: door }),
  /** The net per currency, one entry each (price grain: absent without it). */
  net: money.price(z.array(output({ currency: z.string(), amount: money.price(z.number().int()), filter: z.record(z.string(), z.string()).nullable() }))),
})

export const summaryContract = defineContract({
  querystring: input({
    ...viewTermFields,
    /** `party`: the figures per customer too (one header per customer), beside those of the whole view. */
    group: z.enum(['party']).optional(),
  }),
  response: {
    200: output({
      /** The whole view (the pinned grand total): every order the terms keep that the reader may see, never only the loaded rows. */
      all: figuresView,
      /** With group=party: one entry per customer of the view (by name), its sheet's name and code and its invoicing rhythm; else null. */
      groups: z
        .array(output({ partyId: id(), code: z.string(), name: z.string(), invoiceTiming: z.enum(['PER_SHIPMENT', 'MONTHLY']), figures: figuresView }))
        .nullable(),
      /** The reader's orders.view names its customers: the figures are of "Your customers" (nothing is said of the others). */
      limited: z.boolean(),
      asOf: instant(),
    }),
  },
})
// ── end B-TH-058 ──────────────────────────────────────────────────────────────────────────────────────────────────────
