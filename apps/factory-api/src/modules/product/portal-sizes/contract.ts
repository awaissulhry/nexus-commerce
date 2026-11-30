import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { PPE_CATEGORIES, PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules'

/**
 * owb-pd4s s.3 (S4 products; design order-workflow-2026-11-25 § 5q "Customer": the size table of the range, how to measure, the
 * protectors — nothing to type): the customer's product Sizes in its portal catalogue. The shape is FIXED (web A's
 * portal/customer/catalogue/product/api.ts codes against it). No cost, no price, no revision, no route, no worker.
 * owr-s4-14b (item 10; design prod.js:81 portal "Materials"): + `materials`, the material names the customer's product sheet PDF
 * already prints (product/sheet materialsOf: the leathers, the main one first, else the main line's material) — names only.
 */

export const PROTECTOR_ZONE_LEVELS = ['LEVEL_2', 'LEVEL_1', 'NONE'] as const

export const catalogueSizesView = output({
  /** The product's main picture: its small preview (~320 px, the stripped copy), presigned for 60 seconds; null: none it may see. */
  picture: output({ fileId: id(), url: z.string() }).nullable(),
  /** SIZES: a range of sizes with a size table; MADE_TO_MEASURE: cut to each rider's measurements (no range). */
  mode: z.enum(['SIZES', 'MADE_TO_MEASURE']),
  /** The range, in its order. */
  sizes: z.array(z.string()),
  baseSize: z.string().nullable(),
  /** The size table of the newest RELEASED revision: one row per point, its value per size in millimetres (null: none). */
  points: z.array(output({ code: z.string(), name: z.string(), howTo: z.string().nullable(), values: z.record(z.string(), z.number().nullable()) })),
  /** Each protector zone of the product with its level (EN 1621): placed ones, and the usual zones of its kind with NONE. */
  protectors: z.array(output({ zone: z.string(), level: z.enum(PROTECTOR_ZONE_LEVELS) })),
  /** owr-s4-14b: the material names of the newest RELEASED revision (the sheet PDF's MATERIAL); empty: none chosen, or no released revision. */
  materials: z.array(z.string()),
  /**
   * owr-s4-20c (look round 4 SP-5 / W67 d: the page's sheet ≠ the PDF its "Download the sheet" gives; design prod.js:142-143 ONE paper):
   * the facts the customer's sheet PDF prints — the SAME read (product/sheet portalSheetOf), the web says them by the ONE facts function
   * (factory-domain product/sheet/paper sheetFactsOf, door portal) — and its two pictures' files (the PDF's Front and Back, walled for this
   * customer; null: an empty tile). Never a code, a revision, a customer's name (only `yours`) or a price.
   */
  sheet: output({
    /** The product's name as the customer reads it (the PDF's title and file name). */
    name: z.string(),
    productType: z.enum(PRODUCT_TYPES),
    /** Its product type's name ("Touring jacket"); null: none (the kind's word). */
    typeName: z.string().nullable(),
    /** The customer's own design ("Your design"), else the factory's range. */
    yours: z.boolean(),
    sizes: z.array(z.string()),
    madeToMeasure: z.boolean(),
    materials: z.array(z.string()),
    ppeCategory: z.enum(PPE_CATEGORIES).nullable(),
    ppeStandard: z.string().nullable(),
    ppeClass: z.string().nullable(),
    /** The factory's name for the foot ("<company> · no price on this page"); null: none. */
    companyName: z.string().nullable(),
    front: id().nullable(),
    back: id().nullable(),
  }),
})
export type CatalogueSizesView = z.infer<typeof catalogueSizesView>

/** GET /portal/catalogue/:styleId/sizes (the customer's portal session). */
export const catalogueSizesContract = defineContract({
  params: input({ styleId: z.string().min(1).max(64) }),
  response: { 200: catalogueSizesView },
})
