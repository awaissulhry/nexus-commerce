import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { PRINT_AGAIN_REASONS, PRINT_PAGE_KINDS, SMALL_CHANGE_NOTE_MAX } from '@nexus/factory-domain/production/print-start/prints'

/**
 * "Print again" and the print sheet (owb- order workflow, S3 ss2 step 2.3; the Shape of build/briefs/owb-ss2.md + S3 lead settle
 * 09:13, FIXED: web A ss4 codes against it). No money, no customer name: the customer's CODE only.
 */

const orderParams = input({ orderId: id() })

export const printAgainContract = defineContract({
  params: orderParams,
  body: input({
    reason: z.enum(PRINT_AGAIN_REASONS),
    /** Required on SMALL_CHANGE (the floor reads it with the design). */
    note: z.string().trim().max(SMALL_CHANGE_NOTE_MAX).nullish(),
    /** owr-s3-6: `kind` MEASUREMENTS — the line's measurement page (page 1; a reader of measurements only); left out: its design page. */
    pages: z.array(input({ salesOrderLineId: id(), page: z.number().int().min(1).max(500), kind: z.enum(PRINT_PAGE_KINDS).optional() })).max(200),
    cards: z.array(input({ bundleId: id() })).max(2000),
  }),
  // owr-s3-fin2 (prototype app.js:165 "Printed again: N pages and N basket cards. … N baskets on the floor say “The design changed”."):
  response: { 201: output({ printId: id(), printNo: z.number().int(), solvedCalls: z.number().int(), pages: z.number().int(), cards: z.number().int(), changedBaskets: z.number().int() }) },
})

const step = output({ departmentNumber: z.number().int(), shortName: z.string(), name: z.string(), /** The name in the second language of the floor that sews it (factory-domain departments/card-names): one of the two, or none. */ nameUr: z.string().nullable(), nameIt: z.string().nullable(), tone: z.string(), icon: z.string() })

export const printSheetContract = defineContract({
  params: orderParams,
  /** Left out: the order's current sheet for "Print again" (every page, every ACTIVE basket card of its FIRST print). */
  querystring: input({ printId: id().optional(), /** The papers of the ONE piece made first (../one-first). */ firstPieceId: id().optional() }),
  response: {
    200: output({
      printId: id(),
      kind: z.enum(['FIRST', 'AGAIN']),
      printedAt: instant(),
      order: output({ number: z.string(), customerCode: z.string(), dueDate: z.string().nullable() }),
      pages: z.array(
        output({
          /** owb-ss-f1d (fix list 1): a design page, or the line's measurement page (a reader of measurements only; page 1). */
          kind: z.enum(['DESIGN', 'MEASUREMENTS']),
          salesOrderLineId: id(),
          label: z.string(),
          styleCode: z.string(),
          fileId: id(),
          page: z.number().int(),
          contentType: z.string(),
          /** What the page's code says: its own basket's code, else the work order's number (factory-domain print-start/page-code). */
          qr: z.string(),
          /** The number under the code: the basket's name, else the code. */
          codeWords: z.string(),
          workOrderNumber: z.string(),
          /** null: the usual place, top right, 20 mm. */
          placement: output({ xMm: z.number(), yMm: z.number(), sizeMm: z.number() }).nullable(),
          printNo: z.number().int(),
        }),
      ),
      cards: z.array(
        output({
          bundleId: id(),
          code: z.string(),
          basketNo: z.string(),
          pieces: z.number().int(),
          styleCode: z.string(),
          label: z.string(),
          /** Made to one person's measures: the label holds no size, the card says so in words. */
          toMeasure: z.boolean(),
          pictureFileId: id().nullable(),
          /** owb-ss-f1d (fix list 2): the picture's content type (a PDF is drawn from its first page); null with no picture. */
          pictureContentType: z.string().nullable(),
          customerCode: z.string(),
          dueDate: z.string().nullable(),
          printNo: z.number().int(),
          steps: z.array(step),
          /** Its garments left, or its work order is closed or cancelled: never printed again (S3 lead settle 09:13). */
          shipped: z.boolean(),
          /** owb-ss-lm2b: the order line it makes (Print again groups the baskets by piece); null: none. */
          salesOrderLineId: id().nullable(),
          /** owb-ss-lm2b: the floor said "Page lost or damaged" (an open PAPER help call of the basket): Print again marks it. */
          pageLost: z.boolean(),
        }),
      ),
    }),
  },
})

// ---- owb-ss2b: Place the scan code (the Shape of build/briefs/owb-ss2.md § owb-ss2b, FIXED) ------------------------------------------

const placementView = output({
  salesOrderLineId: id(),
  fileId: id(),
  page: z.number().int(),
  xMm: z.number(),
  yMm: z.number(),
  sizeMm: z.number(),
  version: z.number().int(),
  placedAt: instant(),
  placedBy: output({ name: z.string() }),
})

export const listPlacementsContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      placements: z.array(placementView),
      /**
       * owb-ss-f1d (fix list 13): the order's design pages for the same readers (the Factory designer on the order too, who never reads
       * the print-start preview): each goods line with a design file, its words and the file to draw.
       */
      /** owr-s3-25 (25A): `workOrderNumber` — the number the page's code WILL carry (its line's work order, once made); null: not made
       * yet, or a reader who does not print (the designer on the order) · `codeNumber` — what is written under the code (that number,
       * else the order's number and the line's place: print-start/store codeNumberOf). */
      pages: z.array(output({ salesOrderLineId: id(), label: z.string(), fileId: id(), contentType: z.string(), workOrderNumber: z.string().nullable(), codeNumber: z.string() })),
      /** The order was printed (its FIRST print): "Print this page again…" is offered to the people who print. */
      printed: z.boolean(),
      /**
       * owr-s3-6 (COVERAGE O2; prototype ui.js qrModal's Measurement-page switch): each goods line's measurement page (its newest
       * measurement sheet, page 1) and the places saved on them — body data: only for a reader of measurements (else both empty).
       */
      measurementPages: z.array(output({ salesOrderLineId: id(), label: z.string(), fileId: id(), contentType: z.string(), workOrderNumber: z.string().nullable(), codeNumber: z.string() })),
      measurementPlacements: z.array(placementView),
    }),
  },
})

export const savePlacementContract = defineContract({
  params: input({ orderId: id(), salesOrderLineId: id() }),
  body: input({
    fileId: id(),
    page: z.number().int().min(1).max(500),
    xMm: z.number().min(0).max(2000),
    yMm: z.number().min(0).max(2000),
    sizeMm: z.number().min(0).max(2000),
    pageWidthMm: z.number().max(2000),
    pageHeightMm: z.number().max(2000),
    /** The place's version as read (a second save moves it); left out for a new place. */
    version: z.number().int().min(1).optional(),
  }),
  response: { 200: placementView },
})

// ---- owr-s3-6 (COVERAGE O2): the scan code's place on a MEASUREMENT page (its own table: the design table keeps a code off body data) ----
export const saveMeasurementPlacementContract = defineContract({
  params: input({ orderId: id(), salesOrderLineId: id() }),
  body: input({
    /** The line's newest measurement sheet (the page the print draws). */
    fileId: id(),
    /** Its first page (the print draws page 1 of a measurement sheet). */
    page: z.number().int().min(1).max(500),
    xMm: z.number().min(0).max(2000),
    yMm: z.number().min(0).max(2000),
    sizeMm: z.number().min(0).max(2000),
    pageWidthMm: z.number().max(2000),
    pageHeightMm: z.number().max(2000),
    version: z.number().int().min(1).optional(),
  }),
  response: { 200: placementView },
})
