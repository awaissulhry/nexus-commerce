import { z } from 'zod'
import type { ApiClient } from '../../../../../lib/api/client'
import { fileLink } from '../../../../warehouse/shipments/api'
import { presignedBytes } from '../../../../warehouse/shipments/files'

/**
 * owb-ss4 (S3 web A; settles L1, L6, L7, L8; server Shape build/briefs/owb-ss2.md § Shape, FIXED) — the calls of **Print and start the
 * work** and **Print again**: the preview (what prints, the work orders it makes and starts, the problems in words, the basket cards or
 * "at cutting on this site", how many pages have their code placed), the ONE start, a print again, and the print sheet of a print (the
 * design pages with the work order number as QR at its place, the basket cards with the BN code, the customer CODE — never a name, never
 * a price). Every answer is checked (zod; unknown fields are dropped).
 */

const enc = encodeURIComponent

export const CHECK_CLASSES = ['STRUCTURE', 'LAW', 'MONEY', 'HOLD', 'WARN'] as const
export type CheckClass = (typeof CHECK_CLASSES)[number]

// owr-gh-s2-print-words (glitch hunt T8): `params` — the numbers of the words (SIZES_TO_FOLLOW: line, count; BASKETS: count, max); vid PR-17:
// and the names in them (SIZE_RANGE: line, size, range; MAKING_SITE: style; SAME_SIZE_TWICE: style, lines, size; WORK_ORDERS: style, cause);
// FR-2: MAKING_SITE_INACTIVE: style; REVISION_OBSOLETE: style, revision.
export const problemSchema = z.object({ code: z.string(), class: z.enum(CHECK_CLASSES), workOrderNumber: z.string().nullable(), /** The product it is about. */ product: z.object({ id: z.string(), code: z.string(), name: z.string().optional() }).optional(), words: z.string(), params: z.record(z.string(), z.union([z.number(), z.string()])).optional(), /** The words in both languages, where the server has them: they win. */ said: z.object({ en: z.string(), it: z.string() }).optional(), /** For whom the line is, by name; absent: nobody can say, or this reader may not know. */ who: z.string().optional() })
export type PrintProblem = z.infer<typeof problemSchema>

