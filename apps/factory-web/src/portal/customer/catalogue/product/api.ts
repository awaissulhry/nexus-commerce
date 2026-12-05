import { z } from 'zod'
import { PPE_CATEGORIES, PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules'
import { PORTAL_ASK_HELD, PORTAL_ASK_STATES } from '@nexus/factory-domain/product/changes/portal-asks'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { readFromStore } from '../../../../record-panels/store'

/**
 * owb-pd4 step 4.5 — the portal product page's own read beside the catalogue's style read (`fetchStyle`, GET /portal/catalogue/:styleId):
 * "Your orders with it" = the customer's own orders and requests that name the product (GET /portal/sales-orders, `q` = the product's
 * code: the API matches a line's style code or name, ALL states, the person's own organisation only — the brand wall is the API's).
 * The schema keeps only what the page draws: no amount, no price (the API's `netAmount` is left out here whatever the grain).
 * owr-s4-14b (item 10): its number, PO, subject and life words (the design's row: `Your order 11 · Spring kit 2026` · Delivered).
 * owr-s4-19 (SP-5 / W67; S2's owr-s2-23): an ORDER row's subject too (the Draft/Sent order's it was confirmed from; null: made in the
 * office), and with `pictures=true` each row's own picture — its small preview's address and its count of styles, never a file id.
 * owr-s2-fl3 (plan row 8; design prod.js:34 `prodOrders` lists drafts): with `drafts=true` a draft keeper's DRAFT orders with the product
 * too (kind DRAFT: no number, no status, the words "Draft"; the API finds them by a product of their lines and leaves them out for
 * anyone without the draft right).
 */

const words = z.object({ it: z.string(), en: z.string() })
const orderRow = z.object({
  kind: z.enum(['ORDER', 'REQUEST', 'DRAFT']),
  id: z.string(),
  customerRef: z.string().nullable(),
  subject: z.string().nullable(),
  yourNumber: z.object({ seq: z.number().int(), words }).nullable(),
  // owr-s4-14b (item 10; design prod.js:80): a row says the order's number, its subject and its life words — no day, no pieces any more.
  words,
  // owr-s4-19 (design prod.js:80 `orderPic(o, 28)`; owr-s2-23): the order's own picture (the ONE order picture rule), only these two keys;
  // null: no picture at all; absent: an older answer.
  picture: z.object({ small: z.object({ url: z.string(), expiresAt: z.string() }).nullable(), styleCount: z.number().int() }).nullable().optional(),
  /** owr-s4-15b (look round 3 SP-5 / W67; design prod.js:36 `prodOrders` leaves a gone order out): the row's status — a CANCELLED one is left out.
   *  owr-s2-fl3: null — a DRAFT row (no status before its Send). */
  status: z.string().nullable().optional(),
})
export type PortalOrderRow = z.infer<typeof orderRow>
const ordersAnswer = z.object({ items: z.array(orderRow), count: z.number().int() })

/** The customer's orders and requests that name this product (at most 6, a draft keeper's drafts first as the list sorts them), each with its picture. */
export const fetchOrdersWith = (api: ApiClient, code: string, signal?: AbortSignal): Promise<{ items: PortalOrderRow[]; count: number }> =>
  api.get('/portal/sales-orders', { query: { chip: 'ALL', q: code.slice(0, 80), limit: 6, pictures: 'true', drafts: 'true' }, schema: ordersAnswer, signal })

// ---- owb-pd5 (step 5.0; pd4s s.3): the product's Sizes for its customer — GET /portal/catalogue/:styleId/sizes (the reach of the
// catalogue's style read: another party's design answers 404; the newest RELEASED revision only; no cost, price, revision or route).
const sizesAnswer = z.object({
  picture: z.object({ fileId: z.string(), url: z.string() }).nullable(),
  mode: z.enum(['SIZES', 'MADE_TO_MEASURE']),
  sizes: z.array(z.string()),
  baseSize: z.string().nullable(),
  points: z.array(z.object({ code: z.string(), name: z.string(), howTo: z.string().nullable(), values: z.record(z.string(), z.number().nullable()) })),
  protectors: z.array(z.object({ zone: z.string(), level: z.enum(['LEVEL_2', 'LEVEL_1', 'NONE']) })),
  /** owr-s4-14b (item 10; design prod.js:81 portal "Materials"): the material names the customer's sheet PDF prints; absent: an older answer. */
  materials: z.array(z.string()).optional(),
  /**
   * owr-s4-20c (look round 4 SP-5 / W67 d; design prod.js:142-143 ONE paper): the facts the customer's sheet PDF prints — the PDF's own read
   * (api product/sheet portalSheetOf) — and its Front / Back files (null: an empty tile). No code, no revision, no customer's name. Absent:
   * an older answer (the page then builds the same facts from its own reads, through the same facts function).
   */
  /** owr-s4-f4 (PRODUCTS row 5): the customer's own measurement sheets of a made-to-measure product; absent: an older answer (none). */
  sheets: z.array(z.object({ orderId: z.string(), number: z.string().nullable(), piece: z.number().int(), state: z.enum(['FILE', 'TYPED', 'MISSING']) })).optional(),
  sheet: z
    .object({
      name: z.string(),
      productType: z.enum(PRODUCT_TYPES),
      typeName: z.string().nullable(),
      yours: z.boolean(),
      sizes: z.array(z.string()),
      madeToMeasure: z.boolean(),
      materials: z.array(z.string()),
      ppeCategory: z.enum(PPE_CATEGORIES).nullable(),
      ppeStandard: z.string().nullable(),
      ppeClass: z.string().nullable(),
      companyName: z.string().nullable(),
      front: z.string().nullable(),
      back: z.string().nullable(),
    })
    .optional(),
})
export type PortalProductSizes = z.infer<typeof sizesAnswer>

export const fetchProductSizes = (api: ApiClient, styleId: string, signal?: AbortSignal): Promise<PortalProductSizes> =>
  api.get(`/portal/catalogue/${encodeURIComponent(styleId)}/sizes`, { schema: sizesAnswer, signal })

// ---- owr-s4-18 (A12; design prod.js:86, :180): "Download the sheet" — the customer's product sheet as a PDF file, at once ---------------
// GET /portal/catalogue/:styleId/sheet.pdf (owr-s4-5, A/modules/product/sheet; portal.catalogue.view, the customer's party): only a product
// its catalogue offers today (any other: the same 404), no code, no revision, never a price. Saved as "<Name>-product-sheet.pdf" — the
// name the API gives it (factory-domain product/sheet/paper sheetFileName, the office's ONE rule).
export const portalSheetPdf = (api: ApiClient, styleId: string): Promise<Uint8Array> => api.bytes(`/portal/catalogue/${encodeURIComponent(styleId)}/sheet.pdf`)

// ---- owr-s4-7 (round 38 techPortalCard, row TP-15): the tech packs of the customer's OWN design ------------------------------------
// GET /portal/catalogue/:styleId/tech-packs (portal.catalogue.view): only a style whose brand is the session's party (any other: the same
// 404), the PDFs made for the reader Customer, newest first. No person, no factory code, never a price (a tech pack has none).
const techPackRow = z.object({ id: z.string(), label: z.string(), language: z.string(), parts: z.number().int().nullable(), createdAt: z.string(), superseded: z.boolean() })
export type PortalTechPackRow = z.infer<typeof techPackRow>
const techPacksAnswer = z.object({ packs: z.array(techPackRow) })

export const fetchTechPacks = (api: ApiClient, styleId: string, signal?: AbortSignal): Promise<PortalTechPackRow[]> =>
  api.get(`/portal/catalogue/${encodeURIComponent(styleId)}/tech-packs`, { schema: techPacksAnswer, signal }).then((answer) => answer.packs)

const techPackOpen = z.object({
  techPack: z.object({ id: z.string(), revision: z.number().int(), version: z.number().int(), language: z.string(), printed: z.string() }),
  download: z.object({ mode: z.enum(['inline', 'download']), method: z.literal('GET'), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() }),
})

/** One of them as a file (portal.samples.view): ONE logged open (the API writes the audit row), then its 60-second address is read at once. */
export async function techPackPdf(api: ApiClient, styleId: string, documentId: string): Promise<Uint8Array> {
  const answer = await api.post(`/portal/catalogue/${encodeURIComponent(styleId)}/tech-packs/${encodeURIComponent(documentId)}/download`, {
    body: { mode: 'download' },
    schema: techPackOpen,
    idempotencyKey: newIdempotencyKey(),
  })
  return readFromStore({ method: 'GET', url: answer.download.url, headers: answer.download.headers, expiresAt: answer.download.expiresAt })
}

// ---- owr-s4-34 (full list row 12; the Owner's 3A; prototype prod.js:133-138 `prodChanges`, :181 `prodChange`) ----------------------------
/**
 * The customer's own change asks of the product (apps/factory-api product/portal-changes): its party's asks made on this page, newest first,
 * the words, when and Open / Done / Closed — and whether this person may ask now (only on its OWN design, with the right to ask, never in a
 * preview). "Ask for the change" sends the words and answers the list again.
 */
const changeAsksSchema = z.object({
  asks: z.array(z.object({ id: z.string(), words: z.string(), state: z.enum(PORTAL_ASK_STATES), at: z.string() })),
  may: z.object({ ask: z.boolean(), held: z.enum(PORTAL_ASK_HELD).nullable() }),
})
export type PortalChangeAsks = z.infer<typeof changeAsksSchema>

const changeAsksPath = (styleId: string) => `/portal/catalogue/${encodeURIComponent(styleId)}/change-asks`

export const fetchChangeAsks = (api: ApiClient, styleId: string, signal?: AbortSignal): Promise<PortalChangeAsks> => api.get(changeAsksPath(styleId), { schema: changeAsksSchema, signal })

export const askChange = (api: ApiClient, styleId: string, words: string): Promise<PortalChangeAsks> =>
  api.post(changeAsksPath(styleId), { body: { words }, schema: changeAsksSchema, idempotencyKey: newIdempotencyKey() })
