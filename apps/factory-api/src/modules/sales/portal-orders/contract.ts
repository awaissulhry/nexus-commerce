import { TO_TELL } from './to-tell'
import { z } from 'zod'
import { lineLayoutView, lineShipToRead, lineStateOut } from '../portal-ordering/grid-schemas' // s2-grid, s2-lines-tabs
import { messageCard, newsCounts, orderWaits, pictureSet, waitCounts } from '../orders/page-contract' // s3-page (N9, N14, N15, N32)
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'
import { grainedJson, money, notMoney } from '@nexus/factory-domain/money/marked'
import { PRODUCTION_SHARE_LEVELS } from '@nexus/factory-domain/production-brand/levels'
import { SALES_LINE_KINDS, STORED_DEPOSIT_KINDS } from '@nexus/factory-domain/sales/quotes/quotes'
import { PROGRESS_STAGES } from '@nexus/factory-domain/sales/portal-orders/progress'
import { PROMISE_REASON_CODES } from '@nexus/factory-domain/sales/portal-orders/promise'
import { CUSTOMER_SHIPMENT_STATUSES, SHIPMENT_MILESTONES } from '@nexus/factory-domain/sales/portal-orders/shipments'
import { CUSTOMER_ORDER_STATUSES, MILESTONE_STATES, MILESTONES, ORDER_CHIPS } from '@nexus/factory-domain/sales/portal-orders/status'
import { ORDER_GROUPS } from '@nexus/factory-domain/sales/portal-orders/status' // pg-s1 S1.2
import { TRACKING_STATUSES } from '@nexus/factory-domain/shipping/labels/tracking'
import { boxesView } from '../../shipping/box-receipt/contract' // box labels with a QR
import { PICTURES_MAX } from '../../product/images/small-pictures-answer' // pg-s2 S2.1: the office's batch body (1–200 ids); owb- po1.1: of both kinds
// owb- po1.4 (order workflow): the customer's own columns (the shared answer shapes).
import { ownColumn, ownValue, recordOwnColumns } from '../own-columns/schemas'
// owb- po2.2 (order workflow): the customer's Money tab and its "I paid" notice.
import { ADDS_UP_KEYS, MONEY_DOCUMENT_KINDS, NOTICE_STATES, PLAN_STATES, PLAN_STEP_KINDS } from '@nexus/factory-domain/sales/portal-orders/money'
// owb- po1.1 (order workflow): the sheet's row kinds and waits, the nine life words, the line model kinds.
import { SHEET_ROW_KINDS, SHEET_WAITS } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { LINE_MODEL_KINDS } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules'
// owr-s2-1 (owr- "orders, both doors"): the open asks' columns (the office sheet's ONE list).
import { SHEET_ASK_COLUMNS } from '@nexus/factory-domain/sales/orders-sheet/rules'
// owr-s2-2 (web A's ask, P2 the List's "Last news"): the ONE log's word keys.
import { ORDER_LOG_ACTIONS } from '@nexus/factory-domain/sales/order-log/faces'

/**
 * Customer orders in the portal (B-W2b-175; SAL-075, SAL-076, SAL-080, SAL-081; design portal.customer.orders). Every
 * status, step and stage comes with its words in Italian and English (`words`). Money is marked price: the API drops it
 * for a role without the price grain (customer Quality, Designer, Viewer; an office preview), and `seesPrices` tells the
 * page to say "Prices are not part of your access" once. No cost, no margin, no person of the office or the floor.
 */

const words = output({ it: z.string(), en: z.string() })
const day = businessDate()
const status = z.enum(CUSTOMER_ORDER_STATUSES)
const pieces = output({ ordered: z.number().int(), shipped: z.number().int(), open: z.number().int() })
const named = output({ code: z.string(), name: z.string() })
const orderParams = input({ orderId: id() })
const live = output({ events: z.array(z.string()) })
/** B-TH-105: the customer's own number of a record with its words (null: none). */
const yourNumber = output({ seq: z.number().int(), words }).nullable()

// ---- owr-s2-1 (owr- "orders, both doors", step 1 + 4; R5 P11 c, P14, P15; plan.md § 3 D3 a) ---------------------------------------
/** A small picture as every portal line answers it: only the small preview's address (60 seconds; null until it exists). */
const smallPicture = output({ small: output({ url: z.string(), expiresAt: instant() }).nullable() })
/**
 * owr-s2-1 P11 c (D3 a): the line's FRONT and BACK pictures in its colour (StyleImage.view: the colourway's own first, else the
 * style's), through the same walls as `picture` (the customer's own label or our collection, the content wall, the small preview
 * only); each null when no picture is marked so. The whole value null: neither is marked (the web keeps the one `picture`).
 */
const linePair = output({ front: smallPicture.nullable(), back: smallPicture.nullable() })
/** owr-s2-1 P14: who asked, said from the reader's side — YOU, a COLLEAGUE of the customer (by name), or FACTORY (never a name). */
const askedBy = output({ who: z.enum(['YOU', 'COLLEAGUE', 'FACTORY']), name: z.string().nullable() })
/**
 * owr-s2-1 P14: one OPEN (or COUNTERED: still waiting for the customer's yes) change or cancel ask on the line, per column — the
 * office sheet's ONE rule (factory-domain orders-sheet asksOfLines): `from` the value now, `to` the asked one ("⌛ to").
 */
const lineAsk = output({ askId: id(), column: z.enum(SHEET_ASK_COLUMNS), from: z.string(), to: z.string(), countered: z.boolean(), by: askedBy })
/** owr-s2-1 P15: the past order a row remakes, by the customer's own number (the order record's `remakeOf` shape). */
const remakeOfShape = output({ id: id(), yourNumber: output({ seq: z.number().int(), words }) })
// ---- end owr-s2-1