export const previewSchema = z.object({
  orderId: z.string(),
  version: z.number(),
  state: z.enum(['READY', 'PRINTED', 'NOT_CONFIRMED']),
  printedAt: z.string().nullable(),
  /** The site switch (ProductionSettings.basketsAtPrint): off → the cards print at cutting on this site. */
  basketsAtPrint: z.boolean(),
  /** A null id: the work order will be made. */
  workOrders: z.array(z.object({ workOrderId: z.string().nullable(), number: z.string().nullable(), styleCode: z.string(), pieces: z.number(), status: z.string().nullable() })),
  problems: z.array(problemSchema),
  refused: z.boolean(),
  needsMaterialReason: z.boolean(),
  /**
   * owr-print-override, owr-ov-b1 (the override kit): the release's stops this person may pass, listed as warnings (BOM_GAP, SIZE_RANGE,
   * RELEASE_SCOPE, MEASUREMENTS): the one reason field asks why, and the start names them in `override: { reason, codes }`.
   */
  overrideCodes: z.array(z.string()).default([]),
  /** count 0 while the switch is off. */
  baskets: z.object({ count: z.number(), lines: z.array(z.object({ salesOrderLineId: z.string(), label: z.string(), baskets: z.number() })) }),
  pages: z.array(
    z.object({
      salesOrderLineId: z.string(),
      /** The line's place in the order. */
      seq: z.number().optional(),
      label: z.string(),
      fileId: z.string().nullable(),
      pageCount: z.number().nullable(),
      placed: z.boolean(),
      /** owb-ss-lm2a: the design file's type (a PDF or a picture); null with no file. */
      contentType: z.string().nullable().default(null),
      /** owb-ss-lm2a: the line's measurement page, only for a reader of measurements (it prints after the design page). */
      measurement: z.object({ fileId: z.string(), contentType: z.string() }).nullable().default(null),
      /** owr-s3-25 (25A): the number the page's code WILL carry (its line's work order, once made); null: the print makes it. */
      workOrderNumber: z.string().nullable().optional(),
      /** owr-s3-25 (25A): what the window writes under the code: that number, else the order's number and the line's place. */
      codeNumber: z.string().optional(),
      /** Of a piece without a design page: its product's picture, as its basket cards carry it; null: the design page is the card's picture too, or none. */
      picture: z.object({ fileId: z.string(), contentType: z.string() }).nullable().optional(),
      /** What the product is called. */
      name: z.string().optional(),
      /** Its page: of the approved drawing, or a design of its own; `BEFORE`: something could have changed it since; null: no page. */
      at: z.enum(['NOW', 'KEPT', 'BEFORE', 'OWN', 'OWN_BEFORE', 'WHICH']).nullable().optional(),
      /** For whom the line is, for who may read it. */
      who: z.string().nullable().optional(),
    }),
  ),
  /** The files the floor gets with this print, and why one stays in the office. */
  floorFiles: z.array(z.object({ fileId: z.string(), name: z.string().nullable(), of: z.enum(['LINE', 'ORDER']), lineIds: z.array(z.string()), stays: z.enum(['PRICES', 'OTHER']).nullable() })).default([]),
  placed: z.object({ done: z.number(), of: z.number() }),
  /** owb-ss-lm2a: the design still waits for the customer's yes ("You can print now"). */
  /** The approved drawing of the whole order, when a product has no page of its own: one press prints it. */
  drawing: z.object({ files: z.array(z.object({ fileId: z.string(), /** null: this person may not open it. */ name: z.string().nullable(), contentType: z.string() })), printedAt: z.string().nullable() }).nullable().default(null),
  /** The order has an approved drawing, and this window's door gives each product its page of it. */
  drawingPages: z.boolean().default(false),
  /** Drawings that came with the order and do not print; `more`: so many are not named. */
  cameWith: z.object({ files: z.array(z.object({ name: z.string(), line: z.number().nullable() })), more: z.number() }).default({ files: [], more: 0 }),
  /** What this read asks about the drawing and its pages: the press sends it back. */
  drawingSeen: z.string().optional(),
  designWaits: z.boolean().default(false),
  designBefore: z.boolean().default(false),
  /** The teams the order was given to, the one in charge first; empty: none yet; absent: an older read says nothing. */
  teams: z.array(z.object({ name: z.string(), inCharge: z.boolean() })).optional(),
  /** owb-ss-lm2b: Print again's "Printed again before": the last three prints again, newest first. */
  printedAgain: z.array(z.object({ at: z.string(), by: z.string().nullable(), reason: z.enum(['LOST', 'DAMAGED', 'SMALL_CHANGE', 'ONE_MORE_COPY']), note: z.string().nullable(), pages: z.number(), cards: z.number() })).default([]),
  /** owb-ss-lm2a: what the sample basket card prints: the customer's CODE, never the name; the due day. */
  card: z.object({ customerCode: z.string(), dueDate: z.string().nullable(), /** The languages of the floor that sews it. */ floorLanguages: z.array(z.string()).default([]) }).nullable().default(null),
  /** The team the order goes to at the press (it has none, and its site has only this one); null: nothing is given by itself. */
  onlyTeam: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  /** Prepared work orders that make another order too: that one stays prepared. */
  dividedFrom: z.array(z.string()).optional(),
})
export type PrintPreview = z.infer<typeof previewSchema>

