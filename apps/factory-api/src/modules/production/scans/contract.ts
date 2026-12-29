import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { WORK_CENTRE_KINDS } from '@nexus/factory-domain/product/routing/operations'
import { CORRECTION_REFUSAL_REASONS } from '@nexus/factory-domain/production/scans/correction-refusals'
import { DEFECT_KINDS, REASON_CODE } from '@nexus/factory-domain/production/scans/reasons'
import { CLIENT_SCAN_ID, MAX_BATCH_ITEMS, SCAN_REFUSALS } from '@nexus/factory-domain/production/scans/rules'
import { WORK_ORDER_STATUSES } from '@nexus/factory-domain/production/work-orders/machine'
// F-PR-17: the floor's total is a count, not money.
import { notMoney } from '@nexus/factory-domain/money/marked'
import { CORRECTION_STATUSES } from './corrections-store'
import { REFUSED_ACTIONS } from './refusals-store'
// B-W2b-46 hook: the lots scanned at the operation (modules/production/guards).
import { guardReportFields } from './hooks/guards'
// B-W2b-53 hook: the scan answer's scrap waiting words.
import { scrapWaitsField } from './hooks/scrap-limit'

/**
 * Operation scans (B-W1-42; MES-069, MES-090, MES-095, MES-096, MES-167, MES-308; A2 SCR-090, SCR-072, SCR-073,
 * SCR-023). Counts are garments (whole numbers). No field carries money; no floor answer names a worker: the floor sees
 * `own` (its own scan) or a station, the office one record's worker by name, and a team leader the one request they are
 * deciding (B-W2b-83: never in the list). A refusal by a scan rule is a 409 whose
 * issues are `refusal/<CODE>` (factory-domain production/scans/rules SCAN_REFUSALS) with its words and `fix` with the
 * one fix; in a batch it is the item's `refusal` (code, words, fix, final).
 */

const status = z.enum(WORK_ORDER_STATUSES)
const kind = z.enum(['REPORT', 'UNDO', 'CORRECTION'])
const count = () => z.number().int().min(0).max(100_000)
const clientScanId = () => z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.')
// B-W2b-99 (MES-127): `causedAtOperationId`, the operation of the same work order the defect is charged to (per operation, never per worker).
const defectIn = input({ reason: z.string().regex(REASON_CODE), quantity: z.number().int().min(1).max(100_000), causedAtOperationId: id().nullable().optional() })
const defects = () => z.array(defectIn).max(60).optional()
const defectLine = output({ kind: z.enum(DEFECT_KINDS), reason: z.string(), quantity: z.number().int(), causedAtOperationId: id().nullable().optional() })

const operationRef = output({ id: id(), seq: z.number().int(), code: z.string(), name: z.string() })

const scan = output({
  id: id(),
  kind,
  workOrderId: id(),
  bundleId: id(),
  bundleCode: z.string(),
  operation: operationRef,
  /** UNDO, CORRECTION: the scan it voids. */
  correctsId: id().nullable(),
  goodQuantity: z.number().int(),
  scrapQuantity: z.number().int(),
  reworkQuantity: z.number().int(),
  /** The scrap and rework lines: one per reason with its garments. */
  defects: z.array(defectLine),
  /** UNDO and CORRECTION: why; a REPORT at a station of another kind of work: why it was done there. */
  reason: z.string().nullable(),
  stationId: id().nullable(),
  deviceId: id().nullable(),
  clientScanId: z.string(),
  deviceTime: instant().nullable(),
  serverTime: instant(),
  /** A floor REPORT: the last moment its undo is taken (or the next scan on the device, whichever first). */
  undoUntil: instant().nullable(),
  /** B-W2b-10: a REPORT of an outside operation names the subcontract receipt line that brought the bundle back (no worker, station or device). */
  subcontractReceiptLineId: id().nullable(),
  // B-W2b-53 hook: the scrap above the site's limit waits for the team leader (the report's answer only).
  ...scrapWaitsField,
})

