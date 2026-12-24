import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { DESIGN_STEPS } from '@nexus/factory-domain/sales/before-work/rules'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders' // N16
import { SHEET_ASK_COLUMNS, SHEET_LINE_KINDS, SHEET_LIVES } from '@nexus/factory-domain/sales/orders-sheet/rules'
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules' // owr-a-f15b (W10): a line's kind
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { lateView } from '../../production/late-view'
import { newsCounts, waitCounts } from './page-contract' // s3-page (N14, N15)

/**
 * owb-of1 (order workflow, plan.md § 5b, § 5c; the Shape FIXED in build/briefs/owb-of1.md — web A of3 and web B of5 code against it):
 * the office's ONE orders sheet over the Draft and Sent orders (PortalOrderRequest) and the confirmed ones (SalesOrder), and the
 * band of a Draft or Sent order. NO price field, for anybody (the design: prices are Finance's page) — so nothing here is marked
 * money and nothing may be.
 */

const picture = output({ fileId: id(), contentType: z.string(), small: z.boolean() })
const party = output({ id: id(), code: z.string(), name: z.string() })
/**
 * owr-s2-37b (look round 6, C-name; prototype sheet.js:79 / :277 `custOf(o).name`, additive): a sheet row's customer says its SHORT
 * name too — `tradeName`, as the customer's record holds it (null: none; the web then writes `name`, the legal name). The row's own
 * party only, read in the same join as `name`: no new reach, the brand wall is the row's.
 */
const sheetParty = output({ id: id(), code: z.string(), name: z.string(), tradeName: z.string().nullable() })
const life = z.enum(ORDER_LIFE)

// ---- owr-s2-40 (plan.md § 3 D3 a; prototype ui.js:17-19 pagePic / orderPage, sheet.js:127-128: "a line shows its front + back pair in
// its colour"): the front + back pair, in the portal's `linePair` shape (portal-orders/contract.ts) — ADDITIVE.
/** One side: only the small preview's address (60 seconds; null until the preview exists). */
const pairSide = output({ small: output({ url: z.string(), expiresAt: instant() }).nullable() })
/**
 * A line's FRONT and BACK pictures in its colour (BASE's StyleImage.view: the colourway's own first — its main one, then by its place
 * in the gallery — else one marked so with no colourway; never another colourway's), each null when none is marked so. The walls:
 * files.read over the file's company (the row's own picture rule), a style of the row's own customer label or of our own collection
 * only (the brand wall: never another customer's own-label picture on this row), AVAILABLE picture files, never a priced one, only
 * the SMALL preview's address. A store that does not answer never fails the sheet: no address (the row's one picture as before).
 */
const sheetPair = output({ front: pairSide.nullable(), back: pairSide.nullable() })
// ---- end owr-s2-40

const ownValue = output({
  columnId: id(),
  name: z.string(),
  kind: z.enum(['TEXT', 'YES_NO', 'CHOICE', 'NUMBER', 'DATE']),
  value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
})

const sheetLine = output({
  id: id(),
  seq: z.number().int(),
  kind: z.enum(SHEET_LINE_KINDS),
  /** owr-a-f15b (F15 W10; prototype sheet.js:97 "Race suit 1"): + the style's `productType`, the kind the web names the piece row by. */
  product: output({ styleId: id(), code: z.string(), name: z.string(), productType: z.enum(PRODUCT_TYPES) }).nullable(),
  text: z.string().nullable(),
  material: z.string().nullable(),
  sizes: z.string().nullable(),
  sizeFileId: id().nullable(),
  pieces: z.number().int(),
  own: z.array(ownValue),
  asks: z.array(output({ requestId: id(), column: z.enum(SHEET_ASK_COLUMNS), from: z.string(), to: z.string() })),
  /** owr-s2-40 (D3 a): the line's front + back pair in its colour (`sheetPair`); null: none marked, or a line naming no product. */
  pictures: sheetPair.nullable().optional(),
  // ---- owr-s5-f1011 (plan-S2 F10 rows 38-39 + F11 row 40; plan-S5-s2f10f11.md PR S) — ADDITIVE
  /**
   * Row 40 (prototype sheet.js:105; the lead's Q4): where an ORDER line's pieces are — the department NUMBER of its basket furthest behind
   * (null: every one Ready to ship) and whether a basket of the line has an open floor problem (factory-domain orders-sheet linePlaceOf,
   * out of the same basket facts as `departments`). Behind the same production wall as `departments`; `problem` only for a reader with
   * workorders.view over the order (false otherwise). null: a REQUEST line, a line with no live basket, or a reader the wall keeps out.
   * Never a worker, a team or a basket.
   */
  place: output({ departmentNo: z.number().int().nullable(), problem: z.boolean() }).nullable().optional(),
  /**
   * Row 39 (the lead's Q3): the line's size sheet beside `sizeFileId` — the same file, its name and its version (the "Take the file out"
   * version) — under the same wall: only to a reader of measurements over the customer (sales.measurements.view; body data). null: none.
   */
  sizeFile: output({ id: id(), name: z.string(), version: z.number().int() }).nullable().optional(),
  /** Every size sheet of the line, and whose it is where a person of the row has it (their name); behind the same wall. Absent: none. */
  sizeFiles: z.array(output({ id: id(), name: z.string(), version: z.number().int(), of: z.string().nullable() })).optional(),
  /**
   * Row 38 (prototype sheet.js:98 + :117; the lead's Q1): the leather select of a line the office types as a draft's (a Draft or Sent order
   * with orders.manage: the row's `may.editLines` DRAFT) — the leathers it may pick (its Material choice's, else its product's, else for a
   * "New: <kind>" line the ones the order may name) and the one picked (null: not decided yet). null: fewer than two leathers, a text
   * line, a confirmed order's line, or a reader who does not type it. Names only, never a price.
   */
  leather: output({ options: z.array(z.string()), picked: z.string().nullable() }).nullable().optional(),
  // ---- end owr-s5-f1011
})