/** Print and start the work: the preview (production.print.start). */
export function printStartPreview(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<PrintPreview> {
  return api.get(`/production/orders/${enc(orderId)}/print-start`, { schema: previewSchema, signal })
}

/** Which page of the approved drawing belongs to which product: the files, and each product with the page it has (`own`: a design put on it by hand). */
const drawingPagesSchema = z.object({
  /** The state these answers are about: the save sends it back. */
  seen: z.string().default(''),
  files: z.array(z.object({ fileId: z.string(), name: z.string(), contentType: z.string(), /** No page can be taken out of it. */ locked: z.boolean().default(false), /** When the customer said yes to it; null: a product's own design. */ yesAt: z.string().nullable().default(null), /** The products that can get a page of it. */ for: z.array(z.string()).default([]), /** A newer drawing has their yes for these. */ olderFor: z.array(z.string()).default([]), /** Its one page is filled in for these. */ fillFor: z.array(z.string()).default([]) })),
  lines: z.array(
    z.object({
      salesOrderLineId: z.string(),
      seq: z.number(),
      label: z.string(),
      name: z.string(),
      /** For whom the line is; null: nobody said, or this person may not read it. */
      who: z.string().nullable().default(null),
      code: z.string().default(''),
      own: z.boolean(),
      /** Its own design has several pages: one of them prints, never none. */
      which: z.boolean().default(false),
      page: z.object({ fileId: z.string(), page: z.number() }).nullable(),
      /** What it prints now; `before`: something could have changed it since. */
      has: z.object({ fileId: z.string(), contentType: z.string(), before: z.boolean() }).nullable().default(null),
      /** The last word of a person was that it has no page; `SAID`: and nothing changed since. */
      none: z.enum(['SAID', 'BEFORE']).nullable().default(null),
    }),
  ),
})
export type DrawingPages = z.infer<typeof drawingPagesSchema>
export const readDrawingPages = (api: ApiClient, orderId: string): Promise<DrawingPages> => api.get(`/production/orders/${enc(orderId)}/drawing-pages`, { schema: drawingPagesSchema })
/** What a person said, product by product: a page, "it keeps the page it has", or "it has none". */
export interface SaidPages {
  readonly seen: string
  readonly pages: readonly { readonly salesOrderLineId: string; readonly fileId: string; readonly page: number }[]
  readonly keep: readonly string[]
  readonly none: readonly string[]
  /** For these the page of an older drawing is right, though a newer one has the customer's yes. */
  readonly older: readonly string[]
}
export const saveDrawingPages = (api: ApiClient, orderId: string, said: SaidPages, idempotencyKey: string): Promise<DrawingPages> =>
  api.request('PUT', `/production/orders/${enc(orderId)}/drawing-pages`, { body: said, schema: drawingPagesSchema, idempotencyKey })

/** The approved drawing goes to the printer: the order's history keeps it, and no door of the print asks for it any more. */
export const keepDrawingPrinted = (api: ApiClient, orderId: string, fileIds: readonly string[], idempotencyKey: string): Promise<{ readonly printedAt: string | null }> =>
  api.post(`/production/orders/${enc(orderId)}/print-drawing`, { body: { fileIds }, schema: z.object({ printedAt: z.string().nullable() }), idempotencyKey })

/** What of the material is missing for the order, by name (read apart: the window opens without waiting for it). */
export const materialsSchema = z.object({
  orderId: z.string(),
  /** false: the products have no released list of materials — nobody can say what is short. */
  planned: z.boolean(),
  missing: z.array(
    z.object({
      itemId: z.string(),
      itemColourId: z.string().nullable(),
      name: z.string(),
      colour: z.string().nullable(),
      uom: z.string(),
      needed: z.string(),
      there: z.string(),
      missing: z.string(),
      toOrder: z.string(),
      comesOn: z.string().nullable(),
      /** false: nobody ever counted it at this site, so nobody knows whether it lies there. */
      counted: z.boolean(),
      lines: z.array(z.number()),
      /** Of what is missing: here for this order, and only its check is missing; `waitsIn` its lots, the oldest first. */
      waits: z.string().default('0'),
      waitsIn: z.array(z.string()).default([]),
    }),
  ),
  notCounted: z.array(z.object({ id: z.string(), name: z.string() })),
  leathers: z.array(z.object({ styleId: z.string(), name: z.string(), nameI18n: z.record(z.string(), z.string()).nullable(), cut: z.array(z.string()), lines: z.array(z.number()) })).default([]),
})
export type MaterialsRead = z.infer<typeof materialsSchema>
export const readPrintMaterials = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<MaterialsRead> => api.get(`/production/orders/${enc(orderId)}/print-start/materials`, { schema: materialsSchema, signal })

const firstPieceSchema = z.object({ piece: z.object({ step: z.enum(['MAKING', 'WAITS', 'YES', 'CHANGE']).nullable(), label: z.string(), size: z.string(), note: z.string().nullable() }).nullable() })
export interface FirstPiece {
  readonly step: 'MAKING' | 'WAITS' | 'YES' | 'CHANGE'
  readonly label: string
  readonly size: string
  /** What the customer wants changed, as the office heard it. */
  readonly note: string | null
}
/** The one piece of the order that is made first (Production's own read), while the rest waits; null: none, or the rest is started. */
export const readFirstPiece = async (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<FirstPiece | null> => {
  const { piece } = await api.get(`/production/orders/${enc(orderId)}/one-first`, { schema: firstPieceSchema, signal })
  return piece && piece.step ? { step: piece.step, label: piece.label, size: piece.size, note: piece.note } : null
}

export interface StartBody {
  readonly version: number
  /** The preview's `drawingSeen`: which products the person read about. */
  readonly drawingSeen?: string
  /** Every stop the person goes past: `ticked` those with a tick, the others with the words. */
  readonly override?: { readonly reason: string; readonly codes: readonly string[]; readonly ticked?: readonly string[] }
  /** Not to the preview's `onlyTeam`: the order stays without a team. */
  readonly noTeam?: true
}

export const startedSchema = z.object({ printId: z.string(), orderId: z.string(), workOrders: z.array(z.object({ id: z.string(), number: z.string() })), baskets: z.number(), version: z.number() })
export type Started = z.infer<typeof startedSchema>

/** Print and start the work: ONE command per order (409 with the problems in words when refused; then the preview says them again). */
export function printAndStart(api: ApiClient, orderId: string, body: StartBody, idempotencyKey: string): Promise<Started> {
  return api.post(`/production/orders/${enc(orderId)}/print-and-start`, { body, schema: startedSchema, idempotencyKey })
}

export const AGAIN_REASONS = ['LOST', 'DAMAGED', 'SMALL_CHANGE', 'ONE_MORE_COPY'] as const
export type AgainReason = (typeof AGAIN_REASONS)[number]

/** owr-s3-6: a printed page is a line's design page or its measurement page (factory-domain production/print-start PRINT_PAGE_KINDS). */
export const PAGE_KINDS = ['DESIGN', 'MEASUREMENTS'] as const
export type PageKind = (typeof PAGE_KINDS)[number]

export interface AgainBody {
  readonly reason: AgainReason
  /** Required on SMALL_CHANGE (≤ 140): the floor reads it on the basket ("The design changed: …"). */
  readonly note?: string
  /** owr-s3-6 (COVERAGE O3): `kind` MEASUREMENTS — the line's measurement page (page 1); left out: a design page. */
  readonly pages: readonly { readonly salesOrderLineId: string; readonly page: number; readonly kind?: 'MEASUREMENTS' }[]
  readonly cards: readonly { readonly bundleId: string }[]
}

// owr-s3-fin2 (finish audit row 49; prototype app.js:165): the pages and cards printed, the baskets that now say "The design changed"
// (absent from an older server: 0)
export const againSchema = z.object({ printId: z.string(), printNo: z.number(), solvedCalls: z.number(), pages: z.number().catch(0), cards: z.number().catch(0), changedBaskets: z.number().catch(0) })
export type Again = z.infer<typeof againSchema>

/** Print again: the SAME codes, nothing starts (production.print.start). */
export function printAgain(api: ApiClient, orderId: string, body: AgainBody, idempotencyKey: string): Promise<Again> {
  return api.post(`/production/orders/${enc(orderId)}/prints`, { body, schema: againSchema, idempotencyKey })
}

export const sheetStepSchema = z.object({ departmentNumber: z.number(), shortName: z.string(), name: z.string(), nameUr: z.string().nullable(), nameIt: z.string().nullable().default(null), tone: z.string(), icon: z.string() })
export const sheetPageSchema = z.object({
  /** owb-ss-f1d (fix list 1): a design page, or the line's measurement page (sent to a reader of measurements only). */
  kind: z.enum(['DESIGN', 'MEASUREMENTS']).optional(),
  salesOrderLineId: z.string(),
  label: z.string(),
  styleCode: z.string(),
  fileId: z.string(),
  page: z.number(),
  contentType: z.string(),
  /** What the page's code says: its own basket's code, else the work order's number. */
  qr: z.string(),
  /** The number under the code: the basket's name, else the code (an older server: the work order's number). */
  codeWords: z.string().optional(),
  workOrderNumber: z.string(),
  /** null: the usual place (top right, 12.5 % of the page's width: the design's, place/model usualPlaceOf). */
  placement: z.object({ xMm: z.number(), yMm: z.number(), sizeMm: z.number() }).nullable(),
  printNo: z.number(),
})
export const sheetCardSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  basketNo: z.string(),
  pieces: z.number(),
  styleCode: z.string(),
  label: z.string(),
  /** Made to one person's measures: the label holds no size, the card says it in words. */
  toMeasure: z.boolean().optional(),
  pictureFileId: z.string().nullable(),
  /** owb-ss-f1d (fix list 2): the picture's content type — a PDF picture is drawn from its first page. */
  pictureContentType: z.string().nullable().optional(),
  customerCode: z.string(),
  dueDate: z.string().nullable(),
  printNo: z.number(),
  steps: z.array(sheetStepSchema),
  /** Not in the Shape: when the server says it, a shipped basket's card is never offered again (L7). */
  shipped: z.boolean().optional(),
  /** owb-ss-lm2b: the order line it makes (Print again counts the baskets of each piece). */
  salesOrderLineId: z.string().nullable().optional(),
  /** owb-ss-lm2b: the floor said "Page lost or damaged" (an open PAPER help call): Print again marks it and knows "Lost". */
  pageLost: z.boolean().optional(),
})
export const sheetSchema = z.object({
  printId: z.string(),
  kind: z.enum(['FIRST', 'AGAIN']),
  printedAt: z.string(),
  order: z.object({ number: z.string(), customerCode: z.string(), dueDate: z.string().nullable() }),
  pages: z.array(sheetPageSchema),
  cards: z.array(sheetCardSchema),
})
export type PrintSheetAnswer = z.infer<typeof sheetSchema>
export type SheetPage = PrintSheetAnswer['pages'][number]
export type SheetCard = PrintSheetAnswer['cards'][number]

