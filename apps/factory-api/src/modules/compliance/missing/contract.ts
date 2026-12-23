import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { PAPER_ACTS, PAPERS } from '@nexus/factory-domain/compliance/missing/rules'

/** The papers missing for what people ordered, and "Ask…" (./missing.ts, ./ask.ts). */

const missingPaper = output({
  paper: z.enum(PAPERS),
  /** What waits for it: the start of the work, the label, the shipment. */
  stops: z.array(z.enum(['PRODUCTION', 'LABELS', 'SHIPPING'])),
  /** It is good today and ends before the goods are needed. */
  endsBefore: z.boolean(),
  urgency: z.enum(['NOW', 'SOON', 'LATER']),
  /** The languages the signed paper is still needed in (declaration and leaflet). */
  languages: z.array(z.string()),
  /** The app made it already: it waits for the signature. */
  made: output({ documentId: id(), language: z.string(), at: instant() }).nullable(),
  /** Who may add it, by name (office people). */
  who: z.array(output({ id: id(), name: z.string() })),
  asked: output({ taskId: id(), who: z.string().nullable(), at: instant() }).nullable(),
  acts: z.array(z.enum(PAPER_ACTS)),
})

export const missingContract = defineContract({
  querystring: input({
    styleId: id().optional(),
    /** The papers of one order: only its own goods and days. */
    salesOrderId: id().optional(),
    /** The papers of goods nobody ordered yet, comma-separated (an order that is still being written), needed by `neededBy`. */
    styleIds: z
      .string()
      .max(2300)
      .transform((value) => value.split(',').map((part) => part.trim()).filter((part) => part !== ''))
      .pipe(z.array(id()).min(1).max(60))
      .optional(),
    neededBy: businessDate().optional(),
  }),
  response: {
    200: output({
      today: businessDate(),
      products: z.array(
        output({
          style: output({ id: id(), code: z.string(), name: z.string(), companyId: id().nullable() }),
          revision: output({ id: id(), revision: z.number().int() }).nullable(),
          /** The first day somebody waits for its goods. */
          day: businessDate().nullable(),
          /** The orders that wait, the first day first (their numbers only for who sees orders). */
          orders: z.array(output({ id: id(), number: z.string(), day: businessDate().nullable() })),
          ordersCount: z.number().int(),
          workOrdersCount: z.number().int(),
          papers: z.array(missingPaper),
        }),
      ),
      /** Products that are ordered and have every paper. */
      complete: z.number().int(),
      /** More products are ordered than were looked at. */
      more: z.boolean(),
    }),
  },
})

export const askPaperContract = defineContract({
  body: input({ styleId: id(), paper: z.enum(PAPERS), day: businessDate().optional() }),
  response: { 200: output({ taskId: id(), who: z.string(), already: z.boolean() }) },
})