const sheetRow = output({
  kind: z.enum(['ORDER', 'REQUEST']),
  id: id(),
  version: z.number().int(),
  /** ORDER: its number (SO-…); REQUEST: its own number (RQ-…, null while never sent) — an office number never on a REQUEST row. */
  number: z.string().nullable(),
  subject: z.string().nullable(),
  party: sheetParty,
  /** The base's key (factory-domain sales/order-life): the web draws it with StateChip only. N16: of the step SHOWN (a hand step's). */
  life,
  /** N16 (owner round 2026-12-17): ORDER only — the life shown was set by hand (the chip says "set by hand"; the facts' own life beside it). */
  byHand: output({ factsLife: life }).nullable().default(null),
  /** ORDER only: quality released every piece and a basket is still being packed ("Checked, being packed", not yet "Ready to ship"). */
  beingPacked: z.boolean().default(false),
  /** ORDER only: some of its pieces left and the others are still here ("Shipped 3 of 7", never "Shipped" alone); null: all, or none. */
  partly: output({ shipped: z.number().int(), of: z.number().int() }).nullable().default(null),
  /** REQUEST only: we said no to it (`life` WITHDRAWN, as one the customer withdrew). */
  refused: z.boolean().default(false),
  /** REQUEST only: a person of the office started it (a draft of ours waits for us). */
  ours: z.boolean().default(false),
  /** N16: ORDER only — the order's REAL status (the facts; never a hand step's): what "Move to a step…" offers and says. A request: null. */
  factStatus: z.enum(SALES_ORDER_STATUSES).nullable().default(null),
  wantedFor: businessDate().nullable(),
  promised: businessDate().nullable(),
  daysLate: z.number().int().nullable(),
  /** Late by the one rule of every page: the promised day is over, or the floor says it will be; null: neither, or it has left. */
  late: lateView.nullable(),
  /** ORDER only: the production's stage and health words' keys, and whether a work order is held. */
  where: output({ stage: z.string().nullable(), health: z.string().nullable(), held: z.boolean() }).nullable(),
  picture: picture.nullable(),
  /**
   * owr-s2-40 (D3 a; prototype ui.js:19 orderPage: the order's chosen picture, else the FIRST line's page — its front + back — with
   * "+n"): the pair the row's own picture place draws — the pair of its first line that names a product, only while no picture of the
   * record's own is chosen (pictureFileId: the chosen one is drawn instead, as before). null: none (the row's one picture as before).
   */
  pictures: sheetPair.nullable().optional(),
  news: output({
    unread: z.number().int(),
    openAsks: z.number().int(),
    openDetails: z.number().int(),
    sentAsText: z.boolean(),
    remakeOf: output({ id: id(), number: z.string() }).nullable(),
    withDesigner: z.boolean(),
    /** BEFORE: the customer was asked about the picture before, with a yes or without one. BACK: the office took their answer back. */
    design: z.enum(['WAITS', 'APPROVED', 'BEFORE', 'BACK', 'CHANGE']).nullable(),
    problems: z.number().int(),
    late: z.boolean(),
    label: z.enum(['RECEIVED', 'WAITS']).nullable(),
    next: z.enum(['CONFIRM', 'PRINT', 'PRINT_AGAIN', 'SHIP']).nullable(),
    /** It is ready, and every piece is on a shipment already: nobody chooses how it ships any more. */
    shipChosen: z.boolean().default(false),
    paymentNotices: z.number().int(),
    /** s3-after-print (N11): the customer changed a file after the print and nobody of the office pressed Seen yet (file-acts/after-print.ts). */
    fileChangedAfterPrint: z.boolean(),
    /** N15 (owner round 2026-12-17): what is new since the reader last opened it: sent by the customer, its files, its messages. */
    ...newsCounts,
  }),
  // ---- s3-page (owner round 2026-12-17, Session 3 PR 2) — ADDITIVE
  /** N15: something new the person has not read, or marked not read by hand: the row is bold. */
  unread: z.boolean(),
  /** N32: the first words the order was sent with, on one line; null: none. */
  snippet: z.string().nullable(),
  /** N14: how many things wait for the factory and for the customer, as the order's window lists them. */
  waitCounts,
  // ---- end s3-page
  restricted: z.boolean(),
  customerOnHold: z.boolean(),
  pieces: z.number().int(),
  /** editLines: DRAFT — the cells save in place (a draft; owb-of-wf5: a SENT request too, the office's); AMEND — a confirmed order's
   * line sizes go to Review and save; null — read only. */
  /** Whose yes a waiting order waits for (orders-depth/whose-yes.ts), only for who manages it; null: it waits for nobody's yes. `asked` false:
   * nobody asked for it yet, null: not looked up. `changed`: the order changed since, so it must be asked again, or taken back (`takeBack`). */
  waitsFor: output({ what: z.enum(['CREDIT', 'YES', 'MEASUREMENTS', 'MORE_MEASURES']), asked: z.boolean().nullable(), changed: output({ by: z.string().nullable(), mine: z.boolean(), takeBack: z.boolean() }).nullable(), role: output({ key: z.string(), name: z.string() }).nullable(), people: z.array(z.string()) }).nullable(),
  /** The order waits for the factory to look at a rider's measures, and the reader is one who does (sales.mtm.review). */
  measuresToReview: z.boolean(),
  may: output({ confirm: z.boolean(), deleteDraft: z.boolean(), editLines: z.enum(['DRAFT', 'AMEND']).nullable() }),
  lines: z.array(sheetLine),
  /**
   * owb-of-wf2 (walk fix W5, additive): the departments of the order's route in order, each DONE, here NOW or TO_COME (the portal's
   * ONE rule, portal-orders/departments.ts: numbers only, never a worker, a team or a basket). owr-s2-26 (look round 3, S2-4 / F;
   * prototype ui.js deptBar `before`: every order draws its bar, grey before production): a REQUEST row (a Draft or Sent order) says
   * its lines' route too, every department TO_COME (portal-orders/request-departments.ts, the portal's rule for its own Draft and Sent
   * rows), and so does an order waiting for our yes. null: no route (never an invented one), a cancelled order, or a reader the
   * order's production wall keeps out (orders.view.own alone: "Allow production").
   */
  departments: z.array(output({ no: z.number().int(), state: z.enum(['DONE', 'NOW', 'TO_COME']) })).nullable(),
  /**
   * owb-of-wf2 (walk fix W3, additive; the List's "Last change"): the record's newest audit row — when, and who as the order page names
   * them (orders/views.ts lastChangeOf: an office person by name, the customer by its name, the floor and Nexus by kind only, never a
   * worker); null: nothing written that may be named.
   */
  lastChange: output({ at: instant(), by: output({ kind: z.enum(['OFFICE', 'CUSTOMER', 'FLOOR', 'SYSTEM']), name: z.string().nullable() }) }).nullable(),
})

