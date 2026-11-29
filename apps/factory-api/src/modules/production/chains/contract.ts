import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { departmentLook } from '../baskets/board-contract'

/**
 * Chains (owb- order workflow, S5 fl4 step 3; `_owb-fl-common.md` § 3 "fl4", settle 10). Garments, never money; no person.
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md row 31): the line's customers by CODE only (never a name) and its orders' pictures
 * (the head card's models; each lot's), as the reader may see them (the floor: only a picture shared with its site's floor).
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 30, 31; P/lines.js chainHead, chainMatrix, chainSteps): each lot's pieces and one
 * bundle's pieces, and the chain's order (its office number, its customer's CODE, its subject, its life word) — additive.
 * owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 30): the chain's order's customer NAME for the office (null on the floor) — additive.
 */

const pictureRef = output({ fileId: id(), src: z.string().nullable() })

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
      pictures: z.array(pictureRef),
      /**
       * owb-fl-lm11 (look rows 30, 31; P/lines.js chainHead "SEED-SO-0105 · …", "Team wear … · 96 pieces", the life chip): the ONE
       * sales order every lot shown belongs to — its office number, its customer's CODE (the floor never a name: owb-fl-lm13 `customerName`), its subject (its first order
       * request's, as the office's order page says it; null: none) and its life word (factory-domain sales/order-life). null: the
       * lots belong to no order, or to several (the head then says the line's name). No money.
       */
      order: output({
        salesOrderId: id(),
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
      steps: z.array(output({ operationId: id(), workOrderId: id(), name: z.string(), department: departmentLook.nullable(), waiting: z.number().int(), done: z.number().int(), slowest: z.boolean() })),
      lots: z.array(
        output({
          workOrderSizeId: id(),
          workOrderId: id(),
          /** The model: the style's code and the colourway's. */
          model: z.string(),
          size: z.string(),
          /** owb-fl-lm11 (look rows 30, 31: "0 / 12", "12 pieces"): the lot's pieces — the work order's garments in the cell. */
          quantity: z.number().int(),
          /**
           * owb-fl-lm11 ("+12", "bundles of 12"): one bundle's pieces — the usual size of the cell's ACTIVE bundles (factory-domain
           * baskets/board bundleSizeOf); null: no bundle made yet (the floor says "+ a bundle").
           */
          bundleSize: z.number().int().nullable(),
          perStep: z.array(output({ operationId: id(), done: z.number().int(), waiting: z.number().int() })),
          /** owb-fl-lm8: the lot's picture (its order's, as the reader may see it); null: none. */
          picture: pictureRef.nullable(),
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
