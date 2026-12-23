import { z } from 'zod'
import { defineEvent, /* B-PR-09 */ livePartyId, /* gh-b-27 */ livePartyIds } from '../events/define'
import { HIDE_STATES } from '../inventory/issue/rules'
import { GARMENT_TRACKINGS } from './serials/rules'
import { SCAN_SUBJECTS } from './settings/monitoring'
import { WORK_ORDER_STATUSES } from './work-orders/machine'
// W2a B-W2a-13: split, rework, replacements, scrap by lot.
import { SPLIT_REASONS } from './bundles/split'
import { REWORK_STATUSES } from './rework/rules'
import { REPLACEMENT_KINDS, REPLACEMENT_STATUSES } from './scrap/rules'
// B-W2b-29: off-standard and indirect time.
import { BLOCK_ENDINGS, BLOCK_SOURCES, OFF_STANDARD_KINDS } from './offstandard/rules'
// B-W2b-46: checks before a scan counts.
import { GUARD_KINDS, OVERRIDE_REASON_CODES } from './guards/rules'
// B-W2b-53: floor rules per site and scrap above the limit.
import { DECIDED_ON, SCRAP_DECISIONS } from './scrap/approval'
import { FLOOR_RULE_FIELDS, FLOOR_RULE_MODES } from './settings/floor-rules'
// B-W2b-40: operation timing on the tablet.
import { TIMING_KINDS } from './terminal/rules'
// B-W2b-47: more on the tablet.
import { CHECKLIST_OUTCOMES } from './checklists/rules'
import { EXTRA_REASON_CODES } from './extraops/rules'
import { ON_BEHALF_REASON_CODES } from './onbehalf/rules'
// B-W2b-103: leather cutting rules.
import { CUT_OVERRIDE_REASON_CODES, CUT_WARNING_KINDS } from './cutting/checks'
// B-PR-16: the plain production hold on a work order.
import { WORK_ORDER_HOLD_KINDS } from './holds/kinds'
// B-SA-053: an order change's note for the floor.
import { FLOOR_CHANGE_KINDS } from '../sales/orders/change-notes'
// owr-s5-2: the team leader's basket signals (Do this first, Will be late).
import { BASKET_FLAG_KINDS } from './baskets/signals'
// owr-s5-c15-fold: a hold passed for one basket, a first piece run on.
import { HOLD_PASS_KINDS } from './baskets/pass'

/**
 * The production module's events (plan A1 §3.4, §3.5 "workorder.released"; MES-001, MES-005, MES-007, MES-278; design
 * 02 "Work orders" Live: a work order's status change refreshes the late list and the tiles). apps/factory-api's
 * modules/production emits them in the commands that make the change. Ids, numbers, counts and states only: no money,
 * no customer name, no legal-basis text, no reason, no person's name in a payload. B-PR-09 (the brand wall): the work order,
 * cut, bundle, rework and scrap events carry `partyId`, the work order's one customer's id (null: none), so the office's live
 * screens send them only to people who reach that customer (events/define.ts livePartyId, events/live.ts).
 *
 *   production.monitoring_changed   a site's floor rules changed: who floor records name (WIDENED: the station → the
 *                                   worker; NARROWED: the worker → the station) or the legal basis on record
 *                                   (BASIS_RECORDED, BASIS_REPLACED) (B-W1-37; office screens)
 *   workorder.created               a DRAFT work order was made from sales order lines (B-W1-38)
 *   workorder.changed               a DRAFT's cells or revision, or a work order's due date, priority or note changed
 *   workorder.priority_changed      B-W2b-51: a work order's priority or rush flag changed (MES-009; the dispatch lists
 *                                   and the tablets of its site reorder: rush first)
 *   workorder.released              released with its frozen specification and batch number (the floor can start)
 *   workorder.status_changed        started, completed, closed or cancelled
 *   workorder.finished_to_stock     released garments of a work order went into finished-goods stock, all or part
 *                                   (B-W2a-12; GAP-003, MES-011: one PRODUCTION_RECEIPT move per cell)
 *   workorder.finished_reversed     a report to finished goods was taken back: its garments left stock again
 *   production.cut_logged           a cut log entry of a hide for a work order: its pieces per cell, the area it used
 *                                   (B-W1-40; the cutting tables of the site and the work order record refresh)
 *   production.hide_closed          a hide was closed for a work order (Hide done): its remnant back to stock, or used up
 *   production.cut_reversed         a cut log entry was undone by its cutter or corrected by the office (a mirror entry)
 *   production.bundle_created       a bundle was made from a cell's cut garments, its ticket's code given (B-W1-41; the
 *                                   bundles screens of the site and the work order record refresh)
 *   production.bundle_reprinted     a bundle's ticket was reprinted with a new code; the old code is refused at a scan
 *   production.bundle_voided        a bundle made by mistake was voided before any scan: its garments are cut, not in
 *                                   bundles, again
 *   production.scan_recorded        a bundle was reported at an operation, a report undone, or a correction recorded
 *                                   (B-W1-42; WIP, the size grid's progress and the bundle screens refresh)
 *   production.scan_correction_requested  the floor asked a correction of one of its own older reports (Approvals)
 *   production.scan_correction_decided    a correction request was approved (a CORRECTION row) or refused
 *   production.scan_refused         a floor scan was refused (online or from the offline queue): the refused scans list
 *                                   (SCR-023) and the device's queue refresh; no counts, no person
 *   production.garment_labels_printed    garment labels of a cell's finished garments printed at the final operation:
 *                                        with the batch number, or one serial each (B-W1-44; the label screens refresh)
 *   production.garment_labels_reprinted  labels printed again (the same batch or serials); the reason stays in the log
 *   production.garment_serial_voided     a MADE serial voided (a spoilt label, a garment scrapped): its cell has one
 *                                        more garment to label
 *   production.report_subscription_changed  B-W2a-38: someone subscribed to the daily production report by e-mail, or a
 *                                           subscription changed or was turned off (the report page's state refreshes)
 *   production.daily_report_sent            B-W2a-38: the scheduler e-mailed one person's daily production report
 *   production.scan_guard_flagged           B-W2b-46: a report counted although a check found something (the site's
 *                                           rule is WARN): the team leader is told (MES-097, MES-098); no person
 *   production.scan_guard_overridden        B-W2b-46: a team leader overrode the checks that held a report, with their
 *                                           PIN and a reason tile (MES-070, MES-097, MES-098); no person, no words
 *   production.bundle_coupons_changed       B-W2b-41: a bundle's coupons printed, one reprinted or voided (MES-067)
 *   production.bundle_stuck                 B-W2b-41: a bundle with no scan past its site's limit, once per wait (MES-168)
 *   production.scan_findings_found          B-W2b-41: the scan-pattern checks found patterns about bundles (MES-075)
 *   production.scan_finding_reviewed        B-W2b-41: one finding reviewed or dismissed
 *   production.bundle_rules_changed         B-W2b-41: a site's bundle code mode or stuck limit changed
 *   production.floor_rules_changed          B-W2b-53: a site's floor checks changed (the quantity guard, the sequence,
 *                                           the scrap approval limit, B-W2b-81: the qualification rule); Floor rules &
 *                                           codes and the site's tablets re-read
 *   production.scrap_over_limit_decided     B-W2b-53: a scan's scrap above the site's limit was approved (it posts) or
 *                                           refused, by a team leader on the tablet or in the office (MES-128)
 *   production.scan_entered_on_behalf       B-W2b-47: a team leader recorded a report for someone who could not scan, with
 *                                           a reason (who stays in the audit log; the report's own scan_recorded follows)
 *   production.checklist_step_ticked        B-W2b-47: a step inside an operation was ticked on a bundle
 *   production.extra_operation_added        B-W2b-47: an unplanned operation was added to a work order, with a reason
 *   production.operation_timed              B-W2b-40: a bundle at an operation was started, paused (a reason code),
 *                                           resumed, handed back or reported in part (pieces so far), on the floor or
 *                                           by the system at clock-out (MES-087 … MES-094, MES-117); no person, no
 *                                           station (a station can stand for one person), no minutes
 *   production.cut_overridden               B-W2b-103: a lead let a hide be cut anyway at the cutting table (another shade
 *                                           lot, not the hide reserved, thickness outside the spec, a grade below a
 *                                           piece), with their PIN and a reason tile (MES-053, MES-055, MES-063,
 *                                           MES-064); no person, no words
 *   production.basket_flag_changed          owr-s5-2: a team leader set Do this first on baskets of a work order, or cleared
 *                                           it (the phones' basket home re-reads at once); ids only, no person, no device
 *   production.design_on_floor_changed      the baskets of a work order show another design than the one they were printed with (a new
 *                                           drawing, or another picture of the order): the site's phones read again; ids only
 *   production.basket_late_told             owr-s5-2: a team leader told Will be late for baskets of a work order (one
 *                                           warning per work order); ids only, no reason, no days, no person, no device
 *   production.basket_late_changed          a late warning was answered by the office, or taken back by who told it: the leader's
 *                                           phone reads the answer at once; ids only, never the answer or a person
 *   production.basket_hold_passed           owr-s5-c15-fold (BLOCKS.md C12, C13, C19): a hold of a work order was passed for one
 *                                           basket, or its first piece's run let go on, with a reason (the office is told: its
 *                                           record re-reads); ids and kinds only, no reason, no person, no device
 *   production.basket_sent_back             owr-s5-ov-c4 (BLOCKS.md C41): the quality inspector sent baskets of a work order back to an
 *                                           earlier step, Work again (the team leader is told: the site's phones and the office's
 *                                           live lists receive it); ids only, no reason, no person, no device
 */