/**
 * The print sheet of a print. Without `printId` (Print again's list of cards): the order's first print, as the server picks it — an
 * ask to the server (the Shape names `printId` only).
 */
/** `firstPieceId`: the papers of the one piece that is made first (its order is not printed yet). */
export function printSheet(api: ApiClient, orderId: string, printId: string | null, signal?: AbortSignal, firstPieceId?: string | null): Promise<PrintSheetAnswer> {
  return api.get(`/production/orders/${enc(orderId)}/print-sheet`, { query: { printId: printId ?? undefined, firstPieceId: firstPieceId ?? undefined }, schema: sheetSchema, signal })
}

/** A stored file's bytes (a mockup PDF): the generic files route (files.read), then the store. */
export async function fileBytes(api: ApiClient, fileId: string): Promise<Uint8Array> {
  return presignedBytes(await fileLink(api, fileId))
}

/**
 * A stored picture's address for an `<img>`: its bytes read with the store's own headers (the store through this app's /api when local),
 * kept as an object address for the life of the page (a print sheet holds a few).
 */
export async function fileAddress(api: ApiClient, fileId: string): Promise<string> {
  const bytes = await fileBytes(api, fileId)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return URL.createObjectURL(new Blob([copy]))
}

// ---- owb-ss4b: Place the scan code (server owb-ss2b) ----------------------------------------------------------------------------