const nextShipment = output({
  id: id(),
  /** pg-s1 S1.3 (Owner D6): never the office's shipment series — a shipment is named by its order ("Your order 12 · parcel 1"). */
  number: z.null(),
  /** pg-s1 S1.3 (D6): which of the order's shipments that left it is (1-based, by the moment it left); a packed one not left yet: the next. */
  parcel: z.number().int(),
  status: z.enum(CUSTOMER_SHIPMENT_STATUSES),
  words,
  date: day.nullable(),
  carrierName: z.string().nullable(),
  /** B-W2b-F14: when the carrier expects to deliver it (while packed or on the way); null: not said. */
  expectedDeliveryAt: instant().nullable(),
})

const row = output({
  /**
   * ORDER, or REQUEST: a portal order request sent and not decided yet. fix-portal-numbers-1 (B-TH-303): an order's `number` is
   * null — the customer reads its own `yourNumber`, never the office's series; pg-s1 S1.3 (G3-B1): a request's too (its RQ-… is
   * the company's series: it would tell how much the others ask; the search still finds the row by it). owr-s2-fl3: DRAFT, a Draft
   * order of the party — only with `drafts=true` for a reader who keeps drafts (its status null, its words "Draft", no number).
   */
  kind: z.enum(SHEET_ROW_KINDS),
  id: id(),
  /** Their purchase order number (first in the row). */
  customerRef: z.string().nullable(),
  /**
   * pg-fx4 (Z5): a REQUEST row's subject (the sent draft's title, 1 to 200 characters). owr-s2-23 (S4's ask; design prod.js:80 "Your
   * order 11 · Spring kit 2026"): an ORDER row's too — the subject of the Draft/Sent order it was confirmed from, the order record's
   * `subject` by its ONE rule (store.ts orderSubjects). The customer's own words. null: none (an order made in the office has none).
   */
  subject: z.string().nullable(),
  number: z.null(),
  /**
   * B-TH-105 (Owner decision PR-06): "Your order 12", the customer's own count beside our number. owr-s2-22: a REQUEST row's too — the
   * sent request's own number (the next of the customer's ONE series with its orders, given at its first Send; the order made from it
   * says the same); null: a request sent before the number existed. A DRAFT row (the sheet's): null (D7).
   */
  yourNumber,
  orderedOn: day.nullable(),
  /** owr-s2-fl3: null — a DRAFT row (no customer status before its Send). */
  status: status.nullable(),
  words,
  promiseDate: day.nullable(),
  /** The first promise (kept): the moved mark when it differs from the promise now. */
  originalPromiseDate: day.nullable(),
  promiseMoved: z.boolean(),
  /** The promise moved in the last 14 days (the "Date moved" chip). */
  movedLately: z.boolean(),
  requestedDate: day.nullable(),
  /** Next round 2026-12-18 (PR-2's leftover): + the pieces closed short (not made, not shipped): the list's PIECES keep only what stays. Goods only. */
  pieces: pieces.extend({ closedShort: z.number().int() }),
  netAmount: money.price(z.number().int().nullable()),
  currency: z.string(),
  nextShipment: nextShipment.nullable(),
  /** With progress=true, for the first 10 rows of the page when the customer shares progress (C1); else null. */
  progressPercent: z.number().int().nullable(),
  /** pg-s1 (Z4): the row's one mark "Needs your answer" — an OPEN order whose page has their ACCEPT row (an open ask they may answer); a request: false. */
  needsYou: z.boolean(),
  /**
   * owr-s2-23 (S4's ask; design prod.js:80 `orderPic(o, 28)`): the row's picture, only with `pictures=true` (absent without it) — the
   * ONE order picture rule of POST /portal/sales-orders/pictures (./pictures.ts orderPictures: the chosen picture the customer may
   * see first, else the first goods line's; the content wall; the customer's own label or our collection only; never a file id):
   * `small` its ~320 px preview's 60-second address (null until it exists, or walled), `styleCount` the distinct styles ("+N" =
   * styleCount − 1). null: no picture at all (no line names a style, none chosen). A short list read once (the product page's six
   * rows); a list kept for minutes reads the POST again near the expiry instead (the web's RecordPicture).
   */
  picture: output({ small: output({ url: z.string(), expiresAt: instant() }).nullable(), styleCount: z.number().int() }).nullable().optional(),
})

