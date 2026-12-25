import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { notMoney } from '@nexus/factory-domain/money/marked'
import { CHECK_CLASSES } from '@nexus/factory-domain/production/print-start/checks'
import { PRINT_AGAIN_REASONS } from '@nexus/factory-domain/production/print-start/prints'

/**
 * "Print and start the work" (owb- order workflow, S3 ss2 step 2.2; the Shape of build/briefs/owb-ss2.md, FIXED: web A ss4 codes
 * against it). No money anywhere. A version is the ORDER's version as read. A refused print answers 409 with every problem as an
 * issue of the API's error envelope (`problem/<CODE>`, the words; S3 lead settle 09:13); a refusal of the order itself
 * `refusal/<CODE>` (PRINTED, NOT_CONFIRMED, SITE, BASKETS_*).
 */

const orderParams = input({ orderId: id() })

// owr-gh-s2-print-words (glitch hunt T8): `params` — the numbers of the words, so the window says them in its own language by the code;
// vid PR-17: and the names in them (a size, a range, a style code, the lines, a refusal's own words — factory-domain print-start/checks).
const problem = output({ code: z.string(), class: z.enum(CHECK_CLASSES), workOrderNumber: z.string().nullable(), product: output({ id: id(), code: z.string(), name: z.string().optional() }).optional(), words: z.string(), params: z.record(z.string(), z.union([z.number().int(), z.string()])).optional(), /** The words in both languages, where the server has them. */ said: output({ en: z.string(), it: z.string() }).optional(), /** Of a line made to one person's measures: for whom, by name; only for a reader of measurements. */ who: z.string().optional() })

/** `name`: only for who may open the order's files. */
const drawing = output({ files: z.array(output({ fileId: id(), name: z.string().nullable(), contentType: z.string() })), printedAt: instant().nullable() })
/** Which page of the approved drawing belongs to which product (./pages.ts). */
const drawingPagesView = output({
  files: z.array(output({ fileId: id(), name: z.string(), contentType: z.string(), /** A password on it, or damaged: no page can be taken out. */ locked: z.boolean(), /** When the customer said yes to it; null: a product's own design. */ yesAt: instant().nullable(), /** The products that can get a page of it. */ for: z.array(id()), /** A newer drawing has their yes for these. */ olderFor: z.array(id()), /** Its one page is filled in for these. */ fillFor: z.array(id()) })),
  /** The state these answers are about; the save sends it back. */
  seen: z.string(),
  lines: z.array(output({ salesOrderLineId: id(), seq: z.number().int(), label: z.string(), name: z.string(), /** For whom it is, for who may read it. */ who: z.string().nullable(), /** Of the product. */ code: z.string(), /** It has a design that was put on it by hand. */ own: z.boolean(), /** Its own design has several pages: one of them prints, never none. */ which: z.boolean(), page: output({ fileId: id(), page: z.number().int() }).nullable(), /** What it prints now; `before`: something could have changed it since. */ has: output({ fileId: id(), contentType: z.string(), before: z.boolean() }).nullable(), /** The last word of a person was that it has no page; `SAID`: and nothing changed since. */ none: z.enum(['SAID', 'BEFORE']).nullable() })),
})
export const drawingPagesContract = defineContract({ params: orderParams, response: { 200: drawingPagesView } })
export const setDrawingPagesContract = defineContract({ params: orderParams, body: z.strictObject({ /** The read's `seen`. */ seen: z.string().max(100), pages: z.array(z.strictObject({ salesOrderLineId: id(), fileId: id(), page: z.number().int().min(1).max(1000) })).max(200), /** These keep the page they have. */ keep: z.array(id()).max(200).optional(), /** These have no page. */ none: z.array(id()).max(200).optional(), /** For these a person said that the page of the older drawing is right. */ older: z.array(id()).max(200).optional() }), response: { 200: drawingPagesView } })
export const printDrawingContract = defineContract({ params: orderParams, body: z.strictObject({ fileIds: z.array(id()).min(1).max(100).optional() }), response: { 200: drawing } })

