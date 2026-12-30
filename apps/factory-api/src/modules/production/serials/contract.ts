import { COMPONENTS } from '@nexus/factory-domain/compliance/textile-rules/composition'
import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { notMoney } from '@nexus/factory-domain/money/marked'
import { GARMENT_SERIAL_STATUSES, GARMENT_TRACKINGS, LABEL_LOG_KINDS, LABEL_REFUSALS, MAX_BATCH_LABELS, MAX_SERIALS_AT_ONCE, REASON_MAX, REASON_MIN } from '@nexus/factory-domain/production/serials/rules'
import { LABEL_WAITS } from '@nexus/factory-domain/quality/release/basket'
import { WORK_ORDER_STATUSES } from '@nexus/factory-domain/production/work-orders/machine'
import { renderedLabelView } from '../../compliance/labels/contract'
import { printJobView } from '../../../platform/print/contract'
import { labelWhyOut } from '../baskets/check-once-contract'

/**
 * Batch or serial at the final operation and the garment labels (B-W1-44; MES-076, PRD-348, QHS-051, PRD-331; A2 SCR-096,
 * SCR-072). Counts are garments (whole numbers). No field carries money or names a person: the floor and the office see
 * the same figures; the label log says FLOOR or OFFICE and the device. A refusal by a label rule is a 409 whose first
 * issue path is `refusal/<CODE>` (factory-domain production/serials/rules LABEL_REFUSALS), then `fix`, then the other
 * cells' refusals as `cells/<workOrderSizeId>/<CODE>`.
 */

const status = z.enum(WORK_ORDER_STATUSES)
const reason = () => z.string().trim().min(REASON_MIN).max(REASON_MAX)
const refusal = output({ code: z.enum(LABEL_REFUSALS), message: z.string(), fix: z.string(), workOrderSizeId: id().nullable(), /** The textile parts the label names no fibres for, when that is all that stops it. */ parts: z.array(z.enum(COMPONENTS)).optional() })
const jobState = z.enum(['QUEUED', 'SENT', 'PRINTED', 'FAILED'])
const job = output({ jobId: id(), printerId: id(), scanId: z.string().nullable(), copies: z.number().int(), status: jobState, lastError: z.string().nullable(), createdAt: instant() })

const cell = output({
  workOrderSizeId: id(),
  colourwayId: id(),
  colourwayCode: z.string(),
  colourwayName: z.string(),
  size: z.string(),
  quantity: z.number().int(),
  /** Good garments at the final operation; null: the routing has no scanned operation. */
  finished: z.number().int().nullable(),
  /** BATCH: labels printed (reprints apart); SERIAL: live (not VOID) serials. */
  labelled: z.number().int(),
  /** Labels printed again. */
  reprinted: z.number().int(),
  /** Finished garments without a label yet. */
  toLabel: z.number().int(),
  /** Labels above what is finished now (an undo or correction at the final operation after the print). */
  overLabelled: z.number().int(),
})

const serial = output({
  id: id(),
  /** The tenant's SERIAL scannable id printed on the label. */
  serial: z.string(),
  status: z.enum(GARMENT_SERIAL_STATUSES),
  workOrderId: id(),
  workOrderSizeId: id(),
  releaseId: id().nullable(),
  shipmentLineId: id().nullable(),
  voidedAt: instant().nullable(),
  voidReason: z.string().nullable(),
  /** The bundle its garment came in (genealogy: the bundle's cut log entries and hides). */
  bundle: output({ id: id(), code: z.string() }).nullable(),
  version: z.number().int(),
  createdAt: instant(),
  /** Its labels' print jobs, newest first; null where not shown (no print.view, or a write's answer). */
  jobs: z.array(job).nullable(),
})

const queued = { job: printJobView.nullable(), problem: z.string().nullable() }
const printedLine = output({
  entryId: id(),
  workOrderSizeId: id(),
  colourwayCode: z.string(),
  size: z.string(),
  count: z.number().int(),
  batchNumber: z.string(),
  /** SERIAL: the serials given (or printed again), each with its own print job. */
  serials: z.array(output({ id: id(), serial: z.string(), bundleId: id().nullable(), ...queued })),
  /** BATCH: the one job of `count` copies (SERIAL: null, see each serial). */
  ...queued,
  /** The label is too short for all its languages: it says its fibres once, as it did before (compliance/labels/render `saysOnce`). */
  saysOnce: z.boolean().optional(),
})

/** Where no printer can be added: the prints whose labels the page fetches as ONE file and prints itself (POST /production/serials/labels/pdf). */
const pdf = z.array(id())
export const labelsPdfContract = defineContract({ body: input({ entryIds: z.array(id()).min(1).max(200) }), response: {} })

const workOrderParams = input({ workOrderId: id() })
const serialParams = input({ serialId: id() })
/** The label printer; absent: the site's only ACTIVE label printer whose stock holds the label. */
const printerId = id().optional()