export const listContract = defineContract({
  querystring: input({
    chip: z.enum(ORDER_CHIPS).default('OPEN'),
    /**
     * Their PO number, our order number, or a style's code or name; pg-fx4: a request's subject. pg-s1 S1.3: a number alone ("12",
     * "#12") is their own number, matched exactly ("Your order 12", never 112), or (without "#") a PO holding it.
     */
    q: z.string().trim().max(80).optional(),
    /** The production progress % of the page's first 10 rows (Home's next deliveries), when shared. */
    progress: z.enum(['true', 'false']).default('false'),
    /** owr-s2-23: each row of the page with its `picture` (the portal product page's "Your orders with it"); an older web asks without it. */
    pictures: z.enum(['true', 'false']).default('false'),
    /**
     * owr-s2-fl3 (plan row 8; design prod.js:34 `prodOrders`, ui.js:137 the menu's Orders count): the party's DRAFT orders as rows too
     * (kind DRAFT), for a reader who keeps drafts (portal.orderDrafts.edit, the Orders page's own rule; anyone else: none) — first in
     * the order, found by the same search (their subject, their PO, or a product of their lines), in the OPEN and ALL chips and their
     * counts and in `count`. The sheet (GET …/sheet) adds its drafts its own way (never counted: ./sheet-rows draftRows).
     */
    drafts: z.enum(['true', 'false']).default('false'),
    /** N33: the filter bar's term (portal.orders): it keeps the rows before the search, the chips and the page. */
    f: filterTerm(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  response: {
    200: output({
      asOf: instant(),
      seesPrices: notMoney(z.boolean()),
      chip: z.enum(ORDER_CHIPS),
      chips: z.array(output({ chip: z.enum(ORDER_CHIPS), count: z.number().int(), words })),
      /** Rows in the chip (after the search). */
      count: z.number().int(),
      items: z.array(row),
      live,
    }),
  },
})

const milestone = output({ key: z.enum(MILESTONES), words, state: z.enum(MILESTONE_STATES), date: day.nullable(), expected: day.nullable(), current: z.boolean() })

const sizeRow = output({ size: z.string().nullable(), ordered: z.number().int(), shipped: z.number().int(), open: z.number().int(), closedShort: z.number().int(), unitPrice: money.price(z.string().nullable()) })

const line = output({
  /** s2-grid (D8): the line's own delivery address (the order's shipTo shape; null: as the order) and its address-book entry. */
  shipTo: lineShipToRead.nullable().optional(), // N22: or the marker that it is hidden from this reader
  shipToAddressId: id().nullable().optional(),
  /**
   * s2-lines-tabs (plan item 11): the Status column (sales/orders/line-states.ts) with the values the customer's waiting change asks; its own
   * note on the line, its material and its size in words when they are none of the product's; how many files of the line it may open.
   */
  status: lineStateOut.optional(),
  customerNote: z.string().nullable().optional(),
  materialText: z.string().nullable().optional(),
  sizeText: z.string().nullable().optional(),
  filesCount: z.number().int().optional(),
  id: id(),
  seq: z.number().int(),
  kind: z.enum(SALES_LINE_KINDS),
  /** Session 2 PR 4: + the product's id, as the customer's own choice of products names it (the Lines grid finds its colours and sizes by it). */
  style: output({ id: id().optional(), code: z.string(), name: z.string() }).nullable(),
  colourway: named.nullable(),
  /**
   * owr-b-83 (F16; prototype rec.js:118 Order facts › Material, :378 the Lines chip): the line's LEATHER — its option of a MATERIAL group (the
   * ONE reader the office's order page and the price read), by name only; null: not decided yet (a fee line: null). Optional for an older
   * reader.
   */
  material: output({ name: z.string() }).nullable().optional(),
  description: z.string().nullable(),
  /** A made-to-measure unit: the rider and the measurement revision it is made to, and its base size. */
  measurement: output({ riderName: z.string(), revision: z.number().int() }).nullable(),
  baseSize: z.string().nullable(),
  quantity: z.number().int(),
  unitPrice: money.price(z.string()),
  netAmount: money.price(z.number().int()),
  vatAmount: money.price(z.number().int()),
  /** The line's own dates when they differ from the order's (null: the order's). */
  requestedDate: day.nullable(),
  promiseDate: day.nullable(),
  /** Closed short: the pieces that will not be made or shipped, and the day. */
  closedShort: output({ quantity: z.number().int(), on: day.nullable() }).nullable(),
  /** s2-lines-tabs (R6): a change of the order took it out: shown, its money 0, in no total and no count of the order. */
  takenOut: z.boolean(),
  sizes: z.array(sizeRow),
  pieces,
  /** owr-s1-ordwait (S2's A11 / A13 "Sizes to follow"): the pieces of the line whose sizes come later (0: none; a fee or a unit: 0). */
  piecesToFollow: z.number().int(),
  /**
   * owr-s1-ordwait (S4's A19 "Price to follow"): the factory still sets this line's price — a PRICE fact: marked with the price grain, so
   * the money filter itself drops it for a reader without prices (owr-s1-fx17, check-money-grains).
   */
  priceToFollow: money.price(z.boolean()),
  /**
   * Next round 2026-12-18 (Owner Q1 = A): a charge (FEE line) the factory credited — part of what the order never bills (the ONE rule,
   * factory-domain neverBilledPartsOf), named "Cancelled charges" on the customer's page, never "Cancelled pieces". A goods line: false. A
   * PRICE fact: marked with the price grain, so the money filter drops it for a reader without prices.
   */
  feeCredited: money.price(z.boolean()),
  /**
   * owb-po-lms1 (B-SA-046d's shape, the change rules' lines): the line's small picture (its colourway's, else its style's main) through
   * the portal's walled read and the content wall — only the small preview's address (60 seconds; null until it exists); null: none.
   */
  picture: output({ small: output({ url: z.string(), expiresAt: instant() }).nullable() }).nullable().optional(),
  /**
   * owb-po-lms1: the line's newest artwork file the customer may open — its name and pages (no page count is stored: 1); null: none.
   * owr-s2-9c (web C's ask 2026-11-30 10:25, "Open big", look S2-7): + `fileId` — that same file (the order's own design file, shared
   * with this customer, available, past the content wall; a priced one only with prices): the portal opens it big through GET
   * /files/:fileId (+ /download), the files' own walls. Never another customer's file.
   */
  mockup: output({ name: z.string(), pages: z.number().int(), fileId: id().optional() }).nullable().optional(),
  // owr-s2-fx3: NO `note` here — SalesOrderLine.note is the office's "For the floor — no prices" note (StyleTable), never the customer's.
  // The customer's line words are the line's `description` ("On the order — the customer sees it"), already in this read.
  /** owr-s2-1 P11 c (D3 a): the line's front + back pair in its colour (`linePair`); null: none marked. */
  pictures: linePair.nullable().optional(),
})

export const recordContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      asOf: instant(),
      seesPrices: notMoney(z.boolean()),
      order: output({
        /** s2-grid (D4): the lines grid's layout of the order (null: the grid's own). */
        lineLayout: lineLayoutView.nullable().optional(),
        id: id(),
        customerRef: z.string().nullable(),
        /** owb- po2 (S1 lead add): the subject of the Draft/Sent order it was confirmed from (its title); null: none. */
        subject: z.string().nullable(),
        /**
         * owb-po-lms1: WAITING_YOU while a design approval (ARTWORK / PROOF) waits for the person (portal.approvals.view); null: none.
         * owr-s2-1 P4: HELP while the customer's Factory designer (or backup) follows the order or the request it came from ("Give to the
         * designer", of1) and no design waits for the person (WAITING_YOU wins) and the newest design approval is not approved — the
         * office sheet's "With the designer" rule. Never the designer's name.
         */
        /** ASKED: the customer asked for help with the graphics; the office has it and gives it to a designer. */
        design: z.enum(['WAITING_YOU', 'HELP', 'ASKED']).nullable().optional(),
        /** The customer said yes to its design (also in the seconds of Undo): nobody works on it, and no help with it is offered. */
        designApproved: z.boolean().optional(),
        /** What they said yes to, for each line that it is about: shown where a line has no design of its own (./approved-designs.ts). */
        approvedDesigns: z.array(output({ lineId: id(), fileId: id(), name: z.string() })).optional(),
        /**
         * The factory makes one piece first and waits for the customer's word before it makes the rest (./first-piece.ts): it is made (MAKING),
         * it is there and their word is asked (WAITS), or what they said (YES; CHANGED: yes, but the product was changed since; CHANGE), while the rest is not started; `whole`: of every line of
         * the order, else only of its own. null: none.
         */
        firstPiece: output({ step: z.enum(['MAKING', 'WAITS', 'YES', 'CHANGED', 'CHANGE']), lineId: id(), whole: z.boolean() }).nullable().optional(),
        /** owb-po-lms1: the past order this one remakes (a reorder's), by the customer's own number; null: none. */
        remakeOf: output({ id: id(), yourNumber: output({ seq: z.number().int(), words }) }).nullable().optional(),
        /**
         * owr-s2-2 (web C's ask, P3 on a confirmed order): the customer's own Draft/Sent order this order was confirmed from (its
         * PortalOrderRequest id, the party's own; the newest decided one); null: none (a quote's order, one the office typed).
         */
        requestId: id().nullable().optional(),
        /**
         * owr-s2-2 (web C's ask, P5 the design approval window): the design approval (ARTWORK or PROOF on the order or one of its
         * lines, OPEN, of this customer) that waits for this person's yes — its id, the oldest first; null: none, or the person does
         * not read approvals (portal.approvals.view). Never an office series.
         */
        designApproval: output({ requestId: id() }).nullable().optional(),
        /** For who may not answer it: the names of the colleagues who may (none: nobody of the customer may); null: the reader may, or no design waits. */
        designWaitsFor: z.array(z.string()).nullable().optional(),
        /** owb-po-lms1: the ship way of its shipments (design § 7): ALONE · TOGETHER (with another order of yours) · WAREHOUSE (our warehouse first); null: no shipment yet. */
        delivery: z.enum(['ALONE', 'TOGETHER', 'WAREHOUSE']).nullable().optional(),
        /** owr-s1-p3 (FINISH PORTAL H5; P/rec.js waitingOf): how many of its shipments at our warehouse wait for the customer's label. */
        labelWaits: z.number().int().min(0).optional(),
        /** owr-s1-p3 (FINISH PORTAL H5): its open returns and complaints, by kind (only for who reads them; else none). */
        openClaims: z.array(z.enum(['RETURN', 'COMPLAINT'])).optional(),
        // pp-s s.1 (O3-W1): the office's series (a count across every customer) is never in the customer's order: its own
        // number (`yourNumber`) and its PO name it. A key left out here is stripped from the answer.
        // B-TH-105
        yourNumber,
        status,
        words,
        orderDate: day,
        requestedDate: day.nullable(),
        promiseDate: day.nullable(),
        originalPromiseDate: day.nullable(),
        promiseMoved: z.boolean(),
        currency: z.string(),
        language: z.string(),
        /** The delivery address as agreed (the order's snapshot); owr-s2-ov3 (BLOCKS A18): null — it is still to follow. */
        shipTo: z.record(z.string(), z.unknown()).nullable(),
        paymentTerms: z.string().nullable(),
        /** Made to measure for a consumer: no right of withdrawal applies. */
        noWithdrawal: z.boolean(),
        /** Production starts when the deposit is received. */
        depositRequired: z.boolean(),
        netAmount: money.price(z.number().int()),
        vatAmount: money.price(z.number().int()),
        grossAmount: money.price(z.number().int()),
        /** No tax details yet: the total is without VAT, and VAT is added later. */
        vatLater: z.boolean(),
        /** A revised order waits for their re-confirmation (the re-confirm step is its own page). */
        reconfirmNeeded: z.boolean(),
        cancelledOn: day.nullable(),
        version: z.number().int(),
        /** B-OM-005 (order money tab M1-S4): what is still to pay on the order, by the office's own rule (a cancelled order owes 0). */
        stillToPay: money.price(z.number().int().nullable()),
        /**
         * Next round 2026-12-18 (A4): what the customer paid on the order — the ONE rule's `paid` (payments placed on its deposit requests
         * and its share of its invoices' payments, less refunds), the Money tab's own figure; never the total less still to pay.
         */
        paid: money.price(z.number().int().nullable()),
        /**
         * Next round 2026-12-18 (Owner Q1 = A): the gross the order will never bill — its pieces cancelled (closed short) and credited fees, the
         * ONE rule's `neverBilled` (the Money tab's NEVER_BILLED row, as a positive amount). The total stays the agreed one; the customer's
         * Overview says this under it ("Cancelled pieces − € X").
         */
        neverBilled: money.price(z.number().int().nullable()),
      }),
      milestones: z.array(milestone),
      promiseHistory: z.array(
        // B-OL-004 (18 F23): `reason` null — the office gave none (the customer reads no reason, never "Our planning changed").
        output({ on: day, from: day.nullable(), to: day, lines: z.array(z.number().int()), reason: output({ code: z.enum(PROMISE_REASON_CODES), words }).nullable() }),
      ),
      deposits: z.array(
        output({
          id: id(),
          kind: z.enum(STORED_DEPOSIT_KINDS),
          status: z.string(),
          amount: money.price(z.number().int()),
          currency: z.string(),
          dueDate: day,
          paidAt: instant().nullable(),
          /** B-OM-005 (order money tab M3-B6): what the customer's payments placed on it so far (a part payment shows). */
          paidAmount: money.price(z.number().int()),
        }),
      ),
      lines: z.array(line),
      pieces: pieces.extend({ closedShort: z.number().int() }),
      /**
       * What the customer sees of its production (its own share level, C1; B-PR-40: the old progress switch dropped): GET
       * …/progress answers from PROGRESS on (production-brand/levels shares(level, 'progress')).
       */
      productionLevel: z.enum(PRODUCTION_SHARE_LEVELS),
      /**
       * Next round 2026-12-18 (D3): the order has a production part (GET /portal/production/:orderId answers it) — kept by the keeper, or
       * with its production row (production/brand/facts hasProductionPart, the ONE rule of that read's 404). False: the page asks nothing.
       */
      hasProduction: z.boolean(),
      shipments: output({ shown: z.number().int(), onTheWay: z.number().int() }),
      /** owb- po1.4: the customer's own columns ON this order (in order) and their values (lineId → columnId → value). */
      ownColumns: recordOwnColumns,
      /** owb- po1.5: the order's chosen picture (fileId null: none — the first line's design), when, and the file's type when the customer opens it. */
      picture: output({ fileId: id().nullable(), setAt: instant().nullable(), contentType: z.string().nullable() }),
      // ---- s3-page (owner round 2026-12-17, Session 3 PR 2): who chose it (N9) · what the customer wrote (N32) · what waits, for whom (N14).
      ...pictureSet,
      message: messageCard,
      waits: orderWaits,
      // ---- end s3-page
      live,
    }),
  },
})

