import { z } from 'zod'
import { bothWords, id, input, instant, output, overrideField } from '../../core/contracts'
import { money, notMoney } from '../../money/marked'
import { ORDER_LIFE } from '../../sales/order-life' // owb-pd1 1.1: the order's life word on "Where it is used"
import { filterTerm } from '../../views/filters/term' // N33
import { GARMENT_TRACKINGS } from '../../production/serials/rules'
import { localisedNames } from '../materials/contracts'
import { sizeCode } from '../sizes/contracts'
import { BODY_MEASURE_UNITS, MASTER_STATUSES } from '../sizes/rules'
import { COLOURWAY_CODE, COLOURWAY_CODE_RULE, MAX_COLOURWAYS } from './colourways'
import { COPY_NOTES, COPY_PARTS, COPYABLE_PARTS, OFFER_REASONS } from './copy'
import { REVISION_STATUSES } from './revisions'
import { MAX_RANGE_SIZES, PPE_CATEGORIES, PRODUCT_TYPES, STYLE_CODE, STYLE_CODE_RULE, STYLE_GENDERS, STYLE_STATUSES, STYLE_WARNINGS } from './rules'

/**
 * The style library's contracts (plan A1 D2; A2 SCR-040 "Styles", SCR-041 "Style › Overview & variants"): what
 * apps/factory-api's modules/product/styles accepts and answers for styles, colourways, SKUs and revision shells, and
 * what the web's typed client reads. Money only in a list row's `cost` (B-W2b-25), marked with the cost grain.
 */

const text = (max: number) => z.string().trim().min(1).max(max)
const version = () => z.number().int().min(1)
export const styleCode = () => z.string().trim().toUpperCase().regex(STYLE_CODE, { message: `Expected ${STYLE_CODE_RULE}.` })
export const colourwayCode = () => z.string().trim().toUpperCase().regex(COLOURWAY_CODE, { message: `Expected ${COLOURWAY_CODE_RULE}.` })

/** A colourway of a new style, or one added to a style. */
export const colourwayBody = input({
  code: colourwayCode(),
  name: text(120),
  /** The library colour of its main material. */
  colourId: id().nullish(),
  /** Its contrast panels, stitching and logos. */
  description: text(1000).nullish(),
})
export type ColourwayBody = z.output<typeof colourwayBody>

/** The fields a person types for a style, all optional on a change. */
const editable = {
  name: text(200),
  nameI18n: localisedNames().nullish(),
  description: text(4000).nullish(),
  productType: z.enum(PRODUCT_TYPES),
  season: text(20).nullish(),
  /** The brand it is made for (a party with the BRAND role); null: our own collection. */
  brandPartyId: id().nullish(),
  sizeScaleId: id(),
  /** The range: codes of the scale's sizes (put in the scale's order). */
  sizes: z.array(sizeCode()).max(MAX_RANGE_SIZES),
  /** The base (sample) size: one of `sizes`. */
  baseSize: sizeCode().nullish(),
  ppeCategory: z.enum(PPE_CATEGORIES),
  /** The harmonised standard with its edition ("EN 17092-4:2020"); none when not PPE. */
  ppeStandard: text(40).nullish(),
  /** The class it is made for (EN 17092: AAA … C, set by the part when left out; EN 13594: 1, 2, 1KP, 2KP). */
  ppeClass: text(20).nullish(),
  mtmAllowed: z.boolean(),
  measurementTemplateId: id().nullish(),
  /** W2a customs (PRD-018): the commodity code, HS 6, CN 8 or TARIC 10 digits (dots and spaces are taken out). */
  hsCode: text(20).nullish(),
  /** The country of origin, ISO 3166-1 alpha-2 ("IT"). */
  originCountry: z.string().trim().length(2).nullish(),
  /** The net mass of one garment in kilograms ("1.85"), above 0, at most 3 decimals. */
  netMassKg: text(20).nullish(),
  /** W2b (B-W2b-25): who it is cut for, apart from the CN code: MEN, WOMEN or UNISEX; null clears it. */
  gender: z.enum(STYLE_GENDERS).nullish(),
}