export const labelsViewContract = defineContract({
  params: workOrderParams,
  querystring: input({ cellId: id().optional() }),
  response: {
    200: output({
      workOrder: output({ id: id(), number: z.string(), batchNumber: z.string().nullable(), status, siteId: id(), releasedAt: instant().nullable(), style: output({ id: id(), code: z.string(), name: z.string() }) }),
      tracking: z.enum(GARMENT_TRACKINGS),
      /** The label template frozen at the release. */
      label: output({ id: id(), code: z.string(), revision: z.number().int(), status: z.string(), widthMm: z.string(), heightMm: z.string() }).nullable(),
      finalOperation: output({ id: id(), seq: z.number().int(), code: z.string(), name: z.string() }).nullable(),
      /** The day the certificate gate is asked for. */
      date: businessDate(),
      blocked: refusal.nullable(),
      cells: z.array(
        cell.extend({
          gate: output({
            outcome: z.enum(['covered', 'not_required', 'refused']),
            certificate: output({ id: id(), number: z.string(), standard: z.string(), ppeClass: z.string().nullable(), validTo: businessDate() }).nullable(),
            words: z.string(),
          }),
          /** Its label prints today (the gate and every other label rule). */
          printable: z.boolean(),
          refusal: refusal.nullable(),
        }),
      ),
      printers: z.array(output({ id: id(), code: z.string(), name: z.string(), labelWidthMm: z.number().int().nullable(), labelHeightMm: z.number().int().nullable(), holdsLabel: z.boolean() })),
      /** No printer, and none can be added: the labels are made as a PDF. */
      asPdf: z.boolean(),
      /** The label of `cellId` as it prints (a SERIAL style: with a stand-in serial of the longest form). */
      preview: renderedLabelView.nullable(),
    }),
  },
})

export const scanContract = defineContract({
  querystring: input({ code: z.string().trim().min(1).max(60) }),
  response: {
    200: output({
      scanned: z.string(),
      kind: z.enum(['BUNDLE', 'SERIAL', 'WORK_ORDER']),
      workOrderId: id(),
      number: z.string(),
      /** The cell of the bundle or serial; null for a work order number. */
      workOrderSizeId: id().nullable(),
      bundle: output({ id: id(), code: z.string(), status: z.enum(['ACTIVE', 'VOID']) }).nullable(),
      serial: serial.nullable(),
    }),
  },
})

const printAnswer = output({
  workOrder: output({ id: id(), number: z.string(), status, batchNumber: z.string() }),
  tracking: z.enum(GARMENT_TRACKINGS),
  /** Null: they were made as a PDF. */
  printerId: id().nullable(),
  pdf,
  printed: z.array(printedLine),
  /** The sizes the certificate gate (or another label rule) refused today, in its words: they printed nothing. */
  refused: z.array(refusal),
  /** Each cell after the print. */
  cells: z.array(cell),
  /** The answer to a repeated Idempotency-Key: nothing was given now (the labels are the same jobs). */
  replayed: z.boolean(),
})

export const printLabelsContract = defineContract({
  params: workOrderParams,
  body: input({
    /** Per cell, with a count (default: all its finished garments without a label); absent: "Print all". */
    cells: z
      .array(input({ workOrderSizeId: id(), count: z.number().int().min(1).max(Math.max(MAX_BATCH_LABELS, MAX_SERIALS_AT_ONCE)).optional() }))
      .min(1)
      .max(60)
      .optional(),
    printerId,
  }),
  response: { 200: printAnswer, 201: printAnswer },
})

const reprintCellAnswer = output({ workOrder: output({ id: id(), number: z.string(), status, batchNumber: z.string() }), printerId: id().nullable(), pdf, reprinted: printedLine, cells: z.array(cell), replayed: z.boolean() })

export const reprintCellContract = defineContract({
  params: workOrderParams,
  body: input({ workOrderSizeId: id(), count: z.number().int().min(1).max(MAX_BATCH_LABELS), reason: reason(), printerId }),
  response: { 200: reprintCellAnswer, 201: reprintCellAnswer },
})

const reprintSerialAnswer = output({ serial, printerId: id().nullable(), pdf, reprinted: printedLine, replayed: z.boolean() })

export const reprintSerialContract = defineContract({
  params: serialParams,
  body: input({ reason: reason(), printerId }),
  response: { 200: reprintSerialAnswer, 201: reprintSerialAnswer },
})

