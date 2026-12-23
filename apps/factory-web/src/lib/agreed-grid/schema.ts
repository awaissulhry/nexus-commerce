import { z } from 'zod'

/**
 * owr-s4-3 — the agreed prices' read, as server A writes it (build/briefs/owr-s4-server-A.md § "Shape", FIXED): ONE sheet per customer
 * and year — its quantity steps (columns) and its rows (a product in a material, R19 a), each row one cell per step. Money = decimal
 * strings (`money.price`; a person without the price grain never gets this answer: the server is the wall). Both doors read the same
 * sheet; only the door's own calls differ (areas/finance/agreed-prices/api.ts, portal/customer/prices/agreed/api.ts).
 */

/** The row key: the product and its leather (the style's MATERIAL option value; null = a product without a leather). */
export const agreedRefSchema = z.object({ styleId: z.string(), materialValueId: z.string().nullable() })
export type AgreedRef = z.infer<typeof agreedRefSchema>

/** The server leaves a price out for a person who may not read prices: read as no price. */
const orNull = z
  .string()
  .nullish()
  .transform((price) => price ?? null)

export const agreedCellSchema = z.object({
  stepId: z.string(),
  priceId: z.string().nullable(),
  /** The price for one piece at this step (a decimal string), or null: no price yet. */
  price: orNull,
  /** AGREED (both said yes) · OFFER (the factory's price, waits for the customer's yes) · null (no price). */
  state: z.enum(['AGREED', 'OFFER']).nullable(),
  /** While a new price waits: the one agreed before, which counts until the customer says yes. */
  standing: z.string().nullable().optional(),
  /** The customer's open ask on this cell: a wished price (a decimal string) or none ("price asked"). */
  ask: z.object({ id: z.string(), wish: orNull, at: z.string() }).nullable(),
  version: z.number().nullable(),
  /** The customer's own read: a yes waits some seconds on it and can be taken back. */
  yesWaits: z.boolean().optional(),
})
export type AgreedCell = z.infer<typeof agreedCellSchema>

/** A quantity step: from how many pieces up to how many in one order (null = and more: the last step is open). */
export const agreedStepSchema = z.object({ id: z.string(), from: z.number(), upTo: z.number().nullable(), version: z.number() })
export type AgreedStep = z.infer<typeof agreedStepSchema>

export const agreedRowSchema = agreedRefSchema.extend({
  product: z.object({ code: z.string(), name: z.string(), picture: z.object({ fileId: z.string(), url: z.string() }).nullable() }),
  material: z.string().nullable(),
  cells: z.array(agreedCellSchema),
  linesUsing: z.number(),
})
export type AgreedRow = z.infer<typeof agreedRowSchema>

// owr-s4-ns-16b (no-stops 16-b): `productCode` — the product's code (the server sends it since then; an answer without it reads as before).
export const agreedChoiceSchema = agreedRefSchema.extend({ product: z.string(), productCode: z.string().optional(), material: z.string().nullable() })
export type AgreedChoice = z.infer<typeof agreedChoiceSchema>

export const agreedSheetSchema = z.object({
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  year: z.number(),
  currency: z.literal('EUR'),
  steps: z.array(agreedStepSchema),
  rows: z.array(agreedRowSchema),
  counts: z.object({ agreed: z.number(), offers: z.number(), asks: z.number() }),
  /** The last row's two pickers: every product + leather this customer may get a price for. */
  choices: z.array(agreedChoiceSchema),
})
export type AgreedSheet = z.infer<typeof agreedSheetSchema>

/** A write's answer: the customer's sheet as it is now. */
export const sheetAnswerSchema = z.object({ sheet: agreedSheetSchema })