export const createStyleBody = input({
  /** The company it belongs to; left out or null: tenant-wide (made by every company of the tenant). */
  companyId: id().nullish(),
  code: styleCode(),
  ...editable,
  sizes: editable.sizes.optional(),
  ppeCategory: editable.ppeCategory.optional(),
  mtmAllowed: editable.mtmAllowed.optional(),
  // B-W2b-221 (PRD-008): its product type; what the body leaves out (the size scale included) it takes from the type's defaults.
  productTypeProfileId: id().nullish(),
  sizeScaleId: editable.sizeScaleId.optional(),
  colourways: z.array(colourwayBody).max(MAX_COLOURWAYS).optional(),
  /** Make the SKU matrix at once (default false: generate it later from the style page). */
  generateSkus: z.boolean().optional(),
  /**
   * false: the person leaves open if it protects its rider; somebody else says it later. Its type's own word and standard do not answer for them,
   * nor does a category beside it. Left out: the body's category, else its type's, else "not said yet".
   */
  protectionSaid: z.literal(false).optional(),
  /**
   * Made for the customer whose order or quote asks for it (`brandPartyId`): any customer then, also a plain one (a shop, a club, a rider), as at a
   * Confirm. Left out: a brand that a person picked.
   */
  ownCustomer: z.literal(true).optional(),
  /** Riding clothing made as "not protective": the reason of who keeps the declarations of conformity (./protection). */
  override: overrideField().optional(),
})
export type CreateStyleBody = z.output<typeof createStyleBody>

/** A change: only the fields sent change (null clears an optional one). Colourways and SKUs have their own routes. */
export const updateStyleBody = input(editable)
  .partial()
  .extend({
    /** The version the change was made on (COL-078). */
    version: version(),
    code: styleCode().optional(),
    /**
     * owr-s4-eb (the override kit; F10 W4 + BLOCKS.md E12): "Change anyway" with a reason — past SIZES_FROZEN (how a product with a
     * released revision is sized) and the edit rule's NEEDS_CHANGE_ORDER / EDIT_BLOCKED (product.styles.editRule.override); the audit keeps it.
     */
    override: overrideField().optional(),
  })
export type UpdateStyleBody = z.output<typeof updateStyleBody>

export const styleStatusBody = input({ version: version(), reason: text(500).optional() })

/**
 * How the garments of a style are numbered on their labels (Q31: both are built, a setting per style): BATCH = the
 * work order's batch number on every label; SERIAL = one serial per garment. It changes until the style's work orders
 * print their first garment label, give a serial or release a garment (rules `garmentTrackingRefusal`; the database's
 * factory_style_garment_tracking_guard holds the same rule).
 */
export const garmentTrackingBody = input({ version: version(), tracking: z.enum(GARMENT_TRACKINGS) })
export type GarmentTrackingBody = z.infer<typeof garmentTrackingBody>

export const updateColourwayBody = input({
  version: version(),
  /** Only while nothing uses the colourway (no SKU, BOM colour or order line). */
  code: colourwayCode().optional(),
  name: text(120).optional(),
  colourId: id().nullish(),
  description: text(1000).nullish(),
  /** ARCHIVED takes it out of new use (its SKUs go off); ACTIVE restores it (its SKUs in the range come back). */
  status: z.enum(MASTER_STATUSES).optional(),
})
export type UpdateColourwayBody = z.output<typeof updateColourwayBody>

/** Make a SKU for every colourway and size of the range that has none; `dryRun` only says which. */
export const generateSkusBody = input({ dryRun: z.boolean().optional() })
export type GenerateSkusBody = z.output<typeof generateSkusBody>

export const updateSkuBody = input({
  version: version(),
  /** GTIN-8, -12, -13 or -14 with its check digit (stored in its canonical form); null removes it. */
  gtin: z.string().trim().min(1).max(20).nullish(),
  /** One cell off (ARCHIVED) or on again (ACTIVE: only a colourway and size the style offers). */
  status: z.enum(MASTER_STATUSES).optional(),
})
export type UpdateSkuBody = z.output<typeof updateSkuBody>

export const createRevisionBody = input({
  /** What will change against the previous revision. */
  changeNote: text(2000).optional(),
  /** owr-s4-eb (BLOCKS.md E12): "Start anyway" past the edit rule (product.styles.editRule.override), with a reason. */
  override: overrideField().optional(),
})
export type CreateRevisionBody = z.output<typeof createRevisionBody>