export const MONITORING_CHANGES = ['WIDENED', 'NARROWED', 'BASIS_RECORDED', 'BASIS_REPLACED'] as const

/**
 * owr-s5-10 (lead 14's decision C, the B5 Lend pattern: "no reason: the server writes 'No reason given'") — the PAUSE code the server
 * writes when a Pause comes with no reason: the basket page's one-tap Pause (design order-workflow prototype core.js:574, fplus.js:134).
 * Like CLOCK_OUT (production/terminal/rules), it is the system's own code, never a row of the reasons table (the timing guard of
 * …_floor_work_w2b_guards asks only a code with no space); a reader shows "No reason given" for it. production.operation_timed carries
 * it as its pauseReasonCode. The floor's copy (apps/factory-web floor/tasks/scans/timing.ts) is pinned to this one by a test.
 */
export const NO_REASON_PAUSE = 'NO_REASON_GIVEN'

const subject = z.enum(SCAN_SUBJECTS)

const live = { permission: 'workorders.view', fields: ['workOrderId', 'number'] } as const

// B-W2a-12: 'steps', a repair DRAFT's routing steps (MES-019).
// B-W2b-51: 'split', a DRAFT gave cells to a new work order split from it (MES-010).
export const WORK_ORDER_CHANGES = ['cells', 'revision', 'details', 'steps', 'split'] as const

const decimal = () => z.string().regex(/^\d{1,14}\.\d{4}$/)
const postedBy = () => z.enum(['OFFICE', 'FLOOR', 'SYSTEM'])
/** The cutting tables of the event's site and the office's cutting screens (production.cut). */
const cutLive = { permission: 'production.cut', floor: 'production.cut', fields: ['workOrderId', 'number', 'hideId'] } as const
/** The bundles screens of the event's site and the office's (production.bundles). */
const bundleLive = { permission: 'production.bundles', floor: 'production.bundles', fields: ['workOrderId', 'number', 'bundleId'] } as const
/** WIP and the work order record (workorders.view) and the floor devices of the event's site. */
const scanLive = { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'number', 'bundleId'] } as const
/** Approvals and the refused scans (production.scan.correct) and the floor devices of the event's site. */
const correctionLive = { permission: 'production.scan.correct', floor: 'production.scan', fields: ['workOrderId', 'number', 'requestId'] } as const
/** The garment label screens of the event's site and the office's (production.serials). */
const labelLive = { permission: 'production.serials', floor: 'production.serials', fields: ['workOrderId', 'number', 'workOrderSizeId'] } as const
// W2a B-W2a-13.
/** The rework of the event's site (production.rework, the floor too). */
const reworkLive = { permission: 'production.rework', floor: 'production.rework', fields: ['workOrderId', 'number', 'reworkId'] } as const
/** Scrap & rework in the office (production.scrap.view). */
const scrapLive = { permission: 'production.scrap.view', fields: ['workOrderId', 'number'] } as const
/** B-W2b-29: the labour inbox (production.offstandard.view) and the tablets of the event's site (floor.work). No person in a field. */
const offStandardLive = { permission: 'production.offstandard.view', floor: 'floor.work', fields: ['blockId', 'siteId', 'lineId', 'status'] } as const
// B-W2b-46.
/** The checks the floor met: the office's leads and supervisors (production.scan.correct) and the team leaders' tablets (production.scan.override). */
const guardLive = { permission: 'production.scan.correct', floor: 'production.scan.override', fields: ['workOrderId', 'number', 'bundleId', 'scanId'] } as const