const stageFigures = { ordered: z.number().int(), cut: z.number().int().nullable(), sewn: z.number().int().nullable(), inspected: z.number().int().nullable(), packed: z.number().int().nullable() }

export const progressContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      /** When the counts were read (at most once a minute). */
      asOf: instant(),
      refreshSeconds: z.number().int(),
      stages: z.array(output({ key: z.enum(PROGRESS_STAGES), words })),
      lines: z.array(
        output({ lineId: id(), seq: z.number().int(), style: named.nullable(), colourway: named.nullable(), ...stageFigures, sizes: z.array(output({ size: z.string().nullable(), ...stageFigures })) }),
      ),
      whole: output(stageFigures),
      percent: z.number().int().nullable(),
    }),
  },
})

const trackingEvent = output({ at: instant(), status: z.enum(TRACKING_STATUSES), words, description: z.string().nullable(), location: z.string().nullable(), parcelSeq: z.number().int().nullable() })

const shipment = output({
  id: id(),
  // owb-po2c: no `number` — the office's shipment series (SH-…) never reaches the customer (it would tell how much others ship).
  status: z.enum(CUSTOMER_SHIPMENT_STATUSES),
  words,
  transportBy: z.string(),
  carrierName: z.string().nullable(),
  packedAt: instant().nullable(),
  shippedAt: instant().nullable(),
  deliveredAt: instant().nullable(),
  /** B-W2b-F14: when the carrier expects to deliver it (while packed or on the way; none once delivered or returned). */
  expectedDeliveryAt: instant().nullable(),
  /** B-OP-031: the number typed for a carrier booked by hand; no carrier feeds it ("No live tracking"). null: none. */
  typedTrackingNumber: z.string().nullable(),
  /** B-OP-034: the tracking link typed beside it ("Track ›", https only); null: none. */
  typedTrackingUrl: z.string().nullable(),
  ddt: output({ number: z.string(), date: day }).nullable(),
  milestones: z.array(output({ key: z.enum(SHIPMENT_MILESTONES), words, done: z.boolean(), at: instant().nullable() })),
  parcels: z.array(
    output({
      seq: z.number().int(),
      trackingNumber: z.string().nullable(),
      /** B-W2b-F14: "Track on the carrier's site": the carrier's https tracking page and the link's words; null: none. */
      trackingLink: output({ url: z.string(), words }).nullable(),
      status: z.enum(TRACKING_STATUSES).nullable(),
      words: words.nullable(),
      lastEvent: trackingEvent.nullable(),
    }),
  ),
  events: z.array(trackingEvent),
  lines: z.array(output({ lineSeq: z.number().int(), style: named.nullable(), colourway: named.nullable(), size: z.string().nullable(), quantity: z.number().int() })),
  /** B-OP-044 (order page N6): the customer's other orders this shipment carries — "also N pieces of your order #12" (empty: none). */
  otherOrders: z.array(output({ yourNumber, customerRef: z.string().nullable(), pieces: z.number().int() })),
  papers: z.array(output({ fileId: id(), name: z.string(), contentType: z.string(), sizeBytes: z.number().int(), versionNo: z.number().int() })),
  /** owb- po2.6 (S3's ss1): "At the factory's warehouse" — where it is there (S3's value as is); null: it goes straight to the customer. */
  atWarehouse: output({ place: z.string(), city: z.string().nullable(), since: instant().nullable(), sentOn: z.boolean(), labelSent: z.boolean(), /* pieces that left it on their own, and how many are still there */ parts: z.array(output({ pieces: z.number().int(), sentAt: instant(), to: z.string(), carrierName: z.string().nullable(), trackingNumber: z.string().nullable() })).optional(), left: z.number().int().optional() }).nullable().optional(),
  /** Box labels with a QR: what is in each box, which arrived (when, by whom) and whether the reader may say so. Null: it has no boxes. */
  boxes: boxesView.nullable(),
})

