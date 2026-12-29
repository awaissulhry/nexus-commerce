import { z } from 'zod'
import { defineEvent } from '../events/define'
import { PURCHASE_ORDER_STATUSES } from '../purchasing/orders'
import { HIDE_STATES } from './issue/rules'
import { COUNT_ITEM_KINDS, STOCK_COUNT_KINDS, STOCK_COUNT_STATUSES } from './counts/rules'
import { STOCK_MOVE_REASONS } from './ledger/moves'
// B-W2a-31: receiving every day.
import { DISCREPANCY_KINDS, DISCREPANCY_STATUSES } from './receipts/discrepancies'
// B-W2b-15: kit staging.
import { KIT_CHANGES } from './kits/rules'
// B-W2b-23: a location's state.
import { LOCATION_STATUSES } from './locations/rules'
// B-W2b-94: hides as stock.
import { GRADE_RULE_CHANGES, GRADING_CHANGES } from './hides/changes'
import { AREA_OUTCOMES } from './hides/measure'
// B-W2b-100: remnant stock.
import { REMNANT_CAUSES, REMNANT_SOURCES, REMNANT_STATES } from './remnants/rules'

/**
 * The inventory module's events (plan A1 §3.4; SCM-189). apps/factory-api's modules/inventory/ledger `postMoves` emits
 * `inventory.moved` once per stock move, in the command that posts it (receipts, issues, returns, transfers,
 * adjustments, counts, scraps, reversals). `valued` says whether the command valued the move already: the office and
 * the system value their moves in the same command; the floor cannot see costs, so its moves that enter or leave the
 * site's stock are valued afterwards by the worker's `inventory.valueFloorMoves` handler. Never a cost in a payload.
 *
 * Remnants (B-W2b-100, modules/inventory/remnants): `inventory.remnant_tagged` once per offcut that became stock with its own
 * tag (a REMNANT move back from a work order, or a W1 remnant tagged by the office), `inventory.remnant_changed` once per
 * state a piece takes with its hide (issued, back in stock, used, scrapped, void). They reach the office's hides and stock
 * screens (inventory.stock.view) and the site's pick screens (inventory.issue).
 *
 * Picking (B-W1-39, modules/inventory/issue): `inventory.issued` once per issue to a work order (its moves; the worker's
 * `inventory.startWorkOrderOnIssue` handler moves a RELEASED work order to IN_PROGRESS on it), `inventory.returned` once
 * per return of unused stock from a work order, `inventory.pick_reversed` once per undo or reversal of either. They reach
 * the office's pick and work-order screens and the site's floor devices (the pick list of another tablet refreshes).
 *
 * Receipts (B-W1-32, modules/inventory/receipts): `inventory.receipt_posted` once per receipt posted against a purchase
 * order (its moves also emit `inventory.moved`), `inventory.receipt_reversed` once per reversal. They reach the
 * receipts, lots, hides and purchase order screens of the office (inventory.stock.view).
 *
 * Opening stock (B-W1-35, modules/inventory/opening): `inventory.opening_posted` once per imported line of the count (its
 * lot, new or joined, its hides and its OPENING moves, each also `inventory.moved`); posted by the import's apply, so
 * by the system. It reaches the stock, lots and hides screens and the opening-stock summary (inventory.stock.view).

 *
 * Stock counts (B-W2a-15, modules/inventory/counts; SCM-224, SCM-230): `inventory.count_changed` once per move of a
 * count (made, started, submitted, approved, sent back, cancelled) or edit of its header, `inventory.count_recorded` once
 * per request that records counts, recounts or reasons, asks recounts, adds or removes a line, `inventory.count_applied`
 * once when its differences are posted (its COUNT moves also emit `inventory.moved`), `inventory.count_signed_off` once
 * when a year-end inventory is signed off with its valued list. They reach the counts screens (inventory.counts.view);
 * never a cost, never a person.
 *
 * Receiving every day (B-W2a-31, modules/inventory/receipts; SCM-118): `inventory.receipt_discrepancy_changed` once per
 * discrepancy recorded, changed, removed or settled (agreed, credited, closed) on a receipt, and
 * `inventory.receipt_discrepancies_reported` once per report sent to the supplier (the OPEN ones it names become SENT).
 * They reach the receipt's Discrepancies tab and the Receipts tiles (inventory.stock.view); never a price or a person.
 * B-W2b-14: `inventory.receipt_ddt_corrected` once per correction of a posted receipt's supplier DDT number or date.
 *
 * Deliveries (modules/inventory/deliveries): `inventory.delivery_telling` once per "It came…" with something not good or missing (the worker
 * writes to the supplier when the Undo is over), `inventory.delivery_not_told` when that could not be done. Nothing of them is shown live.
 *
 * Locations (B-W2b-23, modules/inventory/locations): `inventory.location_changed` once per location made (on its page or
 * from a sheet), renamed or given another kind, moved inside another, or archived. The search index follows it; it
 * reaches the locations screens (inventory.locations.view).
 *
 * Hides as stock (B-W2b-94, modules/inventory/hides): `inventory.grade_rule_changed` once per change of an article's grade
 * rule (made, its share or panels changed, retired, made active again: the usable share of its hides of the grade changed;
 * product.materials.view); `inventory.hide_graded` once per office correction of a hide's grade, shade group, thickness or
 * defects (a grade or shade group as a record, its text with it); `inventory.hide_measured` once per re-measure of a whole
 * hide against the tannery's area, with the outcome and the adjustment move when the stock was corrected (its move also
 * emits `inventory.moved`). The hides, grade mix and cutting screens read again (inventory.stock.view); never a person.
 */
