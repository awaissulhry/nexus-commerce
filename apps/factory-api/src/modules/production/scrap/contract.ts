import { z } from 'zod'
import { amountMinor, currency, defineContract, id, input, instant, output, quantity } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { REWORK_STATUSES } from '@nexus/factory-domain/production/rework/rules'
import { REPLACEMENT_KINDS, REPLACEMENT_STATUSES, SCRAP_ROW_VIEWS } from '@nexus/factory-domain/production/scrap/rules'
import { WORK_ORDER_STATUSES } from '@nexus/factory-domain/production/work-orders/machine'
import { FILTER_LIMITS, filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
// B-W2b-53 (MES-128): scrap above a site's limit waits for the team leader's approval.
import { DECIDED_ON, NOTE_MAX, SCRAP_APPROVAL_STATES, SCRAP_REFUSAL_REASONS } from '@nexus/factory-domain/production/scrap/approval'

/**
 * Scrap and its replacement (B-W2a-13; MES-129, MES-130; design production.scrap). Quantities of garments are whole
 * numbers; areas and stock quantities decimal strings (four places) in the material's base unit. Values are the cost
 * grain: a caller without money.cost never receives them. A refusal by a replacement rule is a 409 whose issue path is
 * `refusal/<CODE>` (factory-domain production/scrap/rules REPLACEMENT_REFUSALS). No worker is named: office users only,
 * inside one record.
 */

const kind = z.enum(REPLACEMENT_KINDS)
const status = z.enum(REPLACEMENT_STATUSES)
const user = output({ id: id(), name: z.string() })

const replacementView = output({
  id: id(),
  companyId: id(),
  siteId: id(),
  workOrder: output({ id: id(), number: z.string(), status: z.enum(WORK_ORDER_STATUSES) }),
  cell: output({ id: id(), colourwayCode: z.string(), size: z.string(), quantity: z.number().int() }),
  kind,
  quantity: z.number().int(),
  /** A RECUT of one part; null: whole garments. */
  part: z.string().nullable(),
  sourceScanId: id().nullable(),
  reworkOrderId: id().nullable(),
  record: output({ type: z.string(), id: id() }).nullable(),
  reason: z.string(),
  status,
  decidedAt: instant().nullable(),
  decidedBy: user.nullable(),
  decisionNote: z.string().nullable(),
  /** A RECUT done: the cut log entry that cut it. */
  cutLogId: id().nullable(),
  doneAt: instant().nullable(),
  cancelledAt: instant().nullable(),
  cancelReason: z.string().nullable(),
  note: z.string().nullable(),
  version: z.number().int(),
  createdAt: instant(),
  createdBy: user.nullable(),
})

const replacementAnswer = output({ replacement: replacementView, replayed: z.boolean() })

export const askReplacementContract = defineContract({
  body: input({
    kind,
    quantity: z.number().int().min(1).max(10_000),
    reason: z.string().trim().min(3).max(500),
    /** A RECUT of one part (as the pattern names it); absent or null: whole garments. */
    part: z.string().trim().min(1).max(80).nullish(),
    /** What scrapped them: a scan with scrap, or a rework DONE with scrap; or the work order and cell by hand. */
    sourceScanId: id().optional(),
    reworkOrderId: id().optional(),
    workOrderId: id().optional(),
    workOrderSizeId: id().optional(),
    recordType: z.string().trim().min(1).max(60).optional(),
    recordId: id().optional(),
    note: z.string().trim().min(1).max(500).optional(),
  }),
  response: { 200: replacementAnswer, 201: replacementAnswer },
})

const replacementParams = input({ replacementId: id() })

export const approveReplacementContract = defineContract({
  params: replacementParams,
  body: input({ version: z.number().int().min(1), note: z.string().trim().min(1).max(500).optional() }),
  response: { 200: replacementAnswer, 201: replacementAnswer },
})

export const refuseReplacementContract = defineContract({
  params: replacementParams,
  body: input({ version: z.number().int().min(1), note: z.string().trim().min(3).max(500) }),
  response: { 200: replacementAnswer, 201: replacementAnswer },
})

export const doneReplacementContract = defineContract({
  params: replacementParams,
  // B-W2b-219: no cutLogId — a RECUT done by its DONE recut ticket (a fabric recut is cut on its ticket).
  body: input({ version: z.number().int().min(1), cutLogId: id().optional(), note: z.string().trim().min(1).max(500).optional() }),
  response: { 200: replacementAnswer, 201: replacementAnswer },
})

export const cancelReplacementContract = defineContract({
  params: replacementParams,
  body: input({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }),
  response: { 200: replacementAnswer, 201: replacementAnswer },
})

const commaList = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((value) => value.split(',').map((part) => part.trim()).filter((part) => part.length > 0))
    .pipe(z.array(z.enum(values)))

export const listReplacementsContract = defineContract({
  querystring: input({
    siteId: id().optional(),
    workOrderId: id().optional(),
    kind: kind.optional(),
    /** Comma-separated statuses (the recut list: kind=RECUT&status=OPEN). */
    status: commaList(REPLACEMENT_STATUSES).optional(),
    /** B-PR-05: one customer's requests (inside the caller's reach: another customer's gives none). */
    partyId: id().optional(),
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: { 200: output({ replacements: z.array(replacementView), nextCursor: id().nullable() }) },
})

export const replacementRecordContract = defineContract({
  params: replacementParams,
  response: { 200: output({ replacement: replacementView }) },
})

// ---- the scrap list -------------------------------------------------------------------------------------------------------------

/** B-W2b-53 (MES-128): a scan's scrap above the limit in force when it was taken; null on a row that needs no approval. */
const approvalView = output({
  state: z.enum(SCRAP_APPROVAL_STATES),
  /** The limit in force when the scan was taken (pieces). */
  limit: z.number().int().nullable(),
  decidedAt: instant().nullable(),
  /** Where it was decided: by a team leader on the tablet, or in the office (who: the audit log). */
  decidedOn: z.enum(DECIDED_ON).nullable(),
  /** REFUSED: the reason tile. */
  reason: z.enum(SCRAP_REFUSAL_REASONS).nullable(),
  note: z.string().nullable(),
})

const material = output({
  lotId: id(),
  lotCode: z.string(),
  hideId: id(),
  hideCode: z.string(),
  itemId: id(),
  uom: z.enum(UOMS),
  /** The leather the scrapped garments held from this hide (base unit). */
  area: quantity(),
  /** Its value at the cost the hide's issue was valued at (cost grain; null: not valued yet). */
  value: money.cost(amountMinor().nullable()),
})

export const scrapListContract = defineContract({
  querystring: input({
    siteId: id().optional(),
    workOrderId: id().optional(),
    from: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
    to: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
    kind: z.enum(['SCRAP', 'REWORK']).optional(),
    /** B-W2b-53: only the scans whose scrap waits for the team leader's approval (the tile's filter). */
    approval: z.enum(['WAITING']).optional(),
    /** B-PR-05: one customer's rows (inside the caller's reach: another customer's gives none). */
    partyId: id().optional(),
    /** N33: the filter bar's term, a tile's saved rows and what a person types: each asked of every row, before the cut. */
    f: filterTerm(),
    view: z.enum(SCRAP_ROW_VIEWS).optional(),
    q: z.string().trim().min(1).max(FILTER_LIMITS.search).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  }),
  response: {
    200: output({
      rows: z.array(
        output({
          id: z.string(),
          kind: z.enum(['SCRAP', 'REWORK']),
          /** What it comes from: a scan's scrap line, or a rework (its order, or its scrap when done). */
          source: output({ type: z.enum(['SCAN', 'REWORK']), id: id() }),
          at: instant(),
          /** B-W2a-60: the work order's style (the page's pareto by style). */
          workOrder: output({ id: id(), number: z.string(), status: z.enum(WORK_ORDER_STATUSES), style: output({ id: id(), code: z.string(), name: z.string() }).nullable() }),
          bundle: output({ id: id(), code: z.string() }).nullable(),
          operation: output({ id: id(), seq: z.number().int(), code: z.string(), name: z.string() }).nullable(),
          cell: output({ id: id(), colourwayCode: z.string(), size: z.string() }),
          part: z.string().nullable(),
          pieces: z.number().int(),
          reasonCode: z.string(),
          reasonLabel: output({ it: z.string(), en: z.string() }).nullable(),
          /** A rework's status; null for a scan's scrap. */
          status: z.enum(REWORK_STATUSES).nullable(),
          station: output({ id: id(), code: z.string() }).nullable(),
          /** The leather it held, per lot and hide (MES-129). */
          materials: z.array(material),
          /** owr-s5-ns-recut-link: `ticket`, a recut request's live ticket (not VOID; null: none yet), so the row names it. */
          replacements: z.array(output({ id: id(), kind, status, quantity: z.number().int(), ticket: output({ id: id(), number: z.string() }).nullable() })),
          /** The value of its leather (cost grain; null when a hide's issue has no value yet). */
          value: money.cost(amountMinor().nullable()),
          currency: money.cost(currency().nullable()),
          /** B-W2b-53 (MES-128): a scan's scrap above the site's limit (null: no approval needed, or not a scan's scrap). */
          approval: approvalView.nullable(),
          /** N33: garments of this scrap that went to second quality already (withdrawn ones left out). */
          downgraded: z.number().int(),
          /** F-PR-02: its work order's one customer (null: none), or one made before the one-customer rule with several. */
          customer: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
          mixedCustomers: z.boolean(),
        }),
      ),
      tiles: output({
        /** Garments scrapped today (Europe/Rome), scans and finished rework. */
        scrapToday: z.number().int(),
        reworkOpen: z.number().int(),
        recutsToCut: z.number().int(),
        reductionsToApprove: z.number().int(),
        /** B-W2b-53 (MES-128): scans whose scrap waits for the team leader's approval (over the limit). */
        waitingApproval: z.number().int(),
      }),
    }),
  },
})

// ---- scrap stock by lot ---------------------------------------------------------------------------------------------------------

const values = money.cost(output({ valued: z.number().int(), moves: z.number().int(), byCurrency: z.array(output({ currency: currency(), amount: money.cost(amountMinor()) })) }))

export const scrapStockContract = defineContract({
  body: input({
    workOrderId: id(),
    /** An active SCRAP reason of the floor list. */
    reasonCode: z.string().trim().min(2).max(40),
    note: z.string().trim().min(1).max(500).optional(),
    /** The scan or rework whose scrap it posts, when there is one. */
    sourceScanId: id().optional(),
    reworkOrderId: id().optional(),
    lines: z
      .array(
        input({
          /** An area of a hide (all it holds when no quantity is given). */
          hideId: id().optional(),
          itemId: id().optional(),
          itemColourId: id().nullish(),
          lotId: id().nullish(),
          fromLocationId: id().optional(),
          quantity: quantity().optional(),
          uom: z.enum(UOMS).optional(),
        }),
      )
      .min(1)
      .max(50),
  }),
  response: {
    201: output({
      scrap: output({
        id: id(),
        workOrderId: id(),
        number: z.string(),
        reasonCode: z.string(),
        note: z.string(),
        moves: z.array(output({ id: id(), itemId: id(), lotId: id().nullable(), hideId: id().nullable(), fromLocationId: id().nullable(), quantity: quantity(), uom: z.enum(UOMS), baseQuantity: quantity() })),
        /** Hides left with nothing in stock: SCRAPPED for good. */
        scrappedHides: z.array(id()),
        values: values.optional(),
      }),
      /** Keys the scrap leaves reserved beyond their stock, in words (never a silent refusal). */
      overReserved: z.array(output({ itemId: id(), itemColourId: id().nullable(), /** A hide reserved whole that holds less now; null: the material and colour at the site. */ hideId: id().nullable(), available: z.string(), reserved: quantity(), words: z.string() })),
    }),
  },
})

// ---- B-W2b-53: scrap above a site's limit (MES-128) -----------------------------------------------------------------------------

const refusalTile = output({ code: z.enum(SCRAP_REFUSAL_REASONS), labelIt: z.string(), labelEn: z.string(), icon: z.string(), colour: z.string(), needsDetail: z.boolean() })

/** One scan waiting for the team leader: per station, line, bundle and operation; counts and reasons, never a person, no money. */
const waitingRow = {
  scanId: id(),
  at: instant(),
  siteId: id(),
  workOrder: output({ id: id(), number: z.string(), status: z.enum(WORK_ORDER_STATUSES) }),
  bundle: output({ id: id(), code: z.string() }),
  operation: output({ id: id(), seq: z.number().int(), code: z.string(), name: z.string() }),
  station: output({ id: id(), code: z.string() }).nullable(),
  line: output({ id: id(), code: z.string() }).nullable(),
  goodQuantity: z.number().int(),
  scrapQuantity: z.number().int(),
  reworkQuantity: z.number().int(),
  /** The scrap reasons of the scan (tile words in Italian, English and the floor's other languages). */
  reasons: z.array(output({ code: z.string(), quantity: z.number().int(), labelIt: z.string(), labelEn: z.string(), labelI18n: z.record(z.string(), z.string()), icon: z.string().nullable(), colour: z.string().nullable() })),
  approval: approvalView,
}

export const officeWaitingContract = defineContract({
  // B-PR-05: partyId = one customer's (inside the caller's reach).
  querystring: input({ siteId: id().optional(), workOrderId: id().optional(), partyId: id().optional() }),
  response: { 200: output({ rows: z.array(output(waitingRow)), refusalTiles: z.array(refusalTile) }) },
})

export const floorWaitingContract = defineContract({
  querystring: input({ lineId: id().optional() }),
  response: {
    200: output({
      /** Oldest first. `own`: the team leader took this scan (another person decides it). */
      rows: z.array(output({ ...waitingRow, own: z.boolean() })),
      refusalTiles: z.array(refusalTile),
    }),
  },
})

const decisionAnswer = output({ scanId: id(), workOrderId: id(), bundleId: id(), approval: approvalView, words: z.string() })
const scanParams = input({ scanId: id() })
const note = z.string().trim().min(1).max(NOTE_MAX).optional()

export const approveOverLimitContract = defineContract({
  params: scanParams,
  body: input({ note }),
  response: { 200: decisionAnswer },
})

export const refuseOverLimitContract = defineContract({
  params: scanParams,
  body: input({
    /** The reason tile (OTHER also needs the note). */
    reason: z.enum(SCRAP_REFUSAL_REASONS),
    note,
  }),
  response: { 200: decisionAnswer },
})

export const approveManyOverLimitContract = defineContract({
  body: input({ scanIds: z.array(id()).min(1).max(50), note }),
  response: {
    200: output({
      approved: z.array(id()),
      /** Not approved, each with why (decided already, the approver's own scan, no longer waiting …). */
      held: z.array(output({ scanId: id(), code: z.string(), message: z.string() })),
    }),
  },
})