export const shipmentsContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      asOf: instant(),
      shipments: z.array(shipment),
      stillToShip: z.array(
        output({ lineId: id(), seq: z.number().int(), style: named.nullable(), colourway: named.nullable(), size: z.string().nullable(), ordered: z.number().int(), shipped: z.number().int(), open: z.number().int(), expected: day.nullable() }),
      ),
      /** Nothing shipped yet: the first day expected (the earliest open line's). */
      firstExpected: day.nullable(),
      live,
      /**
       * owb-po-lms1: the order's returns and complaints, newest first (absent: the person reads neither). `words` the customer's own,
       * never an office series; `by` YOU (the portal, a claim link) or FACTORY; `state` OPEN or SOLVED.
       */
      claims: z.array(output({ id: id(), kind: z.enum(['COMPLAINT', 'RETURN']), words: z.string(), at: instant(), by: z.enum(['YOU', 'FACTORY']), state: z.enum(['OPEN', 'SOLVED']) })).optional(),
    }),
  },
})

// ---- B-TH-061 (SHEET-G10, Owner decision 13; wall W39 / T39): the customer's own sheet — the list's rows with the columns the office
// ticked for the portal, and "Download all" written by the server in the partner scope (never the export job).
const portalColumn = output({
  /** The column id (`cf:<code>`, a money one `cf:price:<code>`). */
  columnId: z.string(),
  code: z.string(),
  type: z.string(),
  labelIt: z.string(),
  labelEn: z.string(),
  unit: z.string().nullable(),
  grain: z.string().nullable(),
  /** A list's values the rows use (null: not a list field). */
  options: z.array(output({ code: z.string(), labelIt: z.string(), labelEn: z.string() })).nullable(),
})
const portalCell = output({ value: grainedJson(), wordsIt: z.string().nullable(), wordsEn: z.string().nullable() })