export const events = [
  defineEvent({
    type: 'production.monitoring_changed',
    context: 'production',
    description: "A site's floor rules changed: who scans and cut logs name (the worker or the station), or the legal basis on record.",
    payload: z.strictObject({ siteId: z.uuid(), scanSubject: subject, previous: subject, change: z.enum(MONITORING_CHANGES), basisOnRecord: z.boolean() }),
    live: { permission: 'production.settings.view', fields: ['siteId', 'scanSubject', 'change'] },
  }),
  defineEvent({
    type: 'workorder.created',
    context: 'production',
    description: 'A DRAFT work order was made from sales order lines of one style (or a sample work order of a round, for no order line).',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      siteId: z.uuid(),
      styleId: z.uuid(),
      /** B-W2b-284: empty for a SAMPLE work order of an internal or uncharged round (its cells name no order line). */
      salesOrderIds: z.array(z.uuid()),
      cells: z.number().int().min(0),
      pieces: z.number().int().min(0),
      /** B-W2a-12: a REPAIR work order's repair order (MES-019); absent for a size run. */
      repairOrderId: z.uuid().optional(),
      /** B-W2b-51: the work order it was split from (MES-010); absent for one made from order lines. */
      splitFromId: z.uuid().optional(),
    }),
    live: { ...live, fields: ['workOrderId', 'number', 'styleId'] },
  }),
  defineEvent({
    type: 'workorder.changed',
    context: 'production',
    description: "A work order's cells or revision (while a DRAFT), or its due date, priority or note changed.",
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), changes: z.array(z.enum(WORK_ORDER_CHANGES)).min(1), cells: z.number().int().min(0), pieces: z.number().int().min(0) }),
    live,
  }),
  // B-W2b-51 (MES-009): the dispatch board, the tablet's My work and the planning board put a rush work order first.
  defineEvent({
    type: 'workorder.priority_changed',
    context: 'production',
    description: "A work order's priority or rush flag changed: the dispatch lists and the tablets of its site order their work again.",
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), siteId: z.uuid(), priority: z.number().int(), rush: z.boolean(), previousPriority: z.number().int(), previousRush: z.boolean() }),
    live: { ...live, floor: 'floor.work', fields: ['workOrderId', 'number', 'rush'] },
  }),
  defineEvent({
    type: 'workorder.released',
    context: 'production',
    description: 'A work order was released to the floor with its frozen specification and batch number.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      batchNumber: z.string(),
      siteId: z.uuid(),
      styleId: z.uuid(),
      styleRevisionId: z.uuid(),
      /** owr-ov-b2 (BLOCKS B10): null — released without a garment label template (its revision names none), with a reason. */
      labelTemplateId: z.uuid().nullable(),
      /** B-W2b-284: empty for a SAMPLE work order of an internal or uncharged round (its cells name no order line). */
      salesOrderIds: z.array(z.uuid()),
      cells: z.number().int().min(1),
      pieces: z.number().int().min(1),
      operations: z.number().int().min(1),
      materials: z.number().int().min(0),
      /** Released with material short, on the planner's override (its reason is in the audit row). */
      materialOverride: z.boolean(),
    }),
    live: { ...live, floor: 'floor.work', fields: ['workOrderId', 'number', 'batchNumber'] },
  }),
  defineEvent({
    type: 'workorder.status_changed',
    context: 'production',
    description: 'A work order was started, completed, closed or cancelled.',
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), from: z.enum(WORK_ORDER_STATUSES), to: z.enum(WORK_ORDER_STATUSES) }),
    live: { ...live, floor: 'floor.work', fields: ['workOrderId', 'number', 'to'] },
  }),
  // B-W2a-12 (modules/production/completion): report finished to stock and taking a report back.
  defineEvent({
    type: 'workorder.finished_to_stock',
    context: 'production',
    description: "Released garments of a work order went into finished-goods stock (all or part, per size): one production receipt per cell.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      siteId: z.uuid(),
      /** The report: its first move's id. */
      reportId: z.uuid(),
      locationId: z.uuid(),
      moveIds: z.array(z.uuid()).min(1),
      cells: z.array(z.strictObject({ workOrderSizeId: z.uuid(), itemId: z.uuid(), quantity: z.number().int().min(1) })).min(1),
      pieces: z.number().int().min(1),
      /** Every garment of every cell is in finished goods now. */
      allInStock: z.boolean(),
    }),
    live: { ...live, fields: ['workOrderId', 'number', 'reportId'] },
  }),
  defineEvent({
    type: 'workorder.finished_reversed',
    context: 'production',
    description: 'A report to finished goods was taken back (the reason is in the audit row): its garments left stock again.',
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), siteId: z.uuid(), reportId: z.uuid(), moveIds: z.array(z.uuid()).min(1), pieces: z.number().int().min(1) }),
    live: { ...live, fields: ['workOrderId', 'number', 'reportId'] },
  }),
  defineEvent({
    type: 'production.cut_logged',
    context: 'production',
    description: 'A cut of a hide for a work order was logged: the garment sets and parts per cell, and the area it used.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      cutLogId: z.uuid(),
      hideId: z.uuid(),
      lotId: z.uuid(),
      /** In the hide's material's base unit. */
      baseAreaUsed: decimal(),
      baseRemnantArea: decimal(),
      cells: z.array(z.strictObject({ workOrderSizeId: z.uuid(), pieces: z.number().int().min(1) })),
      /** The hide was issued to the work order by this cut (the scan of a hide still in stock): the issue's first move. */
      issueId: z.uuid().nullable(),
      /** The entry closed the hide for the work order (Hide done). */
      closesHide: z.boolean(),
      hideState: z.enum(HIDE_STATES),
      postedBy: postedBy(),
    }),
    live: cutLive,
  }),
  defineEvent({
    type: 'production.hide_closed',
    context: 'production',
    description: 'A hide was closed for a work order (Hide done): its remnant went back to stock, or the hide is used up.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      hideId: z.uuid(),
      lotId: z.uuid(),
      /** The last entry, with the rest of the hide; null: nothing more was used. */
      cutLogId: z.uuid().nullable(),
      /** The remnant's RETURN move; null: no remnant. */
      remnantMoveId: z.uuid().nullable(),
      baseRemnantArea: decimal(),
      hideState: z.enum(HIDE_STATES),
      postedBy: postedBy(),
    }),
    live: cutLive,
  }),
  defineEvent({
    type: 'production.cut_reversed',
    context: 'production',
    description: "A cut log entry was undone by its cutter, or corrected by the office: a mirror entry takes its pieces and area back.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      /** The mirror entry. */
      cutLogId: z.uuid(),
      reversedId: z.uuid(),
      undo: z.boolean(),
      hideId: z.uuid(),
      baseAreaUsed: decimal(),
      /** The remnant the entry had returned came back to the work order too (an undo of Hide done). */
      remnantReturnReversed: z.boolean(),
      hideState: z.enum(HIDE_STATES),
      postedBy: postedBy(),
    }),
    live: cutLive,
  }),
  defineEvent({
    type: 'production.bundle_created',
    context: 'production',
    description: "A bundle was made from a cell's cut garments (whole garments, or one part), with its ticket's code.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      bundleId: z.uuid(),
      code: z.string(),
      workOrderSizeId: z.uuid(),
      /** A part bundle's part; null: whole garments. */
      part: z.string().nullable(),
      quantity: z.number().int().min(1),
      postedBy: postedBy(),
    }),
    live: bundleLive,
  }),
  defineEvent({
    type: 'production.bundle_reprinted',
    context: 'production',
    description: "A bundle's ticket was reprinted with a new code; a scan of the old code is refused with the new one in the words.",
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), bundleId: z.uuid(), code: z.string(), replacedCode: z.string(), postedBy: postedBy() }),
    live: bundleLive,
  }),
  defineEvent({
    type: 'production.bundle_voided',
    context: 'production',
    description: 'A bundle made by mistake was voided before any scan named it: its garments are cut, not in bundles, again.',
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), bundleId: z.uuid(), code: z.string(), workOrderSizeId: z.uuid(), quantity: z.number().int().min(1), postedBy: postedBy() }),
    live: bundleLive,
  }),
  defineEvent({
    type: 'production.scan_recorded',
    context: 'production',
    description: 'A bundle was reported done at an operation (good, scrap and rework counts), a report was undone, or an approved correction voided an older scan.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      bundleId: z.uuid(),
      scanId: z.uuid(),
      kind: z.enum(['REPORT', 'UNDO', 'CORRECTION']),
      operationId: z.uuid(),
      operationSeq: z.number().int(),
      /** UNDO, CORRECTION: the scan it voids. */
      correctsId: z.uuid().nullable(),
      goodQuantity: z.number().int().min(0),
      scrapQuantity: z.number().int().min(0),
      reworkQuantity: z.number().int().min(0),
      postedBy: postedBy(),
      // B-SA-003 (Sales page plan P17'; review BW-7): the work order's customer (the B-PR-09 livePartyId(): null for a work order
      // of no customer), for the office's live wall only: never in the live fields, so it never reaches the browser.
      partyId: livePartyId(),
    }),
    live: scanLive,
  }),
  defineEvent({
    type: 'production.scan_correction_requested',
    context: 'production',
    description: 'The floor asked a correction of one of its own older reports; a lead or the office decides it.',
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), requestId: z.uuid(), scanId: z.uuid(), bundleId: z.uuid(), operationId: z.uuid() }),
    live: correctionLive,
  }),
  defineEvent({
    type: 'production.scan_correction_decided',
    context: 'production',
    description: 'A correction request was approved (a CORRECTION scan voids the old one, which stays) or refused.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      requestId: z.uuid(),
      scanId: z.uuid(),
      decision: z.enum(['APPROVED', 'REFUSED']),
      correctionScanId: z.uuid().nullable(),
    }),
    live: correctionLive,
  }),
  defineEvent({
    type: 'production.scan_refused',
    context: 'production',
    description: "A floor scan was refused (online or from a device's offline queue) and kept with its reason and fix for the refused scans list.",
    payload: z.strictObject({
      refusalId: z.uuid(),
      deviceId: z.uuid(),
      code: z.string(),
      /** False: the queue sends it again by itself. */
      final: z.boolean(),
      workOrderId: z.uuid().nullable(),
      bundleId: z.uuid().nullable(),
    }),
    live: { permission: 'production.scan.correct', floor: 'production.scan', fields: ['refusalId', 'deviceId', 'code'] },
  }),
  defineEvent({
    type: 'production.garment_labels_printed',
    context: 'production',
    description: "Garment labels of a cell's finished garments were printed at the final operation: with the work order's batch number, or a serial given (MADE) to each garment with its own label.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      workOrderSizeId: z.uuid(),
      tracking: z.enum(GARMENT_TRACKINGS),
      quantity: z.number().int().min(1),
      batchNumber: z.string(),
      /** SERIAL: the serials given; BATCH: none. */
      serialIds: z.array(z.uuid()),
      postedBy: postedBy(),
    }),
    live: labelLive,
  }),
  defineEvent({
    type: 'production.garment_labels_reprinted',
    context: 'production',
    description: 'Garment labels were printed again with the same batch number or serials (the reason is in the label log, not here).',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      workOrderSizeId: z.uuid(),
      tracking: z.enum(GARMENT_TRACKINGS),
      quantity: z.number().int().min(1),
      serialIds: z.array(z.uuid()),
      postedBy: postedBy(),
    }),
    live: labelLive,
  }),
  defineEvent({
    type: 'production.garment_serial_voided',
    context: 'production',
    description: 'A garment serial was voided before release (a spoilt label, a garment scrapped): its cell has one more garment to label.',
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), workOrderSizeId: z.uuid(), serialId: z.uuid(), serial: z.string(), postedBy: postedBy() }),
    live: labelLive,
  }),
  // ---- W2a B-W2a-13: split a bundle (MES-071), the rework loop (MES-126), replacements (MES-130), scrap by lot (MES-129).
  defineEvent({
    type: 'production.bundle_split',
    context: 'production',
    description: 'Garments of a bundle were split off into a child bundle with its own ticket (rework, a recut, a hold); the parent keeps its genealogy.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      /** The child bundle. */
      bundleId: z.uuid(),
      parentBundleId: z.uuid(),
      code: z.string(),
      workOrderSizeId: z.uuid(),
      part: z.string().nullable(),
      quantity: z.number().int().min(1),
      reason: z.enum(SPLIT_REASONS),
      postedBy: postedBy(),
    }),
    live: bundleLive,
  }),
  defineEvent({
    type: 'production.rework_opened',
    context: 'production',
    description: "Garments of a cell were sent back to an operation to be made again (from a scan's rework count, or by hand).",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      reworkId: z.uuid(),
      workOrderSizeId: z.uuid(),
      bundleId: z.uuid().nullable(),
      sourceScanId: z.uuid().nullable(),
      foundAtOperationId: z.uuid().nullable(),
      reworkAtOperationId: z.uuid(),
      quantity: z.number().int().min(1),
      /** A child bundle was split off for it in the same command. */
      split: z.boolean(),
      postedBy: postedBy(),
    }),
    live: reworkLive,
  }),
  defineEvent({
    type: 'production.rework_moved',
    context: 'production',
    description: 'A rework was started, finished (good and scrapped garments) or cancelled.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      reworkId: z.uuid(),
      bundleId: z.uuid().nullable(),
      status: z.enum(REWORK_STATUSES),
      goodQuantity: z.number().int().min(0),
      scrapQuantity: z.number().int().min(0),
      postedBy: postedBy(),
    }),
    live: reworkLive,
  }),
  defineEvent({
    type: 'production.replacement_requested',
    context: 'production',
    description: 'Scrapped garments of a cell are to be replaced: a recut for the cutting room, or a lower order quantity to approve.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      replacementId: z.uuid(),
      workOrderSizeId: z.uuid(),
      kind: z.enum(REPLACEMENT_KINDS),
      quantity: z.number().int().min(1),
      sourceScanId: z.uuid().nullable(),
      reworkOrderId: z.uuid().nullable(),
    }),
    live: scrapLive,
  }),
  defineEvent({
    type: 'production.replacement_changed',
    context: 'production',
    description: 'A replacement request was approved, refused, done (a recut by its cut log entry) or cancelled.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      replacementId: z.uuid(),
      kind: z.enum(REPLACEMENT_KINDS),
      status: z.enum(REPLACEMENT_STATUSES),
      cutLogId: z.uuid().nullable(),
    }),
    live: scrapLive,
  }),
  defineEvent({
    type: 'production.scrap_posted',
    context: 'production',
    description: 'Material scrapped for a work order left stock by lot (SCRAP moves; the area of a hide for leather), valued by the stock ledger.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      /** The first move's id. */
      scrapId: z.uuid(),
      moveIds: z.array(z.uuid()),
      itemIds: z.array(z.uuid()),
      lotIds: z.array(z.uuid()),
      hideIds: z.array(z.uuid()),
      sourceScanId: z.uuid().nullable(),
      reworkOrderId: z.uuid().nullable(),
    }),
    live: scrapLive,
  }),
  // B-W2a-38: production reports (the daily report's subscriptions and its morning mail). Ids, the report's key, the day
  // and counts only: no figure, no name, no e-mail address (the recipient is an office user's id, never a floor worker).
  defineEvent({
    type: 'production.report_subscription_changed',
    context: 'production',
    description: 'Someone was subscribed to a production report e-mailed each morning, or a subscription was changed or turned off.',
    payload: z.strictObject({
      reportKey: z.string(),
      siteId: z.uuid().nullable(),
      subscriptionIds: z.array(z.uuid()).min(1),
      change: z.enum(['SUBSCRIBED', 'CHANGED', 'TURNED_OFF']),
    }),
    live: { permission: 'production.reports.view', fields: ['reportKey'] },
  }),
  defineEvent({
    type: 'production.daily_report_sent',
    context: 'production',
    description: "One person's daily production report was e-mailed by the scheduler (they, or a colleague for them, subscribed).",
    payload: z.strictObject({
      subscriptionId: z.uuid(),
      userId: z.uuid(),
      reportKey: z.string(),
      day: z.iso.date(),
      emailOutboundId: z.uuid(),
      lanes: z.number().int().min(0),
    }),
  }),
  // B-W2b-41: bundles tracked (coupons per operation, stuck bundles, scan-pattern findings, the site's bundle codes). Ids,
  // codes, counts and states only: never a person, never a station (a station can stand for one person), never a reason.
  defineEvent({
    type: 'production.bundle_coupons_changed',
    context: 'production',
    description: "A bundle's coupons changed (MES-067): coupons printed for its scanned operations, one reprinted with a new code (the old one is refused when scanned), or one voided.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      bundleId: z.uuid(),
      change: z.enum(['ISSUED', 'REPRINTED', 'VOIDED']),
      couponIds: z.array(z.uuid()).min(1),
      postedBy: postedBy(),
    }),
    live: bundleLive,
  }),
  defineEvent({
    type: 'production.bundle_stuck',
    context: 'production',
    description: "A bundle has had no scan for longer than its site allows (MES-168): the floor-now board and the bundles list show it. Told once per wait: a new scan starts a new one.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      bundleId: z.uuid(),
      code: z.string(),
      siteId: z.uuid(),
      place: z.enum(['CUTTING', 'LINE']),
      lastScanId: z.uuid().nullable(),
      workingHours: z.number().min(0),
      limitHours: z.number().int().min(1),
    }),
    live: { permission: 'production.bundles.view', fields: ['workOrderId', 'number', 'bundleId'] },
  }),
  defineEvent({
    type: 'production.scan_findings_found',
    context: 'production',
    description: 'The scan-pattern checks found patterns about bundles at a site (MES-075): counts per kind, to talk about, never a score.',
    payload: z.strictObject({
      siteId: z.uuid(),
      findingIds: z.array(z.uuid()).min(1),
      bunched: z.number().int().min(0),
      movedNotScanned: z.number().int().min(0),
      gapBelowStandard: z.number().int().min(0),
    }),
    live: { permission: 'production.bundles.view', fields: ['siteId'] },
  }),
  defineEvent({
    type: 'production.scan_finding_reviewed',
    context: 'production',
    description: 'A scan-pattern finding about a bundle was reviewed or dismissed by the office.',
    payload: z.strictObject({ findingId: z.uuid(), siteId: z.uuid(), bundleId: z.uuid(), status: z.enum(['REVIEWED', 'DISMISSED']) }),
    live: { permission: 'production.bundles.view', fields: ['findingId', 'bundleId'] },
  }),
  defineEvent({
    type: 'production.bundle_rules_changed',
    context: 'production',
    description: "A site's bundle rules changed: one bundle code or a coupon per operation (MES-067), and the hours after which a bundle with no scan is stuck (MES-168).",
    payload: z.strictObject({ siteId: z.uuid(), bundleCodeMode: z.enum(['ONE_CODE', 'COUPON_PER_OPERATION']), stuckBundleHours: z.number().int().min(1) }),
    live: { permission: 'production.settings.view', fields: ['siteId', 'bundleCodeMode'] },
  }),
  // B-W2b-29: off-standard and indirect time (MES-155 … MES-158; modules/production/offstandard). A block's ids, its line,
  // station, code and state, its day and its minutes: never the worker, a name or a note (Statuto dei Lavoratori art. 4;
  // the labour inbox and the tablets read the block again). A code's change carries its code only, never its words.
  //   production.off_standard_code_changed   a company's off-standard or indirect code was added, edited, set inactive
  //                                          or active again (the settings grid and the floor's tiles read the codes again)
  //   production.off_standard_started        a block started on the floor: no bundle runs (MES-156, MES-158)
  //   production.off_standard_ended          a block ended (the worker, a bundle scanned, another tile, the team leader,
  //                                          the help call, the clock-out): waiting for approval or approved at once
  //   production.off_standard_recorded       a block typed afterwards by the team leader or the office (ended already)
  //   production.off_standard_decided        a waiting block was approved or rejected (MES-157), alone or with others
  //   production.off_standard_changed        an ended block was corrected or a decided one reopened (MES-204: the labour
  //                                          edit keeps before and after)
  defineEvent({
    type: 'production.off_standard_code_changed',
    context: 'production',
    description: "A company's off-standard or indirect code was added, edited, set inactive or active again.",
    payload: z.strictObject({ companyId: z.uuid(), codeId: z.uuid(), code: z.string().min(1).max(40), change: z.enum(['CREATED', 'EDITED', 'DEACTIVATED', 'REACTIVATED']) }),
    live: { permission: 'production.offstandard.view', fields: ['codeId', 'code', 'change'] },
  }),
  defineEvent({
    type: 'production.off_standard_started',
    context: 'production',
    description: 'A block of off-standard or indirect time started on the floor, while no bundle runs.',
    payload: z.strictObject({
      blockId: z.uuid(),
      siteId: z.uuid(),
      lineId: z.uuid().nullable(),
      stationId: z.uuid().nullable(),
      codeId: z.uuid(),
      code: z.string(),
      kind: z.enum(OFF_STANDARD_KINDS),
      source: z.enum(BLOCK_SOURCES),
      workDate: z.iso.date(),
      status: z.literal('OPEN'),
    }),
    live: offStandardLive,
  }),
  defineEvent({
    type: 'production.off_standard_ended',
    context: 'production',
    description: 'A block of off-standard or indirect time ended: waiting for the team leader, or approved at once for a code that needs no approval.',
    payload: z.strictObject({
      blockId: z.uuid(),
      siteId: z.uuid(),
      lineId: z.uuid().nullable(),
      stationId: z.uuid().nullable(),
      codeId: z.uuid(),
      code: z.string(),
      kind: z.enum(OFF_STANDARD_KINDS),
      endedBy: z.enum(BLOCK_ENDINGS),
      workDate: z.iso.date(),
      minutes: z.number().int().min(0),
      status: z.enum(['PENDING', 'APPROVED']),
    }),
    live: offStandardLive,
  }),
  defineEvent({
    type: 'production.off_standard_recorded',
    context: 'production',
    description: 'A block of off-standard or indirect time was typed afterwards by the team leader or the office.',
    payload: z.strictObject({
      blockId: z.uuid(),
      siteId: z.uuid(),
      lineId: z.uuid().nullable(),
      stationId: z.uuid().nullable(),
      codeId: z.uuid(),
      code: z.string(),
      kind: z.enum(OFF_STANDARD_KINDS),
      workDate: z.iso.date(),
      minutes: z.number().int().min(0),
      status: z.enum(['PENDING', 'APPROVED']),
    }),
    live: offStandardLive,
  }),
  defineEvent({
    type: 'production.off_standard_decided',
    context: 'production',
    description: 'A block of off-standard time waiting for the team leader was approved or rejected.',
    payload: z.strictObject({
      blockId: z.uuid(),
      siteId: z.uuid(),
      lineId: z.uuid().nullable(),
      codeId: z.uuid(),
      code: z.string(),
      status: z.enum(['APPROVED', 'REJECTED']),
      decidedOn: z.enum(['OFFICE', 'FLOOR']),
      /** One of several blocks approved at once ("Approve 8 normal blocks"). */
      bulk: z.boolean(),
    }),
    live: offStandardLive,
  }),
  defineEvent({
    type: 'production.off_standard_changed',
    context: 'production',
    description: 'An ended block of off-standard time was corrected, or a decided one reopened, with its labour edit.',
    payload: z.strictObject({
      blockId: z.uuid(),
      siteId: z.uuid(),
      lineId: z.uuid().nullable(),
      change: z.enum(['CORRECTED', 'REOPENED']),
      /** The block's columns that changed (codeId, startedAt, endedAt, lineId, stationId, status). */
      fields: z.array(z.string()).min(1),
      status: z.enum(['PENDING', 'APPROVED', 'REJECTED']),
    }),
    live: offStandardLive,
  }),
  // ---- B-W2b-46: checks before a scan counts (modules/production/guards). Ids, kinds and the reason tile's code only.
  defineEvent({
    type: 'production.scan_guard_flagged',
    context: 'production',
    description: "A floor report counted although a check before it counts found something the site's rule only warns about (more garments than the operation before passed, a skipped required operation): the team leaders are told.",
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), bundleId: z.uuid(), scanId: z.uuid(), operationId: z.uuid(), operationSeq: z.number().int(), stationId: z.uuid().nullable(), guards: z.array(z.enum(GUARD_KINDS)).min(1) }),
    live: guardLive,
  }),
  defineEvent({
    type: 'production.scan_guard_overridden',
    context: 'production',
    description: "A team leader overrode the checks that held a floor report (more garments than the operation before passed, a skipped required operation, a bundle of another line) with their PIN and a reason; the report counted.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      bundleId: z.uuid(),
      scanId: z.uuid(),
      operationId: z.uuid(),
      operationSeq: z.number().int(),
      stationId: z.uuid().nullable(),
      guards: z.array(z.enum(GUARD_KINDS)).min(1),
      reasonCode: z.enum(OVERRIDE_REASON_CODES),
    }),
    live: guardLive,
  }),
  // B-W2b-53: floor rules per site (MES-294) and scrap above a site's limit (MES-128). Ids, modes, counts and states:
  // no reason text, no person (who decided stays in the audit log).
  defineEvent({
    type: 'production.floor_rules_changed',
    context: 'production',
    description: "A site's floor checks changed: the quantity guard, the sequence (skipped operations), the scrap approval limit, the qualification rule or the baskets at print.",
    payload: z.strictObject({
      siteId: z.uuid(),
      fields: z.array(z.enum(FLOOR_RULE_FIELDS)).min(1),
      quantityGuard: z.enum(FLOOR_RULE_MODES),
      skippedOperationRule: z.enum(FLOOR_RULE_MODES),
      scrapApprovalLimit: z.number().int().min(1).nullable(),
      qualificationRule: z.enum(FLOOR_RULE_MODES),
      /** The print makes the baskets; an event written before this switch had a page has none. */
      basketsAtPrint: z.boolean().optional(),
    }),
    live: { permission: 'production.settings.view', floor: 'floor.work', fields: ['siteId', 'fields'] },
  }),
  defineEvent({
    type: 'production.scrap_over_limit_decided',
    context: 'production',
    description: "A scan's scrap above its site's limit was approved (it posts: replacement, scrap of stock, cost) or refused (it does not), on the tablet or in the office.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      bundleId: z.uuid(),
      scanId: z.uuid(),
      decision: z.enum(SCRAP_DECISIONS),
      scrapQuantity: z.number().int().min(1),
      limit: z.number().int().min(1),
      decidedOn: z.enum(DECIDED_ON),
    }),
    live: { permission: 'production.scrap.view', floor: 'floor.lead', fields: ['workOrderId', 'number', 'scanId'] },
  }),
  // ---- B-W2b-40: operation timing on the tablet (modules/production/terminal). Ids, the kind, a pause's reason code, the
  // pieces so far and the team's size only: never a worker, a station or minutes (Statuto dei Lavoratori art. 4).
  defineEvent({
    type: 'production.operation_timed',
    context: 'production',
    description: "A bundle at an operation was started, paused with a reason, resumed, handed back unfinished or reported in part (the pieces done so far), on the tablet or by the system when its worker clocked out; the work order's timing and the tablet's open work refresh.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      bundleId: z.uuid(),
      scanId: z.uuid(),
      operationId: z.uuid(),
      operationSeq: z.number().int(),
      kind: z.enum(TIMING_KINDS),
      /** PAUSE: the code of the PAUSE reason list (CLOCK_OUT: the system's, at clock-out; NO_REASON_PAUSE: a Pause with no reason). */
      pauseReasonCode: z.string().nullable(),
      /** PARTIAL: the pieces done so far; else 0. */
      pieces: z.number().int().min(0),
      /** A team operation's members on its START, RESUME or PARTIAL (0: one person, or a station). */
      team: z.number().int().min(0),
      /** OFFICE: a Start for, its Undo, or the pause a give makes, entered in the office for the person (S5 N25). */
      postedBy: postedBy(),
    }),
    live: scanLive,
  }),
  // ---- B-W2b-47: more on the tablet (modules/production/{onbehalf,checklists,extraops}). Ids, codes and counts only: never
  // a worker, a station or words (Statuto dei Lavoratori art. 4). A floor note is its thread's thread.message_posted.
  defineEvent({
    type: 'production.scan_entered_on_behalf',
    context: 'production',
    description: 'A team leader recorded a report for someone who could not scan, with a reason; the report pays the person it names.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      bundleId: z.uuid(),
      scanId: z.uuid(),
      operationId: z.uuid(),
      reasonCode: z.enum(ON_BEHALF_REASON_CODES),
    }),
    live: guardLive,
  }),
  defineEvent({
    type: 'production.checklist_step_ticked',
    context: 'production',
    description: 'A step inside an operation was ticked on a bundle (done, or not applicable); the operation screen and the work order record refresh.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      bundleId: z.uuid(),
      operationId: z.uuid(),
      stepCode: z.string(),
      outcome: z.enum(CHECKLIST_OUTCOMES),
      /** The required steps still open on the bundle at the operation. */
      open: z.number().int().min(0),
    }),
    live: scanLive,
  }),
  defineEvent({
    type: 'production.extra_operation_added',
    context: 'production',
    description: 'An operation the routing does not have was added to a released work order, with a reason.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      recordId: z.uuid(),
      operationId: z.uuid(),
      code: z.string(),
      reasonCode: z.enum(EXTRA_REASON_CODES),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'number', 'recordId'] },
  }),
  // ---- B-W2b-103: leather cutting rules (modules/production/cutting). Ids, the warning kinds and the reason tile's code only.
  defineEvent({
    type: 'production.cut_overridden',
    context: 'production',
    description: "A lead let a hide be cut anyway at the cutting table although its checks warned (another shade lot, not the hide reserved, thickness outside the leather's spec, a grade below a pattern piece's minimum), with their PIN and a reason; the cut was logged.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      cutLogId: z.uuid(),
      hideId: z.uuid(),
      lotId: z.uuid(),
      overrides: z.array(z.enum(CUT_WARNING_KINDS)).min(1),
      reasonCode: z.enum(CUT_OVERRIDE_REASON_CODES),
    }),
    live: { permission: 'production.cutting.view', floor: 'production.cut.override', fields: ['workOrderId', 'number', 'hideId', 'cutLogId'] },
  }),
  // ---- B-PR-16 (production plan §6; 08-backend §4.5; B-PR-21 places and lifts them): the plain hold on a work order beside
  // quality's (production/holds/kinds): PRODUCTION, the factory's own reason; BRAND, the customer's accepted pause (its HOLD ask,
  // `requestId`). Ids, the number and the kind only: never the reason, the office's note, the words meant for the customer or a
  // person. `partyId`, the work order's one customer (null: none), so the office's live screens send them only to people who
  // reach that customer (events/live.ts); the work order's tablets of its site see it held (floor.work). The customer reads a
  // hold through brand_production.hold_changed (the keeper, B-PR-17), never these.
  defineEvent({
    type: 'work_order_hold.placed',
    context: 'production',
    description: "A plain hold was placed on a work order (the factory's production reason, or the customer's accepted pause): it is on hold.",
    payload: z.strictObject({
      holdId: z.uuid(),
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      partyId: z.uuid().nullable(),
      kind: z.enum(WORK_ORDER_HOLD_KINDS),
      /** BRAND: the customer's HOLD ask it answers; PRODUCTION: null. */
      requestId: z.uuid().nullable(),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'number', 'holdId', 'kind'] },
  }),
  defineEvent({
    type: 'work_order_hold.lifted',
    context: 'production',
    description: 'A plain hold on a work order was lifted (the work order leaves ON_HOLD only when no hold names it any more).',
    payload: z.strictObject({
      holdId: z.uuid(),
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      partyId: z.uuid().nullable(),
      kind: z.enum(WORK_ORDER_HOLD_KINDS),
      requestId: z.uuid().nullable(),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'number', 'holdId', 'kind'] },
  }),
  // ---- end B-PR-16
  // ---- B-SA-053 (sales page plan P8', R2; 14-change-flow §5.3; review C-5: the one new floor event): an order change's "For your
  // work" note was written on an open work order (modules/sales/orders/change-notes.ts): the tablets of its site re-read My work at
  // once (the 30 s beat stays the safety net); B-SA-054's partner rule tells the workshops of its open subcontract orders when
  // its quantities change (`changes`). Ids, the number and what kind of change only: never the words, a customer, a person or a
  // price. NOTHING here, or anywhere, records who or which station saw it (R2: no "seen" event).
  defineEvent({
    type: 'production.floor_note_posted',
    context: 'production',
    description: "An order change's note for the floor was written on an open work order: the tablets of its site read it before the next Start.",
    payload: z.strictObject({
      workOrderId: z.uuid(),
      number: z.string(),
      siteId: z.uuid(),
      partyId: livePartyId(),
      messageId: z.uuid(),
      /** The sales order whose change it carries (its own customer's, or one of a work order of several customers). */
      salesOrderId: z.uuid(),
      /** What changes for the work order (factory-domain sales/orders/change-notes FloorChange kinds). */
      changes: z.array(z.enum(FLOOR_CHANGE_KINDS)).min(1),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'number', 'messageId'] },
  }),
  // ---- end B-SA-053
  // ---- owb-pd1 (S4 products, step 1.3; design § 5x "Manage departments"): a department of the factory was added, renamed (its
  // name, short name or names per language), closed or opened again (apps/factory-api modules/production/departments). The
  // office screens that show the departments (the route builder, the chips) read the list again. Its id, number and what
  // changed only: never a name, a person or a price.
  defineEvent({
    type: 'production.department_changed',
    context: 'production',
    description: 'A department of the factory was added, renamed, closed or opened again, or it was said what happens in it (its kind of work centre).',
    payload: z.strictObject({
      departmentId: z.uuid(),
      number: z.number().int().min(1),
      change: z.enum(['CREATED', 'RENAMED', 'CLOSED', 'OPENED', 'WORK_CHANGED']),
    }),
    live: { permission: 'workorders.view', also: 'product.styles.view', fields: ['departmentId', 'number', 'change'] },
  }),
  // ---- end owb-pd1
  // ---- owb- (order workflow, S3 ss2 step 2.2; settles L1, L6): "Print and start the work" — the order's FIRST print: its work orders
  // released (each with today's workorder.released), its baskets made where the site makes them at print (NO bundle_created for
  // them: the brand keeper reads that as CUTTING; the bench's attach emits it when the cuts go on). Ids and a count only; the
  // customer's id for the office's live wall, never a live field.
  defineEvent({
    type: 'production.order_print_started',
    context: 'production',
    description: "An order's work started with its first print (Print and start the work): its work orders released, its baskets made where the site makes them at print.",
    payload: z.strictObject({ salesOrderId: z.uuid(), printId: z.uuid(), workOrderIds: z.array(z.uuid()), baskets: z.number().int().min(0), partyId: livePartyId() }),
    live: { permission: 'orders.view', also: 'workorders.view', fields: ['salesOrderId', 'printId', 'workOrderIds', 'baskets'] },
  }),
  // "Make one first" (production/one-first): the customer's answer, written by the office. Who made the piece and who prints the rest are told.
  defineEvent({
    type: 'production.first_piece_answered',
    context: 'production',
    description: "The office wrote what the customer says to the piece that was made first: a yes, a change they want, or the answer was taken back.",
    payload: z.strictObject({ firstPieceId: z.uuid(), salesOrderId: z.uuid(), answer: z.enum(['SAID_YES', 'CHANGE', 'MAKING']), partyId: livePartyId() }),
    live: { permission: 'workorders.view', fields: ['firstPieceId', 'salesOrderId', 'answer'] },
  }),
  // The start of the work taken back before any basket was started (print-start/take-back): its work orders cancelled, its baskets void. The
  // floor's lists read again; ids and a count only, as the start's event.
  defineEvent({
    type: 'production.order_print_taken_back',
    context: 'production',
    description: 'The start of an order was taken back before any basket of it was started: its work orders cancelled, its baskets void, the order waits for the print again.',
    payload: z.strictObject({ salesOrderId: z.uuid(), printId: z.uuid(), workOrderIds: z.array(z.uuid()), baskets: z.number().int().min(0), partyId: livePartyId() }),
    live: { permission: 'orders.view', also: 'workorders.view', fields: ['salesOrderId', 'printId', 'workOrderIds', 'baskets'] },
  }),
  // ---- end owb- (S3 ss2)
  // ---- owr-s5-2 (lane owr-, S5 the floor, step 1; plan.md § 1 "Floor": live Do this first · Will be late; R4 § 6): the team leader's
  // two basket signals reach the phones of the event's site at once (the basket home reads again; its 30 s beat stays the safety net)
  // and the office's live lists (workorders.view). One event per work order of the act (apps/factory-api modules/production/baskets
  // flags.ts, late.ts). Ids only: never a person, a device, a reason, the days, a customer's name or code, or money. The work order's
  // customer's id for the office's live wall (B-PR-09), never a live field.
  defineEvent({
    type: 'production.basket_flag_changed',
    context: 'production',
    description: 'A team leader on the floor set Do this first on baskets of a work order, or cleared it.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      partyId: livePartyId(),
      /** The baskets of the work order whose flag changed in the act (a basket that was so already is left out). */
      bundleIds: z.array(z.uuid()).min(1),
      kind: z.enum(BASKET_FLAG_KINDS),
      /** true: set; false: cleared. */
      on: z.boolean(),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'bundleIds'] },
  }),
  // The floor never works from an old design: every phone of the site hears it (apps/factory-api sales/orders/floor-designs.ts). One event per
  // work order. Ids only: never a file, its name, a person or a customer's name.
  defineEvent({
    type: 'production.design_on_floor_changed',
    context: 'production',
    description: 'The baskets of a work order show another design than the one they were printed with.',
    payload: z.strictObject({ workOrderId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId'] },
  }),
  defineEvent({
    type: 'production.basket_late_told',
    context: 'production',
    description: 'A team leader on the floor told the office that baskets of a work order will be late (one open warning per work order).',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      partyId: livePartyId(),
      /** The FloorLateWarning it opened. */
      warningId: z.uuid(),
      /** The one basket it is about; null: the whole work order. */
      bundleId: z.uuid().nullable(),
      bundleIds: z.array(z.uuid()).min(1),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'warningId', 'bundleId', 'bundleIds'] },
  }),
  defineEvent({
    type: 'production.basket_late_changed',
    context: 'production',
    description: 'A "will be late" changed: the office answered it (the day stays, or it moved), took its answer back, or the team leader took the warning back.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      partyId: livePartyId(),
      warningId: z.uuid(),
      /** The one basket it is about; null: the whole work order. */
      bundleId: z.uuid().nullable(),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'warningId', 'bundleId'] },
  }),
  // ---- end owr-s5-2
  // owr-s5-c15-fold (BLOCKS.md C12, C13, C19; the Owner's override rule of 12-03): the office is told a hold was passed on the floor.
  defineEvent({
    type: 'production.basket_hold_passed',
    context: 'production',
    description: 'A hold of a work order was passed for one basket, or its run let go on while its first piece waits, with a reason.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      partyId: livePartyId(),
      /** The basket it lets work; null: a first piece's whole run. */
      bundleId: z.uuid().nullable(),
      /** The passes given in the act (HoldPass ids) and their kinds. */
      passIds: z.array(z.uuid()).min(1),
      kinds: z.array(z.enum(HOLD_PASS_KINDS)).min(1),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'bundleId'] },
  }),
  // owr-s5-ov-c4 (BLOCKS.md C41; P floor.js:69, fplus.js:126, core.js:586 "Sent back by quality"): the floor's quality inspector sends a
  // basket back ("Not good: send back to ‹step›", a move BACK with REDO from a quality step); the team leader is told — the phones of the
  // site and the office's live lists receive it at once (the floor home re-reads on it once apps/factory-web floor/basket/home/live.ts
  // lists it: the floor PR). One event per work order of the act (apps/factory-api production/baskets/moves.ts).
  defineEvent({
    type: 'production.basket_sent_back',
    context: 'production',
    description: 'The quality inspector on the floor sent baskets of a work order back to an earlier step to be worked again.',
    payload: z.strictObject({
      workOrderId: z.uuid(),
      partyId: livePartyId(),
      /** The act (BasketMove.groupId): its moves, one per basket. */
      groupId: z.uuid(),
      /** The baskets of the work order sent back in the act. */
      bundleIds: z.array(z.uuid()).min(1),
    }),
    live: { permission: 'workorders.view', floor: 'floor.work', fields: ['workOrderId', 'groupId', 'bundleIds'] },
  }),
  // owr-ov-c5 (BLOCKS.md C64; the Owner's override rule of 12-03/04): a note from the floor, posted anyway with a reason, opened the work
  // order's thread the office had closed (apps/factory-api floornotes/notes.ts): the office is told, its screens read the thread again.
  // Ids only: never the reason, the words, a person or a device.
  defineEvent({
    type: 'production.floor_thread_reopened',
    context: 'production',
    description: "A note from the floor, posted anyway with a reason, opened the work order's thread that was closed in the office.",
    payload: z.strictObject({ workOrderId: z.uuid(), number: z.string(), siteId: z.uuid(), partyId: livePartyId(), threadId: z.uuid(), messageId: z.uuid() }),
    live: { permission: 'workorders.view', fields: ['workOrderId', 'number', 'threadId', 'messageId'] },
  }),
  // ---- gh-b-27 (glitch hunt 12-07): the office menu's Teams and Order structures numbers (GET /shell/nav-counts) changed with no live
  // change, so on a tab with the live stream they waited for a reload. Now their writes send a "record changed" hint the shell reads
  // the counts again on (apps/factory-web shell/office/use-nav-counts.ts NAV_COUNT_EVENTS). Ids and kinds only: never a team's or a
  // structure's name, a person, a reason or money; the customer's id for the office's live wall (B-PR-09), never a live field.
  /** An order's teams changed (apps/factory-api production/order-teams/write.ts; structures/handlers.ts at Confirm, replan.ts). */
  defineEvent({
    type: 'production.order_teams_changed',
    context: 'production',
    description: "An order's teams changed: given or changed by hand, or given by its structures (at Confirm, or a rule, a structure or its choice by hand changed).",
    payload: z.strictObject({
      salesOrderId: z.uuid(),
      partyId: livePartyId(),
      /** USER: by hand (PUT /production/orders/:orderId/teams); RULE: by the order's structures. */
      givenBy: z.enum(['USER', 'RULE']),
    }),
    live: { permission: 'orders.view', also: 'workorders.view', fields: ['salesOrderId', 'givenBy'] },
  }),
  /** An order structure or a structure rule of a company changed (apps/factory-api production/structures/structures.ts, rules.ts). */
  defineEvent({
    type: 'production.order_structure_changed',
    context: 'production',
    description: 'An order structure was made, changed, closed or opened again, or a structure rule was made, changed, closed, opened again or the rules moved.',
    payload: z.strictObject({
      /** The structure changed, or the changed rule's; null: the rules moved. */
      structureId: z.uuid().nullable(),
      /** The rule changed; null: a structure changed, or the rules moved. */
      ruleId: z.uuid().nullable(),
      /** A rule's customer, before and after the change (events/live.ts partyIdsOf: [] for a rule of any customer, a structure, a move). */
      partyIds: livePartyIds(),
      change: z.enum(['CREATED', 'CHANGED', 'CLOSED', 'OPENED', 'MOVED']),
    }),
    live: { permission: 'production.structures.manage', also: 'production.structures.rules', fields: ['structureId', 'ruleId', 'change'] },
  }),
  // ---- end gh-b-27
] as const