const decimal = () => z.string().regex(/^\d{1,14}\.\d{4}$/)

export const events = [
  defineEvent({
    type: 'inventory.moved',
    context: 'inventory',
    description: 'A stock move was posted to the ledger: stock entered a location of a site, left one, or both.',
    payload: z.strictObject({
      moveId: z.uuid(),
      reason: z.enum(STOCK_MOVE_REASONS),
      itemId: z.uuid(),
      itemColourId: z.uuid().nullable(),
      lotId: z.uuid().nullable(),
      hideId: z.uuid().nullable(),
      fromLocationId: z.uuid().nullable(),
      toLocationId: z.uuid().nullable(),
      /** In the item's base unit. */
      baseQuantity: decimal(),
      reversalOfId: z.uuid().nullable(),
      /** Who posted it: the office, a floor device, or the system (a job). */
      postedBy: z.enum(['OFFICE', 'FLOOR', 'SYSTEM']),
      /** The move enters or leaves the site's stock (not a transfer inside it): it has a value. */
      changesValue: z.boolean(),
      /** Its value was written with it (office and system moves); false: the valuation handler values it. */
      valued: z.boolean(),
    }),
    live: { permission: 'inventory.stock.view', fields: ['moveId', 'reason', 'itemId', 'lotId', 'hideId', 'fromLocationId', 'toLocationId'] },
  }),
  defineEvent({
    type: 'inventory.issued',
    context: 'inventory',
    description: 'Stock was issued to a work order: a hide whole, or a quantity of a lot or an untracked material.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      /** The issue's first move: the undo and the reversal name it. */
      issueId: z.uuid(),
      moveIds: z.array(z.uuid()).min(1),
      itemId: z.uuid(),
      itemColourId: z.uuid().nullable(),
      lotId: z.uuid().nullable(),
      hideId: z.uuid().nullable(),
      /** In the item's base unit, all its moves together. */
      baseQuantity: decimal(),
      /** More than the work order still needed, with the reason (the office). */
      overIssue: z.boolean(),
      /** The work order was RELEASED: its first work, so the worker moves it to IN_PROGRESS. */
      startsWorkOrder: z.boolean(),
      postedBy: z.enum(['OFFICE', 'FLOOR', 'SYSTEM']),
    }),
    live: { permission: 'inventory.issue', floor: 'inventory.issue', fields: ['workOrderId', 'number', 'itemId', 'lotId', 'hideId'] },
  }),
  defineEvent({
    type: 'inventory.returned',
    context: 'inventory',
    description: 'Unused stock came back from a work order: a remnant of a hide with its measured area, or part of a lot.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      returnId: z.uuid(),
      itemId: z.uuid(),
      itemColourId: z.uuid().nullable(),
      lotId: z.uuid().nullable(),
      hideId: z.uuid().nullable(),
      toLocationId: z.uuid(),
      baseQuantity: decimal(),
      /** The hide's state after the return (REMNANT once part of it stayed with the work order). */
      hideState: z.enum(HIDE_STATES).nullable(),
      /** B-W2b-100: the remnant tag the part that came back got (a REMNANT move), else null. */
      remnantId: z.uuid().nullable().optional(),
      postedBy: z.enum(['OFFICE', 'FLOOR', 'SYSTEM']),
    }),
    live: { permission: 'inventory.issue', floor: 'inventory.issue', fields: ['workOrderId', 'number', 'itemId', 'lotId', 'hideId'] },
  }),
  defineEvent({
    type: 'inventory.pick_reversed',
    context: 'inventory',
    description: 'An issue to a work order (or a return from it) was undone on the spot or reversed by the office: one mirror move per move.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      /** The issue or return reversed (its first move). */
      reversedId: z.uuid(),
      // B-W2b-100: a REMNANT (a part of a hide that came back with a tag of its own) is reversed here too.
      of: z.enum(['ISSUE', 'RETURN', 'REMNANT']),
      /** The poster's own last issue, undone before its next action (else a reversal by the office). */
      undo: z.boolean(),
      moveIds: z.array(z.uuid()).min(1),
      postedBy: z.enum(['OFFICE', 'FLOOR', 'SYSTEM']),
    }),
    live: { permission: 'inventory.issue', floor: 'inventory.issue', fields: ['workOrderId', 'number', 'reversedId', 'of'] },
  }),
  defineEvent({
    type: 'inventory.receipt_priced',
    context: 'inventory',
    description: 'The price of goods that were in stock without one is known now: every move of them has its value.',
    payload: z.strictObject({ receiptId: z.uuid(), number: z.string(), purchaseOrderId: z.uuid() }),
    live: { permission: 'inventory.stock.view', fields: ['receiptId', 'number'] },
  }),
  defineEvent({
    type: 'inventory.receipt_posted',
    context: 'inventory',
    description: 'Goods were received against a purchase order: the receipt, its lots and hides, and its moves are in the ledger.',
    payload: z.strictObject({
      receiptId: z.uuid(),
      number: z.string(),
      purchaseOrderId: z.uuid().nullable(),
      /** The order's state after the receipt (PARTLY_RECEIVED or RECEIVED). */
      purchaseOrderStatus: z.enum(PURCHASE_ORDER_STATUSES).nullable(),
      lotIds: z.array(z.uuid()),
      /** The lots that start in quarantine (a Cr VI test, a PPE certificate or a hold): not usable until released. */
      quarantinedLotIds: z.array(z.uuid()),
      hides: z.number().int().min(0),
      moveIds: z.array(z.uuid()).min(1),
      postedBy: z.enum(['OFFICE', 'FLOOR', 'SYSTEM']),
    }),
    live: { permission: 'inventory.stock.view', fields: ['receiptId', 'number', 'purchaseOrderId', 'purchaseOrderStatus'] },
  }),
  defineEvent({
    type: 'inventory.receipt_reversed',
    context: 'inventory',
    description: 'A posted goods receipt was reversed: one mirror move per receipt move, its lots rejected, the order\'s progress read again.',
    payload: z.strictObject({
      receiptId: z.uuid(),
      number: z.string(),
      purchaseOrderId: z.uuid().nullable(),
      purchaseOrderStatus: z.enum(PURCHASE_ORDER_STATUSES).nullable(),
      lotIds: z.array(z.uuid()),
      moveIds: z.array(z.uuid()).min(1),
      postedBy: z.enum(['OFFICE', 'FLOOR', 'SYSTEM']),
    }),
    live: { permission: 'inventory.stock.view', fields: ['receiptId', 'number', 'purchaseOrderId', 'purchaseOrderStatus'] },
  }),
  defineEvent({
    type: 'inventory.opening_posted',
    context: 'inventory',
    description: 'A line of the opening stock was posted by an import: its lot (new or one an earlier line made), its hides and its OPENING moves.',
    payload: z.strictObject({
      /** The import job that posted it. */
      jobId: z.uuid(),
      /** The line's own reference in the sheet. */
      line: z.string().min(1).max(40),
      itemId: z.uuid(),
      lotId: z.uuid().nullable(),
      lotCode: z.string().nullable(),
      /** The line made the lot (false: it added to a lot an earlier line made). */
      newLot: z.boolean(),
      /** The lot's state after the line: QUARANTINE until a quality person releases it; RELEASED when it needs no quality step. */
      qualityStatus: z.enum(['QUARANTINE', 'RELEASED', 'REJECTED', 'BLOCKED']).nullable(),
      crViStatus: z.enum(['NOT_REQUIRED', 'PENDING', 'PASS', 'FAIL']).nullable(),
      /** The chromium VI result the line brought (its LabResult), if any. */
      resultId: z.uuid().nullable(),
      hideIds: z.array(z.uuid()),
      moveIds: z.array(z.uuid()).min(1),
      /** In the material's base unit, all its moves together. */
      baseQuantity: decimal(),
    }),
    live: { permission: 'inventory.stock.view', fields: ['jobId', 'line', 'itemId', 'lotId', 'lotCode', 'qualityStatus'] },
  }),
  // ---- B-W2a-11 (SCM-205, SCM-209, SCM-210, SCM-193): reservations and write-offs -----------------------------------------
  // modules/inventory/reservations emits `inventory.reserved` once per request (its reservations, all for one work order
  // or one order line) and `inventory.reservations_released` once per release (one or many, with the reason); an issue
  // that counts against a work order's reservations emits only its own `inventory.issued` and `inventory.moved`.
  // modules/inventory/ledger's write-off emits `inventory.written_off` once (its SCRAP moves also `inventory.moved`).
  defineEvent({
    type: 'inventory.reserved',
    context: 'inventory',
    description: 'Stock of a site was reserved for a work order or a sales order line: quantities, areas of leather or named hides.',
    payload: z.strictObject({
      reservationIds: z.array(z.uuid()).min(1),
      workOrderId: z.uuid().nullable(),
      salesOrderLineId: z.uuid().nullable(),
      itemIds: z.array(z.uuid()).min(1),
      hideIds: z.array(z.uuid()),
    }),
    live: { permission: 'inventory.stock.view', fields: ['reservationIds', 'workOrderId', 'salesOrderLineId', 'itemIds', 'hideIds'] },
  }),
  defineEvent({
    type: 'inventory.reservations_released',
    context: 'inventory',
    description: 'Reservations were released with the reason: what they still held is available again.',
    payload: z.strictObject({
      reservationIds: z.array(z.uuid()).min(1),
      workOrderIds: z.array(z.uuid()),
      salesOrderLineIds: z.array(z.uuid()),
      itemIds: z.array(z.uuid()).min(1),
      hideIds: z.array(z.uuid()),
      /** B-W2b-15: released by the system, not a person (its demand is done): the work order's own event, or the nightly clean-up. */
      bySystem: z.enum(['WORK_ORDER_DONE', 'NIGHTLY_CLEANUP']).optional(),
    }),
    live: { permission: 'inventory.stock.view', fields: ['reservationIds', 'workOrderIds', 'itemIds', 'hideIds'] },
  }),
  defineEvent({
    type: 'inventory.written_off',
    context: 'inventory',
    description: 'Stock was written off with a reason (damaged, expired, obsolete, lost): it left the site as scrap.',
    payload: z.strictObject({
      writeOffId: z.uuid(),
      reasonCode: z.string().min(1),
      moveIds: z.array(z.uuid()).min(1),
      itemIds: z.array(z.uuid()).min(1),
      hideIds: z.array(z.uuid()),
      lotIds: z.array(z.uuid()),
    }),
    live: { permission: 'inventory.stock.view', fields: ['writeOffId', 'reasonCode', 'moveIds', 'itemIds', 'hideIds', 'lotIds'] },
  }),
  // ---- locations (B-W2b-23: the search index follows them) ----
  defineEvent({
    type: 'inventory.location_changed',
    context: 'inventory',
    description: 'A stock location was made (on its page or from a sheet), renamed or given another kind, moved inside another location, or archived.',
    payload: z.strictObject({
      locationId: z.uuid(),
      code: z.string(),
      status: z.enum(LOCATION_STATUSES),
      change: z.enum(['CREATED', 'EDITED', 'MOVED', 'ARCHIVED']),
    }),
    live: { permission: 'inventory.locations.view', fields: ['locationId', 'code', 'status', 'change'] },
  }),
  // ---- stock counts (B-W2a-15) ----
  defineEvent({
    type: 'inventory.count_changed',
    context: 'inventory',
    description: 'A stock count or year-end inventory was made, started (its expected quantities frozen), edited, submitted, approved, sent back for a recount or cancelled.',
    payload: z.strictObject({
      countId: z.uuid(),
      number: z.string(),
      kind: z.enum(STOCK_COUNT_KINDS),
      status: z.enum(STOCK_COUNT_STATUSES),
      /** The state before (the same when only the header changed). */
      previousStatus: z.enum(STOCK_COUNT_STATUSES).nullable(),
      change: z.enum(['CREATED', 'STARTED', 'EDITED', 'SUBMITTED', 'APPROVED', 'SENT_BACK', 'CANCELLED', 'TAKEN_BACK']),
      /** Its lines (after a start: the frozen snapshot's). */
      lines: z.number().int().min(0),
      /** From SUBMITTED on: whether a second person approves (the value is a cost and never travels here). */
      approvalRequired: z.boolean().nullable(),
      scopeLocationId: z.uuid().nullable(),
      scopeItemId: z.uuid().nullable(),
      scopeLotId: z.uuid().nullable(),
      scopeItemKind: z.enum(COUNT_ITEM_KINDS).nullable(),
    }),
    live: { permission: 'inventory.counts.view', fields: ['countId', 'number', 'kind', 'status', 'change'] },
  }),
  defineEvent({
    type: 'inventory.count_recorded',
    context: 'inventory',
    description: "Lines of a stock count changed while it is counted: counts or recounts typed, reasons given, recounts asked for, a line found that was not expected added, or such a line removed.",
    payload: z.strictObject({
      countId: z.uuid(),
      number: z.string(),
      change: z.enum(['COUNTED', 'RECOUNT_ASKED', 'ADDED', 'REMOVED']),
      lineIds: z.array(z.uuid()).min(1),
      /** After the change: the lines, and how many are counted. */
      lines: z.number().int().min(0),
      counted: z.number().int().min(0),
    }),
    live: { permission: 'inventory.counts.view', fields: ['countId', 'number', 'change', 'lineIds', 'lines', 'counted'] },
  }),
  defineEvent({
    type: 'inventory.count_applied',
    context: 'inventory',
    description: "A stock count's differences were posted: one COUNT move per line that differs, dated at the count's snapshot.",
    payload: z.strictObject({
      countId: z.uuid(),
      number: z.string(),
      kind: z.enum(STOCK_COUNT_KINDS),
      /** The count was approved in the same command (its differences were under the approval limit). */
      approvedWithApply: z.boolean(),
      moveIds: z.array(z.uuid()),
      /** The lines that differed: one move each. */
      differences: z.number().int().min(0),
      snapshotAt: z.iso.datetime(),
    }),
    live: { permission: 'inventory.counts.view', fields: ['countId', 'number', 'kind', 'differences'] },
  }),
  defineEvent({
    type: 'inventory.count_signed_off',
    context: 'inventory',
    description: 'A year-end inventory was signed off: its valued list as of the inventory date is frozen as files of the count (c.c. art. 2217).',
    payload: z.strictObject({
      countId: z.uuid(),
      number: z.string(),
      /** The inventory date, YYYY-MM-DD. */
      inventoryDate: z.iso.date(),
      /** The valued list's PDF (the count's valuedListFileId) and its spreadsheet. */
      valuedListFileId: z.uuid(),
      valuedListSheetFileId: z.uuid(),
      /** The list's rows (item, colour and lot). */
      rows: z.number().int().min(0),
    }),
    live: { permission: 'inventory.counts.view', fields: ['countId', 'number', 'inventoryDate'] },
  }),
  // B-W2a-31: receiving every day (discrepancies and their report to the supplier).
  defineEvent({
    type: 'inventory.receipt_discrepancy_changed',
    context: 'inventory',
    description: 'A discrepancy of a goods receipt was recorded, changed, removed, or settled (agreed, credited, closed).',
    payload: z.strictObject({
      receiptId: z.uuid(),
      discrepancyId: z.uuid(),
      seq: z.number().int().min(1),
      kind: z.enum(DISCREPANCY_KINDS),
      /** Its state after the change (REMOVED: deleted while OPEN). */
      status: z.enum([...DISCREPANCY_STATUSES, 'REMOVED']),
      change: z.enum(['RECORDED', 'CHANGED', 'REMOVED', 'SETTLED']),
    }),
    live: { permission: 'inventory.stock.view', fields: ['receiptId', 'discrepancyId', 'status', 'change'] },
  }),
  defineEvent({
    type: 'inventory.receipt_discrepancies_reported',
    context: 'inventory',
    description: "A goods receipt's discrepancy report (a PDF without prices) was sent to the supplier on the receipt's thread.",
    payload: z.strictObject({
      receiptId: z.uuid(),
      number: z.string(),
      /** Every discrepancy the report named, and the OPEN ones it moved to SENT. */
      discrepancyIds: z.array(z.uuid()).min(1),
      sentIds: z.array(z.uuid()),
      documentFileId: z.uuid(),
      outboundId: z.uuid(),
      recipients: z.number().int().min(1),
    }),
    live: { permission: 'inventory.stock.view', fields: ['receiptId', 'number', 'discrepancyIds'] },
  }),
  // "It came…" with something wrong (modules/inventory/deliveries): the supplier is told after the seconds of the Undo, by the worker.
  defineEvent({
    type: 'inventory.delivery_telling',
    context: 'inventory',
    description: 'A delivery was put in stock and something of it is not good or missing: the worker tells the supplier when the Undo is over.',
    payload: z.strictObject({
      receiptId: z.uuid(),
      number: z.string(),
      /** The bad delivery it made (a draft until it is told); null: something is only missing. */
      supplierClaimId: z.uuid().nullable(),
      how: z.enum(['MAIL', 'OUTSIDE']),
      contactId: z.uuid().nullable(),
      /** Who pressed: the message leaves in their name, with the rights they have then. */
      askedById: z.uuid(),
      /** Photos the page still sends up: the message waits a little for them. */
      photos: z.number().int().min(0).max(20),
      /** The text the person read before the press, in the supplier's language (no price, no customer). */
      language: z.enum(['it', 'en']),
      message: z.string().max(20_000),
      /** What is only missing: these discrepancies are reported with it. */
      shortIds: z.array(z.uuid()).max(200),
    }),
  }),
  defineEvent({
    type: 'inventory.delivery_not_told',
    context: 'inventory',
    description: 'The supplier could not be told about a delivery (no address any more, the person may no longer write to them): the person reads why on its conversation.',
    payload: z.strictObject({ receiptId: z.uuid(), number: z.string(), supplierClaimId: z.uuid().nullable(), codes: z.array(z.string().min(1).max(60)).max(40) }),
  }),
  // B-W2b-15: kit staging (modules/inventory/kits; SCM-213): once per change of a work order's kit — staged at a place or
  // taken off it, checked complete, opened again. It reaches Picking & kits (inventory.stock.view); never a person.
  defineEvent({
    type: 'inventory.kit_changed',
    context: 'inventory',
    description: "A work order's kit was staged at a place (or taken off it), checked complete, or opened again.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      change: z.enum(KIT_CHANGES),
      stagingLocationId: z.uuid().nullable(),
      checked: z.boolean(),
    }),
    live: { permission: 'inventory.stock.view', fields: ['workOrderId', 'number', 'change', 'stagingLocationId', 'checked'] },
  }),
  // B-W2b-14: the supplier's DDT number or date corrected on a posted receipt (the receipt's audit row keeps every one).
  defineEvent({
    type: 'inventory.receipt_ddt_corrected',
    context: 'inventory',
    description: "The supplier's DDT number or date of a posted goods receipt was corrected, with why.",
    payload: z.strictObject({
      receiptId: z.uuid(),
      number: z.string(),
      /** What the receipt names now (the transport document's own number, not a person). */
      supplierDdtNumber: z.string().nullable(),
      supplierDdtDate: z.iso.date().nullable(),
    }),
    live: { permission: 'inventory.stock.view', fields: ['receiptId', 'number'] },
  }),
  // B-W2b-94: hides as stock (modules/inventory/hides).
  defineEvent({
    type: 'inventory.grade_rule_changed',
    context: 'inventory',
    description: "An article's grade rule was made, changed, retired or made active again: the usable share of its hides of that grade changed.",
    payload: z.strictObject({
      ruleId: z.uuid(),
      itemId: z.uuid(),
      gradeId: z.uuid(),
      gradeCode: z.string(),
      change: z.enum(GRADE_RULE_CHANGES),
    }),
    live: { permission: 'product.materials.view', fields: ['ruleId', 'itemId', 'gradeId', 'change'] },
  }),
  defineEvent({
    type: 'inventory.hide_graded',
    context: 'inventory',
    description: "The office corrected a hide's grade, shade group, thickness or defects (a grade or shade group as a record, its text with it).",
    payload: z.strictObject({
      hideId: z.uuid(),
      lotId: z.uuid(),
      itemId: z.uuid(),
      changed: z.array(z.enum(GRADING_CHANGES)).min(1),
      gradeId: z.uuid().nullable(),
      gradeCode: z.string().nullable(),
      shadeGroupId: z.uuid().nullable(),
      shadeLabel: z.string().nullable(),
    }),
    live: { permission: 'inventory.stock.view', fields: ['hideId', 'lotId', 'itemId', 'changed'] },
  }),
  defineEvent({
    type: 'inventory.hide_measured',
    context: 'inventory',
    description: "A whole hide was measured again against the tannery's area; its stock was corrected by an adjustment move when the office asked for it.",
    payload: z.strictObject({
      hideId: z.uuid(),
      lotId: z.uuid(),
      itemId: z.uuid(),
      measureId: z.uuid(),
      outcome: z.enum(AREA_OUTCOMES),
      /** The adjustment move that corrected the hide's stock; null: the stock was left as it was. */
      moveId: z.uuid().nullable(),
    }),
    live: { permission: 'inventory.stock.view', fields: ['hideId', 'lotId', 'itemId', 'outcome'] },
  }),
  defineEvent({
    type: 'inventory.remnant_tagged',
    context: 'inventory',
    description: 'A usable offcut of a hide became stock with a tag of its own (RM-…): back from a work order at the pick, set aside at the cutting table, or a W1 remnant tagged by the office.',
    payload: z.strictObject({
      remnantId: z.uuid(),
      code: z.string(),
      hideId: z.uuid(),
      lotId: z.uuid(),
      itemId: z.uuid(),
      /** The REMNANT move that put it into stock (a W1 RETURN for a backfilled tag). */
      moveId: z.uuid(),
      workOrderId: z.uuid().nullable(),
      locationId: z.uuid(),
      baseArea: decimal(),
      source: z.enum(REMNANT_SOURCES),
    }),
    live: { permission: 'inventory.stock.view', floor: 'inventory.issue', fields: ['remnantId', 'code', 'hideId', 'lotId', 'itemId'] },
  }),
  defineEvent({
    type: 'inventory.remnant_changed',
    context: 'inventory',
    description: "A remnant's state moved with its hide: issued, back in stock, used by a cut, scrapped, or void once its move was reversed.",
    payload: z.strictObject({
      remnantId: z.uuid(),
      code: z.string(),
      hideId: z.uuid(),
      from: z.enum(REMNANT_STATES),
      to: z.enum(REMNANT_STATES),
      cause: z.enum(REMNANT_CAUSES),
      /** The work order the hide was issued to or came back from, when there is one. */
      workOrderId: z.uuid().nullable(),
    }),
    live: { permission: 'inventory.stock.view', floor: 'inventory.issue', fields: ['remnantId', 'code', 'hideId', 'from', 'to'] },
  }),
] as const