const request = output({
  id: id(),
  status: z.enum(CORRECTION_STATUSES),
  workOrderId: id(),
  bundleId: id(),
  workOrderOperationId: id(),
  /** The scan it asks to correct. */
  scanId: id(),
  goodQuantity: z.number().int(),
  scrapQuantity: z.number().int(),
  reworkQuantity: z.number().int(),
  defects: z.array(defectLine),
  reason: z.string(),
  stationId: id().nullable(),
  deviceId: id().nullable(),
  /** owr-s5-ov-c3b (C37): where it was asked — on a floor device, or in the office for the person who took the report (no device). */
  askedOn: z.enum(['FLOOR', 'OFFICE']),
  clientRequestId: z.string(),
  deviceTime: instant().nullable(),
  serverTime: instant(),
  decidedAt: instant().nullable(),
  decisionNote: z.string().nullable(),
  /** APPROVED: the CORRECTION scan it wrote. */
  correctionScanId: id().nullable(),
})

const refusal = output({ code: z.enum(SCAN_REFUSALS), message: z.string(), fix: z.string(), final: z.boolean() })

const refusalRow = output({
  id: id(),
  deviceId: id(),
  clientScanId: z.string(),
  action: z.enum(REFUSED_ACTIONS),
  code: z.string(),
  message: z.string(),
  fix: z.string(),
  /** False: the queue sends it again by itself. */
  final: z.boolean(),
  workOrderId: id().nullable(),
  bundleId: id().nullable(),
  workOrderOperationId: id().nullable(),
  scanned: z.string().nullable(),
  goodQuantity: z.number().int(),
  scrapQuantity: z.number().int(),
  reworkQuantity: z.number().int(),
  stationId: id().nullable(),
  deviceTime: instant().nullable(),
  serverTime: instant(),
  discardedAt: instant().nullable(),
  /** The scan (or correction request) the same client scan id became when sent again and accepted. */
  resolvedByScanId: id().nullable(),
  resolvedByRequestId: id().nullable(),
})

const reason = output({
  kind: z.enum(DEFECT_KINDS),
  code: z.string(),
  label: output({ it: z.string(), en: z.string() }),
  sortOrder: z.number().int(),
  /** B-W2b-10 (MES-125): the tile's look and words as the office keeps them (icon null: the code's standard look). */
  icon: z.string().nullable(),
  colour: z.string().nullable(),
  labelI18n: z.record(z.string(), z.string()),
  needsDetail: z.boolean(),
})

const scanAnswer = output({ scan, replayed: z.boolean() })
/**
 * owb-fl2 (S5): a report's answer. A second Done at a step where a hand move put the basket back writes a FORWARD move and no
 * scan: `scan` null, `moved` true, `to` the next step of the basket's route (null: Ready to ship). Else the scan, `moved` false.
 * owr-s5-11 (S5): `movedGroupId` names that move's group (null: the report made no move), so the phone's Undo of a second Done
 * takes it back as any move (`POST /production/baskets/moves/:groupId/undo`), as the queue's answer already lets it offline.
 * `countAsked`: garments of a basket that came back were found bad: the count that stands is asked to be corrected (`countRequestId`: that ask), and
 * the basket waits for the yes.
 */
const reportAnswer = output({ scan: scan.nullable(), replayed: z.boolean(), moved: z.boolean(), to: id().nullable(), movedGroupId: id().nullable(), countAsked: z.boolean(), countRequestId: id().nullable() })
const requestAnswer = output({ request, replayed: z.boolean() })