export const printStartPreviewContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      orderId: id(),
      version: z.number().int(),
      state: z.enum(['READY', 'PRINTED', 'NOT_CONFIRMED']),
      printedAt: instant().nullable(),
      /** The site switch: some making site makes its baskets at print. */
      basketsAtPrint: z.boolean(),
      /** null id: a work order the print will make. */
      workOrders: z.array(output({ workOrderId: id().nullable(), number: z.string().nullable(), styleCode: z.string(), pieces: z.number().int(), status: z.string().nullable() })),
      problems: z.array(problem),
      refused: z.boolean(),
      needsMaterialReason: z.boolean(),
      /**
       * owr-print-override, owr-ov-b1 (the override kit): the release's stops this person may pass, listed as warnings (BOM_GAP,
       * SIZE_RANGE, RELEASE_SCOPE, MEASUREMENTS): the start names them all in `override: { reason, codes }`.
       */
      overrideCodes: z.array(z.string()),
      /** count 0 when no making site makes baskets at print. */
      baskets: output({ count: z.number().int(), lines: z.array(output({ salesOrderLineId: id(), label: z.string(), baskets: z.number().int() })) }),
      pages: z.array(
        output({
          salesOrderLineId: id(),
          /** The line's place in the order. */
          seq: z.number().int(),
          label: z.string(),
          fileId: id().nullable(),
          pageCount: z.number().int().nullable(),
          placed: z.boolean(),
          /** owb-ss-lm2a: the design file's type (a PDF or a picture), null with no file. */
          contentType: z.string().nullable(),
          /** owb-ss-lm2a: the line's measurement page (its newest measurement sheet), only for a reader of measurements. */
          measurement: output({ fileId: id(), contentType: z.string() }).nullable(),
          /** owr-s3-25 (25A): the number the page's code WILL carry — the line's work order made already; null: the print makes it. */
          workOrderNumber: z.string().nullable(),
          /** owr-s3-25 (25A): what the window writes under the code — `workOrderNumber`, else the order's number and the line's place. */
          codeNumber: z.string(),
          /** The picture its basket cards carry: the product's own front in its colour; null: none (its design page is the picture then; never the order's picture). */
          picture: output({ fileId: id(), contentType: z.string() }).nullable(),
          /** What the product is called. */
          name: z.string(),
          /** Its page (./drawing.ts PageStands): of the approved drawing, or a design of its own; `BEFORE`: something could have changed it since; null: no page. */
          at: z.enum(['NOW', 'KEPT', 'BEFORE', 'OWN', 'OWN_BEFORE', 'WHICH']).nullable(),
          /** For whom the line is, for who may read it. */
          who: z.string().nullable(),
        }),
      ),
      placed: output({ done: z.number().int(), of: z.number().int() }),
      /** owb-ss-lm2a: the design still waits for the customer's yes (the window warns; it never stops the print). */
      /** The teams the order was given to, the one in charge first; empty: none yet. */
      teams: z.array(output({ name: z.string(), inCharge: z.boolean() })),
      /** The files the floor gets with this print, and what stays in the office (`stays`: why). `name`: only for who may open the order's files. */
      floorFiles: z.array(output({ fileId: id(), name: z.string().nullable(), contentType: z.string(), of: z.enum(['LINE', 'ORDER']), lineIds: z.array(id()), stays: z.enum(['PRICES', 'OTHER']).nullable() })),
      /** The approved drawing of the whole order, when a product has no page of its own: one press prints it (./drawing.ts). */
      drawing: drawing.nullable(),
      /** The order has an approved drawing, whose pages a person gives to the products (./pages.ts). */
      /** Drawings that came with the order, for a line that prints none or for the whole order: they do not print (./came-with.ts). Empty for who may not open the order's files. */
      cameWith: output({ files: z.array(output({ name: z.string(), line: z.number().int().nullable() })), more: z.number().int() }),
      drawingPages: z.boolean(),
      /** What this read asks about the drawing and its pages: the press sends it back, so that a tick is about these products and no other. */
      drawingSeen: z.string(),
      designWaits: z.boolean(),
      /** The customer was asked about the picture before this one, with a yes or without one. */
      designBefore: z.boolean(),
      /** owb-ss-lm2b: the last three prints again, newest first: when, who (an office name), why, the words, how many pages and cards. */
      printedAgain: z.array(output({ at: instant(), by: z.string().nullable(), reason: z.enum(PRINT_AGAIN_REASONS), note: z.string().nullable(), pages: z.number().int(), cards: z.number().int() })),
      /** owb-ss-lm2a: what the sample basket card prints — the customer's CODE, never the name; the due day. */
      card: output({ customerCode: z.string(), dueDate: z.string().nullable(), /** What the floor that sews it reads: the card prints no other language. */ floorLanguages: z.array(z.string()) }),
      /** The team the order goes to at the press: it has none yet, and its site has only this one; null: nothing is given by itself. */
      onlyTeam: output({ id: id(), name: z.string() }).nullable(),
      /** Prepared work orders that make another order too, by number: only this order's pieces leave them at the press (./divide.ts). */
      dividedFrom: z.array(z.string()),
    }),
  },
})

