import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { SCAN_SUBJECTS } from '@nexus/factory-domain/production/settings/monitoring'
import { departmentLook } from '../baskets/board-contract'
import { basketPictureView } from '../baskets/pictures-contract'

/**
 * Chains (owb- order workflow, S5 fl4 step 3; `_owb-fl-common.md` § 3 "fl4", settle 10). Garments, never money; no person.
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md row 31): the line's customers by CODE only (never a name) and its orders' pictures
 * (the head card's models; each lot's), as the reader may see them (the floor: only a picture shared with its site's floor).
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 30, 31; P/lines.js chainHead, chainMatrix, chainSteps): each lot's pieces and one
 * bundle's pieces, and the chain's order (its office number, its customer's CODE, its subject, its life word) — additive.
 * owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 30): the chain's order's customer NAME for the office (null on the floor) — additive.
 * owb-fl-lm16 (S5; LF look/S5.md row 30; P/lines.js chainSelBar): the office counts at a cell on someone's behalf — who it may count
 * for, and the count (one bundle, or every bundle left) — two office routes of their own, additive.
 */


const lineView = output({ id: id(), code: z.string(), name: z.string() })

export const chainsContract = defineContract({
  response: { 200: output({ lines: z.array(lineView.extend({ workOrders: z.number().int() })) }) },
})

export const chainContract = defineContract({
  params: input({ lineId: id() }),
  /** One step only (the floor's chain screen): its numbers and the lots' at it. */
  querystring: input({ operationId: id().optional() }),
  response: {
    200: output({
      line: lineView,
      /** owb-fl-lm8: the customers of the line's work orders, by CODE (distinct, as the work orders come); never a name. */
      customerCodes: z.array(z.string()),
      /** owb-fl-lm8: the pictures of the line's orders (distinct, at most CHAIN_PICTURES), as the reader may see them. */
      pictures: z.array(basketPictureView),
      /**
       * owb-fl-lm11 (look rows 30, 31; P/lines.js chainHead "SEED-SO-0105 · …", "Team wear … · 96 pieces", the life chip): the ONE
       * sales order every lot shown belongs to — its office number, its customer's CODE (the floor never a name: owb-fl-lm13 `customerName`), its subject (its first order
       * request's, as the office's order page says it; null: none) and its life word (factory-domain sales/order-life). null: the
       * lots belong to no order, or to several (the head then says the line's name). No money.
       */
      order: output({
        salesOrderId: id(),
        /** On the floor: its order is only for named people, and this person is not named: what the garment is and whose it is are left out (quality/final/named-answer.ts). */
        onlyNamed: z.boolean().optional(),
        number: z.string(),
        customerCode: z.string().nullable(),
        /**
         * owb-fl-lm13 (look row 30; P/lines.js chainHead `door === 'office'`): the customer's NAME — the office only, and only for a
         * customer the reader reaches; null on the floor (the floor keeps the code) and for a customer out of reach.
         */
        customerName: z.string().nullable(),
        subject: z.string().nullable(),
        life: z.enum(ORDER_LIFE),
      }).nullable(),
      // owr-s5-f2 (P floor.js:28, lines.js:30-31): + nameI18n — the step's own names by locale (Urdu over English on an Urdu floor).
      steps: z.array(output({ operationId: id(), workOrderId: id(), name: z.string(), nameI18n: z.record(z.string(), z.string()), department: departmentLook.nullable(), waiting: z.number().int(), done: z.number().int(), slowest: z.boolean() })),
      lots: z.array(
        output({
          workOrderSizeId: id(),
          /** On the floor: its order is only for named people, and this person is not named: what the garment is and whose it is are left out (quality/final/named-answer.ts). */
          onlyNamed: z.boolean().optional(),
          workOrderId: id(),
          /** The model: the style's code and the colourway's. */
          model: z.string(),
          /** owr-s5-20 step 11 (look W-8 (2b)): the model's NAME (the style's name: "Hoodie"); null: it has none. `model` stays the item label. */
          modelName: z.string().nullable(),
          size: z.string(),
          /** owb-fl-lm11 (look rows 30, 31: "0 / 12", "12 pieces"): the lot's pieces — the work order's garments in the cell. */
          quantity: z.number().int(),
          /**
           * owb-fl-lm11 ("+12", "bundles of 12"): one bundle's pieces — the usual size of the cell's ACTIVE bundles (factory-domain
           * baskets/board bundleSizeOf); null: no bundle made yet (the floor says "+ a bundle").
           */
          bundleSize: z.number().int().nullable(),
          perStep: z.array(output({ operationId: id(), done: z.number().int(), waiting: z.number().int() })),
          /** owb-fl-lm8: the lot's picture (baskets/pictures.ts); null: none. */
          picture: basketPictureView.nullable(),
        }),
      ),
    }),
  },
})