const report = {
  /** The scanned ticket's code (current or replaced: an old one is refused with the new code), or the bundle's id. */
  code: z.string().trim().min(1).max(60).optional(),
  bundleId: id().optional(),
  /** The operation; absent: the one this station does next for the bundle (refused when two fit: CHOOSE_OPERATION). */
  workOrderOperationId: id().optional(),
  good: count(),
  /** One line per scrap reason with its garments (reason-first counting). */
  scrap: defects(),
  rework: defects(),
  /** Why a station reports an operation of another kind of work (kept on the scan). */
  kindReason: z.string().trim().min(3).max(200).optional(),
  /** B-W2b-46 (MES-114): the lots scanned at the operation, each with the garments it traces. */
  ...guardReportFields,
}

const timed = {
  /** The device's id for this action (A1 §3.8), unique per device: a resend is answered, never applied twice. */
  clientScanId: clientScanId(),
  /** When it happened, by the device's clock (kept beside the server's time). */
  occurredAt: instant().optional(),
}

const askBody = {
  good: count(),
  scrap: defects(),
  rework: defects(),
  reason: z.string().trim().min(3).max(300),
}

const scanParams = input({ scanId: id() })
const requestParams = input({ requestId: id() })
const refusalParams = input({ refusalId: id() })
const workOrderParams = input({ workOrderId: id() })

export const reasonsContract = defineContract({ response: { 200: output({ reasons: z.array(reason) }) } })

export const cardContract = defineContract({
  querystring: input({ code: z.string().trim().min(1).max(60) }),
  response: {
    200: output({
      /** On the floor: its order is only for named people, and this person is not named: what the garment is and whose it is are left out (quality/final/named-answer.ts). */
      onlyNamed: z.boolean().optional(),
      scanned: z.string(),
      /** Why this code takes the bundle no more (REPLACED, VOIDED) or its work order is not open, or null. */
      refusal: output({ code: z.string(), message: z.string() }).nullable(),
      bundle: output({ id: id(), code: z.string(), status: z.enum(['ACTIVE', 'VOID']), quantity: z.number().int(), part: z.string().nullable(), workOrderSizeId: id(), colourwayCode: z.string(), colourwayName: z.string(), size: z.string() }),
      // B-W2b-69: `rush`, the operation screen's flag.
      workOrder: output({ id: id(), number: z.string(), batchNumber: z.string().nullable(), status, rush: z.boolean(), siteId: id(), style: output({ code: z.string(), name: z.string() }) }),
      station: output({ id: id(), code: z.string(), name: z.string(), kind: z.enum(WORK_CENTRE_KINDS) }).nullable(),
      operations: z.array(
        operationRef.extend({
          scanRequired: z.boolean(),
          /** B-W2b-82: added to the released work order, no routing step: picked by hand, good garments only. */
          unplanned: z.boolean(),
          workCentreKind: z.enum(WORK_CENTRE_KINDS),
          final: z.boolean(),
          sewn: z.boolean(),
          state: z.enum(['DONE', 'OPEN', 'NOT_REACHED']),
          /** How many garments a report here may count: what the previous operation passed (the bundle's at the first). */
          expected: z.number().int().nullable(),
          /** The standing report: the counts, when, at which station, and whether it is the viewer's own (never who). */
          report: output({
            scanId: id(),
            kind,
            goodQuantity: z.number().int(),
            scrapQuantity: z.number().int(),
            reworkQuantity: z.number().int(),
            serverTime: instant(),
            station: output({ id: id(), code: z.string() }).nullable(),
            own: z.boolean(),
          }).nullable(),
        }),
      ),
      /** The operation this station does next for the bundle (Finish = one tap), or null: see `choose` and `hint`. */
      next: id().nullable(),
      /** Two or more fit this station: the picker's operations, first in sequence first. */
      choose: z.array(id()),
      hint: output({ code: z.string(), message: z.string(), fix: z.string() }).nullable(),
      /** The operation whose points nobody ticked yet (hint CHECK_POINTS): `checklists/state` names them (`look`), whatever step the basket stands at. */
      look: id().nullable(),
      reasons: z.array(reason),
      // B-W2b-99 (QHS-039): which operations wait for the work order's first piece, whether this is its bundle, the words.
      firstPiece: output({
        heldOperationIds: z.array(id()),
        firstBundle: z.boolean(),
        check: output({ id: id(), status: z.enum(['OPEN', 'DECIDED', 'CANCELLED']), outcome: z.string().nullable(), outcomeWords: output({ it: z.string(), en: z.string() }).nullable(), workOrderOperationId: id().nullable() }).nullable(),
        message: z.string().nullable(),
        fix: z.string().nullable(),
      }).nullable(),
    }),
  },
})