export const placementSchema = z.object({
  salesOrderLineId: z.string(),
  fileId: z.string(),
  page: z.number(),
  xMm: z.number(),
  yMm: z.number(),
  sizeMm: z.number(),
  version: z.number(),
  placedAt: z.string(),
  placedBy: z.object({ name: z.string() }),
})
export type Placement = z.infer<typeof placementSchema>

export const placementsSchema = z.object({
  placements: z.array(placementSchema),
  /** owb-ss-f1d (fix list 13): the order's design pages, for the same readers (the designer on the order reads no preview). */
  /** owr-s3-25 (25A): `workOrderNumber` — the number the page's code WILL carry (null: not made yet, or a reader who does not print);
   * `codeNumber` — what is written under the code (that number, else the order's number and the line's place). */
  pages: z.array(z.object({ salesOrderLineId: z.string(), label: z.string(), fileId: z.string(), contentType: z.string(), workOrderNumber: z.string().nullable().optional(), codeNumber: z.string().optional() })),
  /** The order was printed: "Print this page again…" is offered to the people who print. */
  printed: z.boolean(),
  // ---- owr-s3-6 (COVERAGE O2; server owr-s3-6): each line's measurement page (its newest measurement sheet, page 1) and the code's saved
  // place on it — its own table (the design table keeps a code off body data); both empty for a reader without sales.measurements.view.
  measurementPages: z.array(z.object({ salesOrderLineId: z.string(), label: z.string(), fileId: z.string(), contentType: z.string(), workOrderNumber: z.string().nullable().optional(), codeNumber: z.string().optional() })).default([]),
  measurementPlacements: z.array(placementSchema).default([]),
})
export type Placements = z.infer<typeof placementsSchema>

