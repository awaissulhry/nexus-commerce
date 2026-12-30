import { z } from 'zod'
import { id, input, instant, output } from '../core/contracts'
import { money, notMoney } from '../money/marked'
import { filterTerm } from '../views/filters/term' // N33

/**
 * The agreed prices' routes (lane owr-, S4: owr-s4-1 step 1.4, owr-s4-2), shared by the API (apps/factory-api modules/pricing) and the
 * web. The shape is the S4 server brief's § Shape (owr-s4-server-A.md, FIXED: the web codes against it). Money is a decimal string
 * marked `money.price` (the API's grain filter drops it for a person without the price grain; the routes also answer only a price
 * holder: 403 "Shown to people who see prices." / "Prices are not part of your access."). Ids are uuids.
 *
 * Bodies take plain strings for the typed values (a price, a percent, a wish, a step's end): the API checks them with the design's
 * own words (factory-domain pricing/agreed AGREED_WORDS), never a schema's.
 */

/** The row key of the agreed prices (R19 a): a product (Style) in a leather (an OptionValue of its MATERIAL group; null: none). */
export const agreedRef = output({ styleId: id(), materialValueId: id().nullable() })
export type AgreedRef = z.output<typeof agreedRef>
const refInput = input({ styleId: id(), materialValueId: id().nullable() })

/** GET /pricing/agreed/asks?partyId= — one customer's open price asks (the customer page's "Incoming & price asks" › Price asks). */
export const priceAsksQuery = input({
  /** The customer (out of reach or unknown: "Customer not found."). */
  partyId: z.uuid({ error: 'Name the customer.' }),
})
export type PriceAsksQuery = z.output<typeof priceAsksQuery>

/** One open ask: what it is for, at which quantity step, the price the customer wishes (null: "What is your price?"), when. */
export const priceAskView = output({
  id: id(),
  ref: agreedRef,
  /** The product's name. */
  product: z.string(),
  /** The leather's name; null: none named. */
  material: z.string().nullable(),
  /** The quantity step in figures, "1 – 50" or "101+" (the web words it); "" when the ask names no step (every quantity). */
  step: z.string(),
  /** owr-s4-2: the step's first quantity and its last ("1" and "50"; the open last step: upTo null — "101 and more"); null: no step. */
  from: z.number().int().nullable(),
  upTo: z.number().int().nullable(),
  wish: money.price(z.string().nullable()),
  at: instant(),
})

export const priceAsksView = output({ asks: z.array(priceAskView) })
export type PriceAsksView = z.output<typeof priceAsksView>

// ---- owr-s4-2: the agreed sheet (one customer's year) ------------------------------------------------------------------------

/** One cell: the price at one step (or none), its state, the customer's open ask on it, the version a write names. */
export const agreedCellView = output({
  stepId: id(),
  /** The price row's id (an id, not money). */
  priceId: notMoney(id().nullable()),
  price: money.price(z.string().nullable()),
  /** AGREED (both said yes) · OFFER (the factory's price, it waits for the customer's yes) · null (no price). */
  state: z.enum(['AGREED', 'OFFER']).nullable(),
  /** While an offer waits: the price agreed before, which counts until the customer says yes to the new one. */
  standing: money.price(z.string().nullable()),
  /** The customer's open ask on this cell (or on its whole row: an ask that names no step): a wished price or none. */
  ask: output({ id: id(), wish: money.price(z.string().nullable()), at: instant() }).nullable(),
  /** The price's version (AgreedPrice.version); null: no price yet. */
  version: z.number().int().nullable(),
  /** The customer's own read only: a yes of its people waits some seconds on it (the office never hears of one that is taken back). */
  yesWaits: z.boolean().optional(),
})

/** A quantity step: from how many pieces up to how many in one order (null = and more: the last one). Version 0: not saved yet. */
export const agreedStepView = output({ id: id(), from: z.number().int(), upTo: z.number().int().nullable(), version: z.number().int() })

export const agreedPicture = output({ fileId: id(), url: z.string() })

export const agreedRowView = output({
  styleId: id(),
  materialValueId: id().nullable(),
  product: output({ code: z.string(), name: z.string(), picture: agreedPicture.nullable() }),
  /** The leather's name; null: none. */
  material: z.string().nullable(),
  cells: z.array(agreedCellView),
  /** The order lines of the customer that use this product in this leather (drafts, sent requests and orders not cancelled). */
  linesUsing: z.number().int(),
})