export const mineContract = defineContract({
  response: {
    200: output({
      since: instant(),
      /** The device's last report while it may still be undone, or null. */
      undo: output({ scanId: id(), bundleCode: z.string(), until: instant() }).nullable(),
      /** Own reports and corrections today, newest first (`standing`: no later scan voids it). */
      reports: z.array(scan.extend({ standing: z.boolean(), correctionPending: z.boolean() })),
      requests: z.array(request),
      refused: z.array(refusalRow),
      othersRefused: z.number().int(),
    }),
  },
})

export const reportContract = defineContract({
  body: input({ ...timed, ...report }),
  response: { 200: reportAnswer, 201: reportAnswer },
})

export const undoContract = defineContract({
  params: scanParams,
  body: input({ ...timed }),
  response: { 200: scanAnswer, 201: scanAnswer },
})

/**
 * owr-s5-ov-c3b (BLOCKS.md C37): the office asks a correction of a report for the person who took it (production.scan.correct). Every
 * office ask is on that person's behalf: the route passes NOT_YOURS with the ask's own `reason` (the override kit; one reason box), so
 * the body has no `override`. Another person decides it (four eyes). Idempotency-Key: a resend is answered (200), never asked twice.
 */
export const officeAskContract = defineContract({
  body: input({ scanId: id(), ...askBody }),
  response: { 200: requestAnswer, 201: requestAnswer },
})

export const askContract = defineContract({
  params: scanParams,
  // owr-s5-ov-c3 (C37): `override` — NOT_YOURS passed with a reason (a team leader asks for the person who took the report).
  body: input({ ...timed, ...askBody, override: overrideField().optional() }),
  response: { 200: requestAnswer, 201: requestAnswer },
})

const item = z.discriminatedUnion('action', [
  input({ action: z.literal('REPORT'), workerId: id().optional(), ...timed, ...report }),
  input({ action: z.literal('UNDO'), workerId: id().optional(), ...timed, scanId: id().optional(), undoesClientScanId: clientScanId().optional() }),
  input({ action: z.literal('ASK_CORRECTION'), workerId: id().optional(), ...timed, scanId: id().optional(), targetClientScanId: clientScanId().optional(), ...askBody }),
])

export const batchContract = defineContract({
  body: input({
    /** The device's clock when it sent the batch (the clock check, PLT-240). */
    sentAt: instant().optional(),
    /** The queue's actions in the order they were taken (FIFO): each is judged on its own, in this order. */
    items: z.array(item).min(1).max(MAX_BATCH_ITEMS),
  }),
  response: {
    200: output({
      serverTime: instant(),
      clock: output({ deviceSentAt: instant(), skewSeconds: z.number().int(), off: z.boolean(), flagged: z.boolean() }).nullable(),
      items: z.array(
        output({
          clientScanId: z.string(),
          action: z.enum(REFUSED_ACTIONS),
          status: z.enum(['accepted', 'duplicate', 'refused']),
          scan: scan.nullable(),
          request: request.nullable(),
          refusal: refusal.extend({ refusalId: id() }).nullable(),
          // owb-fl2: a queued Done that was a second Done (a FORWARD move of the basket, no scan), and that move's group.
          moved: z.boolean().optional(),
          movedGroupId: id().nullable().optional(),
          /** Settled: the final inspection that passed the basket wrote this very Done (then `duplicate`, with no scan of this device). */
          inspectionId: id().nullable().optional(),
        }),
      ),
    }),
  },
})