// ---- owb- po1.1 (order workflow; the S1 build's FIXED Shape "SHEET"): the order as ONE thing — each row's page, life, lines (C rows),
// own columns, waits and acts; drafts as rows when asked (`drafts=true`).
const sheetLine = output({
  id: id(),
  seq: z.number().int(),
  /** OWN (the customer's own label) · RANGE (the factory's collection) · NEW (a new design: a garment type) · TEXT (the customer's words). */
  model: output({ kind: z.enum(LINE_MODEL_KINDS), words: z.string().nullable(), garmentType: z.string().nullable() }),
  /** Session 2 PR 2 (N13): the product the line names (an OWN or RANGE model), its name and kind apart, as the office's sheet sends them; null: the customer's own words. */
  product: output({ code: z.string(), name: z.string(), productType: z.enum(PRODUCT_TYPES) }).nullable(),
  /**
   * owr-b-83 (F16): the line's LEATHER by name (prototype sheet.js:98) — a confirmed line's MATERIAL option, a Draft / Sent catalogue line's
   * written leather else its material choice (as Confirm reads it); null: not decided yet. A described or made-to-measure line: its
   * "Material" choice, else the colourway it names (settle 4). A name only, never a price.
   */
  material: z.string().nullable(),
  /** "50 × 2 · 52 × 3"; null: none (a by-person line: its people). */
  sizes: z.string().nullable(),
  /** What only the customer can still say about it and what still changes something (./to-tell.ts): Home asks these; empty: nothing. */
  toTell: z.array(z.enum(TO_TELL)),
  pieces: z.number().int(),
  /** columnId → value (the columns ON the row only). */
  ownValues: z.record(z.string(), ownValue),
  /** owb-po-lms4: the line's small picture (the order record's and the draft record's shape and rule): only the small preview's address (60 seconds; null until it exists); null: none. */
  picture: output({ small: output({ url: z.string(), expiresAt: instant() }).nullable() }).nullable().optional(),
  /** owr-s2-1 P11 c (D3 a): the line's front + back pair in its colour (`linePair`); null: none marked. */
  pictures: linePair.nullable().optional(),
  /** owr-s2-1 P14: an ORDER line's open asks, oldest first (`lineAsk`); a Draft or Sent row's lines: empty (they type, they do not ask). */
  asks: z.array(lineAsk).optional(),
})
const sheetFacts = {
  /** The order page the row opens: a confirmed order, or a Draft or Sent order (its request). */
  page: output({ kind: z.enum(['order', 'request']), id: id() }),
  /** The base's nine words (orderLifeOf) and its note ("40 of 114", cancelled, refused, waits for the office's yes …). */
  life: z.enum(ORDER_LIFE),
  lifeNote: output({ kind: z.enum(LIFE_NOTE_KINDS), shipped: z.number().int().optional(), total: notMoney(z.number().int().optional()) }).nullable(),
  lines: z.array(sheetLine),
  ownColumnIds: z.array(id()),
  /** "Waits · news": only what waits; SEND_LABEL (owb- po2.6): a shipment arrived at the factory's warehouse waits for the customer's label. */
  waits: z.array(output({ kind: z.enum(SHEET_WAITS), count: z.number().int().nullable() })),
  may: output({ edit: z.boolean(), send: z.boolean(), delete: z.boolean(), takeBack: z.boolean(), picture: z.boolean() }),
  // ---- s3-page (owner round 2026-12-17, Session 3 PR 2) — ADDITIVE
  /** N15: something new the person has not read, or marked not read by hand: the row is bold. */
  unread: z.boolean(),
  /** N15: what is new since they last opened it: the order confirmed, the factory's files, the factory's messages. */
  news: output(newsCounts),
  /** N32: the first words the order was sent with, on one line; null: none. */
  snippet: z.string().nullable(),
  /** N14: how many things wait for the customer and for the factory, as the order's window lists them (beside `waits`, the older chips). */
  waitCounts,
  // ---- end s3-page
  /**
   * owr-s2-1 P15 ("Remake of order 13", violet): the past order the row remakes, by the customer's own number — a reorder's (its
   * Draft/Sent order of source REORDER: its lines' copied order lines → their order, the party's own, the most named), else for an
   * ORDER the order a return's remake replaces; the order record's own rule. null: none.
   */
  remakeOf: remakeOfShape.nullable().optional(),
  /**
   * owr-s2-1 P15 ("Designer helps", pink): the customer's Factory designer (or backup) follows the order or the request it came from
   * ("Give to the designer", of1) — and, on an ORDER, its newest design approval is not approved yet. A yes/no only: never a name.
   */
  designerHelps: z.boolean().optional(),
  /**
   * owr-s2-40 (D3 a; prototype ui.js:19 orderPage: the order's chosen picture, else the FIRST line's page — its front + back — with
   * "+n"; portal.js:22 the List's picture, :24 the card's): the pair the row's own picture place draws — the `pictures` of its first
   * line that names a product (its own walls: `linePair`), only while no picture of the order's own is chosen (the order's or the
   * Draft / Sent order's pictureFileId: the chosen one is drawn instead, as before). null: none (the row's one picture as before).
   */
  pictures: linePair.nullable().optional(),
}
// ---- end owb- po1.1