export const agreedChoiceView = output({
  styleId: id(),
  materialValueId: id().nullable(),
  product: z.string(),
  /** owr-s4-ns-16b (no-stops 16-b): the product's code, so the add row's picker tells two products of one name apart. */
  productCode: z.string(),
  material: z.string().nullable(),
})

export const agreedSheetView = output({
  party: output({ id: id(), code: z.string(), name: z.string() }),
  year: z.number().int(),
  currency: z.literal('EUR'),
  steps: z.array(agreedStepView),
  rows: z.array(agreedRowView),
  counts: output({ agreed: z.number().int(), offers: z.number().int(), asks: z.number().int() }),
  /** The last row's two pickers: every product + leather this customer may get a price for. */
  choices: z.array(agreedChoiceView),
})
export type AgreedSheetView = z.output<typeof agreedSheetView>

export const sheetAnswer = output({ sheet: agreedSheetView })
export type SheetAnswer = z.output<typeof sheetAnswer>

// ---- the office --------------------------------------------------------------------------------------------------------------

/** GET /pricing/agreed?year=&partyId= — no year: each customer's sheet that holds today; no partyId: every customer reached. */
export const officeAgreedQuery = input({ year: z.coerce.number().int().optional(), partyId: z.uuid({ error: 'Name the customer.' }).optional(), /** N33: the filter bar's term (AGREED_PRICE_FILTERS). */ f: filterTerm() })
export type OfficeAgreedQuery = z.output<typeof officeAgreedQuery>

export const officeAgreedView = output({
  year: z.number().int(),
  years: z.array(z.number().int()),
  customers: z.array(output({ id: id(), code: z.string(), name: z.string() })),
  sheets: z.array(agreedSheetView),
  /** gh-s4 (glitch hunt AP-8): more customers than one read holds (the first 500 by legal name are here). */
  truncated: z.boolean(),
})
export type OfficeAgreedView = z.output<typeof officeAgreedView>

/** PUT /pricing/agreed/cells — the factory's price of one cell (null: none; a stored price stays — type another one). */
export const setCellBody = input({ partyId: id(), year: z.number().int(), ref: refInput, stepId: id(), price: money.price(z.string().nullable()), version: z.number().int().nullable() })
export type SetCellBody = z.output<typeof setCellBody>

/** POST /pricing/agreed/steps — a new quantity step after the last one. */
export const addStepBody = input({ partyId: id(), year: z.number().int() })
export type AddStepBody = z.output<typeof addStepBody>

/** PUT /pricing/agreed/steps/:stepId — where a step ends (the next one starts one piece later). */
export const stepParams = input({ stepId: id() })
// owr-s4-29 (F1, named by owr-f1-s4): the sheet the step was read on (its customer and year), optional. A step not stored yet has an
// id worked out from its customer, year and quantity; read with `?year=` (a year never started) it is found only with them.
const stepSheet = { partyId: z.uuid({ error: 'Name the customer.' }).optional(), year: z.coerce.number().int().optional() }
export const setStepBody = input({ upTo: z.number().int(), version: z.number().int().min(0), partyId: stepSheet.partyId, year: z.number().int().optional() })
export type SetStepBody = z.output<typeof setStepBody>
/** DELETE /pricing/agreed/steps/:stepId?version=[&partyId=&year=] */
export const stepOutQuery = input({ version: z.coerce.number().int().min(0), ...stepSheet })
export type StepOutQuery = z.output<typeof stepOutQuery>

/** POST /pricing/agreed/rows — a product in a leather added to the customer's list (it has no price yet: "Then type its prices."). */
export const addRowBody = input({ partyId: id(), year: z.number().int(), ref: refInput })
export type AddRowBody = z.output<typeof addRowBody>

/** POST /pricing/agreed/percent — the ticked rows' prices changed by a percent. */
export const percentBody = input({ partyId: id(), year: z.number().int(), refs: z.array(refInput).min(1).max(500), pct: z.string() })
export type PercentBody = z.output<typeof percentBody>
export const percentAnswer = output({ changed: z.number().int(), sheet: agreedSheetView })

/** POST /pricing/agreed/asks/accept — one tick or "Agree to the asked prices": each wish becomes the agreed price. */
export const acceptAsksBody = input({ partyId: id(), askIds: z.array(id()).min(1).max(500) })
export type AcceptAsksBody = z.output<typeof acceptAsksBody>
/** POST /pricing/agreed/cells/take-back — a new price taken back while it waits: the price agreed before is the price again. */
export const takeBackCellBody = input({ partyId: id(), year: z.number().int(), ref: refInput, stepId: id(), version: z.number().int() })
export type TakeBackCellBody = z.output<typeof takeBackCellBody>