/** What of the material is missing for the order, by name (./materials.ts). Quantities in the material's own unit. */
export const materialsAtPrintContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      orderId: id(),
      planned: z.boolean(),
      missing: z.array(
        output({ itemId: id(), itemColourId: id().nullable(), name: z.string(), colour: z.string().nullable(), uom: z.string(), needed: z.string(), there: z.string(), missing: z.string(), toOrder: z.string(), comesOn: businessDate().nullable(), counted: z.boolean(), lines: z.array(z.number().int()),
          /** Of what is missing: it lies here for this order and waits for its check, in these lots (their ids, the first that came first). */
          waits: z.string(), waitsIn: z.array(id()) }),
      ),
      /** On its list and not counted for orders (planning/counted). */
      notCounted: z.array(output({ id: id(), name: z.string() })),
      /** Ordered in a leather its list of materials does not follow: `cut` is what is cut instead (none: the list has no leather). */
      leathers: z.array(output({ styleId: id(), name: z.string(), nameI18n: z.record(z.string(), z.string()).nullable(), cut: z.array(z.string()), lines: z.array(z.number().int()) })),
    }),
  },
})

/** What confirmed orders lack before their print, for who solves it (./needs). */
export const printNeedsContract = defineContract({
  response: {
    200: output({
      rows: z.array(
        output({
          kind: z.enum(['CUSTOMER_ASKS', 'PROTECTION', 'CERTIFICATE', 'PRODUCT', 'MATERIAL']),
          on: output({ id: z.string(), name: z.string() }),
          /** CUSTOMER_ASKS: what the customer asked, in both languages. */
          said: output({ en: z.string(), it: z.string() }).nullable(),
          /** MATERIAL: it stands on this order of ours, which did not go to the supplier yet. */
          written: output({ id: id(), number: z.string() }).nullable(),
          amount: notMoney(output({ quantity: z.string(), uom: z.string() }).nullable()), // of a material: 12.5 m²
          orders: z.array(output({ id: id(), number: z.string() })),
          count: z.number().int(),
          /** The print cannot start without it; a short material passes with a reason. */
          stopsPrint: z.boolean(),
          /** The reader may solve it; else they only learn that the print is stopped, and by what. */
          maySolve: z.boolean(),
          /** The roles that solve it, where the reader may not. */
          solvedBy: z.array(output({ key: z.string(), name: z.string() })),
        }),
      ),
    }),
  },
})

export const printAndStartContract = defineContract({
  params: orderParams,
  body: input({
    version: z.number().int().min(1).optional(),
    /** A material is short: the words of who starts anyway. A tick is enough: `MATERIAL` among the codes of `override`. */
    materialReason: z.string().trim().min(3).max(500).optional(),
    /** owr-ov-b1 (the override kit): the preview's `overrideCodes`, each with its tick, or with the reason where it needs words. */
    override: overrideField().optional(),
    /** The preview's `drawingSeen`. */
    drawingSeen: z.string().max(100).optional(),
    /** Not to the preview's `onlyTeam`: the order stays without a team. */
    noTeam: z.boolean().optional(),
  }),
  response: { 200: output({ printId: id(), orderId: id(), workOrders: z.array(output({ id: id(), number: z.string() })), baskets: z.number().int(), version: z.number().int() }) },
})

/** The start of the work taken back, until the first scan (./take-back.ts). */
export const takePrintBackContract = defineContract({
  params: orderParams,
  body: input({ version: z.number().int().min(1).optional(), /** Undo: the print of that press; left out: the last one that stands. */ printId: id().optional(), reason: z.string().trim().max(500).nullish() }),
  response: { 200: output({ orderId: id(), workOrders: z.number().int(), baskets: z.number().int() }) },
})