export const sheetContract = defineContract({
  // owb- po1.1: `drafts=true` adds the party's drafts on the first page of OPEN and ALL (an older web asks without it: no DRAFT kind).
  // owr-s2-fl3: the list's own querystring holds `drafts` now; the sheet keeps its own reading of it (./sheet.ts: never counted).
  querystring: input({
    ...listContract.querystring.shape,
    /**
     * PR-16 (video build 2026-12-20, CUS-04; design R1 § W4 "Withdrawn orders are kept, but hidden"): the party's withdrawn requests (the
     * customer's ✕, or a draft taken back and deleted: it keeps its number) and the ones the factory refused, as rows too — kind REQUEST,
     * status CANCELLED, life WITHDRAWN (note REFUSED for a refusal), nothing to do but open — on the first page of ALL, last; never counted
     * in `count`, the chips or the band. The Orders page asks it (its ‹Withdrawn n› chip shows them); Home asks without it (none).
     */
    withdrawn: z.enum(['true', 'false']).default('false'),
  }),
  response: {
    200: output({
      asOf: instant(),
      seesPrices: notMoney(z.boolean()),
      chip: z.enum(ORDER_CHIPS),
      chips: z.array(output({ chip: z.enum(ORDER_CHIPS), count: z.number().int(), words })),
      count: z.number().int(),
      // ---- pg-s1 S1.2 (portal grid Z3, H4): the band's numbers, counted by the server over the party's own rows BEFORE the search
      // (a search never moves them) — its orders, catalogue requests and requests; never another customer's.
      /** Each group of the band, in the groups' order (factory-domain ORDER_GROUPS). */
      groups: z.array(output({ group: z.enum(ORDER_GROUPS), count: z.number().int() })),
      /** Every open order and request (Requests … Shipped), each once. */
      open: z.number().int(),
      /** The requests we asked something about (NEED_INFO) and the OPEN orders waiting for their re-confirmation. */
      needsYou: z.number().int(),
      // ---- end pg-s1 S1.2
      /** The portal columns: every customer's fields shown in the portal and this customer's own. */
      columns: z.array(portalColumn),
      /** The list's rows (`number` null: the customer reads its own `yourNumber`, never an office series), each with its cells by column id. */
      // owb- po1.1: + kind DRAFT (status null: no customer status yet) and every row's facts.
      // owb-po-lms1 (item 12): an ORDER row's department bar — each department of its route by NUMBER (the web names it) and where the
      // work is: DONE · NOW · TO_COME; null: cancelled, waiting for our yes, or no route yet. Never a worker, team or basket number.
      // owr-s2-1 P8: a DRAFT and a REQUEST (Sent) row too — the route of its lines' products (each product's RELEASED version: the
      // customer's own route on it first, else the product's), every department TO_COME (a true "not started"); null: no line names a
      // product, or no product has a route yet. Never an invented route.
      // owr-s2-2 (web A's ask, P2; prototype portal.js:16 lastNews, :27-29 the List's "Last news"): the newest line of the row's ONE order
      // log the customer may read (the faces ALLOW-list: its own people by name, every factory person "The factory"; never a worker, an
      // office note or an office series) — its word key and when; null: none yet. Read over the row's own records (the order or Draft/
      // Sent order, its lines, the request an order came from, its shipments); the order's files' rows are not read here.
      items: z.array(row.extend({ values: z.record(z.string(), portalCell), ...sheetFacts, departments: z.array(output({ no: z.number().int(), state: z.enum(['DONE', 'NOW', 'TO_COME']) })).nullable().optional(), stage: words.nullable().optional().describe('Its stage as the board says it, while no department is shared; null: none, or not in the work.'), lastNews: output({ action: z.enum(ORDER_LOG_ACTIONS), at: instant() }).nullable().optional() })),
      /** owb- po1.1: the customer's own columns any row on the page uses, each once. */
      ownColumns: z.array(ownColumn),
      live,
    }),
  },
})