/** POST /pricing/agreed/asks/undo — the office's yes to asked prices taken back: each price is what it was, each ask waits again. */
export const undoAnswer = output({ undone: z.number().int(), sheet: agreedSheetView })

export const acceptAnswer = output({ agreed: z.number().int(), sheet: agreedSheetView })

// ---- the portal --------------------------------------------------------------------------------------------------------------

export const portalAgreedQuery = input({ year: z.coerce.number().int().optional(), /** N33: the filter bar's term (PORTAL_AGREED_FILTERS). */ f: filterTerm() })
export type PortalAgreedQuery = z.output<typeof portalAgreedQuery>

export const portalAgreedView = output({
  year: z.number().int(),
  years: z.array(z.number().int()),
  sheet: agreedSheetView,
  /** What this person may do (portal.salesOrders.ask + the price grain, lead 68 answer 1). */
  may: output({ yes: z.boolean(), ask: z.boolean() }),
  /** This person's own yeses that still wait their seconds, press by press: a page opened again offers each its Undo. */
  waiting: z.array(output({ cells: z.array(output({ ref: agreedRef, stepId: id() })), undoSeconds: z.number().int() })),
})
export type PortalAgreedView = z.output<typeof portalAgreedView>

const cellPick = input({ ref: refInput, stepId: id(), version: z.number().int() })
const cellRef = input({ ref: refInput, stepId: id() })

/** POST /portal/pricing/agreed/yes — Yes to one offer, to the ticked rows' offers, or to all. */
export const yesBody = input({ year: z.number().int(), cells: z.array(cellPick).min(1).max(500) })
export type YesBody = z.output<typeof yesBody>
/** The yeses wait `undoSeconds` on the server, counted by it: until then they can be taken back (null: nothing waits). */
export const yesAnswer = output({ agreed: z.number().int(), undoSeconds: z.number().int().nullable(), sheet: agreedSheetView })

/** POST /portal/pricing/agreed/yes/undo — Undo of a yes that still waits. */
export const yesUndoBody = input({ year: z.number().int(), cells: z.array(cellRef).min(1).max(500) })
export type YesUndoBody = z.output<typeof yesUndoBody>

/** POST /portal/pricing/agreed/asks/take-back — an ask the factory did not answer yet is withdrawn. */
export const askBackBody = input({ year: z.number().int(), askIds: z.array(id()).min(1).max(500) })
export type AskBackBody = z.output<typeof askBackBody>

/** POST /portal/pricing/agreed/asks — Ask on a cell (a wish or none), or "Ask for a better price" on the ticked rows. */
export const askBody = input({ year: z.number().int(), cells: z.array(cellRef).min(1).max(500), wish: money.price(z.string().nullable()) })
export type AskBody = z.output<typeof askBody>
export const askAnswer = output({ asked: z.number().int(), sheet: agreedSheetView })

/** POST /portal/pricing/agreed/rows — "Ask the factory for a price": a new row, an ask on each of its cells. */
export const askRowBody = input({ year: z.number().int(), ref: refInput })
export type AskRowBody = z.output<typeof askRowBody>
/**
 * POST /portal/pricing/agreed/steps — "Quantity step" (owr-s4-9, walk 17): a new step after the last one and an ask (no wish) on every
 * row at it. `fromQty`: the step the screen drew (its next step's first quantity); another one is refused 409 in words (a second press).
 */
export const askStepBody = input({ year: z.number().int(), fromQty: z.number().int().min(1).optional() })
export type AskStepBody = z.output<typeof askStepBody>

// ---- the Prices reads (both doors) --------------------------------------------------------------------------------------------

export const pricesTab = z.enum(['all', 'neq', 'open', 'eq'])

export const portalPricesQuery = input({ tab: pricesTab.optional(), q: z.string().max(200).optional(), /** N33: the filter bar's term (PORTAL_PRICES_FILTERS). */ f: filterTerm() })
export type PortalPricesQuery = z.output<typeof portalPricesQuery>
export const officePricesQuery = input({ partyId: z.uuid({ error: 'Name the customer.' }).optional(), tab: pricesTab.optional(), q: z.string().max(200).optional(), /** N33: the filter bar's term (PRICED_ORDER_FILTERS). */ f: filterTerm() })
export type OfficePricesQuery = z.output<typeof officePricesQuery>

