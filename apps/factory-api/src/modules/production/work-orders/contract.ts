import { z } from 'zod'
import { bothWords, businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { MAX_CELL_PIECES, MAX_CELLS, MAX_LINES } from '@nexus/factory-domain/production/work-orders/cells'
import { WORK_ORDER_KINDS, WORK_ORDER_STATUSES } from '@nexus/factory-domain/production/work-orders/machine'
import { CHECK_STATES, RELEASE_CHECKS } from '@nexus/factory-domain/production/work-orders/release'
import { MAX_REPAIR_STEPS } from '@nexus/factory-domain/production/work-orders/repair'
import { UNUSABLE_REASONS } from '@nexus/factory-domain/planning/usable'
import { WORK_CENTRE_KINDS } from '@nexus/factory-domain/product/routing/operations'
import { blockingHoldSchema, readinessPartSchema, workOrderHoldSchema } from './release/contract'
import { RELATIVE_DAYS } from '@nexus/factory-domain/views/quick/relative'
// B-W2b-51: the travellers' language and the bulk limits.
import { DOCUMENT_LANGUAGES } from '@nexus/factory-domain/documents/model'
import { PRIORITY_LIMITS } from '@nexus/factory-domain/production/work-orders/priority'
import { TRAVELLER_BULK_LIMIT } from '@nexus/factory-domain/production/work-orders/bulk'
// B-PR-34: the list by risk — its sorts, risks, what blocks a work order, what it waits on, a raise's reasons.
import { HEALTH_REASON_CODES } from '@nexus/factory-domain/production-brand/health'
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { WAITING_ON } from '@nexus/factory-domain/production-brand/waiting'
import { BLOCKED_BY, LIST_SORTS, WORK_ORDER_RISKS } from './risk'
// B-PR-42a: the production supervisor — a mark per row, by name on the record.
import { SUPERVISOR_MARKS, SUPERVISOR_SOURCES } from '@nexus/factory-domain/production-brand/supervisor'
// B-PR-22b: the customer's urgency per row.
import { BRAND_URGENCIES } from '@nexus/factory-domain/production-brand/urgency'
// F-PR-18: the Customer urgency column's state and filter.
import { CUSTOMER_URGENCY_STATES } from '@nexus/factory-domain/production-brand/urgency-state'
import { pictureIds, smallPicturesView } from '../../product/images/small-pictures-answer' // B-SA-074

/**
 * The office's work orders (B-W1-38; MES-001, MES-002, MES-003, MES-005, MES-007, MES-305; A2 SCR-069, SCR-070): the
 * list and the record, a DRAFT from sales order lines and the open lines to make it from, its cells and details, the
 * release check and the release, the moves after it, and the frozen spec against today's master. A version is the
 * edit-conflict guard (COL-078): the work order's version as read. No money anywhere.
 */

const version = z.number().int().min(1).optional()
const status = z.enum(WORK_ORDER_STATUSES)
const size = () => z.string().trim().min(1).max(10)
const issue = output({ path: z.string(), message: z.string(), words: bothWords().optional() })
const workOrderParams = input({ workOrderId: id() })

// ── B-PR-03 (production plan, the brand wall) ──
/**
 * A work order's one customer (B-PR-01): its id, and its code and name as the office names it; null for a sample of a round
 * for no customer, or with `mixedCustomers` for one made before the one-customer rule with cells of several customers ("Mixed
 * brands (made before the rule)": only people who reach every customer see one).
 */
const customerFacts = {
  partyId: id().nullable(),
  customer: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
  mixedCustomers: z.boolean(),
}
// ── end B-PR-03 ──

// ── B-PR-34 (production plan, the work order list by risk; ./risk) ──
/**
 * A work order's risk on the list (null: finished): LATE (the promised day is over: `daysLate`; or the floor says it will be late:
 * `floorSays`), AT_RISK (it ends after its due date, on the WORKING plan or because that day is over; or a person raised its order to At risk: `raised` is that raise's reason), BLOCKED (on hold, or its
 * order waits on the customer or on material), ON_TRACK; `blockedBy` whatever the state. Computed per read from what is stored.
 * B-PT-001: exported — the order page's work orders carry the same shape (sales/orders production-contract), one rule for both.
 */
export const riskFacts = output({
  state: z.enum(WORK_ORDER_RISKS),
  daysLate: z.number().int().nullable(),
  floorSays: z.number().int().nullable(),
  plannedEnd: businessDate().nullable(),
  planAfterDue: z.boolean(),
  raised: z.enum(HEALTH_REASON_CODES).nullable(),
  blockedBy: z.enum(BLOCKED_BY).nullable(),
})
/** What an open work order's order(s) wait on (the keeper's: the customer, a supplier, a workshop, us) and since when; null: none known. */
const waitingFacts = output({ on: z.enum(WAITING_ON), since: instant().nullable() })
// ── end B-PR-34 ──

const operation = output({
  id: id().nullable(),
  seq: z.number().int(),
  // Null: an unplanned operation (B-W2b-74; MES-086).
  routingSeq: z.number().int().nullable(),
  code: z.string(),
  name: z.string(),
  standardMinutes: z.string(),
  scanRequired: z.boolean(),
  workCentreKind: z.enum(WORK_CENTRE_KINDS),
  workCentreId: id().nullable(),
  workCentreCode: z.string().nullable(),
})

const material = output({
  itemId: id(),
  itemCode: z.string(),
  itemName: z.string(),
  itemColourId: id().nullable(),
  colourCode: z.string().nullable(),
  baseUom: z.string(),
  /** Planned, in the base unit, waste included. */
  planned: z.string(),
  /** Issued to the work order by the ledger, net of returns. */
  issued: z.string(),
  balance: z.string(),
  lines: z.array(output({ bomLineId: id(), lineSeq: z.number().int(), placement: z.string().nullable(), uom: z.string(), quantity: z.string() })),
  cells: z.array(output({ cellId: id(), baseQuantity: z.string() })),
})

export const workOrderSchema = output({
  id: id(),
  number: z.string(),
  batchNumber: z.string().nullable(),
  kind: z.enum(WORK_ORDER_KINDS),
  status,
  version: z.number().int(),
  companyId: id(),
  siteId: id(),
  site: output({ id: id(), code: z.string(), name: z.string() }),
  style: output({ id: id(), code: z.string(), name: z.string(), ppeCategory: z.string(), sizes: z.array(z.string()) }),
  revision: output({ id: id(), revision: z.number().int(), status: z.string() }).nullable(),
  labelTemplate: output({ id: id(), code: z.string(), revision: z.number().int(), status: z.string() }).nullable(),
  dueDate: businessDate().nullable(),
  daysLate: z.number().int().nullable(),
  priority: z.number().int(),
  /** B-W2b-51 (MES-009): the rush flag (first on the dispatch board and the tablet, whatever the priority). */
  rush: z.boolean(),
  /** B-W2b-51 (MES-010): the work order it was split from, and those split from it (the genealogy). */
  splitFrom: output({ id: id(), number: z.string(), status }).nullable(),
  splits: z.array(output({ id: id(), number: z.string(), status, pieces: z.number().int() })),
  note: z.string().nullable(),
  /** From RELEASED on: when, by whom, and the planner's material override (from the release's audit row). */
  release: output({
    at: instant(),
    byId: id().nullable(),
    materialOverride: output({ reason: z.string(), byId: id().nullable(), at: instant(), shortages: z.array(z.string()) }).nullable(),
  }).nullable(),
  startedAt: instant().nullable(),
  completedAt: instant().nullable(),
  closedAt: instant().nullable(),
  cancelledAt: instant().nullable(),
  cancelReason: z.string().nullable(),
  /** B-W2a-46: while ON_HOLD, its reason, since when and the status it goes back to (else null). */
  hold: workOrderHoldSchema.nullable(),
  createdAt: instant(),
  updatedAt: instant(),
  createdById: id().nullable(),
  nextActions: z.array(status),
  /** B-W2a-12 (MES-019): a REPAIR work order's repair order; null for a size run. */
  repairOrder: output({ id: id(), number: z.string(), stage: z.string() }).nullable(),
  /** B-W2b-246 (MES-018): a SAMPLE work order's sample round; null for any other kind. */
  sampleRound: output({ id: id(), number: z.string(), kind: z.string(), roundNo: z.number().int(), stage: z.string() }).nullable(),
  /** B-PR-03: its one customer. */
  ...customerFacts,
  orders: z.array(output({ id: id(), number: z.string(), customerRef: z.string().nullable(), status: z.string(), partyId: id(), partyName: z.string() })),
  // ── B-PR-42a ── (GET /production/work-orders/:workOrderId only; the other answers leave both out)
  /**
   * Its production supervisor, by name inside this one record (lists say Me / Someone else / Not set): its order's own (ORDER,
   * when every cell comes from one order) or the customer's default (BRAND); `active` false: "no longer active". Null: none set,
   * or a work order of no customer.
   */
  supervisor: output({ id: id(), name: z.string(), active: z.boolean(), from: z.enum(SUPERVISOR_SOURCES), me: z.boolean() }).nullable().optional(),
  /** Only for the supervisor himself: he muted his follow of this work order's or its order's thread ("You muted this order"); null for anyone else. */
  youMuted: z.boolean().nullable().optional(),
  // ── end B-PR-42a ──
  cells: z.array(
    output({
      id: id(),
      version: z.number().int(),
      colourwayId: id(),
      colourwayCode: z.string(),
      colourwayName: z.string(),
      size: z.string(),
      quantity: z.number().int(),
      /** B-W2b-284: null for a SAMPLE cell of an internal or uncharged round (it makes no order line). */
      salesOrderLineId: id().nullable(),
      salesOrderId: id().nullable(),
      lineSeq: z.number().int().nullable(),
      /** Counted from the cut log, the bundles and the floor's scans (B-W1-40, B-W1-41, B-W1-42): null for a draft. */
      progress: output({ cut: z.number().int().nullable(), bundled: z.number().int().nullable(), sewn: z.number().int().nullable(), finished: z.number().int().nullable() }),
    }),
  ),
  pieces: z.number().int(),
  progress: output({ counted: z.boolean(), note: z.string() }),
  spec: output({
    /** DRAFT: what the release would freeze now; from RELEASED on: the frozen rows. */
    frozen: z.boolean(),
    frozenAt: instant().nullable(),
    operations: z.array(operation),
    materials: z.array(material),
    standardMinutes: output({ perGarment: z.string(), allPieces: z.string() }),
  }),
})

const oneWorkOrder = output({ workOrder: workOrderSchema })

export const listContract = defineContract({
  querystring: input({
    status: status.optional(),
    /** B-W2a-12: one kind (SIZE_GRID, MADE_TO_MEASURE, REPAIR). */
    kind: z.enum(WORK_ORDER_KINDS).optional(),
    styleId: id().optional(),
    salesOrderId: id().optional(),
    siteId: id().optional(),
    /** Open work orders past their due date (MES-305). */
    late: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
    /** Not finished yet: DRAFT, RELEASED or IN_PROGRESS (the list's default view). */
    open: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
    /** Part of the number, the batch number, or the style's code or name (any case). */
    q: z.string().trim().min(1).max(60).optional(),
    /** B-W2b-13 (PLT-167): a quick filter's relative day, resolved against today when the list is read (`this-week`, `overdue`). */
    due: z.enum(RELATIVE_DAYS).optional(),
    /** B-W2b-51 (MES-009): rush work orders only (`true`), or none of them (`false`); the quick filter's flag. */
    rush: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
    /** B-PR-03: one customer's work orders (inside the caller's reach: another customer's gives none). */
    partyId: id().optional(),
    // ── B-PR-34 ──
    /** `newest` (default), `risk` (late, at risk, blocked, on track, then finished; each by due date) or `due`. */
    sort: z.enum(LIST_SORTS).optional(),
    /** Open work orders whose order waits on the customer (BRAND), a supplier, a workshop or us. */
    waitingOn: z.enum(WAITING_ON).optional(),
    /** Open work orders of one risk. */
    risk: z.enum(WORK_ORDER_RISKS).optional(),
    /** Open work orders blocked by a hold, the customer or material. */
    blockedBy: z.enum(BLOCKED_BY).optional(),
    // ── end B-PR-34 ──
    /** B-PR-42a: `me` — the work orders whose production supervisor is the caller ("Mine"); there is no filter by another person. */
    supervisor: z.enum(['me']).optional(),
    /** F-PR-18: one customer urgency state — URGENT, ASKED ("Urgent – asked"), REGULAR, SET_BACK ("Set to regular by us"); computed. */
    customerUrgency: z.enum(CUSTOMER_URGENCY_STATES).optional(),
    // ── B-PR-33 (Production › Overview: every number opens this list with its filters) ──
    /** `true`: production work orders not started whose open order waits on a gate (the planning board does not place them). */
    gate: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
    /** `true`: made before the one-customer rule with cells of several customers (a split is needed; every customer only). */
    mixed: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
    // ── end B-PR-33 ──
    /** F-PR-04: `true`: the work of no customer (a sample for no customer: no customer, no cell of a customer; every customer only). */
    noCustomer: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
    /** N33: the filter bar's term (WORK_ORDER_FILTERS): `customer:<id>,<id>;status:RELEASED;due:late`. */
    f: filterTerm(),
    /** The `nextCursor` of the page before (newest: a work order id; risk and due: a position token of that sort). */
    cursor: z.string().trim().min(1).max(80).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: {
    200: output({
      workOrders: z.array(
        output({
          id: id(),
          number: z.string(),
          batchNumber: z.string().nullable(),
          status,
          kind: z.enum(WORK_ORDER_KINDS),
          version: z.number().int(),
          companyId: id(),
          siteId: id(),
          siteCode: z.string(),
          styleId: id(),
          styleCode: z.string(),
          styleName: z.string(),
          revision: z.number().int().nullable(),
          colourways: z.array(z.string()),
          /** B-PR-03: its one customer, and the customer PO (`customerRef`) of each of its orders. */
          ...customerFacts,
          orders: z.array(output({ id: id(), number: z.string(), customerRef: z.string().nullable(), partyName: z.string() })),
          cells: z.number().int(),
          pieces: z.number().int(),
          /**
           * The cells' cut, bundled, sewn and finished garments summed (the record's own counts); null for a draft. A step
           * no cell counts (no part cut from hides, a routing that sews nowhere) is null, never a made-up 0.
           */
          progress: output({ cut: z.number().int().nullable(), bundled: z.number().int().nullable(), sewn: z.number().int().nullable(), finished: z.number().int().nullable() }).nullable(),
          dueDate: businessDate().nullable(),
          daysLate: z.number().int().nullable(),
          priority: z.number().int(),
          /** B-W2b-51: the rush flag, and the work order it was split from. */
          rush: z.boolean(),
          splitFrom: output({ id: id(), number: z.string() }).nullable(),
          releasedAt: instant().nullable(),
          createdAt: instant(),
          /** B-PR-34: its risk (null: finished) and what it waits on (null: finished, or nothing known). */
          risk: riskFacts.nullable(),
          waitingOn: waitingFacts.nullable(),
          /** B-PR-42a: its production supervisor for the caller — ME, SOMEONE_ELSE or NOT_SET (never a name on a list); null: no customer. */
          supervisor: z.enum(SUPERVISOR_MARKS).nullable(),
          /** B-PR-22b: its customer's urgency that counts (its orders' best; null: none, or the customer's switch off). */
          customerUrgency: z.enum(BRAND_URGENCIES).nullable(),
          /** B-PR-22b: its place in the customer's OWN Urgent list (1 first; null when Regular) — never a place in our plan. */
          urgentRank: z.number().int().nullable(),
          /** F-PR-18: the Customer urgency column's state (null: none — no order whose urgency counts, or the switch off). */
          urgencyState: z.enum(CUSTOMER_URGENCY_STATES).nullable(),
        }),
      ),
      /** B-PR-34: a work order id (newest) or a position token (risk, due). */
      nextCursor: z.string().nullable(),
    }),
  },
})

export const countsContract = defineContract({
  // B-PR-03: one customer's counts, as the list's filter.
  querystring: input({ siteId: id().optional(), partyId: id().optional(), /* N33: the search's and the filter bar's */ q: z.string().trim().min(1).max(60).optional(), f: filterTerm() }),
  response: {
    200: output({
      /** Work orders the caller may see per state; `open` = draft + released + in progress; `late` = open past the due date. */
      // B-W2a-46: onHold (design wo-metrics "On hold (W2a)").
      // B-PR-34: atRisk (open, not late, at risk) and waitingOnCustomer (open, its order waits on the customer).
      // B-PR-42a: mine (open, the caller is its production supervisor: the "Mine" tile).
      counts: output({ draft: z.number().int(), released: z.number().int(), inProgress: z.number().int(), completed: z.number().int(), open: z.number().int(), late: z.number().int(), onHold: z.number().int(), atRisk: z.number().int(), waitingOnCustomer: z.number().int(), mine: z.number().int() }),
    }),
  },
})

export const openLinesContract = defineContract({
  querystring: input({ salesOrderId: id() }),
  response: {
    200: output({
      salesOrder: output({ id: id(), number: z.string(), status: z.string() }),
      /** The number the next work order of the company gets, when its series says it. */
      numberPreview: z.string().nullable(),
      lines: z.array(
        output({
          id: id(),
          seq: z.number().int(),
          kind: z.string(),
          styleId: id(),
          styleCode: z.string(),
          styleName: z.string(),
          styleRevisionId: id().nullable(),
          colourwayId: id(),
          colourwayCode: z.string(),
          siteId: id().nullable(),
          /** Made-to-measure comes later (B-W1-17/18): such a line is refused. */
          madeToMeasure: z.boolean(),
          sizes: z.array(output({ size: z.string(), ordered: z.number().int(), onWorkOrders: z.number().int(), open: z.number().int() })),
          /** F-OP-306 (order page walk #8): the style's size range, in its scale's order — the dialog's size columns read in it. */
          styleSizes: z.array(z.string()),
          /** owr-s2-ov2b (BLOCKS A11, A13): the line's pieces whose sizes are still to follow (no cell is made of them yet); 0: none. */
          sizesToFollow: z.number().int(),
        }),
      ),
    }),
  },
})

export const getContract = defineContract({ params: workOrderParams, response: { 200: oneWorkOrder } })

const pieces = () => z.number().int().min(0).max(MAX_CELL_PIECES)

export const createContract = defineContract({
  body: input({
    /** Default: the lines' site, else the company's only active plant. */
    siteId: id().optional(),
    /** Default: the revision the lines fix, else the style's released one. */
    styleRevisionId: id().optional(),
    /** Default: the earliest promise (or request) of the lines and their orders. */
    dueDate: businessDate().optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    /** B-W2b-51 (MES-009): made as a rush work order (default not). */
    rush: z.boolean().optional(),
    note: z.string().trim().max(2000).nullish(),
    lines: z
      .array(input({ salesOrderLineId: id(), /** Default: every size still open on the line. */ sizes: z.array(input({ size: size(), quantity: pieces() })).min(1).max(MAX_CELLS).optional() }))
      .min(1)
      .max(MAX_LINES),
  }),
  response: { 201: oneWorkOrder },
})

export const cellsContract = defineContract({
  params: workOrderParams,
  body: input({ version, cells: z.array(input({ salesOrderLineId: id(), size: size(), quantity: pieces() })).min(1).max(MAX_CELLS) }),
  response: { 200: oneWorkOrder },
})

export const updateContract = defineContract({
  params: workOrderParams,
  body: input({
    version,
    dueDate: businessDate().nullish(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    /** B-W2b-51 (MES-009): the rush flag (until CLOSED or CANCELLED, like the priority). */
    rush: z.boolean().optional(),
    note: z.string().trim().max(2000).nullish(),
    styleRevisionId: id().optional(),
  }),
  response: { 200: oneWorkOrder },
})

const check = output({
  code: z.enum(RELEASE_CHECKS),
  state: z.enum(CHECK_STATES),
  message: z.string(),
  problems: z.array(issue),
  /** owr-ov-b1 (BLOCKS B13, B14, B16; the override kit): BLOCKED, and this reader may pass every problem of it with a reason ("Release anyway…"). */
  overridable: z.boolean().optional(),
})

export const releaseCheckContract = defineContract({
  params: workOrderParams,
  response: {
    200: output({
      workOrderId: id(),
      number: z.string(),
      status,
      version: z.number().int(),
      /** From RELEASED on the spec is frozen and the checklist is empty: the record shows the frozen spec. */
      frozen: z.boolean(),
      releasable: z.boolean(),
      checks: z.array(check),
      blockers: z.array(issue),
      materials: z.array(
        output({
          itemId: id(),
          itemColourId: id().nullable(),
          label: z.string(),
          baseUom: z.string(),
          planned: z.string(),
          issued: z.string(),
          usable: z.string(),
          committed: z.string(),
          needed: z.string(),
          available: z.string(),
          short: z.string(),
          held: z.array(output({ reason: z.enum(UNUSABLE_REASONS), quantity: z.string() })),
        }),
      ),
      /** B-W2a-46: the plan's readiness (null before the check is read, or for a repair) and the holds that block. */
      readiness: readinessPartSchema.nullable(),
      holds: z.array(blockingHoldSchema),
    }),
  },
})

export const releaseContract = defineContract({
  params: workOrderParams,
  body: input({
    version,
    materialOverride: input({ reason: z.string().trim().min(3).max(500) }).optional(),
    /** owr-ov-b1 (the override kit): the release's passable stops (BOM_GAP, SIZE_RANGE, RELEASE_SCOPE, MEASUREMENTS) passed with a reason. */
    override: overrideField().optional(),
  }),
  response: { 200: oneWorkOrder },
})

export const moveContract = defineContract({ params: workOrderParams, body: input({ version }), response: { 200: oneWorkOrder } })

/** owr-ov-b2 (BLOCKS B32; the override kit): Complete — with pieces not finished, "Complete short" sends the reason (`override`). */
export const completeContract = defineContract({ params: workOrderParams, body: input({ version, override: overrideField().optional() }), response: { 200: oneWorkOrder } })

/** owr-ov-b4 (BLOCKS B33; the override kit): Cancel — with pieces already cut, "Cancel anyway" sends the reason (`override`). */
export const cancelContract = defineContract({ params: workOrderParams, body: input({ version, reason: z.string().trim().min(1).max(500), override: overrideField().optional() }), response: { 200: oneWorkOrder } })

// B-OP-024 (order page plan N1; review R-16): what a cancel would meet — the pieces cut (owr-ov-b4, B33: a warning with a reason), the stock
// issued to it, its subcontract orders at a workshop. Counts and quantities only: no money, no person.
export const cancelCheckContract = defineContract({
  params: workOrderParams,
  response: {
    200: output({
      workOrderId: id(),
      number: z.string(),
      status,
      version: z.number().int(),
      /** The machine takes a cancel now (owr-ov-b4, B33: with cut pieces too, with a reason). */
      cancellable: z.boolean(),
      /** owr-ov-b4 (B33): "{n} pieces are cut: lower the work order to the cut instead" — a warning; null: nothing cut. */
      warning: output({ it: z.string(), en: z.string() }).nullable(),
      cut: output({ pieces: z.number().int(), cells: z.array(output({ cellId: id(), size: z.string(), colourwayId: id(), quantity: z.number().int(), cut: z.number().int() })) }),
      /** Net issued to it (base unit): it stays on it in the ledger until returned. */
      issued: z.array(output({ itemId: id(), itemColourId: id().nullable(), label: z.string(), baseUom: z.string(), quantity: z.string() })),
      atWorkshop: z.array(output({ subcontractOrderId: id(), number: z.string() })),
    }),
  },
})

const lineRef = output({ lineId: id(), seq: z.number().int(), itemId: id(), code: z.string(), placement: z.string().nullable(), colourwayId: id().nullable() })
const stepRef = output({ stepId: id(), seq: z.number().int(), code: z.string(), name: z.string(), standardMinutes: z.string() })
const fieldChange = output({ field: z.string(), from: z.union([z.string(), z.number(), z.boolean(), z.null()]), to: z.union([z.string(), z.number(), z.boolean(), z.null()]) })
const revisionRef = output({ id: id(), revision: z.number().int(), status: z.string() })
const labelRef = output({ id: id(), code: z.string(), revision: z.number().int(), status: z.string() })

export const compareContract = defineContract({
  params: workOrderParams,
  response: {
    200: output({
      workOrderId: id(),
      number: z.string(),
      frozen: z.boolean(),
      revision: revisionRef,
      label: labelRef.nullable(),
      master: output({ revision: revisionRef, label: labelRef.nullable() }).nullable(),
      sameRevision: z.boolean(),
      noMaster: z.boolean(),
      summary: z.array(z.string()),
      bom: output({
        revision: z.array(fieldChange),
        added: z.array(lineRef),
        removed: z.array(lineRef),
        changed: z.array(
          output({
            from: lineRef,
            to: lineRef,
            fields: z.array(fieldChange),
            sizes: z.array(output({ size: z.string(), from: z.string().nullable(), to: z.string().nullable() })),
            colours: z.array(output({ colourwayId: id(), from: z.string().nullable(), to: z.string().nullable() })),
          }),
        ),
        unchanged: z.number().int(),
      }).nullable(),
      routing: output({
        added: z.array(stepRef),
        removed: z.array(stepRef),
        changed: z.array(output({ from: stepRef, to: stepRef, fields: z.array(fieldChange) })),
        unchanged: z.number().int(),
        minutes: output({ from: z.string(), to: z.string() }),
      }).nullable(),
      labelChanged: z.boolean(),
      certificate: output({ state: z.enum(CHECK_STATES), message: z.string(), problems: z.array(issue) }),
    }),
  },
})

// ---- B-W2a-12: repair work orders (MES-019) ------------------------------------------------------------------------------

const routingSeqs = () => z.array(z.number().int().min(1).max(100_000)).min(1).max(MAX_REPAIR_STEPS)

export const createRepairContract = defineContract({
  body: input({
    repairOrderId: id(),
    /** The repair order's version as read. */
    version,
    /** The routing steps (their places in the revision's routing) the repair needs, at least one. */
    routingSeqs: routingSeqs(),
    /** The sales order line the garment was sold on: needed when the repair names no RMA line and no known serial. */
    salesOrderLineId: id().optional(),
    size: size().optional(),
    /** Default: the revision the line fixes, else the style's released one. */
    styleRevisionId: id().optional(),
    dueDate: businessDate().optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    note: z.string().trim().max(2000).nullish(),
  }),
  response: { 201: oneWorkOrder },
})

export const repairStepsContract = defineContract({ params: workOrderParams, body: input({ version, routingSeqs: routingSeqs() }), response: { 200: oneWorkOrder } })

export const repairOptionsContract = defineContract({
  querystring: input({ repairOrderId: id() }),
  response: {
    200: output({
      repair: output({ id: id(), number: z.string(), kind: z.string(), stage: z.string(), version: z.number().int(), siteId: id(), siteCode: z.string(), serial: z.string().nullable() }),
      /** Its live (or last) repair work order. */
      workOrder: output({ id: id(), number: z.string(), status }).nullable(),
      /** Where the garment was sold (its RMA line's, or its serial's cell), and what does not fit, in words. */
      garment: output({
        from: z.enum(['ASKED', 'RETURN_LINE', 'SERIAL']).nullable(),
        salesOrderLineId: id().nullable(),
        orderNumber: z.string().nullable(),
        lineSeq: z.number().int().nullable(),
        kind: z.string().nullable(),
        size: z.string().nullable(),
        problems: z.array(z.string()),
      }),
      revision: output({ id: id(), revision: z.number().int(), status: z.string() }).nullable(),
      /** The revision's routing: each step and whether the site has an active work centre for it. */
      steps: z.array(output({ seq: z.number().int(), code: z.string(), name: z.string(), workCentreKind: z.enum(WORK_CENTRE_KINDS), standardMinutes: z.string(), available: z.boolean() })),
      /** What stops making it now, in words. */
      blockers: z.array(z.string()),
    }),
  },
})

// ---- B-W2b-51: split a work order (MES-010) and its travellers (MES-014) ----------------------------------------------------

const splitCells = () => z.array(input({ cellId: id(), /** Pieces of the cell that move to the new work order. */ quantity: z.number().int().min(1).max(MAX_CELL_PIECES) })).min(1).max(MAX_CELLS)

const splitCell = output({
  /** The parent's cell (the new work order's cells have no id before the split). */
  cellId: id().nullable(),
  /** The parent cell the pieces come from. */
  fromCellId: id(),
  colourwayCode: z.string(),
  colourwayName: z.string(),
  size: z.string(),
  salesOrderLineId: id(),
  quantity: z.number().int(),
})

const splitMaterial = output({ itemId: id(), itemCode: z.string(), itemName: z.string(), itemColourId: id().nullable(), colourCode: z.string().nullable(), baseUom: z.string(), planned: z.string() })

/** One side of a split: its cells and pieces, and the materials planned from its cells (no cost). */
const splitSide = output({ pieces: z.number().int(), cells: z.array(splitCell), materials: z.array(splitMaterial) })

export const splitPreviewContract = defineContract({
  params: workOrderParams,
  body: input({ cells: splitCells() }),
  response: {
    200: output({
      workOrderId: id(),
      number: z.string(),
      status,
      version: z.number().int(),
      /** Why this work order is not split at all (not a DRAFT, RELEASED or IN_PROGRESS one, a repair, a made-to-measure unit), or null. */
      refusal: z.string().nullable(),
      /** What is wrong with the sizes asked (an unknown cell, too many pieces, nothing left), one per path. */
      problems: z.array(issue),
      /** The number the new work order gets, when the company's series says it. */
      numberPreview: z.string().nullable(),
      /** What each keeps and gets (null while refused or with problems). */
      parent: splitSide.nullable(),
      child: splitSide.nullable(),
    }),
  },
})

export const splitContract = defineContract({
  params: workOrderParams,
  body: input({
    /** The parent's version as read. */
    version,
    cells: splitCells(),
    /** The new work order's due date (null: none); default the parent's. */
    dueDate: businessDate().nullish(),
    /** Default the parent's. */
    priority: z.number().int().min(PRIORITY_LIMITS.min).max(PRIORITY_LIMITS.max).optional(),
    rush: z.boolean().optional(),
    note: z.string().trim().max(2000).nullish(),
    /** owr-ov-b4 (BLOCKS B35; the override kit): a RELEASED or IN_PROGRESS parent — the reason (SPLIT_RELEASED). */
    override: overrideField().optional(),
  }),
  response: { 201: output({ workOrder: workOrderSchema, parent: workOrderSchema }) },
})

const language = z.enum(DOCUMENT_LANGUAGES).optional()

/** The traveller PDF of one work order (application/pdf, inline, stored nowhere). */
export const travellerContract = defineContract({ params: workOrderParams, querystring: input({ language }), response: {} })

/** The travellers of several work orders in one PDF, in the order asked (application/pdf, inline). */
export const travellersContract = defineContract({
  querystring: input({
    /** Comma-separated work order ids, each once (at most TRAVELLER_BULK_LIMIT). */
    ids: z
      .string()
      .min(36)
      .max(TRAVELLER_BULK_LIMIT * 37)
      .transform((value) => value.split(',').map((part) => part.trim()))
      .pipe(z.array(id()).min(1).max(TRAVELLER_BULK_LIMIT).refine((ids) => new Set(ids).size === ids.length, { message: 'Each work order once.' })),
    language,
  }),
  response: {},
})

// ── B-SA-040 (sales page plan, lead pick R1): "Lower to the order" ──
const words = output({ it: z.string(), en: z.string() })

/** A RELEASED or IN_PROGRESS work order's cells down to what the order needs now, never below what is cut (./lower). */
export const lowerContract = defineContract({
  params: workOrderParams,
  body: input({
    version,
    /** Why (kept on the audit rows); default "Lowered to the order". */
    reason: z.string().trim().max(500).nullish(),
    /** Each cell of this work order once, with the figure its order needs now (0: none). */
    cells: z.array(input({ workOrderSizeId: id(), quantity: pieces() })).min(1).max(MAX_CELLS),
  }),
  response: {
    200: output({
      workOrder: workOrderSchema,
      lowered: output({
        cells: z.array(
          output({
            workOrderSizeId: id(),
            salesOrderLineId: id(),
            size: z.string(),
            asked: z.number().int(),
            from: z.number().int(),
            to: z.number().int(),
            /** What is already cut (the database's floor): the cell never goes below it. */
            alreadyCut: z.number().int(),
            /** The cell went (0 asked, nothing cut). */
            removed: z.boolean(),
            words,
          }),
        ),
        /** The lines of LEATHER cut orders still PLANNED that followed the cell down (to 0: removed). */
        cutOrders: z.array(output({ cutOrderId: id(), number: z.string(), lineId: id(), from: z.number().int(), to: z.number().int() })),
        materials: output({ lowered: z.number().int(), removed: z.number().int() }),
        reservations: output({ lowered: z.number().int(), released: z.number().int(), issued: z.number().int() }),
        /** The traveller is made on request and stored nowhere: one printed before this change is out of date. */
        reprint: output({ traveller: z.boolean(), words: words.nullable() }),
      }),
    }),
  },
})
// ── end B-SA-040 ──

// ── B-SA-074 (sales page plan N7, N8, R9; review OW-4): the small pictures of a page of work orders in ONE read (the one helper of
// modules/product/images/small-pictures.ts and its one answer shape): each work order's style picture, absent for an id the reader
// does not reach (walled as the list).
export const workOrderPicturesReadContract = defineContract({ body: input({ workOrderIds: pictureIds() }), response: { 200: smallPicturesView } })
// ── end B-SA-074 ──