const listed = request.extend({
  workOrder: output({ id: id(), number: z.string(), status }),
  bundleCode: z.string(),
  operation: operationRef,
  /** The scan's counts as recorded now. */
  recorded: output({ goodQuantity: z.number().int(), scrapQuantity: z.number().int(), reworkQuantity: z.number().int(), serverTime: instant() }).nullable(),
})

export const correctionsContract = defineContract({
  // B-PR-04a: partyId = one customer's (inside the caller's reach: another customer's gives none).
  querystring: input({ status: z.enum(CORRECTION_STATUSES).optional(), workOrderId: id().optional(), siteId: id().optional(), partyId: id().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  response: { 200: output({ requests: z.array(listed) }) },
})

const person = output({ id: id(), name: z.string() })
const stationRef = output({ id: id(), code: z.string(), name: z.string() })

export const correctionContract = defineContract({
  params: requestParams,
  response: {
    200: output({
      request: listed.extend({
        /** The reader took the scan or asked for this: another person decides it, or they do while they are alone (platform/approvals/alone). */
        own: z.boolean(),
        /** Behind the site's PERFORMANCE gate; `askedByHidden`: a person asked, the gate keeps back who. */
        askedBy: person.nullable(),
        askedByHidden: z.boolean(),
        askedAt: stationRef.nullable(),
        /** B-W2b-83: a team leader's tablet decides as the worker, behind the same gate; `decidedByHidden`: the gate keeps back who. */
        decidedById: id().nullable(),
        decidedByHidden: z.boolean(),
        scan: output({ id: id(), kind, worker: person.nullable(), workerHidden: z.boolean(), station: stationRef.nullable(), defects: z.array(defectLine) }).nullable(),
      }),
    }),
  },
})

export const approveContract = defineContract({
  params: requestParams,
  // owr-s5-ov-c3 (C38): `override` — the site's STRICT checks (PREVIOUS_NOT_REPORTED, MORE_THAN_PASSED, LESS_THAN_TAKEN) passed with a reason.
  body: input({ note: z.string().trim().max(300).optional(), override: overrideField().optional() }),
  response: { 201: output({ request, scan }) },
})

export const refuseContract = defineContract({
  params: requestParams,
  body: input({ note: z.string().trim().min(3).max(300) }),
  response: { 201: output({ request }) },
})

// B-W2b-83: what waits for the team leader on the tablet (floor.lead, the device's site); deciding signs with the PIN. Names
// nobody and carries no figure about a person: the counts of one report, recorded and asked.
const floorPlace = output({ id: id(), code: z.string() })
const floorCounts = { good: z.number().int(), scrap: z.number().int(), rework: z.number().int() }
const floorCorrectionRow = output({
  id: id(),
  version: z.number().int(),
  at: instant(),
  workOrder: output({ id: id(), number: z.string() }),
  bundle: floorPlace,
  operation: output({ seq: z.number().int(), name: z.string() }),
  station: floorPlace.nullable(),
  line: floorPlace.nullable(),
  recorded: output({ ...floorCounts, at: instant() }),
  asked: output(floorCounts),
  /** This person took the scan or asked (or is the office account of who did): another person decides it. */
  own: z.boolean(),
})
const correctionRefusalTile = output({ code: z.enum(CORRECTION_REFUSAL_REASONS), labelIt: z.string(), labelEn: z.string(), needsDetail: z.boolean() })
const reasonWords = output({ kind: z.enum(DEFECT_KINDS), code: z.string(), quantity: z.number().int(), labelIt: z.string(), labelEn: z.string(), labelI18n: z.record(z.string(), z.string()) })

export const floorCorrectionsContract = defineContract({
  response: { 200: output({ rows: z.array(floorCorrectionRow), refusalTiles: z.array(correctionRefusalTile) }) },
})

export const floorCorrectionContract = defineContract({
  params: requestParams,
  response: {
    200: output({
      request: floorCorrectionRow.extend({
        status: z.enum(CORRECTION_STATUSES),
        /** The asker's words. */
        reason: z.string(),
        /** Who took the scan, where it names someone; a station-only site names nobody. */
        person: z.string().nullable(),
        reasons: z.array(reasonWords),
        recordedReasons: z.array(reasonWords),
      }),
    }),
  },
})

const floorDecided = output({ id: id(), status: z.enum(CORRECTION_STATUSES), correctionScanId: id().nullable() })

export const floorApproveContract = defineContract({
  params: requestParams,
  // owr-s5-ov-c3 (C38): `override` — as the office's approval (the team leader's reason, before the PIN).
  body: input({ version: z.number().int().min(1), note: z.string().trim().max(300).optional(), override: overrideField().optional() }),
  response: { 201: floorDecided },
})

export const floorRefuseContract = defineContract({
  params: requestParams,
  body: input({ version: z.number().int().min(1), reason: z.enum(CORRECTION_REFUSAL_REASONS), note: z.string().trim().max(300).optional() }),
  response: { 201: floorDecided },
})

const flow = { arrived: z.number().int(), waiting: z.number().int(), good: z.number().int(), scrap: z.number().int(), rework: z.number().int() }
const bundleCounts = output({ done: z.number().int(), waiting: z.number().int(), notReached: z.number().int() })
const cellNames = { workOrderSizeId: id(), colourwayCode: z.string(), size: z.string() }

export const workOrderWipContract = defineContract({
  params: workOrderParams,
  response: {
    200: output({
      workOrder: output({ id: id(), number: z.string(), status, siteId: id() }),
      operations: z.array(
        output({
          operationId: id(),
          seq: z.number().int(),
          code: z.string(),
          name: z.string(),
          scanRequired: z.boolean(),
          unplanned: z.boolean(),
          final: z.boolean(),
          sewn: z.boolean(),
          workCentreKind: z.enum(WORK_CENTRE_KINDS),
          ...flow,
          missing: z.number().int(),
          bundles: bundleCounts,
          partBundles: bundleCounts,
          cells: z.array(output({ ...cellNames, ...flow, missing: z.number().int() })),
          lines: z.array(output({ lineId: id(), code: z.string(), name: z.string(), good: z.number().int() })),
        }),
      ),
      cells: z.array(output({ ...cellNames, quantity: z.number().int(), bundled: z.number().int(), sewn: z.number().int().nullable(), finished: z.number().int().nullable(), scrapped: z.number().int(), inRework: z.number().int() })),
      finalOperationId: id().nullable(),
      sewnOperationId: id().nullable(),
      allFinished: z.boolean(),
      readyToComplete: z.boolean(),
      correctionsWaiting: z.number().int(),
      /** B-W2b-10: the rework orders: open ones and their garments, and what DONE ones gave back (good, scrapped). */
      rework: output({ open: z.number().int(), inRework: z.number().int(), done: z.number().int(), good: z.number().int(), scrapped: z.number().int() }),
    }),
  },
})

export const siteWipContract = defineContract({
  // B-PR-03: one customer's work orders (inside the caller's reach). F-PR-17: `offset` = the rows already shown (Show more).
  querystring: input({ siteId: id().optional(), partyId: id().optional(), limit: z.coerce.number().int().min(1).max(200).default(100), offset: z.coerce.number().int().min(0).max(100_000).optional() }),
  response: {
    200: output({
      workOrders: z.array(
        output({
          workOrder: output({ id: id(), number: z.string(), status, siteId: id() }),
          /** F-PR-17: an ON_HOLD one's reason (null: not held, or none kept). */
          holdReason: z.string().nullable(),
          /** F-PR-17: its one customer (null: none), or one made before the one-customer rule with several. */
          customer: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
          mixedCustomers: z.boolean(),
          siteCode: z.string(),
          style: output({ code: z.string(), name: z.string() }),
          dueDate: businessDate().nullable(),
          /** Whole days past the due date (0 on time; null without a due date). */
          daysLate: z.number().int().nullable(),
          priority: z.number().int(),
          /** The garments it makes, and those good at its final operation (null when no cell counts them). */
          pieces: z.number().int(),
          finished: z.number().int().nullable(),
          operations: z.array(
            output({
              operationId: id(),
              seq: z.number().int(),
              code: z.string(),
              name: z.string(),
              scanRequired: z.boolean(),
              unplanned: z.boolean(),
              final: z.boolean(),
              ...flow,
              bundles: bundleCounts,
              lines: z.array(output({ lineId: id(), code: z.string(), name: z.string(), good: z.number().int() })),
            }),
          ),
          allFinished: z.boolean(),
        }),
      ),
      /** F-PR-17: how many work orders the floor holds in all (released, in progress, on hold), not only this page (a count). */
      total: notMoney(z.number().int()),
      /** B-PR-33: of them, how many are on hold (held work orders are WIP too; the Overview's On hold, the floor's tile). */
      held: z.number().int(),
    }),
  },
})

export const workOrderScansContract = defineContract({
  params: workOrderParams,
  querystring: input({ bundleId: id().optional() }),
  response: {
    200: output({
      workOrder: output({ id: id(), number: z.string(), status, siteId: id() }),
      scans: z.array(
        scan.extend({
          scrapReason: z.string().nullable(),
          /** Where the scan names a worker (a site that records workers) and the site's PERFORMANCE gate is on: inside this one record only. */
          worker: person.nullable(),
          /** The scan names a person and the gate keeps back who. */
          workerHidden: z.boolean(),
          station: stationRef.nullable(),
          /** Who approved a correction: an office user, or a team leader on the floor, whose id follows the PERFORMANCE gate as `worker` does. */
          approvedById: id().nullable(),
          /** B-W2b-82: a team leader approved it and the gate keeps back who. */
          approvedByHidden: z.boolean(),
          /** The UNDO or CORRECTION that voids it. */
          voidedById: id().nullable(),
        }),
      ),
    }),
  },
})

const officeRefusal = refusalRow.extend({ siteId: id(), device: output({ id: id(), name: z.string() }) })

export const refusalsContract = defineContract({
  // B-PR-04a: partyId = one customer's (inside the caller's reach: another customer's gives none).
  querystring: input({ siteId: id().optional(), deviceId: id().optional(), workOrderId: id().optional(), partyId: id().optional(), all: z.enum(['true', 'false']).transform((value) => value === 'true').optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }),
  response: { 200: output({ refusals: z.array(officeRefusal) }) },
})

export const refusalContract = defineContract({
  params: refusalParams,
  response: { 200: output({ refusal: officeRefusal.extend({ worker: person.nullable(), workerHidden: z.boolean(), discardedById: id().nullable() }) }) },
})

export const discardContract = defineContract({
  params: refusalParams,
  response: { 200: output({ refusal: refusalRow }) },
})

// ---- B-W2b-10: an outside operation reported from its subcontract receipt line ----------------------------------------------

/** What a receipt line wrote at its outside operation: the scan (a REPORT, or a CORRECTION adding a later receipt), or why not. */
export const outsideReport = output({
  receiptLineId: id(),
  bundleId: id().nullable(),
  bundleCode: z.string().nullable(),
  operation: operationRef,
  scanId: id().nullable(),
  kind: kind.nullable(),
  goodQuantity: z.number().int(),
  scrapQuantity: z.number().int(),
  reworkQuantity: z.number().int(),
  /** Why nothing was written (null when a scan was). */
  words: z.string().nullable(),
})

export const receiptLineReportContract = defineContract({
  params: input({ lineId: id() }),
  response: { 200: output({ report: outsideReport }), 201: output({ report: outsideReport }) },
})