/** One line: the customer's own price beside the factory's (equal / not equal / not priced yet), per piece and per line. */
export const priceLineView = output({
  lineId: id(),
  seq: z.number().int(),
  product: z.string(),
  material: z.string().nullable(),
  pieces: z.number().int(),
  own: output({
    price: money.price(z.string().nullable()),
    total: money.price(z.string().nullable()),
    /** May this person type the customer's own price here (the office never: only the customer changes its own price). */
    editable: z.boolean(),
    /** Why not, in words; null when editable. */
    why: z.string().nullable(),
    /** A request line's version, or the order line's own-price row's (null: none yet). */
    version: z.number().int().nullable(),
  }),
  factory: output({
    price: money.price(z.string().nullable()),
    total: money.price(z.string().nullable()),
    /** AGREED / OFFER (a draft's or sent order's live agreed price, or a confirmed line's) · HAND (typed by the factory) · LIST · null. */
    source: z.enum(['AGREED', 'OFFER', 'HAND', 'LIST']).nullable(),
    /** The agreed price behind it (a draft: the live one; an order line: the one it knew); null: none. */
    agreed: money.price(z.string().nullable()),
    /** The quantity step of the agreed price in figures ("51 – 100", "101+"); null: none. */
    step: z.string().nullable(),
    /** owr-s4-2 (S4 lead, for web A): an ORDER line's version (SalesOrderLine.version) — the office's typed price and "Back" send
     *  it and are refused (409) when the line moved since; null on a DRAFT / SENT line (the office writes no price there). */
    version: z.number().int().nullable(),
  }),
  equal: z.enum(['EQUAL', 'NOT_EQUAL']).nullable(),
  /** own − factory per piece (above 0: the customer's is higher); null when a price is missing. */
  diff: money.price(z.string().nullable()),
  /** owr-s4-2 (S4 lead, for web A): the line's small picture — the portal sheet's own read (the customer's label or our collection,
   *  the content wall, the small preview only); the office reads the same picture. null: none. */
  picture: output({ url: z.string() }).nullable(),
  /** owr-s4-f2b (PRODUCTS row 16; prototype sheet.js:128): an order line's mockup — the portal order page's ONE rule (its newest artwork
   *  file shared with the customer, past the content wall); the picture opens it in the file viewer. Absent / null: none. */
  mockup: output({ fileId: z.string(), name: z.string() }).nullable().optional(),
  /** owr-s4-2 (S4 lead): where the line's work stands — its order's plain stage (PREPARING · CUTTING · SEWING · QUALITY · READY,
   *  the stage S2's stage map takes); null when unknown (a draft, a sent request, an order not in production yet).
   *  owr-s4-f6 (PRODUCTS row 17; prototype sheet.js:105): + `department`, the number of the department the line's SLOWEST basket is at
   *  (null: none in work), and `problem`, one of its baskets has an open problem (the office only). The portal reads `department`
   *  only from share level PROGRESS on (a "Status" customer reads the order's life only, as P), never `problem`. */
  where: output({ stage: z.string().nullable(), department: z.number().int().nullable().optional(), problem: z.boolean().optional() }).nullable(),
})
export type PriceLineView = z.output<typeof priceLineView>

export const priceOrderView = output({
  kind: z.enum(['DRAFT', 'SENT', 'ORDER']),
  id: id(),
  number: z.string(),
  /**
   * owr-s4-16 (look S4 P7; the shape S2 sends since owr-s2-22, design core.js:352 `portalNo`): the customer's own number of the row,
   * "Your order 7" in both languages — at the PORTAL door only: a SENT request's (given by the database at its first Send; the order made
   * from it keeps the same n) and an order's. Null on a DRAFT (D7, even one taken back that keeps its number), on a request sent before
   * the number existed, and always at the office door (it names a row by its own series in `number`). Never an office series (RQ- / SO-).
   */
  yourNumber: output({ seq: z.number().int(), words: output({ it: z.string(), en: z.string() }) }).nullable().optional(),
  /** The OFFICE door: a private customer pays this VAT (percent) on top of each of our prices here; null: a business, and always at the portal. */
  vatOnTop: notMoney(z.string().nullable()).optional(),
  subject: z.string(),
  /** DRAFT · SENT · the order's status. */
  life: z.string(),
  /** owr-s4-2 (added to the Shape): the request's or the order's own version (for reading; the line writes name their line's). */
  version: z.number().int(),
  customer: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
  picture: agreedPicture.nullable(),
  /**
   * owr-s4-20d (look S4 K17, P1 / P8; prototype js/sheet.js:127 `deptBar(o)` after the order's name, js/ui.js:59): an ORDER row's department
   * bar — the departments of its route in order, each DONE, NOW (its work is there) or TO_COME — from S2's ONE rule
   * (factory-api sales/portal-orders/departments.ts `orderDepartmentsIn`), numbers and states only (never a worker, a team or a basket; the
   * web names them). null: a DRAFT or SENT row (a request), an order with no route, cancelled or waiting for our yes; at the portal a
   * customer whose share level is "Status"; at the office a reader outside the order's production wall (orders.view or workorders.view on
   * its customer). Optional: an answer built before owr-s4-20d sends none.
   */
  departments: z.array(output({ no: z.number().int(), state: z.enum(['DONE', 'NOW', 'TO_COME']) })).nullable().optional(),
  /**
   * owr-s4-23 (S2's yes 2026-12-01; prototype js/sheet.js:127 the draft's bin `maySell()`): at the OFFICE door, on a DRAFT row only — whether
   * this person may delete the draft by S2's office discard rule (factory-api sales/portal-ordering requests.ts `mayOn`): orders.manage on
   * its customer AND an office person started it (`officeStartedIds`; Owner yes 1a: a draft the customer started is the customer's to
   * delete). Absent: the portal door, a SENT or ORDER row, an answer built before owr-s4-23.
   */
  mayDiscard: z.boolean().optional(),
  lines: z.array(priceLineView),
  totals: notMoney(
    output({
      pieces: z.number().int(),
      own: money.price(z.string().nullable()),
      factory: money.price(z.string().nullable()),
      compared: z.number().int(),
      unequal: z.number().int(),
      open: z.number().int(),
      diff: money.price(z.string()),
    }),
  ),
})
export type PriceOrderView = z.output<typeof priceOrderView>