/**
 * owb-of-wf2 (walk fix W2, additive): how many rows each filter keeps — the same walls and the same `partyId` / `q` as the rows (a
 * tab's count opens exactly its rows), also 0. `withdrawn` counts the rows the toolbar's Withdrawn chip adds under All.
 */
const sheetCounts = output({
  all: z.number().int(),
  drafts: z.number().int(),
  incoming: z.number().int(),
  confirmed: z.number().int(),
  production: z.number().int(),
  ready: z.number().int(),
  shipped: z.number().int(),
  delivered: z.number().int(),
  withdrawn: z.number().int(),
})

export const SHEET_LIMIT = 100

export const orderSheetContract = defineContract({
  querystring: input({
    life: z.enum(SHEET_LIVES).default('all'),
    q: z.string().trim().min(1).max(120).optional(),
    partyId: id().optional(),
    cursor: z.string().trim().min(1).max(80).optional(),
    limit: z.coerce.number().int().min(1).max(SHEET_LIMIT).default(50),
    /** owb-of-wf2 (W1): `true` under `life=all` adds the withdrawn rows (the toolbar's Withdrawn chip, prototype sheet.js showGone). */
    withdrawn: z.enum(['true', 'false']).optional(),
    f: filterTerm(), // N33: the filter bar
  }),
  response: {
    200: output({
      rows: z.array(sheetRow),
      tiles: output({ incoming: z.number().int(), waitingForPrint: z.number().int(), inProduction: z.number().int(), problems: z.number().int(), late: z.number().int(), readyToShip: z.number().int() }),
      counts: sheetCounts,
      nextCursor: z.string().nullable(),
    }),
  },
})