export const sheetDownloadContract = defineContract({
  querystring: input({
    chip: z.enum(ORDER_CHIPS).default('OPEN'),
    q: z.string().trim().max(80).optional(),
    /** N33: the filter bar's term, as the sheet's. */
    f: filterTerm(),
    format: z.enum(['XLSX', 'CSV']).default('XLSX'),
    /** Default: the person's language. */
    locale: z.enum(['it', 'en']).optional(),
  }),
  response: {},
})
// ---- end B-TH-061

// ---- owb- po2.2 (order workflow; design § 5m; the S1 Shape "MONEY"): the customer's Money tab — the price grain only (403 without) —
// and "I paid: tell the factory…" (a notice: nothing owed changes). Amounts in minor units, marked price.
// The money guard (check-money-grains) reads a field's NAME: a field named like money is written `money.price(…)` in place; this
// constant serves only fields whose names do not look like money (order, invoiced, paid, stillToPay, open).
const amount = money.price(z.number().int())
const notice = output({ id: id(), stepId: id().nullable(), amount: money.price(z.number().int()), paidOn: day, state: z.enum(NOTICE_STATES) })
export const moneyContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      currency: z.string(),
      // owb-po-lms1: `payments` = how many payments were recorded on the order (a count, not money).
      totals: notMoney(output({ order: amount, invoiced: amount, paid: amount, stillToPay: amount, payments: notMoney(z.number().int()).optional() })),
      /** No tax details yet: the order total is without VAT, and VAT is added later. */
      vatLater: z.boolean(),
      /** The transport no invoice asks yet, without VAT: a known sum (ALL), or a price for each delivery or box. */
      transport: output({ amount: money.price(z.number().int()), per: z.enum(['ALL', 'DELIVERY', 'BOX']) }).nullable(),
      /** How it adds up: lines, charges, VAT, never billed, credit notes, paid, written off (negative), paid too much (next round A4: it comes to still to pay). */
      addsUp: z.array(output({ key: z.enum(ADDS_UP_KEYS), amount: money.price(z.number().int()) })),
      /** The payment plan: its milestones (else its deposit requests) and the rest (`id` 'REST': no deposit request, no milestone). */
      plan: z.array(output({ id: z.string(), kind: z.enum(PLAN_STEP_KINDS), percent: z.number().nullable(), amount: money.price(z.number().int()), due: day.nullable(), state: z.enum(PLAN_STATES), paid: amount, noticeOpen: z.boolean() })),
      /** The order's invoices and their credit notes (the customer's own documents: their numbers shown). */
      invoices: z.array(output({ id: id(), kind: z.enum(MONEY_DOCUMENT_KINDS), number: z.string(), date: z.string(), amount: money.price(z.number().int()), open: amount, documentId: id().nullable(), /** how many of their orders this one bill is for (absent: this one) */ orders: z.number().int().optional() })),
      notices: z.array(notice),
      may: output({ notify: z.boolean() }),
      /** While something is still to pay: the factory's account (null: none on record) and what to write in the transfer. */
      pay: output({ bank: output({ accountHolder: z.string(), iban: z.string().nullable(), accountNumber: z.string().nullable().optional(), bic: z.string().nullable(), bankName: z.string().nullable() }).nullable(), reference: z.string() }).nullable(),
    }),
  },
})
export const paymentNoticeContract = defineContract({
  params: orderParams,
  body: input({
    /** A step of the plan (a milestone or a deposit request of this order); null: none (the rest). */
    stepId: id().nullable(),
    amount: money.price(z.number().int().min(1)),
    paidOn: day,
    method: z.string().trim().max(60).optional(),
    note: z.string().trim().max(1000).optional(),
    /** A receipt the customer sent (one of its own files). */
    fileId: id().optional(),
  }),
  response: { 200: notice },
})
// ---- end owb- po2.2

// ---- owb- po2.4 (order workflow): factory people for your brand — the office people of THIS customer's pool (never a worker, a team,
// a phone or an e-mail); a picture of letters (no photo yet).
export const factoryPeopleContract = defineContract({
  response: {
    200: output({
      people: z.array(output({ id: id(), name: z.string(), role: words, picture: output({ kind: z.enum(['LETTERS', 'ICON']), icon: z.string().nullable(), colour: z.string().nullable() }) })),
    }),
  },
})
// ---- end owb- po2.4

// ---- pg-s2 S2.1 (portal grid D4, Z12, H6): the small pictures of the customer's own orders (the list's picture column) -----------
/**
 * POST /portal/sales-orders/pictures {orderIds 1–200, each once}: the office's batch answer shape (product/images/small-pictures
 * smallPicturesView) for the customer's OWN orders only — an id that is not one of them is absent; never a file id (`fileId` null).
 */
export const picturesContract = defineContract({
  // owb- po1.1: + the party's Draft and Sent orders (`requestIds`); at least one id in all, at most 200 (the handler says it in words).
  body: input({ orderIds: z.array(id()).max(PICTURES_MAX).default([]), requestIds: z.array(id()).max(PICTURES_MAX).default([]) }),
  response: {
    200: output({
      pictures: z.array(
        output({
          /** One of the customer's own orders, or (owb- po1.1) one of its Draft or Sent orders (another customer's, or an unknown id, is absent). */
          id: id(),
          /** owb- po1.1: null only for a Draft or Sent order whose lines name no style (its chosen picture shows). */
          styleId: id().nullable(),
          styleCode: z.string().nullable(),
          styleName: z.string().nullable(),
          /** The order's distinct goods styles ("+2" beside the picture). */
          styleCount: z.number().int(),
          /** Always null: the portal never gets a file id it could open. */
          fileId: z.null(),
          contentType: z.string().nullable(),
          /** A presigned GET of the ~320 px preview (60 seconds); null until it exists, or without a picture. */
          small: output({ url: z.string(), expiresAt: instant() }).nullable(),
        }),
      ),
      asOf: instant(),
    }),
  },
})
// ---- end pg-s2 S2.1