export const pricesView = output({
  currency: z.literal('EUR'),
  orders: z.array(priceOrderView),
  kpis: output({ notEqual: z.number().int(), notPriced: notMoney(z.number().int()), equal: z.number().int(), ownTotal: money.price(z.string()), officialTotal: money.price(z.string()) }),
  tabs: output({ all: z.number().int(), neq: z.number().int(), open: z.number().int(), eq: z.number().int() }),
  lastChange: instant().nullable(),
  /** N33, both doors: more drafts and sent orders, or more orders, than one read holds (the newest of each are here). */
  cut: z.boolean().optional(),
})
export type PricesView = z.output<typeof pricesView>

/** GET /pricing/prices/not-equal · GET /portal/pricing/prices/not-equal — the ONE red count (lines whose own price ≠ the factory's). */
export const officeNotEqualQuery = input({ partyId: z.uuid({ error: 'Name the customer.' }).optional() })
export const notEqualView = output({ notEqual: z.number().int() })
/** The portal's also counts the new agreed prices that wait for the customer's yes, and names their year (the soonest); null: none. */
export const portalNotEqualView = notEqualView.extend({ offers: output({ count: z.number().int(), year: z.number().int() }).nullable() })

/** POST /portal/pricing/prices/take-factory — the factory price taken as the customer's own, on one or many lines. */
export const takeFactoryBody = input({
  lines: z
    .array(input({ kind: z.enum(['DRAFT', 'SENT', 'ORDER']), orderId: id(), lineId: id(), /** own.version (null: no own price yet). */ version: z.number().int().nullable() }))
    .min(1)
    .max(500),
})
export type TakeFactoryBody = z.output<typeof takeFactoryBody>
export const takenAnswer = output({ taken: z.number().int() })

/** PUT /portal/pricing/prices/own — the customer's own price on a SENT request line (D6); null takes it away. */
export const ownPriceBody = input({ requestId: id(), lineId: id(), price: money.price(z.string().nullable()), version: z.number().int() })
export type OwnPriceBody = z.output<typeof ownPriceBody>
export const lineAnswer = output({ line: priceLineView })

/** The Undo of a price that this person gave a moment ago: the customer is not asked about what stood there before (the server looks whether it did). */
const priceUndo = z.literal(true).optional()
/** PUT /pricing/prices/lines/:lineId — our price typed on an ORDER line (an amendment; HAND). `version` = the line's `factory.version`. */
export const lineParams = input({ lineId: id() })
export const officeLinePriceBody = input({ orderId: id(), price: money.price(z.string()), version: z.number().int(), /** Why a price of 0 is free: wanted with it, kept with the amounts. */ freeReason: notMoney(z.string().trim().min(3).max(300)).optional(), undo: priceUndo })
export type OfficeLinePriceBody = z.output<typeof officeLinePriceBody>
/** POST /pricing/prices/lines/:lineId/back — "Back to the agreed price" (the live agreed price; AGREED). `version` = `factory.version`. */
export const backBody = input({ orderId: id(), version: z.number().int(), undo: priceUndo })
export type BackBody = z.output<typeof backBody>