export type OrderSheetQuery = z.infer<typeof orderSheetContract.querystring>
export type SheetRowView = z.infer<typeof sheetRow>
export type SheetLineView = z.infer<typeof sheetLine>

// ---- the band of a Draft or Sent order (web B of5 frames today's /sales/orders/new?draft=<id> with it) -------------------------

/** Who has the design of an order before its Confirm, and the day it would get (./before-work). */
export const beforeWorkContract = defineContract({
  params: input({ requestId: id() }),
  response: {
    200: output({
      design: output({
        step: z.enum(DESIGN_STEPS),
        /** Whose it is now, or was last; null: nobody's. */
        designer: output({ id: id(), name: z.string() }).nullable(),
        /** Who one press gives it to; null: the office picks one. */
        giveTo: output({ id: id(), name: z.string() }).nullable(),
        since: instant().nullable(),
        version: z.number().int(),
        approvalId: id().nullable(),
        words: z.string().nullable(),
      }),
      day: output({ wanted: businessDate().nullable(), today: businessDate(), usual: output({ day: businessDate(), days: z.number().int(), orders: z.number().int(), of: z.enum(['CUSTOMER', 'FACTORY']) }).nullable() }),
    }),
  },
})

export const remindContract = defineContract({
  body: input({ kind: z.enum(['REQUEST', 'ORDER']), recordId: id(), what: z.enum(['PRICE', 'DESIGN']) }),
  response: { 200: output({ who: z.array(z.string()), at: instant() }) },
})

export const requestBandContract = defineContract({
  params: input({ requestId: id() }),
  response: {
    200: output({
      id: id(),
      version: z.number().int(),
      number: z.string().nullable(),
      subject: z.string().nullable(),
      party,
      life,
      picture: picture.nullable(),
      /** What is still open (factory-domain portal-ordering stillOpenOf), and the A-5 holder: a line without a product. */
      open: output({
        count: z.number().int(),
        confirmHeld: z.boolean(),
        lines: z.array(output({ lineId: id(), seq: z.number().int(), what: z.enum(['PRODUCT', 'MATERIAL', 'SIZES', 'PIECES']) })),
      }),
      may: output({ confirm: z.boolean(), picture: z.boolean() }),
      /**
       * owr-s2-1 O14 (the band's faces: Chat · faces · Confirm the order…): the people on the Draft or Sent order — its followers
       * (RecordFollower on the request, muted too: the rows on-the-order.ts reads), office people and the customer's own, by name
       * (the web draws letters, lib/initials); `customer` true for a person of the order's customer. Never a floor worker (a worker
       * follows nothing), never a person of another customer. Oldest follow first.
       */
      people: z.array(output({ id: id(), name: z.string(), customer: z.boolean() })).optional(),
      /** owr-s2-fl2 (full list row 7): the customer's Factory designer (or backup) follows it — the sheet's "With the designer". */
      withDesigner: z.boolean(),
      /** A person of the office started it: a draft waits for us, not for the customer. */
      ours: z.boolean(),
      /**
       * owr-s1-r5-3: what "Send the design for approval" sends from the page — the request's own chosen picture and its customer's language;
       * null: no picture chosen yet.
       */
      send: output({ pictureFileId: id(), language: z.enum(['it', 'en']) }).nullable(),
      /** owr-s2-f1 (finish row 1): a hold in force on the customer for the request's company (the band's "Customer on hold"). */
      customerOnHold: z.boolean(),
    }),
  },
})