const listOf = <Value extends string>(values: readonly Value[], what: string) =>
  z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value.trim() === '') return undefined
      const given = [...new Set(value.split(',').map((part) => part.trim().toUpperCase()))]
      if (given.some((entry) => !(values as readonly string[]).includes(entry))) {
        ctx.addIssue({ code: 'custom', message: `Expected ${what} from ${values.join(', ')}.` })
        return z.NEVER
      }
      return given as Value[]
    })

/** The style list's filters (SCR-040): a search over code, name and season; lists as `JACKET,TROUSERS`. */
export const listStylesQuery = input({
  q: z.string().trim().max(100).optional(),
  /** OPEN: DRAFT and ACTIVE. */
  status: z.enum([...STYLE_STATUSES, 'OPEN', 'ALL']).default('OPEN'),
  productType: listOf(PRODUCT_TYPES, 'product types'),
  /** owr-s4-f1 (finish row 1; B-W2b-221): only the styles of this product type of the factory's own (the list's type chips). */
  productTypeProfileId: id().optional(),
  ppeCategory: listOf(PPE_CATEGORIES, 'PPE categories'),
  season: z.string().trim().max(20).optional(),
  brandPartyId: id().optional(),
  sizeScaleId: id().optional(),
  mtmAllowed: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  /** true: a DRAFT revision is waiting for its release (SCR-040 "Waiting for release"); false: none is. */
  draftRevision: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  /**
   * owr-s4-14b (look SP-2; design prod.js:37, :48): only DRAFT products — true: those whose newest draft would release now (its release
   * gate has no blocker: "Ready for release"); false: the others ("Drafts", with things before release). Disjoint.
   */
  ready: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  /** true: "New from orders", the drafts that a customer's order or the portal made and nobody filled yet (product/new-product waiting.ts). */
  fromOrders: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  /** Exactly this company's styles and the tenant-wide ones. */
  companyId: id().optional(),
  // B-OL-033 (order lines plan, 18 F1): the style search for an order ("Add a style").
  /**
   * A sales order the person reads: only our own collection and that order's customer's own private-label styles (another
   * customer's never), of the order's company; each row then names its active colourways and whether the customer's price list
   * prices each one (`colourways`). An order the person may not see answers like an unknown one (404).
   */
  forOrder: id().optional(),
  // F-CT-S1 (customer terms lane, S1 — the brand wall): the style search of a customer's requirement.
  /**
   * A customer (party id) the person reads: only our own collection (no brand) and that customer's own private-label styles,
   * never another brand's. A customer the person may not see answers like an unknown one (404).
   */
  forCustomer: id().optional(),
  // owb-pd4s s.1 (S4 products; web A's "Who it is for"): our own range or the products made for a customer.
  /**
   * OUR_RANGE: the styles that name no customer (`brandPartyId` null); FOR_CUSTOMER: those made for one (`brandPartyId` set). Absent:
   * both. With every other filter (a customer's own `brandPartyId` narrows FOR_CUSTOMER further). The words are STYLE_FAMILIES' below
   * (written out here: a const declared later in this file is not there yet when this schema is built).
   */
  family: z.enum(['OUR_RANGE', 'FOR_CUSTOMER']).optional(),
  /** N33: the filter bar's term (views/filters/lists/products STYLE_FILTERS). */
  f: filterTerm(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
})
export type ListStylesQuery = z.output<typeof listStylesQuery>

// ---- answers ----------------------------------------------------------------------------------------------------------

const ref = output({ id: id(), code: z.string(), name: z.string() })

export const colourRef = output({ id: id(), code: z.string(), name: z.string(), hex: z.string().nullable() })

/** The colour library's filters (a colourway's main colour, SCR-041): a search over code and name. */
export const listColoursQuery = input({
  q: z.string().trim().max(100).optional(),
  status: z.enum([...MASTER_STATUSES, 'ALL']).default('ACTIVE'),
  /** Exactly this company's colours and the tenant-wide ones. */
  companyId: id().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
})
export type ListColoursQuery = z.output<typeof listColoursQuery>

/** A colour of the library, as a colourway picks it. */
export const colourRow = colourRef.extend({ companyId: id().nullable(), status: z.enum(MASTER_STATUSES) })
export type ColourRow = z.infer<typeof colourRow>

export const colourwayView = output({
  id: id(),
  code: z.string(),
  name: z.string(),
  colour: colourRef.nullable(),
  description: z.string().nullable(),
  status: z.enum(MASTER_STATUSES),
  version: z.number().int(),
  /** The range's sizes it has a SKU ON in (what the size grid offers for it). */
  offeredSizes: z.array(z.string()),
  /** Its SKUs, BOM colours or order lines name it: its code never changes. */
  inUse: z.boolean(),
  createdAt: instant(),
  updatedAt: instant(),
})
export type ColourwayView = z.infer<typeof colourwayView>

export const skuView = output({
  id: id(),
  colourwayId: id(),
  colourwayCode: z.string(),
  size: z.string(),
  sku: z.string(),
  gtin: z.string().nullable(),
  status: z.enum(MASTER_STATUSES),
  version: z.number().int(),
  /** Its colourway is active and its size in the range. */
  offered: z.boolean(),
  createdAt: instant(),
  updatedAt: instant(),
})
export type SkuView = z.infer<typeof skuView>

/** One cell of the colour x size grid: offered or not, and its SKU when it has one. */
export const matrixCell = output({
  size: z.string(),
  offered: z.boolean(),
  sku: output({ id: id(), sku: z.string(), gtin: z.string().nullable(), status: z.enum(MASTER_STATUSES), version: z.number().int() }).nullable(),
})

export const matrixView = output({
  /** The range, in the scale's order, with the labels the grid's columns show. */
  sizes: z.array(output({ code: z.string(), label: z.string() })),
  rows: z.array(output({ colourwayId: id(), code: z.string(), name: z.string(), status: z.enum(MASTER_STATUSES), cells: z.array(matrixCell) })),
  /** The SKU matrix was generated (the style has a SKU): changes of the range and colourways now move the SKUs. */
  generated: z.boolean(),
  /** Offered cells without a SKU. */
  missing: z.number().int(),
})
export type MatrixView = z.infer<typeof matrixView>

export const revisionView = output({
  id: id(),
  revision: z.number().int(),
  status: z.enum(REVISION_STATUSES),
  changeNote: z.string().nullable(),
  labelTemplateId: id().nullable(),
  releasedAt: instant().nullable(),
  releasedById: id().nullable(),
  version: z.number().int(),
  createdAt: instant(),
  createdById: id().nullable(),
  updatedAt: instant(),
})
export type RevisionView = z.infer<typeof revisionView>

const summary = {
  id: id(),
  companyId: id().nullable(),
  code: z.string(),
  name: z.string(),
  nameI18n: localisedNames().nullable(),
  productType: z.enum(PRODUCT_TYPES),
  season: z.string().nullable(),
  brand: ref.nullable(),
  sizeScale: ref,
  sizes: z.array(z.string()),
  baseSize: z.string().nullable(),
  ppeCategory: z.enum(PPE_CATEGORIES),
  /** False: nobody said yet if it protects its rider (kept as Category II meanwhile). */
  protectionSaid: z.boolean(),
  ppeStandard: z.string().nullable(),
  ppeClass: z.string().nullable(),
  mtmAllowed: z.boolean(),
  /** W2a customs and origin data (PRD-018; exports and Intrastat): null when not on record. */
  hsCode: z.string().nullable(),
  originCountry: z.string().nullable(),
  netMassKg: z.string().nullable(),
  /** W2b (B-W2b-25): who it is cut for (MEN, WOMEN, UNISEX), apart from the CN code; null when not on record. */
  gender: z.enum(STYLE_GENDERS).nullable(),
  status: z.enum(STYLE_STATUSES),
  version: z.number().int(),
  updatedAt: instant(),
  /** Its active colourways and its SKUs ON. */
  colourwayCount: z.number().int(),
  skuCount: z.number().int(),
  /** RELEASED: it has a current revision; DRAFT: one is being prepared; NONE. */
  revisionState: z.enum(['RELEASED', 'DRAFT', 'NONE']),
  /** The number of its RELEASED revision and of its open DRAFT one ("Rev 3 released · Rev 4 draft"); null: none. */
  releasedRevision: z.number().int().nullable(),
  draftRevision: z.number().int().nullable(),
  /** What the list's completeness column shows. */
  completeness: output({ colourways: z.boolean(), sizeRange: z.boolean(), baseSize: z.boolean(), skus: z.boolean(), releasedRevision: z.boolean() }),
}

/**
 * W2b (B-W2b-25; design styles.grid "Certificate coverage ('All covered' / '2 sizes not covered')"): the certificate
 * coverage of a list row, counted as the style's Compliance tab counts it (factory-domain product/compliance
 * `coverageCell`, `checkedCells`): the cells whose SKU is on, else every colourway × size of the range. NOT_REQUIRED: not
 * PPE; NO_CELLS: no colourway or no range yet; ALL_COVERED; GAPS: a cell not covered, expired or suspended.
 */
export const COVERAGE_STATES = ['NOT_REQUIRED', 'NO_CELLS', 'ALL_COVERED', 'GAPS'] as const
export const rowCoverage = output({
  state: z.enum(COVERAGE_STATES),
  cells: z.number().int(),
  covered: z.number().int(),
  /** Not covered, expired or suspended. */
  notCovered: z.number().int(),
  /** Covered, but the certificate ends soon (the Compliance tab's mark, product/compliance EXPIRING_SOON_DAYS). */
  expiringSoon: z.number().int(),
  /** The sizes of the range with a cell not covered, in the range's order. */
  sizesNotCovered: z.array(z.string()),
})
export type RowCoverage = z.infer<typeof rowCoverage>

/**
 * W2b (B-W2b-25; design styles.grid "Cost per garment (cost)"): what one garment costs, from the cost sheet of the style's
 * released revision (else its newest draft: an estimate) in the base size (else the range's first), across its active
 * colourways: the lowest and highest of the colourways whose every input is known; null when none is.
 */
export const rowCost = output({
  revision: z.number().int(),
  /** Figures of a draft revision (no released one yet). */
  estimate: z.boolean(),
  size: z.string(),
  currency: z.string(),
  lowest: z.string().nullable(),
  highest: z.string().nullable(),
  /** Every colourway's garment in that size has every input (prices, quantities, labour rates). */
  complete: z.boolean(),
})
export type RowCost = z.infer<typeof rowCost>

// ---- owb-pd1 (S4 products, step 1.2): what the list and the record add for the new Products face -------------------------
/** Our own range (the style names no customer) or made for one customer (its `brandPartyId`). */
export const STYLE_FAMILIES = ['OUR_RANGE', 'FOR_CUSTOMER'] as const
export type StyleFamily = (typeof STYLE_FAMILIES)[number]
/**
 * Where the list's margin comes from: KEPT — the style's own kept standard cost (its FROZEN StandardCost in force today); ROUGH
 * (owr-s4-5 step 2) — none kept, the rough standard cost of one piece typed on its product type (its own, else its parent's);
 * KIND — none of those, so the middle (median) of the kept standard costs of the other products of its kind (its product type
 * profile, else its product type).
 */
export const MARGIN_SOURCES = ['KEPT', 'ROUGH', 'KIND'] as const
export type MarginSource = (typeof MARGIN_SOURCES)[number]
/** One step of "How it is made" (design § 5q): the department with its names (a page says it in its own language), never the minutes. */
export const routeSummaryStep = output({ departmentId: id(), number: z.number().int(), name: z.string().nullish(), shortName: z.string(), nameI18n: z.record(z.string(), z.string()).nullish(), tone: z.string(), icon: z.string() })
export type RouteSummaryStep = z.infer<typeof routeSummaryStep>
// ---- end owb-pd1 1.2

/** A row of the style list (SCR-040). */
export const styleRow = output({
  ...summary,
  /**
   * W2b (B-W2b-25): the style's first picture (an AVAILABLE image among its files; the gallery chooses a main picture in
   * W2b-4), read with `GET /files/:fileId/download`; null without one, or without files.read over the style's company.
   */
  thumbnail: output({ fileId: id(), name: z.string(), contentType: z.string() }).nullable(),
  /** W2b (B-W2b-25): null without compliance.certificates.view over the style's company. */
  coverage: rowCoverage.nullable(),
  /** W2b (B-W2b-25): only with the cost grain (the API drops it otherwise), and null without costing.view over the style's company. */
  cost: money.cost(rowCost.nullable()),
  // B-OL-033: only with `forOrder` — the style's active colourways, and whether the order's customer's price list prices each one
  // (a yes or no, never the price: every reader of the search may know it).
  colourways: z.array(output({ id: id(), code: z.string(), name: z.string(), listPriced: notMoney(z.boolean()) })).optional(),
  // ---- owb-pd1 1.2 (S4 settle 1, 11): the Products list's new columns.
  /** The product type profile's name ("Hoodie", "Molded part"); null: none, the screen says the product type's word. */
  typeName: z.string().nullable(),
  /** What it is called beside its name, where only that says that it protects its rider (the shop's "boots"); else absent. */
  alsoCalled: z.string().optional(),
  /** "It does not protect" was said without a reason, and it can: who keeps the declarations answers once more (left out: no). */
  unsureNo: z.literal(true).optional(),
  family: z.enum(STYLE_FAMILIES),
  /**
   * owr-s5-f5a (PRODUCTS row 7; prototype prod.js:34 + :52): every order with this product the person may see (orders.view, or
   * orders.view.own and on them) but a cancelled or withdrawn one — Draft and Sent orders too; 0 without either right.
   */
  orders: z.number().int(),
  /**
   * The agreed prices: the lowest and highest price of the product on the CUSTOMER price lists in force today (EUR lists only,
   * the lists the person may see) and how many. Only with the price grain (the API drops it otherwise); null: none agreed.
   */
  agreedRange: money.price(output({ low: z.string(), high: z.string(), count: z.number().int(), currency: z.literal('EUR') }).nullable()),
  /**
   * The margin of the lowest agreed price, a share of the price in percent ("38.5000"), on the kept standard cost (KEPT) or the
   * rough standard of its kind (KIND). Only with the margin grain (factory-domain auth/grains; the API drops both otherwise), and
   * null without costing.view over the product's company, without an agreed price or without a cost to set against it.
   */
  marginPct: money.margin(z.string().nullable()),
  marginFrom: money.margin(z.enum(MARGIN_SOURCES).nullable()),
  // ---- end owb-pd1 1.2
})
export type StyleRow = z.infer<typeof styleRow>

/** The style record (SCR-041): identity, colourways, range, the colour x size SKUs and the revisions. */
export const styleView = output({
  ...summary,
  /**
   * W2b (B-W2b-25): the style it was copied from and that style's revision the copy took its parts from ("Copied from
   * GT-JKT-01 revision 3"); null when it is no copy, or was copied before W2b (its audit rows say it then).
   */
  copiedFrom: output({ styleId: id(), code: z.string(), name: z.string(), revisionId: id().nullable(), revision: z.number().int().nullable() }).nullable(),
  description: z.string().nullable(),
  /** "It does not protect" was said without a reason, and it can (as in the list); left out: no. */
  unsureNo: z.literal(true).optional(),
  measurementTemplate: ref.nullable(),
  /** How its garments are traced (PRD-025; Reg. (EU) 2016/425 art. 8(5)): by lot when PPE. */
  tracking: z.enum(['LOT', 'NONE']),
  /** How its garments are numbered on their labels (Q31): the batch number, or one serial per garment. */
  garmentTracking: z.enum(GARMENT_TRACKINGS),
  /** The range with each size's label and body measures. */
  range: z.array(
    output({
      code: z.string(),
      label: z.string().nullable(),
      status: z.enum(MASTER_STATUSES),
      bodyMeasures: z.record(z.string(), output({ min: z.string().nullable(), max: z.string().nullable(), unit: z.enum(BODY_MEASURE_UNITS) })).nullable(),
    }),
  ),
  colourways: z.array(colourwayView),
  matrix: matrixView,
  /** Every SKU of the style, also the ones outside the range or switched off. */
  skus: z.array(skuView),
  revisions: z.array(revisionView),
  warnings: z.array(output({ code: z.enum(STYLE_WARNINGS), message: z.string(), words: bothWords().optional() })),
  createdAt: instant(),
  createdById: id().nullable(),
  /**
   * owb-pd1 1.2: "How it is made" — the departments of the current revision's route in order (its RELEASED revision, else its
   * newest draft), for everyone who reads the product (sales and the designer too): the step's own department, else the one of
   * its kind (factory-domain production/departments/kinds); a step done outside (subcontract) and a step that repeats the one
   * before it are left out. Never the minutes.
   */
  routeSummary: z.array(routeSummaryStep),
  /**
   * owr-s4-15b (look round 3 C4: TYPE "Jacket" on the Overview, "Seed touring jacket" in the list, the PDF and the Tech pack cover): the
   * product type profile's name ("Molded part"), as the list row's `typeName`; null: none — every screen then says the kind's word
   * (factory-domain product/sheet/paper typeWordOf, ONE rule).
   */
  typeName: z.string().nullish(),
})
export type StyleView = z.infer<typeof styleView>

/** What generating the SKUs made (or, in a dry run, would make). */
export const generatedSkus = output({
  dryRun: z.boolean(),
  skus: z.array(output({ colourwayId: id(), colourwayCode: z.string(), size: z.string(), sku: z.string() })),
  style: styleView,
})
export type GeneratedSkus = z.infer<typeof generatedSkus>

// ---- copy a style (W2a, PRD-011) ---------------------------------------------------------------------------------------

/**
 * A copy of a style (design products.styles pop:styles.duplicate): a new style with its own code and name, a DRAFT linked
 * to its source, with the parts picked (./copy). The rest of its identity and its colourways are the source's.
 */
export const duplicateStyleBody = input({
  code: styleCode(),
  name: text(200),
  /** Left out: the source's season. */
  season: text(20).nullish(),
  /** Left out: the source's brand; null: our own collection. */
  brandPartyId: id().nullish(),
  /** The parts copied into the copy's revision 1 (BOM, ROUTING, LABELS), its made-to-measure set-up (MEASUREMENTS) and its pictures (PICTURES, B-W2b-236). */
  parts: z.array(z.enum(COPYABLE_PARTS)).max(COPYABLE_PARTS.length).default([]),
  /** The source revision the parts come from; left out: its released revision, else its newest. */
  fromRevisionId: id().optional(),
  /** The copy's first revision's change note; left out: "Copied from <code> revision <n>." */
  changeNote: text(2000).optional(),
  /** Make the copy's SKU matrix at once (default false). */
  generateSkus: z.boolean().optional(),
})
export type DuplicateStyleBody = z.output<typeof duplicateStyleBody>

export const duplicateOfferQuery = input({ fromRevisionId: id().optional() })
export type DuplicateOfferQuery = z.output<typeof duplicateOfferQuery>

const partOffer = output({
  part: z.enum(COPY_PARTS),
  /** It can be picked: the source has it and the caller may copy it. */
  available: z.boolean(),
  /** What it holds (BOM lines, routing steps); null where a count says nothing or the caller may not see it. */
  count: z.number().int().nullable(),
  /** Why it cannot be picked, in words; null when it can. */
  reason: z.string().nullable(),
  /** W2b (B-W2b-25): the same reason as a code (./copy OFFER_REASONS), for the screen's own words; null when it can. */
  reasonCode: z.enum(OFFER_REASONS).nullable(),
  /** The facts the reason's words name; null when it can be picked. */
  reasonFacts: output({
    style: z.string(),
    revision: z.number().int().nullable(),
    label: z.string().nullable(),
    labelRevision: z.number().int().nullable(),
    permission: z.string().nullable(),
    everyCompany: z.boolean(),
  }).nullable(),
})

/** What the Duplicate dialog offers for a style: its revisions' parts, and what a copy would leave out. */
export const duplicateOfferView = output({
  source: output({ id: id(), code: z.string(), name: z.string(), status: z.enum(STYLE_STATUSES) }),
  /** The revision the parts come from; null: the style has none yet. */
  revision: output({ id: id(), revision: z.number().int(), status: z.enum(REVISION_STATUSES) }).nullable(),
  parts: z.array(partOffer),
  /** The colourways a copy takes. */
  colourways: z.number().int(),
  /** Colourways made for one customer: a copy leaves them out. */
  customerColourways: z.number().int(),
  /** Range sizes archived in the scale since: the copy's range leaves them out. */
  droppedSizes: z.array(z.string()),
})
export type DuplicateOfferView = z.infer<typeof duplicateOfferView>

/** What a copy made. */
export const duplicatedView = output({
  style: styleView,
  /** The copy's revision 1 (DRAFT) with the parts; null when no BOM, routing or label was copied. */
  revision: revisionView.nullable(),
  copied: output({
    from: output({ styleId: id(), code: z.string(), revisionId: id().nullable(), revision: z.number().int().nullable() }),
    parts: z.array(z.enum(COPYABLE_PARTS)),
    colourways: z.number().int(),
    bomLines: z.number().int(),
    routingSteps: z.number().int(),
    label: z.boolean(),
    skus: z.number().int(),
    /** B-W2b-236 (SY3:01): the pictures copied (PICTURES picked); absent from answers made before. */
    pictures: z.number().int().optional(),
  }),
  /** What the copy left out, in words (an archived size, an archived library colour). */
  notes: z.array(z.string()),
  /** W2b (B-W2b-25): the same notes as codes with their facts (./copy COPY_NOTES), in the same order. */
  noteCodes: z.array(output({ code: z.enum(COPY_NOTES), sizes: z.array(z.string()), count: z.number().int().nullable(), colourway: z.string().nullable() })),
})
export type DuplicatedView = z.infer<typeof duplicatedView>

// ---- owb-pd1 (S4 products, step 1.1): where a product is used — the open order lines of a style ---------------------------
/**
 * How a made-to-measure line's measurement sheet stands (design § 5r "Riders' measurement sheets"): FILE — a measurement sheet
 * file sits on the line (a MEASUREMENTS file of the order line); TYPED — the rider's measurements are typed (its measurement
 * profile); MISSING — neither yet ("Not here yet"). A line in sizes has none (null).
 */
export const MEASUREMENT_SHEET_STATES = ['FILE', 'TYPED', 'MISSING'] as const
export type MeasurementSheetState = (typeof MEASUREMENT_SHEET_STATES)[number]

/**
 * GET /product/styles/:styleId/orders (owb-pd1 1.1): the open order lines of the product (orders not CANCELLED, CLOSED or
 * DELIVERED; no fee line), as far as the person sees orders (orders.view over company and customer; with only orders.view.own
 * the orders the person is on). Never a price. `totals` counts every open line the person sees; `lines` lists the newest 500.
 */
export const styleOrderLine = output({
  orderId: id(),
  orderNumber: z.string(),
  /** owr-s4-f11 (walk W6; prototype prod.js:80): the order's subject (S2's ONE rule, else the customer's reference); null: none. */
  subject: z.string().nullable().optional(),
  customer: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
  lineId: id(),
  /** The pieces the line still wants (its quantity less what was closed short). */
  quantity: z.number().int(),
  /** A line in sizes: "50 × 2 · 52 × 4" in the range's order; null for a made-to-measure line. */
  sizes: z.string().nullable(),
  /** The released revision the line is made to; null when the order fixes none. */
  revision: z.number().int().nullable(),
  measurement: z.enum(MEASUREMENT_SHEET_STATES).nullable(),
  /** The order's life (factory-domain sales/order-life: the nine words of every door). */
  life: z.enum(ORDER_LIFE),
})
export type StyleOrderLine = z.infer<typeof styleOrderLine>
/**
 * owr-s5-f5a (PRODUCTS row 7; prototype prod.js:34 `prodOrders`, :80, :85): one order the product is used in — every order but a
 * cancelled or withdrawn one, a Draft or Sent order (REQUEST) too. `number` null: a draft has none yet. `pieces`: its pieces of this
 * product. No money.
 */
export const styleUsedOrder = output({
  kind: z.enum(['ORDER', 'REQUEST']),
  id: id(),
  number: z.string().nullable(),
  /** The order's subject (S2's ONE rule, else the customer's reference); a Draft / Sent order's own; null: none. */
  subject: z.string().nullable(),
  customer: z.string().nullable(),
  pieces: z.number().int(),
  life: z.enum(ORDER_LIFE),
})
export const styleUsedView = output({
  /** Every order the person reads with this product but a cancelled or withdrawn one. */
  count: z.number().int(),
  /** The newest six, by when they were made. */
  orders: z.array(styleUsedOrder),
})
export type StyleUsedView = z.infer<typeof styleUsedView>
export type StyleUsedOrder = z.infer<typeof styleUsedOrder>

export const styleOrdersView = output({
  lines: z.array(styleOrderLine),
  /** Counts, no money ("total" is only the word). */
  totals: notMoney(output({ openOrders: z.number().int(), openPieces: z.number().int() })),
  /** owr-s5-f5a (row 7): Where it is used — every order but a cancelled or withdrawn one (lines and totals stay the OPEN ones). */
  used: styleUsedView,
})
export type StyleOrdersView = z.infer<typeof styleOrdersView>
// ---- end owb-pd1 1.1