/** Labels still to print (./owed.ts): of one order, work order, shipment or basket, else of the company (the device's site). */
export const labelsOwedContract = defineContract({
  querystring: input({ orderId: id().optional(), workOrderId: id().optional(), shipmentId: id().optional(), bundleId: id().optional(), companyId: id().optional() }),
  response: {
    200: output({
      /** The garments that have no label, of what was asked. */
      total: notMoney(z.number().int()),
      /** Labels that came after the check and are still to be looked at: where goods leave, nothing is done before both are 0. */
      toLook: z.number().int(),
      lines: z.array(
        output({
          /** On the floor: its order is only for named people, and this person is not named: what it is, is left out (quality/final/named-answer.ts). */
          onlyNamed: z.boolean().optional(),
          workOrder: output({ id: id(), number: z.string() }),
          style: output({ id: id(), code: z.string(), name: z.string() }),
          workOrderSizeId: id(),
          colourway: output({ code: z.string(), name: z.string() }),
          size: z.string(),
          tracking: z.enum(GARMENT_TRACKINGS),
          owed: z.number().int(),
          /** They left without one. */
          left: z.number().int(),
          /** Garments of the size without one, here or gone: "from elsewhere" is said of these at most. */
          unlabelled: z.number().int(),
          /** The printer did not print a label it was sent. */
          printerFailed: z.boolean(),
          serials: z.array(output({ id: id(), serial: z.string() })),
          /** "It has one from elsewhere": how many, why, when. */
          elsewhere: z.array(output({ id: id(), quantity: z.number().int(), reason: z.string(), at: instant() })),
          /** Went without their label, have it now, and nobody looked at it yet; and what was said of it today. */
          toLook: z.number().int(),
          /** Garments with a number of their own: which ones are to be looked at. */
          looks: z.array(output({ id: id(), serial: z.string() })),
          /** `by`: for the office; `mine`: this reader said it. */
          looked: z.array(output({ at: instant(), quantity: z.number().int(), by: z.string().nullable(), mine: z.boolean() })),
          may: output({ print: z.boolean(), elsewhere: z.boolean(), look: z.boolean() }),
        }),
      ),
    }),
  },
})

const owedPrinted = output({
  printed: z.number().int(),
  /** Some went to no printer: they are owed still. */
  problem: z.boolean(),
  /** One of them says its fibres in one language only, for its label has no room for the others: the office makes a taller one. */
  saysOnce: z.boolean().optional(),
  /** The sizes that print none now, and why. */
  waits: z.array(output({ workOrderSizeId: id(), label: z.enum(LABEL_WAITS), labelWhy: labelWhyOut.nullable() })),
  pdf,
})
export const withoutFibresContract = defineContract({
  params: z.object({ workOrderId: id() }),
  body: input({ reason: reason() }),
  response: { 200: output({ workOrderId: id(), labelTemplateId: id() }) },
})
export const printOwedContract = defineContract({
  body: input({ workOrderId: id(), workOrderSizeId: id().optional(), shipmentId: id().optional(), printerId: id().optional() }),
  response: { 200: owedPrinted },
})
export const elsewhereContract = defineContract({
  body: input({ workOrderSizeId: id(), bundleId: id().optional(), shipmentId: id().optional(), quantity: z.number().int().min(1).max(100_000).optional(), reason: reason() }),
  response: { 201: output({ id: id(), quantity: z.number().int() }) },
})
export const lookedContract = defineContract({
  /** `quantity`: as it stood on the card; `bundleId`, `shipmentId`: the card was of one basket, of one shipment. */
  body: input({ workOrderSizeId: id(), bundleId: id().optional(), shipmentId: id().optional(), quantity: z.number().int().min(1).max(100_000) }),
  response: { 200: output({ quantity: z.number().int(), at: instant() }) },
})
/** "Not good": printed again, with the reason; `serialIds`: which garments, of a style with a number for each. */
export const notGoodContract = defineContract({
  body: input({ workOrderSizeId: id(), bundleId: id().optional(), shipmentId: id().optional(), quantity: z.number().int().min(1).max(MAX_BATCH_LABELS), serialIds: z.array(id()).max(MAX_BATCH_LABELS).optional(), reason: reason(), printerId: id().optional() }),
  response: { 200: owedPrinted },
})
export const lookedUndoContract = defineContract({
  body: input({ workOrderSizeId: id(), at: instant() }),
  response: { 200: output({ quantity: z.number().int() }) },
})
export const elsewhereUndoContract = defineContract({
  params: input({ noteId: id() }),
  response: { 200: output({ quantity: z.number().int() }) },
})

const voidAnswer = output({ serial, cell, replayed: z.boolean() })

export const voidSerialContract = defineContract({
  params: serialParams,
  body: input({ reason: reason() }),
  response: { 200: voidAnswer, 201: voidAnswer },
})

export const workOrderSerialsContract = defineContract({
  params: workOrderParams,
  response: {
    200: output({
      workOrder: output({ id: id(), number: z.string(), batchNumber: z.string().nullable(), status, siteId: id() }),
      tracking: z.enum(GARMENT_TRACKINGS),
      /** BATCH: each cell's label jobs; null without print.view. */
      cells: z.array(cell.extend({ jobs: z.array(job).nullable() })),
      serials: z.array(serial),
      /** Every print and reprint, newest first. */
      log: z.array(
        output({
          entryId: id(),
          kind: z.enum(LABEL_LOG_KINDS),
          tracking: z.enum(GARMENT_TRACKINGS),
          workOrderSizeId: id(),
          colourwayCode: z.string(),
          size: z.string(),
          quantity: z.number().int(),
          batchNumber: z.string().nullable(),
          serials: z.array(z.string()),
          reason: z.string().nullable(),
          printerId: id().nullable(),
          postedBy: z.enum(['FLOOR', 'OFFICE', 'SYSTEM']),
          deviceId: id().nullable(),
          at: instant(),
        }),
      ),
    }),
  },
})