export const chainReportContract = defineContract({
  body: input({
    lineId: id(),
    operationId: id(),
    workOrderSizeId: id(),
    /** The phone's id for the "+12" (the scan's client scan id): a resent tap reports once. */
    clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.'),
  }),
  // `scan` null (owb-fl2): the basket had been moved back to this step by hand, so this Done moved it on (the second Done): no
  // scan, nothing to undo.
  response: {
    201: output({ scan: output({ id: id() }).nullable(), bundle: output({ id: id(), code: z.string(), quantity: z.number().int() }), operationId: id(), replayed: z.boolean() }),
    200: output({ scan: output({ id: id() }).nullable(), bundle: output({ id: id(), code: z.string(), quantity: z.number().int() }), operationId: id(), replayed: z.boolean() }),
  },
})

// ---- owb-fl-lm16: the office counts at a chain's cell on someone's behalf ----------------------------------------------------------

/**
 * GET /production/chains/:lineId/on-behalf (office; production.scan.behalf at the chain's site): who a count may name — the site's
 * people who may be named (their notice in force acknowledged; the reader's own worker left out) where the site names workers, the
 * chain's ACTIVE stations where it records the station. Names only for the holder of the right (as the floor's own picker). A 403
 * says the reader may not count here: the page then draws the cells read-only.
 */
export const chainBehalfContract = defineContract({
  params: input({ lineId: id() }),
  response: {
    200: output({
      subject: z.enum(SCAN_SUBJECTS),
      who: z.array(output({ id: id(), name: z.string() })),
    }),
  },
})

const reportedBundle = output({ scan: output({ id: id() }).nullable(), bundle: output({ id: id(), code: z.string(), quantity: z.number().int() }) })
const countAnswer = output({
  /** The bundles counted, in the order counted (a resend: the ones counted first). */
  reports: z.array(reportedBundle),
  /** Their pieces together. */
  pieces: z.number().int(),
  replayed: z.boolean(),
  /** "All done" stopped at a bundle the floor's checks refused (the ones before it stand): its code, words and fix; null: none. */
  stopped: output({ code: z.string(), message: z.string(), fix: z.string() }).nullable(),
})

/**
 * POST /production/chains/report-on-behalf (office; production.scan.behalf at the chain's site): "+12 (a bundle)" — the cell's next
 * bundle not yet reported at the step, reported in full — or "All done" — every bundle left, one report each, stopping at the first
 * refusal — through TODAY's REPORT (modules/production/scans reportFromOffice), naming the person (or the station) counted for, the
 * office person as who entered it. A first refusal is the scans' 409 (`refusal/<CODE>`); nothing left: `refusal/NOTHING_LEFT`.
 */
export const chainReportForContract = defineContract({
  body: input({
    lineId: id(),
    operationId: id(),
    workOrderSizeId: id(),
    /** The person counted for, where the site names workers. */
    workerId: id().optional(),
    /** The chain's station counted for, where the site records the station. */
    stationId: id().optional(),
    /** true: "All done" (every bundle left); absent: one bundle. */
    all: z.boolean().optional(),
    /** The office's id for this send: a resend counts nothing again (each bundle of "All done" is `<id>.<n>`). */
    clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.'),
  }),
  response: { 201: countAnswer, 200: countAnswer },
})

// ---- owr-s5-2 step 4 (R6 D1; look S5 row 30; P/lines.js chainSelBar "−12"): the office takes back its own count -----------------

const takenBack = output({
  /** The UNDO row that voids the count (the count stays, voided). */
  scan: output({ id: id() }),
  /** The count it takes back. */
  undoes: id(),
  replayed: z.boolean(),
})

/**
 * POST /production/chains/take-back-on-behalf (office; production.scan.behalf at the chain's site): "−12" — the office person's OWN
 * count on a chain's cell (./take-back.ts), right after it (the floor's Undo time) and while no later step took the bundle: an UNDO
 * row. Refused (409 `refusal/<CODE>`): NOT_YOURS (a worker's count, a team leader's entry, another office person's), UNDO_TOO_LATE,
 * NEXT_REPORTED, VOIDED_ALREADY, NOT_A_REPORT, WORK_ORDER_NOT_OPEN.
 */
export const chainTakeBackContract = defineContract({
  body: input({
    lineId: id(),
    /** The count's scan, from the count's answer. */
    scanId: id(),
    /** The office's id for this send: a resend takes back nothing again. */
    clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.'),
  }),
  response: { 201: takenBack, 200: takenBack },
})