/** The order's saved places, its design pages and whether it was printed (production.print.start, or the Factory designer on the order; anyone else: 404). */
export function readPlacements(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<Placements> {
  return api.get(`/production/orders/${enc(orderId)}/placements`, { schema: placementsSchema, signal })
}

export interface PlacementBody {
  readonly fileId: string
  readonly page: number
  readonly xMm: number
  readonly yMm: number
  readonly sizeMm: number
  readonly pageWidthMm: number
  readonly pageHeightMm: number
  /** The saved place's version (a move); absent for a new place. */
  readonly version?: number
}

/** Save one page's place (≥ 20 mm, wholly on the page; 400 on body/sizeMm|xMm|yMm|page|fileId; a version that moved: 409). */
export function savePlacement(api: ApiClient, orderId: string, salesOrderLineId: string, body: PlacementBody): Promise<Placement> {
  return api.request('PUT', `/production/orders/${enc(orderId)}/placements/${enc(salesOrderLineId)}`, { body, schema: placementSchema })
}

/**
 * owr-s3-6 (COVERAGE O2; prototype ui.js qrModal's "Measurement page" switch): save the code's place on a line's MEASUREMENT page
 * (`PUT /production/orders/:orderId/measurement-placements/:salesOrderLineId`, sales.measurements.view; the same body and rules as a design
 * page: ≥ 20 mm, wholly on the page, page 1 of the newest measurement sheet; a version that moved: 409).
 */
export function saveMeasurementPlacement(api: ApiClient, orderId: string, salesOrderLineId: string, body: PlacementBody): Promise<Placement> {
  return api.request('PUT', `/production/orders/${enc(orderId)}/measurement-placements/${enc(salesOrderLineId)}`, { body, schema: placementSchema })
}
