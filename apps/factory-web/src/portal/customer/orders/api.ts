import { fetchWaiting } from '../waiting/api'
import { nextOffsetOf } from './list-view-model'
import { boxesSchema } from '../../../lib/box-receipt/api' // box labels with a QR
import { recordOwnColumnsSchema } from '../../../lib/order-lines/schema' // owb-po6.1
import { z } from 'zod'
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules' // session 2 PR 2 (N13): a line's kind
import { CUSTOMER_SHIPMENT_STATUSES, SHIPMENT_MILESTONES } from '@nexus/factory-domain/sales/portal-orders/shipments'
import { CUSTOMER_ORDER_STATUSES, MILESTONE_STATES, MILESTONES, ORDER_CHIPS } from '@nexus/factory-domain/sales/portal-orders/status'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers' // F-OC fx4: the party's own order number
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { browserAddress } from '../../../lib/api/browser-address' // F-OP-317
import { putToStore, sha256Hex } from '../../../record-panels/store' // s3-files: Replace… (a new version's bytes)
// F-PR-13: the production asks (B-PR-25), the freeze states and the sample kinds, as the API names them.
import { ASK_SAMPLE_KINDS, ASK_VERDICT_CODES } from '@nexus/factory-domain/sales/change-requests/rules'
// B-SA-046b: which pieces a design change is for.
import { DESIGN_APPLIES_TO, type DesignAppliesTo } from '@nexus/factory-domain/sales/change-requests/rules'
// B-SA-046c: an accepted request we are carrying out, or done.
import { REQUEST_FOLLOW_UPS } from '@nexus/factory-domain/sales/change-requests/rules'
import { FREEZE_STATES } from '@nexus/factory-domain/sales/order-changes/freeze'
import { PRODUCTION_REQUEST_KINDS } from '@nexus/factory-domain/production-brand/kinds'
import { PRODUCTION_SHARE_LEVELS } from '@nexus/factory-domain/production-brand/levels' // B-PR-40
// owb-po7: the life word of a sheet row and the own columns of its lines.
import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { ownColumnSchema, ownValueSchema } from '../../../lib/order-lines/schema'
import { gridLineShape } from '../../../lib/lines-grid/order/schema'
import type { FileRoutes } from '../../../lib/lines-grid/draft/use-draft-files'
import { lineLayoutSchema, lineShipToSchema, type LineShipTo } from '../../../lib/order-draft/schema'
import { SALES_LINE_KINDS } from '@nexus/factory-domain/sales/quotes/quotes' // pp-w1 (w1.4, O3-B1): + FEE, a charge line
import { messageFields } from '../../../lib/order-message/schema' // N32, N9 (owner round 2026-12-17, Session 3)
import { waitCountsField, waitsField } from '../../../lib/order-waits/schema' // N14

/**
 * Every call of the customer's Orders & tracking (B-W2b-191, SCR-184; design portal.customer.orders), each answer checked
 * against the API's contracts: the orders (apps/factory-api modules/sales/portal-orders, B-W2b-175; F14's ETA and carrier
 * page), the change and cancel requests (modules/sales/change-requests, B-W2b-183; F14's cancel fee), the revised order to
 * re-confirm (platform/approvals-out, B-W2b-184: a REVISED_ORDER request answered in the portal), the order's documents
 * (modules/sales/portal-documents, B-W2b-178) and its deposit paid online on the FAKE provider (modules/payments/online,
 * B-W2b-185). Money comes in minor units and only with the price grain: the API leaves the key out for a role without
 * it, so every amount here is optional. Days are calendar days (`YYYY-MM-DD`), times UTC instants. Every write carries an
 * Idempotency-Key. The web reads only what it uses: a field the API adds never breaks the page.
 */

export { CUSTOMER_ORDER_STATUSES, CUSTOMER_SHIPMENT_STATUSES, MILESTONES, ORDER_CHIPS }
export type CustomerOrderStatus = (typeof CUSTOMER_ORDER_STATUSES)[number]
export type OrderChip = (typeof ORDER_CHIPS)[number]
export type CustomerShipmentStatus = (typeof CUSTOMER_SHIPMENT_STATUSES)[number]
export const isOrderChip = (value: unknown): value is OrderChip => typeof value === 'string' && (ORDER_CHIPS as readonly string[]).includes(value)

const words = z.object({ it: z.string(), en: z.string() })
export type Words = z.infer<typeof words>
const live = z.object({ events: z.array(z.string()) })
const pieces = z.object({ ordered: z.number(), shipped: z.number(), open: z.number() })
const named = z.object({ code: z.string(), name: z.string() })
// B-TH-303: the customer's own number of an order ("Your order 12"; null: none yet). The API always sends it; an older answer
// without it reads as none.
const yourNumber = z.object({ seq: z.number(), words }).nullable().optional()
export type OrderYourNumber = z.infer<typeof yourNumber>
/** A price: absent for a reader without the price grain. */
const price = z.number().nullable().optional()

// ── B-TH-246 (threads plan TH-4, SHEET-G10; Owner decision 13; wall W10, W17, W39): the customer's own sheet ──
/** A column the office ticked for the portal: every customer's portal fields and this customer's own (never another's). */
export const portalColumnSchema = z.object({
  columnId: z.string(),
  code: z.string(),
  type: z.string(),
  labelIt: z.string(),
  labelEn: z.string(),
  unit: z.string().nullable(),
  grain: z.string().nullable(),
  /** A list's values the rows use (null: not a list field). */
  options: z.array(z.object({ code: z.string(), labelIt: z.string(), labelEn: z.string() })).nullable(),
})
export type PortalColumn = z.infer<typeof portalColumnSchema>
/** One cell: the value as stored (money marked with its grain) and its words when the API says them. */
export const portalCellSchema = z.object({ value: z.unknown(), wordsIt: z.string().nullable(), wordsEn: z.string().nullable() })
export type PortalCell = z.infer<typeof portalCellSchema>
// ── end B-TH-246 ──

// ── the list ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// ---- owb-po7 (owb-po-server § Shape "SHEET", built by the server's owb-po1): a row's page, its life word, its lines (the C rows), the
// own columns it uses, what waits for the customer, what the reader may do. Every field optional: an older answer says less.
export const SHEET_WAITS = ['NEW_MESSAGES', 'DESIGN_APPROVAL', 'SEND_LABEL', 'ASKED', 'OPEN_DETAILS', 'LATE'] as const
export type SheetWaitKind = (typeof SHEET_WAITS)[number]
/** owr-s2-3 (P14): the columns an ask names (factory-domain orders-sheet SHEET_ASK_COLUMNS, as the server sends them). */
export const SHEET_ASK_COLUMNS = ['product', 'material', 'sizes', 'pieces', 'cancel'] as const
export type SheetAskColumn = (typeof SHEET_ASK_COLUMNS)[number]
/**
 * owr-s2-40 (plan.md § 3 D3 a; owr-s2-1's contract `linePair`): a sheet line's — and, owr-s2-40, a row's — FRONT and BACK pictures in its
 * colour, each side only its small preview's address (null until it exists), opened through this app's `/api` when it is a path; a side
 * null: none marked. Absent (an older answer) or a shape this page does not know: none (the one picture as before).
 */
const sheetPairSide = z.object({ small: z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable() }).nullable()
const sheetPair = z.object({ front: sheetPairSide, back: sheetPairSide }).nullable().optional().catch(undefined)
const sheetLineSchema = z.object({
  id: z.string(),
  seq: z.number(),
  model: z.object({ kind: z.enum(['OWN', 'RANGE', 'NEW', 'TEXT']), words: z.string().nullable(), garmentType: z.string().nullable() }),
  /** Session 2 PR 2 (N13): the product the line names, its name and kind apart; null: the customer's own words; absent: an older answer. */
  product: z.object({ code: z.string(), name: z.string(), productType: z.enum(PRODUCT_TYPES).nullable().catch(null) }).nullable().optional().catch(undefined),
  material: z.string().nullable(),
  sizes: z.string().nullable(),
  pieces: z.number(),
  ownValues: z.record(z.string(), ownValueSchema).default({}),
  /** owb-po-lm7 (S2's C-row picture, #2229): the line's small picture, the draft read's shape; absent: the server does not send it yet. */
  picture: z.object({ small: z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable() }).nullable().optional().catch(undefined),
  /** owr-s2-40 (D3 a): the line's front + back pair (`sheetPair`). */
  pictures: sheetPair,
  /**
   * owr-s2-3 (P14; owr-s2-1's contract `lineAsk`): an ORDER line's open asks — the column, the value now and the one asked ("⌛ to"),
   * COUNTERED while it waits for the customer's yes, and who asked (YOU · a COLLEAGUE by name · the FACTORY, never a name). A Draft or
   * Sent row's lines: none (they type, they do not ask). A column this page does not know is left out.
   */
  asks: z
    .array(z.object({ askId: z.string(), column: z.string(), from: z.string(), to: z.string(), countered: z.boolean().optional().catch(false), by: z.object({ who: z.string(), name: z.string().nullable() }).optional().catch(undefined) }))
    .transform((rows) => rows.filter((row): row is typeof row & { column: SheetAskColumn } => (SHEET_ASK_COLUMNS as readonly string[]).includes(row.column)))
    .optional()
    .catch(undefined),
})
export type SheetLine = z.infer<typeof sheetLineSchema>
const sheetFacts = {
  page: z.object({ kind: z.enum(['order', 'request']), id: z.string() }).optional().catch(undefined),
  life: z.enum(ORDER_LIFE).optional().catch(undefined),
  /** The base's note beside the life word (StateChip `{ life, note }`): partly shipped (n of m), cancelled, waits for the print… */
  lifeNote: z
    .union([z.object({ kind: z.literal('PARTLY_SHIPPED'), shipped: z.number(), total: z.number() }), z.object({ kind: z.enum(LIFE_NOTE_KINDS).exclude(['PARTLY_SHIPPED']) })])
    .nullable()
    .optional()
    .catch(undefined),
  lines: z.array(sheetLineSchema).optional().catch(undefined),
  /** owb-po-lms1 (item 12) → owb-po-lm7: the order's departments in their route's order, each done, here now or to come (numbers only). */
  departments: z.array(z.object({ no: z.number(), state: z.enum(['DONE', 'NOW', 'TO_COME']) })).optional().catch(undefined),
  /** Its stage in the board's own words, while the factory shares no department (absent: not in the work, or an older answer). */
  stage: z.object({ it: z.string(), en: z.string() }).nullable().optional().catch(undefined),
  ownColumnIds: z.array(z.string()).optional().catch(undefined),
  /** A kind this page does not know is left out (never a failed read). */
  waits: z
    .array(z.object({ kind: z.string(), count: z.number().nullable() }))
    .transform((rows) => rows.filter((row): row is { kind: SheetWaitKind; count: number | null } => (SHEET_WAITS as readonly string[]).includes(row.kind)))
    .optional()
    .catch(undefined),
  may: z.object({ edit: z.boolean(), send: z.boolean(), delete: z.boolean(), takeBack: z.boolean(), picture: z.boolean() }).optional().catch(undefined),
  /** The row's version (a draft's or a request's: Send, Delete, Take it back send it back). */
  version: z.number().optional().catch(undefined),
  /** owr-s2-3 (P15; owr-s2-1's contract): the past order the row remakes, by the customer's own number ("Remake of order 13"); null: none. */
  remakeOf: z.object({ id: z.string(), yourNumber: z.object({ seq: z.number(), words: z.object({ it: z.string(), en: z.string() }) }) }).nullable().optional().catch(undefined),
  /** owr-s2-3 (P15): the customer's Factory designer helps with the graphics ("Designer helps"): a yes / no, never a name. */
  designerHelps: z.boolean().optional().catch(undefined),
  /**
   * owr-s2-3 (P2, asked of the S2 server — LF2/shared-asks.md 2026-11-30): the row's last news for the List's "Last news" — the newest
   * line of the ONE order log in the customer's face (an ORDER_LOG_ACTIONS key, its time); null: none. Absent (today): "—".
   */
  lastNews: z.object({ action: z.string(), at: z.string() }).nullable().optional().catch(undefined),
  /** owr-s2-40 (D3 a): the pair the row's picture place draws — its first product line's, while no picture of its own is chosen. */
  pictures: sheetPair,
  // ---- N15 · N32 · N14 (owner round 2026-12-17, Session 3 PR 2; contract § 9.2): the factory did something since this person last opened it
  // (the row is bold) and what — it confirmed the order, new files, new messages; the first words of the message; what waits for the
  // customer and on the factory. Absent: an older answer.
  unread: z.boolean().optional().catch(undefined),
  news: z.object({ newOrder: z.boolean().default(false), newFiles: z.number().default(0), newMessages: z.number().default(0) }).optional().catch(undefined),
  snippet: z.string().nullable().optional().catch(undefined),
  ...waitCountsField,
  // ---- end N15
}
// ---- end owb-po7
export const orderRowSchema = z.object({
  /** ORDER, or REQUEST: a portal order request sent and not decided yet; owb-po7: DRAFT, the party's draft (owb-po1). */
  kind: z.enum(['ORDER', 'REQUEST', 'DRAFT']),
  id: z.string(),
  customerRef: z.string().nullable(),
  /** pg-fx4 (Z5): a REQUEST row's subject (the sent draft's title); null: none (an ORDER row always); an older answer: absent. */
  subject: z.string().nullable().optional(),
  number: z.string().nullable(),
  // B-TH-303
  yourNumber,
  orderedOn: z.string().nullable(),
  status: z.enum(CUSTOMER_ORDER_STATUSES).catch('REQUESTED'), // owb-po7: a DRAFT row's status is not a customer status: its life word says Draft
  words,
  promiseDate: z.string().nullable(),
  originalPromiseDate: z.string().nullable(),
  promiseMoved: z.boolean(),
  movedLately: z.boolean(),
  requestedDate: z.string().nullable(),
  // Next round 2026-12-18 (PR-2's leftover): + the pieces closed short (goods only); absent from an older answer (none).
  pieces: pieces.extend({ closedShort: z.number().optional().catch(undefined) }),
  netAmount: price,
  currency: z.string(),
  // pg-w2 (D6): a parcel is named by its order ("Your order 12 · parcel 2"), never the office's shipment series: `number` is null
  // (the server stops sending it, pg-s1), `parcel` which of the order's shipments it is (1-based; an older answer has none).
  nextShipment: z
    .object({ id: z.string(), number: z.string().nullable(), parcel: z.number().optional(), status: z.enum(CUSTOMER_SHIPMENT_STATUSES), words, date: z.string().nullable(), carrierName: z.string().nullable(), expectedDeliveryAt: z.string().nullable().optional() })
    .nullable(),
  progressPercent: z.number().nullable(),
  /** B-TH-246: the row's cells of the portal columns, by column id (the sheet's read only). */
  values: z.record(z.string(), portalCellSchema).optional(),
  /** pg-w2 (Z4, Z16 P3): the order needs the customer's answer (a re-confirm asked); a REQUEST row never; an older answer: absent. */
  needsYou: z.boolean().optional(),
  ...sheetFacts, // owb-po7
})
export type OrderRow = z.infer<typeof orderRowSchema>

export const ordersSchema = z.object({
  asOf: z.string(),
  seesPrices: z.boolean(),
  chip: z.enum(ORDER_CHIPS),
  chips: z.array(z.object({ chip: z.enum(ORDER_CHIPS), count: z.number(), words })),
  count: z.number(),
  items: z.array(orderRowSchema),
  live,
  /** B-TH-246: the portal columns (the sheet's read only; the list's plain read has none). */
  columns: z.array(portalColumnSchema).optional(),
  // ---- pg-w2 (Z3; pg-server § Shapes): the band's numbers, made by the server over the party's own rows BEFORE the search (the
  // sheet's read only). A group's name is read as text (a group this page does not know is left out, never a failed read); an
  // older answer has none: the band says "—".
  groups: z.array(z.object({ group: z.string(), count: z.number() })).optional(),
  /** Every open order and request (Requests … Shipped), each once. */
  open: z.number().optional(),
  /** The requests and orders that need the customer's answer. */
  needsYou: z.number().optional(),
  // ---- end pg-w2
  /** owb-po7: the own columns any row on the page uses (the Details chips). */
  ownColumns: z.array(ownColumnSchema).optional().catch(undefined),
})
export type OrdersRead = z.infer<typeof ordersSchema>

/** A page of 50 (Owner answer L3), the next page by `offset`. */
export const PAGE_SIZE = 50

export const fetchOrders = (api: ApiClient, query: { chip?: OrderChip | null; q?: string | null; offset?: number; limit?: number }, signal?: AbortSignal): Promise<OrdersRead> =>
  api.get('/portal/sales-orders', {
    query: { chip: query.chip ?? undefined, q: query.q?.trim() ? query.q.trim() : undefined, limit: query.limit ?? PAGE_SIZE, offset: query.offset ?? 0 },
    schema: ordersSchema,
    signal,
  })

// ── B-TH-246: the customer's own sheet (GET /portal/sales-orders/sheet: the list's rows with the portal columns) ──
// pg-w2: the chip is the server's own word for a group (sheetChipOf: OPEN, REQUESTED, CONFIRMED …): text, the server checks it.
/** owb-po7: `drafts` asks the party's DRAFT rows too (owb-po1's opt-in flag; they come on the first page of OPEN and ALL only). */
/** N33: `f` the filter bar's term (the server keeps the rows by it before the search and the page). */
// PR-16: `withdrawn` — the party's withdrawn and refused requests as rows too (life WITHDRAWN: the ‹Withdrawn n› chip shows them; never counted).
export const fetchSheet = (api: ApiClient, query: { chip?: string | null; q?: string | null; f?: string; offset?: number; limit?: number; drafts?: boolean; withdrawn?: boolean }, signal?: AbortSignal): Promise<OrdersRead> =>
  api.get('/portal/sales-orders/sheet', {
    query: { chip: query.chip ?? undefined, q: query.q?.trim() ? query.q.trim() : undefined, f: query.f || undefined, limit: query.limit ?? PAGE_SIZE, offset: query.offset ?? 0, drafts: query.drafts ? 'true' : undefined, withdrawn: query.withdrawn ? 'true' : undefined },
    schema: ordersSchema,
    signal,
  })

/** The most rows one read brings (the server's own limit). */
const READ_MAX = 200
/** The page reads on by itself until it holds this many; more come with "Show more". */
export const WHOLE_MAX = 1000

/**
 * Every order of the reader. The page's tabs, its board and the line after Send count and look in what was read, so they need all of it.
 * `onFirst`: nothing stands there yet, so a short first part is given at once. A later part that fails: what came is shown, with "Show
 * more". An order that changed its place between two parts is in neither: then all is read once more, one time.
 */
export async function fetchWholeSheet(api: ApiClient, query: Parameters<typeof fetchSheet>[1], options: { readonly signal?: AbortSignal | undefined; readonly onFirst?: ((first: OrdersRead) => void) | undefined } = {}): Promise<OrdersRead> {
  const { signal, onFirst } = options
  const missing = (read: OrdersRead) => Math.min(read.count, WHOLE_MAX) - nextOffsetOf(read.items)
  const read = async (limit: number): Promise<{ readonly whole: OrdersRead; readonly failed: boolean }> => {
    let whole = await fetchSheet(api, { ...query, limit }, signal)
    if (missing(whole) > 0 && limit < READ_MAX) onFirst?.(whole)
    try {
      while (missing(whole) > 0) {
        const next = await fetchSheet(api, { chip: query.chip, q: query.q, f: query.f, offset: nextOffsetOf(whole.items), limit: READ_MAX }, signal)
        const { items, ownColumns: columns = [] } = whole
        const fresh = next.items.filter((row) => !items.some((old) => old.id === row.id))
        whole = { ...whole, count: next.count, items: [...items, ...fresh], ownColumns: [...columns, ...(next.ownColumns ?? []).filter((column) => !columns.some((old) => old.id === column.id))] }
        if (fresh.length === 0) break
      }
    } catch (error) {
      if (signal?.aborted) throw error
      return { whole, failed: true }
    }
    return { whole, failed: false }
  }
  const once = await read(onFirst ? PAGE_SIZE : READ_MAX)
  if (once.failed || missing(once.whole) <= 0) return once.whole
  try {
    const again = await read(READ_MAX)
    return missing(again.whole) < missing(once.whole) ? again.whole : once.whole
  } catch (error) {
    if (signal?.aborted) throw error
    return once.whole
  }
}

/**
 * "Download (Excel)": the server writes the file in the customer's own scope (its rows and its columns only; never the office's
 * export job, Owner decision 13) — the group shown and the search, every row (Z8: under Requests the order requests only).
 */
export async function downloadSheet(api: ApiClient, query: { chip: string | null; q: string | null; f?: string; format: 'XLSX' | 'CSV'; locale: 'it' | 'en' }): Promise<{ bytes: Uint8Array; fileName: string | null; contentType: string }> {
  let disposition: string | null = null
  let contentType = query.format === 'XLSX' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv;charset=utf-8'
  const bytes = await api.bytes('/portal/sales-orders/sheet/download', {
    query: { chip: query.chip ?? undefined, q: query.q?.trim() ? query.q.trim() : undefined, f: query.f || undefined, format: query.format, locale: query.locale },
    onHeaders: (headers) => {
      disposition = headers.get('content-disposition')
      contentType = headers.get('content-type') ?? contentType
    },
  })
  return { bytes, fileName: fileNameOf(disposition), contentType }
}

/** The file name a Content-Disposition names (RFC 6266: `filename*=UTF-8''…` first, else `filename="…"`), or null. */
export function fileNameOf(disposition: string | null): string | null {
  if (!disposition) return null
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (star) {
    try {
      return decodeURIComponent(star[1]!.trim())
    } catch {
      return null
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition)
  return plain ? plain[1]!.trim() : null
}
// ── end B-TH-246 ──

const trackingEvent = z.object({ at: z.string(), status: z.string(), words, description: z.string().nullable(), location: z.string().nullable(), parcelSeq: z.number().nullable() })
export type TrackingEvent = z.infer<typeof trackingEvent>
const trackingLink = z.object({ url: z.string(), words })

// pg-w2 (D7): "On the way" left the list (it repeated orders the grid shows); its read (GET …/in-transit) is no longer called.

// ── one order ────────────────────────────────────────────────────────────────────────────────────────────────────────
const sizeRow = z.object({ size: z.string().nullable(), ordered: z.number(), shipped: z.number(), open: z.number(), closedShort: z.number(), unitPrice: z.string().nullable().optional() })

/** owr-s2-6 (P11): one small picture of a line as the portal reads it (the small preview's address only; null until it exists). */
const linePicture = z.object({ small: z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable() })

export const orderLineSchema = z.object({
  ...gridLineShape, // session 2 PR 4: what the Lines grid reads (the line's state, its own note, material, size and address in words)
  id: z.string(),
  seq: z.number(),
  // pp-w1 (w1.4, O3-B1): every kind the API sends — a charge line (FEE) no longer fails the whole page; Lines and the tab strip skip
  // it (shownLinesOf), the order's totals count it, the change rules never list it.
  kind: z.enum(SALES_LINE_KINDS),
  // session 2 PR 4: + the product's id (absent from an older answer: the grid then offers no list for the line).
  style: named.extend({ id: z.string().optional() }).nullable(),
  colourway: named.nullable(),
  // owr-b-83 (F16, S6): the line's LEATHER by name (the ONE reader the office's order page reads); null: not decided yet; absent from an
  // older answer (the page then says "Not decided yet").
  material: z.object({ name: z.string() }).nullable().optional().catch(undefined),
  description: z.string().nullable(),
  measurement: z.object({ riderName: z.string(), revision: z.number() }).nullable(),
  baseSize: z.string().nullable(),
  quantity: z.number(),
  unitPrice: z.string().nullable().optional(),
  netAmount: price,
  vatAmount: price,
  requestedDate: z.string().nullable(),
  promiseDate: z.string().nullable(),
  closedShort: z.object({ quantity: z.number(), on: z.string().nullable() }).nullable(),
  /** s2-lines-tabs (R6): a change of the order took it out: shown, its money 0, in no total and no count. */
  takenOut: z.boolean().optional(),
  sizes: z.array(sizeRow),
  pieces,
  // owr-s1-ordwait (S2's A11 / A13 "Sizes to follow"): the pieces of the line whose sizes come later; absent from an older answer (none).
  piecesToFollow: z.number().int().optional().catch(undefined),
  // owr-s1-ordwait (S4's A19 "Price to follow"): the factory still sets this line's price — only for a reader who sees prices; absent otherwise.
  priceToFollow: z.boolean().optional().catch(undefined),
  // Next round 2026-12-18 (Owner Q1 = A): a charge the factory credited ("Cancelled charges", never "Cancelled pieces") — only for a reader who
  // sees prices; absent otherwise (and from an older answer: not credited).
  feeCredited: z.boolean().optional().catch(undefined),
  // owb-po-lm4 (S1 server lms1, item 5; the shape of the change rules' line picture, B-SA-046d): the line's small picture for "Where
  // every garment is" and the Lines tab; absent from an older answer (the shirt placeholder).
  picture: z.object({ small: z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable() }).nullable().optional().catch(undefined),
  // owb-po-lm3 (server lms1, item 9): the line's newest mockup (artwork) the customer may open — its name for the viewer's caption;
  // `pages` is always 1 (no page count is stored): never drawn. Absent or null: the line's own words.
  // owr-s2-19 step 2 (owr-s2-9c #2353, "Open big"): + `fileId` — that same file (the customer's own, shared, past the content wall): the
  // page opens it big in the ONE file viewer through GET /files/:fileId (+ …/download), the files' own walls. Absent: no "Open big".
  mockup: z.object({ name: z.string(), pages: z.number().int().min(1), fileId: z.string().optional() }).nullable().optional().catch(undefined),
  // owr-s2-6 (P11 c, D3 a; owr-s2-1's contract `linePair`): the line's FRONT and BACK pictures in its colour (BASE's StyleImage.view:
  // the colourway's own first, else the product's), small previews only, each null when none is marked so; null or absent: neither
  // (the viewer keeps the one `picture`).
  pictures: z.object({ front: linePicture.nullable(), back: linePicture.nullable() }).nullable().optional().catch(undefined),
})
export type OrderLine = z.infer<typeof orderLineSchema>

// B-OL-004: `reason` null — the office gave no reason (none is shown).
export const promiseMoveSchema = z.object({ on: z.string(), from: z.string().nullable(), to: z.string(), lines: z.array(z.number()), reason: z.object({ code: z.string(), words }).nullable() })
export type PromiseMoveRead = z.infer<typeof promiseMoveSchema>

// F-OM-204 (B-OM-005): + what the customer's payments placed on it so far (a part payment shows; the price grain).
export const depositSchema = z.object({ id: z.string(), kind: z.string(), status: z.string(), amount: price, currency: z.string(), dueDate: z.string(), paidAt: z.string().nullable(), paidAmount: price })
export type DepositRead = z.infer<typeof depositSchema>

export const milestoneSchema = z.object({ key: z.enum(MILESTONES), words, state: z.enum(MILESTONE_STATES), date: z.string().nullable(), expected: z.string().nullable(), current: z.boolean() })
export type OrderMilestone = z.infer<typeof milestoneSchema>

export const orderRecordSchema = z.object({
  asOf: z.string(),
  seesPrices: z.boolean(),
  // pp-w1 (13-backend C-1, O3-W1): no `number` — the office's shared series is never read here; the order is the customer's own
  // number (`yourNumber`), the revised order is found by it too (orderNumbersOf).
  order: z.object({
    id: z.string(),
    customerRef: z.string().nullable(),
    // B-TH-303 (read for New order's "Reorder this line"; the order page shows it with B-TH-275)
    yourNumber,
    status: z.enum(CUSTOMER_ORDER_STATUSES),
    words,
    orderDate: z.string(),
    requestedDate: z.string().nullable(),
    promiseDate: z.string().nullable(),
    originalPromiseDate: z.string().nullable(),
    promiseMoved: z.boolean(),
    currency: z.string(),
    language: z.string(),
    shipTo: z.record(z.string(), z.unknown()).nullable(), // owr-s2-ov3 (BLOCKS A18): null — the delivery address is still to follow
    paymentTerms: z.string().nullable(),
    noWithdrawal: z.boolean(),
    depositRequired: z.boolean(),
    netAmount: price,
    vatAmount: price,
    grossAmount: price,
    /** The total is without VAT: VAT is added later (absent from an older answer: no). */
    vatLater: z.boolean().optional(),
    reconfirmNeeded: z.boolean(),
    cancelledOn: z.string().nullable(),
    version: z.number(),
    // F-OM-204 (B-OM-005): what is still to pay on the order, by the office's own rule (a cancelled order owes 0; the price grain).
    stillToPay: price,
    // Next round 2026-12-18 (A4): what was paid on the order — the server's own figure (the Money tab's `paid`), never the total less still
    // to pay (that counted cancelled pieces, credit notes and write-offs as paid). Without the price grain, or from an older answer: absent.
    paid: price,
    // Next round 2026-12-18 (Owner Q1 = A): what the order will never bill — pieces closed short and credited charges (the server's ONE rule,
    // the Money tab's NEVER_BILLED row, positive here). The total stays the agreed one; the Overview names its parts after it (the credited
    // charges by the lines' `feeCredited`). Absent: no price grain, or an older answer (no line).
    neverBilled: price,
    // owb-po5.1 (settle 3): the subject of the order when the read names it ("Your order 12 · <subject>"); absent: the number alone.
    subject: z.string().nullable().optional(),
    // owb-po-lm3 (LOOK MATCH; asked of the S1 lead, drawn the day they come): the design's approval ("The factory waits for your approval
    // of the design"), the order this one remakes (Linked records), and how it ships (Order facts › Delivery). Absent: not drawn.
    design: z.enum(['WAITING_YOU', 'HELP', 'ASKED' /* the customer asked for help with the graphics: the office has it */]).nullable().optional().catch(undefined),
    designApproved: z.boolean().optional().catch(undefined),
    /** What they said yes to, for each line that it is about. */
    approvedDesigns: z.array(z.object({ lineId: z.string(), fileId: z.string(), name: z.string() })).optional().catch(undefined),
    /** The factory makes one piece first and asks for the customer's word before it makes the rest; null or absent: nothing of the kind. */
    firstPiece: z.object({ step: z.enum(['MAKING', 'WAITS', 'YES', 'CHANGED', 'CHANGE']), lineId: z.string(), whole: z.boolean() }).nullable().optional().catch(undefined),
    // owr-s1-p1 (FINISH PORTAL H4; the server's owr-s2-2 field): the design approval that waits for this person — the design window
    // answers it. Absent or null: none (the notice keeps its link to Waiting).
    designApproval: z.object({ requestId: z.string() }).nullable().optional().catch(undefined),
    /** For who may not say yes to the design: the colleagues who may. */
    designWaitsFor: z.array(z.string()).nullable().optional().catch(undefined),
    remakeOf: z.object({ id: z.string(), yourNumber: z.object({ seq: z.number(), words: z.object({ it: z.string(), en: z.string() }) }).nullable() }).nullable().optional().catch(undefined),
    delivery: z.enum(['ALONE', 'TOGETHER', 'WAREHOUSE']).nullable().optional().catch(undefined),
    // owr-s2-28 step 5 (look C-P3; the server's owr-s2-2 field): the customer's own Draft/Sent order this order was confirmed from (the
    // party's own request); null or absent: none (a quote's order, one the office typed). Its "order as it was written" card reads it.
    requestId: z.string().nullable().optional().catch(undefined),
    // owr-s1-p3 (FINISH PORTAL H5; P/rec.js waitingOf): its shipments at our warehouse that wait for your label, its open returns and
    // complaints by kind (only for who reads them). Absent (an older answer): no row.
    labelWaits: z.number().int().min(0).optional().catch(undefined),
    openClaims: z.array(z.enum(['RETURN', 'COMPLAINT'])).optional().catch(undefined),
    /** Session 2 PR 4: the Lines grid's columns on this order (both doors read it). */
    lineLayout: lineLayoutSchema.nullable().optional().catch(undefined),
  }),
  // owb-po1.4: the order's own columns and their values (lib/order-lines' ONE schema); absent from an older answer.
  ownColumns: recordOwnColumnsSchema.optional().catch(undefined),
  // owb-po1.5: the picture of the order (null file: the design of the first line); absent from an older answer.
  picture: z.object({ fileId: z.string().nullable(), setAt: z.string().nullable().default(null), contentType: z.string().nullable().default(null) }).optional().catch(undefined),
  milestones: z.array(milestoneSchema),
  promiseHistory: z.array(promiseMoveSchema),
  deposits: z.array(depositSchema),
  lines: z.array(orderLineSchema),
  pieces: pieces.extend({ closedShort: z.number() }),
  /** B-PR-40: the customer's own share level (C1); …/progress answers when shares(level, 'progress'). */
  productionLevel: z.enum(PRODUCTION_SHARE_LEVELS),
  // Next round 2026-12-18 (D3): the order has a production part (GET /portal/production/:orderId answers it); false: the page asks nothing.
  // Absent from an older answer: the page asks, as before.
  hasProduction: z.boolean().optional().catch(undefined),
  shipments: z.object({ shown: z.number(), onTheWay: z.number() }),
  // N32 · N9 · N14 (contract § 9.1): your message (null: no card), who chose the picture ("The factory" for our side), what waits. Absent: older.
  ...messageFields,
  ...waitsField,
  live,
})
export type OrderRecord = z.infer<typeof orderRecordSchema>

export const fetchOrder = (api: ApiClient, id: string, signal?: AbortSignal): Promise<OrderRecord> => api.get(`/portal/sales-orders/${encodeURIComponent(id)}`, { schema: orderRecordSchema, signal })

const stageFigures = { ordered: z.number(), cut: z.number().nullable(), sewn: z.number().nullable(), inspected: z.number().nullable(), packed: z.number().nullable() }
export const progressSchema = z.object({
  asOf: z.string(),
  refreshSeconds: z.number(),
  stages: z.array(z.object({ key: z.enum(['CUT', 'SEWN', 'INSPECTED', 'PACKED']), words })),
  lines: z.array(z.object({ lineId: z.string(), seq: z.number(), style: named.nullable(), colourway: named.nullable(), ...stageFigures, sizes: z.array(z.object({ size: z.string().nullable(), ...stageFigures })) })),
  whole: z.object(stageFigures),
  percent: z.number().nullable(),
})
export type ProgressRead = z.infer<typeof progressSchema>
export type ProgressStage = ProgressRead['stages'][number]['key']

/** Only while the customer shares progress (C1); otherwise 404 and the section is not drawn. */
export const fetchProgress = (api: ApiClient, id: string, signal?: AbortSignal): Promise<ProgressRead> => api.get(`/portal/sales-orders/${encodeURIComponent(id)}/progress`, { schema: progressSchema, signal })

export const shipmentSchema = z.object({
  id: z.string(),
  // owb-po6.3 (WALL): the office's SH- series — never drawn, never read (the server drops it after owb-po2c); optional for that day.
  number: z.string().optional(),
  status: z.enum(CUSTOMER_SHIPMENT_STATUSES),
  words,
  transportBy: z.string(),
  carrierName: z.string().nullable(),
  packedAt: z.string().nullable(),
  shippedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  expectedDeliveryAt: z.string().nullable().optional(),
  // F-OP-124 (B-OP-031): the number typed for a carrier booked by hand (no carrier feeds it: "No live tracking").
  typedTrackingNumber: z.string().nullable().optional(),
  // F-OP-135 (B-OP-034): the tracking link typed beside it ("Track ›", https only).
  typedTrackingUrl: z.string().nullable().optional(),
  ddt: z.object({ number: z.string(), date: z.string() }).nullable(),
  milestones: z.array(z.object({ key: z.enum(SHIPMENT_MILESTONES), words, done: z.boolean(), at: z.string().nullable() })),
  parcels: z.array(z.object({ seq: z.number(), trackingNumber: z.string().nullable(), trackingLink: trackingLink.nullable().optional(), status: z.string().nullable(), words: words.nullable(), lastEvent: trackingEvent.nullable() })),
  events: z.array(trackingEvent),
  lines: z.array(z.object({ lineSeq: z.number(), style: named.nullable(), colourway: named.nullable(), size: z.string().nullable(), quantity: z.number() })),
  // F-OP-135 (B-OP-044): this customer's OWN other orders the shipment carries ("also N pieces of your order 12"); never another's.
  otherOrders: z.array(z.object({ yourNumber, customerRef: z.string().nullable(), pieces: z.number() })).optional(),
  papers: z.array(z.object({ fileId: z.string(), name: z.string(), contentType: z.string(), sizeBytes: z.number(), versionNo: z.number() })),
  // owb-po6.3 (server po2.6, S3's atWarehouseOf as is): the shipment waits at the factory's warehouse for the customer's label; absent:
  // not on the warehouse way (or the server not there yet) — no label card. `version`: the shipment as read (the label sends it back).
  atWarehouse: z.object({ place: z.string(), city: z.string().nullable(), since: z.string().nullable(), sentOn: z.boolean(), labelSent: z.boolean(), /* pieces that left it on their own, and how many are still there */ parts: z.array(z.object({ pieces: z.number(), sentAt: z.string(), to: z.string(), carrierName: z.string().nullable(), trackingNumber: z.string().nullable() })).optional(), left: z.number().optional() }).nullable().optional().catch(undefined),
  version: z.number().optional(),
  // Box labels with a QR: what is in each box and which arrived; null: no boxes (absent: a server before it).
  boxes: boxesSchema.nullable().optional(),
})
export type ShipmentRead = z.infer<typeof shipmentSchema>

export const shipmentsSchema = z.object({
  asOf: z.string(),
  shipments: z.array(shipmentSchema),
  stillToShip: z.array(z.object({ lineId: z.string(), seq: z.number(), style: named.nullable(), colourway: named.nullable(), size: z.string().nullable(), ordered: z.number(), shipped: z.number(), open: z.number(), expected: z.string().nullable() })),
  firstExpected: z.string().nullable(),
  live,
  // owb-po-lm4 (S1 server lms1, item 6): the order's complaints and returns ("Complaints & returns"); absent: none said ("Nothing
  // reported for this order."). `by` is a side, never a person.
  claims: z
    .array(z.object({ id: z.string(), kind: z.enum(['COMPLAINT', 'RETURN']), words: z.string(), at: z.string(), by: z.enum(['YOU', 'FACTORY']), state: z.enum(['OPEN', 'SOLVED']) }))
    .optional()
    .catch(undefined),
})
export type ShipmentsRead = z.infer<typeof shipmentsSchema>
export type ShipmentClaim = NonNullable<ShipmentsRead['claims']>[number]

export const fetchShipments = (api: ApiClient, id: string, signal?: AbortSignal): Promise<ShipmentsRead> => api.get(`/portal/sales-orders/${encodeURIComponent(id)}/shipments`, { schema: shipmentsSchema, signal })

// B-W2b-170: "Copy tracking link" — a link to our branded tracking page of one shipment, its address in this answer only.
const trackingLinkSchema = z.object({ link: z.object({ id: z.string(), expiresAt: z.string() }), url: z.string().nullable() })
export const makeTrackingLink = (api: ApiClient, orderId: string, shipmentId: string, idempotencyKey: string): Promise<z.infer<typeof trackingLinkSchema>> =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/shipments/${encodeURIComponent(shipmentId)}/tracking-link`, { body: {}, schema: trackingLinkSchema, idempotencyKey })

// owr-s1-p2 (FINISH PORTAL H9; P core.js designHelp): "Ask the factory designer" — the customer's designer follows the order (or the Draft /
// Sent order) and the person's words go to its chat. 409 in the person's words when the factory has no designer for it.
const designerHelpSchema = z.object({ added: z.boolean(), messageId: z.string() })
export const askDesignerHelp = (api: ApiClient, record: { readonly kind: 'order' | 'request'; readonly id: string }, idempotencyKey: string = newIdempotencyKey()): Promise<z.infer<typeof designerHelpSchema>> =>
  api.post(`/portal/${record.kind === 'order' ? 'sales-orders' : 'order-requests'}/${encodeURIComponent(record.id)}/designer-help`, { body: {}, schema: designerHelpSchema, idempotencyKey })

// ── change and cancel requests (B-W2b-183; portal.salesOrders.ask to ask, .view to read) ─────────────────────────────
export const VERDICT_CODES = ['FREE', 'NOT_ASKABLE', 'OPEN_REQUEST', 'STATUS', 'DAYS', 'MADE_TO_MEASURE', 'CLOSED_SHORT', 'CUT', 'LEATHER_CUT', 'WHOLE_ORDER_ONLY'] as const
export type VerdictCode = (typeof VERDICT_CODES)[number]
const verdict = z.object({ possible: z.boolean(), code: z.enum(VERDICT_CODES), day: z.string().nullable(), words })
export type Verdict = z.infer<typeof verdict>
const address = z.object({ id: z.string(), label: z.string() })

// ---- F-PR-13: what the rules say of a production ask now, and a freeze rule's verdict (never the rule) ----
const askVerdict = z.object({ possible: z.boolean(), code: z.enum(ASK_VERDICT_CODES).catch('NOT_ASKABLE'), day: z.string().nullable(), words })
export type AskVerdict = z.infer<typeof askVerdict>
const freeze = z.object({ state: z.enum(FREEZE_STATES).catch('OPEN'), words })
// ---- end F-PR-13

export const rulesSchema = z.object({
  asOf: z.string(),
  // pp-w1 (13-backend C-1b): no office `number` (the web never read it).
  order: z.object({ id: z.string(), customerRef: z.string().nullable(), status: z.string(), requestedDate: z.string().nullable(), promiseDate: z.string().nullable(), currency: z.string(), version: z.number() }),
  change: verdict,
  cancel: verdict,
  lines: z.array(
    z.object({
      lineId: z.string(),
      seq: z.number(),
      /** A fee stands on the order too: nothing is asked of it (left out below), and it never holds the garments' asks. */
      kind: z.enum(['SIZE_GRID', 'MADE_TO_MEASURE', 'FEE']),
      style: named.nullable(),
      colourway: named.nullable(),
      sizes: z.array(z.object({ size: z.string(), quantity: z.number(), offered: z.boolean() })),
      change: verdict,
      cancel: verdict,
      /** Session 2 PR 4: may the line's note, material and own address be asked to change (an older answer: as `change`). */
      note: verdict.optional().catch(undefined),
      material: verdict.optional().catch(undefined),
      address: verdict.optional().catch(undefined),
      cancelFee: price,
      // F-PR-13 (B-PR-25): per size what the freeze rules hold now; whether the line may ship first and take each kind of sample.
      frozen: z.array(z.object({ size: z.string(), freeze })).optional(),
      split: askVerdict.optional(),
      samples: z.array(z.object({ sampleKind: z.enum(ASK_SAMPLE_KINDS), verdict: askVerdict })).optional(),
      // F-PR-23b (B-PR-27a #1626): the other colourways of the line's style a change may ask it in, each with the sizes it is made in.
      colourways: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), sizes: z.array(z.string()) })).optional(),
      // B-SA-046d: the line's small picture (the portal's own walled read: only the small preview's address; null: none to show).
      // F-OP-317 (order page walk #22): the local store's path through this app's `/api` (browserAddress), as the office reads do.
      picture: z.object({ small: z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable() }).nullable().optional(),
    }),
  ).transform((lines) => lines.filter((line) => line.kind !== 'FEE')),
  // owr-s3-asks: the percent and its words are prices too (absent without the price right).
  cancelFee: z.object({ pct: z.string().nullable().optional(), words: words.optional(), currency: z.string(), wholeOrderFee: price }).optional(),
  reasons: z.array(z.object({ code: z.string(), words, needsNote: z.boolean() })),
  addresses: z.array(address),
  noWithdrawal: words.nullable(),
  openRequestId: z.string().nullable(),
  /** Session 2 PR 4: a change waits — one asked now is ADDED to it (the words before Send); null: it is asked alone. */
  addsTo: z.object({ requestId: z.string(), words }).nullable().optional().catch(undefined),
  // F-PR-13 (B-PR-25): the production asks — each open or not by the customer's limits (RUSH only while its urgency switch is on),
  // what the rules say of it now and the one that waits; what the freeze rules hold of the order's date and delivery address.
  asks: z.array(z.object({ kind: z.enum(PRODUCTION_REQUEST_KINDS), words, open: z.boolean(), verdict: askVerdict, waitingRequestId: z.string().nullable() })).optional(),
  frozen: z.object({ deliveryDate: freeze, shipTo: freeze }).optional(),
  // F-SA-246 (B-SA-046): the design change — open while the customer's ask-kinds switch lists it; the one that waits (one per order).
  design: z.object({ words, open: z.boolean(), verdict: askVerdict, waitingRequestId: z.string().nullable() }).optional(),
  live,
})
export type ChangeRules = z.infer<typeof rulesSchema>
export type RuleLine = ChangeRules['lines'][number]

export const fetchRules = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<ChangeRules> =>
  api.get(`/portal/sales-orders/${encodeURIComponent(orderId)}/change-requests/rules`, { schema: rulesSchema, signal })

// B-PR-23 (production plan, schema wave 4/5): COUNTERED (our counter-offer waits for the customer), and every kind of request on
// the order (the production asks beside CHANGE and CANCEL; the domain's ORDER_REQUEST_KINDS, kept equal by orders.vitest).
export const REQUEST_STATUSES = ['OPEN', 'ACCEPTED', 'REFUSED', 'WITHDRAWN', 'COUNTERED'] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]
// B-SA-046: + DESIGN (a design change of some lines), in the domain's order.
export const REQUEST_KINDS = ['CHANGE', 'CANCEL', 'DESIGN', 'RUSH', 'HOLD', 'RESUME', 'SPLIT_SHIPMENT', 'SAMPLE_ROUND'] as const

export const changeRequestSchema = z.object({
  /** It took the place of the change that waited (that one's asks are in it): taking it back takes back both. */
  addsToId: z.string().nullable().optional(),
  id: z.string(),
  orderId: z.string(),
  // pp-w1 (13-backend C-1b): no office `orderNumber` (the web never read it); the order is the page's own.
  customerRef: z.string().nullable(),
  kind: z.enum(REQUEST_KINDS),
  kindWords: words,
  status: z.enum(REQUEST_STATUSES),
  words,
  askedAt: z.string(),
  cells: z.array(z.object({ lineId: z.string(), seq: z.number(), style: named.nullable(), colourway: named.nullable(), size: z.string().nullable(), before: z.number(), asked: z.number(), /** The other colour a change asks the line in. */ askedColourway: named.nullable().optional() })),
  /** Session 2 PR 4: what a change asks of a line as a whole, each with what the line says now (null: not asked). */
  lineFields: z
    .array(z.object({ lineId: z.string(), seq: z.number(), note: z.object({ now: z.string().nullable(), asked: z.string() }).nullable(), materialText: z.object({ now: z.string().nullable(), asked: z.string() }).nullable(), shipTo: z.object({ now: lineShipToSchema.nullable(), asked: lineShipToSchema.nullable(), addressId: z.string().nullable() }).nullable() }))
    .optional()
    .catch(undefined),
  wholeOrder: z.boolean(),
  requestedDate: z.string().nullable(),
  /** `id` null: an address typed for this order alone; it is in no address book. */
  shipTo: address.extend({ id: z.string().nullable() }).nullable(),
  reasonCode: z.string().nullable(),
  reasonWords: words.nullable(),
  note: z.string().nullable(),
  answer: z.string().nullable(),
  answeredAt: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  cancelFee: z.object({ pct: z.string().nullable().optional(), words: words.optional(), currency: z.string(), totalFee: price }).nullable().optional(),
  // F-PR-13 (B-PR-26): our counter-offer on it (answered in Waiting for you; never the amount without the price grain).
  counter: z.object({ approvalRequestId: z.string(), state: z.enum(['WAITING', 'AGREED', 'REFUSED', 'LAPSED']).catch('WAITING'), priced: z.boolean(), date: z.string().nullable(), words }).nullable().optional(),
  // F-SA-246 (B-SA-046): the files a design change sent (none on any other kind).
  fileIds: z.array(z.string()).optional(),
  // B-SA-046b: of the impact kept at Send, only which pieces a design change is for (the rest is not read here).
  impact: z.object({ appliesTo: z.enum(DESIGN_APPLIES_TO).nullable().optional() }).nullable().optional(),
  version: z.number(),
  mine: z.boolean(),
  // B-SA-046c: an accepted request: CARRYING_OUT while a step of it is still to do on our side, DONE once none (null or left out:
  // not accepted, or an older answer). A code only: never a step, a work order or a name.
  followUp: z.enum(REQUEST_FOLLOW_UPS).nullable().optional(),
})
export type ChangeRequest = z.infer<typeof changeRequestSchema>

export const requestsSchema = z.object({ asOf: z.string(), items: z.array(changeRequestSchema), live })
export const fetchRequests = (api: ApiClient, orderId: string, signal?: AbortSignal) =>
  api.get(`/portal/sales-orders/${encodeURIComponent(orderId)}/change-requests`, { schema: requestsSchema, signal })

export interface ChangeBody {
  readonly kind: 'CHANGE'
  /** None: no size is asked. */
  readonly cells?: readonly { lineId: string; size: string; quantity: number }[]
  readonly requestedDate?: string | null
  readonly shipToAddressId?: string | null
  /** An address typed for the whole order (in no address book). */
  readonly shipTo?: LineShipTo
  readonly note?: string | null
  /** F-PR-23b (B-PR-27a): a line in another colourway of its style (its sizes as the cells ask, else as they are). */
  readonly colourways?: readonly { lineId: string; /** null: its own colour again, where the change that waits asks another. */ colourwayId: string | null }[]
  /** Session 2 PR 4: what a line should say as a whole (an absent key is not asked). */
  readonly lineFields?: readonly { lineId: string; note?: string | null; materialText?: string; shipToAddressId?: string | null; shipTo?: LineShipTo }[]
}
export interface CancelBody {
  readonly kind: 'CANCEL'
  /** None: the whole order. */
  readonly lineIds?: readonly string[]
  readonly reasonCode: string
  readonly note?: string | null
}

// ---- F-PR-13 (B-PR-25): a production ask — the kinds the customer's limits open — and the impact of any ask before Send ----
export type ProductionAskKind = (typeof PRODUCTION_REQUEST_KINDS)[number]
export type AskSampleKind = (typeof ASK_SAMPLE_KINDS)[number]
export interface ProductionAskBody {
  readonly kind: ProductionAskKind
  /** SPLIT_SHIPMENT: the first part, the pieces of each size that should ship first. */
  readonly cells?: readonly { lineId: string; size: string; quantity: number }[]
  /** RUSH: the date it is needed by; SPLIT_SHIPMENT: the first part's date. */
  readonly requestedDate?: string | null
  /** SAMPLE_ROUND: the line and the kind of round. */
  readonly lineId?: string | null
  readonly sampleKind?: AskSampleKind | null
  /** Their words (HOLD: why — required). */
  readonly note?: string | null
}
// ---- F-SA-246 (B-SA-046): a design change — their words (required), the lines it is for, up to 10 files of the order shared with
// them (each the order's own, AVAILABLE: a file still held for the virus scan is refused "File not found."). No date, no address.
export interface DesignAskBody {
  readonly kind: 'DESIGN'
  readonly lineIds: readonly string[]
  readonly note: string
  readonly fileIds?: readonly string[]
  /** B-SA-046b: the pieces not started yet (left out: the default) or also the pieces already made (rework may cost). */
  readonly appliesTo?: DesignAppliesTo
}
// ---- end F-SA-246

// ---- owb-po6.3 (S3's owb-ss1): the customer's shipping label — uploaded with today's portal upload ON THE SHIPMENT (its conversation's
// file route: portal.comment + portal.upload), then sent: POST …/shipments/:shipmentId/label { fileId, version? } → { shipmentId, labelSentAt }.
const shipmentFilesPath = (shipmentId: string) => `/portal/threads/Shipment/${encodeURIComponent(shipmentId)}/files`
export const announceShipmentFile = (api: ApiClient, shipmentId: string, body: OrderFileAnnounce, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(shipmentFilesPath(shipmentId), { body: { ...body }, schema: z.object({ file: orderUpload, upload: presigned }), idempotencyKey })
export const completeShipmentFile = (api: ApiClient, shipmentId: string, fileId: string, idempotencyKey: string = newIdempotencyKey()): Promise<OrderUpload> =>
  api.post(`${shipmentFilesPath(shipmentId)}/${encodeURIComponent(fileId)}/complete`, { body: {}, schema: z.object({ file: orderUpload }), idempotencyKey }).then((answer) => answer.file)
export const sendShipmentLabel = (api: ApiClient, orderId: string, shipmentId: string, body: { fileId: string; version?: number }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/shipments/${encodeURIComponent(shipmentId)}/label`, { body, schema: z.object({ shipmentId: z.string(), labelSentAt: z.string() }), idempotencyKey })
// ---- end owb-po6.3
export type AskBody = ChangeBody | CancelBody | ProductionAskBody | DesignAskBody /* F-SA-246 */

/** The impact of an ask (B-PR-24/25): what is frozen, priced or not (never an amount), the earliest date (a date only), notes. */
export const askImpactSchema = z.object({
  kind: z.enum(REQUEST_KINDS),
  frozen: z.array(z.object({ field: z.string(), lineId: z.string().nullable(), line: z.string().nullable(), size: z.string().nullable(), state: z.enum(['CHANGE_REQUEST', 'BLOCKED']).catch('CHANGE_REQUEST'), words })),
  blocked: z.boolean(),
  priced: z.boolean(),
  earliest: z.object({ date: z.string().nullable(), partial: z.boolean(), meetsWanted: z.boolean().nullable() }).nullable(),
  notes: z.array(words),
  // B-SA-046b: a design change: which pieces it is for, as chosen before Send (null or left out: another kind, or kept before it).
  appliesTo: z.enum(DESIGN_APPLIES_TO).nullable().optional(),
})
export type AskImpact = z.infer<typeof askImpactSchema>
/** The impact read: a cancel's fee only for a reader with the price grain (else left out). */
export const impactReadSchema = z.object({ asOf: z.string(), impact: askImpactSchema, cancelFee: z.object({ currency: z.string(), totalFee: price }).optional() })
export type ImpactRead = z.infer<typeof impactReadSchema>

/** POST …/change-requests/impact — the same checks as Send, nothing written. */
export const fetchImpact = (api: ApiClient, orderId: string, body: AskBody, signal?: AbortSignal): Promise<ImpactRead> =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/change-requests/impact`, { body, schema: impactReadSchema, ...(signal ? { signal } : {}) })
// ---- end F-PR-13

const oneRequest = z.object({ request: changeRequestSchema })
// F-PR-13: every kind (the production asks beside change and cancel).
export const askRequest = (api: ApiClient, orderId: string, body: AskBody, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/change-requests`, { body, schema: oneRequest, idempotencyKey })

// ---- F-SA-246 (R6; 14-change-flow §2.4): a design change's files from the device go through the order's conversation's own
// upload route (the portal composer's: `/portal/threads/SalesOrder/:orderId/files`, portal.comment) — announced, PUT to the store,
// completed; the file is the order's own, shared with the customer, and stays closed until the virus scan says it is clean (the
// API answers its sentence while uploads from outside are closed). The ask then names the sent ones.
const presigned = z.object({ method: z.enum(['PUT', 'GET']), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() })
const orderUpload = z.object({ id: z.string(), originalName: z.string(), kind: z.string(), sizeBytes: z.number(), status: z.string() })
export type OrderUpload = z.infer<typeof orderUpload>
const orderFilesPath = (orderId: string) => `/portal/threads/SalesOrder/${encodeURIComponent(orderId)}/files`

/** What a file announces: its name, type, size and SHA-256. */
export interface OrderFileAnnounce {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
}

export const announceOrderFile = (api: ApiClient, orderId: string, body: OrderFileAnnounce, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(orderFilesPath(orderId), { body: { ...body }, schema: z.object({ file: orderUpload, upload: presigned }), idempotencyKey })

export const completeOrderFile = (api: ApiClient, orderId: string, fileId: string, idempotencyKey: string = newIdempotencyKey()): Promise<OrderUpload> =>
  api.post(`${orderFilesPath(orderId)}/${encodeURIComponent(fileId)}/complete`, { body: {}, schema: z.object({ file: orderUpload }), idempotencyKey }).then((answer) => answer.file)
// ---- end F-SA-246

export const withdrawRequest = (api: ApiClient, orderId: string, requestId: string, version: number) =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/change-requests/${encodeURIComponent(requestId)}/withdraw`, { body: { version }, schema: oneRequest, idempotencyKey: newIdempotencyKey() })

// ── the revised order to re-confirm (B-W2b-184: a REVISED_ORDER approval request, answered in the portal) ───────────────
export const APPROVAL_STATUSES = ['OPEN', 'APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED', 'WITHDRAWN', 'EXPIRED'] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]

const revisedLine = z.object({
  change: z.enum(['ADDED', 'REMOVED', 'CHANGED']).catch('CHANGED'),
  lineId: z.string(),
  seq: z.number(),
  style: named,
  colour: named,
  piecesBefore: z.number(),
  piecesAfter: z.number(),
  sizes: z.array(z.object({ size: z.string(), before: z.number(), after: z.number() })),
  priceChanged: z.boolean(),
})
export type RevisedLine = z.infer<typeof revisedLine>

export const revisedOrderSchema = z.object({
  orderNumber: z.string(),
  revision: z.number(),
  reason: z.string(),
  currency: z.string(),
  lines: z.array(revisedLine),
  header: z.array(z.object({ field: z.enum(['customerRef', 'requestedDate']), before: z.string().nullable(), after: z.string().nullable() })),
  prices: z.array(z.object({ lineId: z.string(), unitPrice: z.object({ before: z.string().nullable(), after: z.string().nullable() }).nullable(), netBefore: z.number(), netAfter: z.number() })).optional(),
  netAmountBefore: z.number().optional(),
  netAmountAfter: z.number().optional(),
  grossAmountBefore: z.number().optional(),
  grossAmountAfter: z.number().optional(),
})
export type RevisedOrder = z.infer<typeof revisedOrderSchema>

export const approvalPageSchema = z.object({
  request: z.object({
    id: z.string(),
    kind: z.string(),
    question: z.string(),
    dueAt: z.string(),
    status: z.enum(APPROVAL_STATUSES),
    answer: z.object({ at: z.string(), typedName: z.string(), words: z.string().nullable() }).nullable(),
    version: z.number(),
  }),
  // The price of every line of the changed order and its fees, in the server's words; absent without the price right.
  content: z.object({ priceFacts: z.array(z.object({ label: z.string(), value: z.string() })).optional(), revisedOrder: revisedOrderSchema.nullable() }),
  // gh-s1-words (glitch hunt 12-07, E10): the request's own files (the mockup the office sent) — what the yes is about.
  files: z.array(z.object({ id: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number() })).default([]),
  may: z.object({ answer: z.boolean(), withChanges: z.boolean(), held: z.string().nullable() }),
})
export type ApprovalPage = z.infer<typeof approvalPageSchema>

/**
 * F-OC fx4 (end check 1, th9 step 13): the numbers a revised order may name THIS order by. The approval page says the party's own
 * number ("#12", F-PR-16: never the office's SO-… series; it rewrites every office number into the party's own). pp-w1 (13-backend
 * C-1): the order read no longer carries the office's series, so the party's own number is the only one (none yet: none).
 */
export function orderNumbersOf(ownSeq: number | null | undefined): string[] {
  const own = customerRefOf('ORDER', ownSeq)
  return own ? [own] : []
}

/**
 * The OPEN REVISED_ORDER requests about this order, each read once: of this order's (by one of its numbers, orderNumbersOf) the
 * newest revision that still takes an answer, else the newest (an older request the office left open is held by the API in words).
 */
export async function findRevision(api: ApiClient, orderNumbers: readonly string[], orderId: string, signal?: AbortSignal): Promise<ApprovalPage | null> {
  const list = await fetchWaiting(api, { order: orderId, signal })
  const mine: ApprovalPage[] = []
  for (const item of list.items.filter((entry) => entry.kind === 'REVISED_ORDER').slice(0, 10)) {
    const page = await fetchApproval(api, item.id, signal)
    const named = page.content.revisedOrder?.orderNumber
    if (named !== undefined && orderNumbers.includes(named)) mine.push(page)
  }
  return pickRevision(mine)
}

export function pickRevision(pages: readonly ApprovalPage[]): ApprovalPage | null {
  const newest = [...pages].sort((a, b) => (b.content.revisedOrder?.revision ?? 0) - (a.content.revisedOrder?.revision ?? 0))
  return newest.find((page) => page.may.answer) ?? newest[0] ?? null
}

export const fetchApproval = (api: ApiClient, requestId: string, signal?: AbortSignal): Promise<ApprovalPage> =>
  api.get(`/portal/approvals/${encodeURIComponent(requestId)}`, { schema: approvalPageSchema, signal })

export interface ReconfirmBody {
  readonly decision: 'APPROVED' | 'REFUSED'
  readonly answer: string | null
  readonly typedName: string
  readonly version: number
  /** The question's files that are on the screen: the answer is for those, and for no other picture. */
  readonly files: readonly string[]
}
export const answerApproval = (api: ApiClient, requestId: string, body: ReconfirmBody, idempotencyKey: string = newIdempotencyKey()): Promise<ApprovalPage> =>
  api.post(`/portal/approvals/${encodeURIComponent(requestId)}/answer`, { body: { ...body, files: [...body.files], markup: null }, schema: approvalPageSchema, idempotencyKey })

// ── the order's documents (B-W2b-178; portal.customerDocuments.view) ───────────────────────────────────────────────────
export const documentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  kindWords: words,
  group: z.string(),
  title: words,
  date: z.string(),
  version: z.number(),
  fingerprint: z.string(),
  language: z.string().nullable(),
  current: z.boolean(),
  replacedBy: z.object({ id: z.string().nullable(), title: words, version: z.number() }).nullable(),
  new: z.boolean(),
  files: z.array(z.object({ fileId: z.string(), format: z.enum(['PDF', 'XML', 'FILE']), name: z.string(), contentType: z.string(), sizeBytes: z.number() })),
  grossTotal: price,
  currency: z.string().nullable(),
})
export type OrderDocument = z.infer<typeof documentSchema>

export const documentsSchema = z.object({ asOf: z.string(), seesPrices: z.boolean(), count: z.number(), items: z.array(documentSchema), live })
export type DocumentsRead = z.infer<typeof documentsSchema>

export const fetchDocuments = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<DocumentsRead> =>
  api.get('/portal/customer-documents', { query: { orderId, versions: 'all', limit: 200 }, schema: documentsSchema, signal })

// ---- F-SA-238 (sales page plan N9, P14, R6): the order's shared files grouped like the office's Files tab (B-SA-037's portal read) ----
const portalWords = z.object({ it: z.string(), en: z.string() })
export const orderFilesSchema = z.object({
  asOf: z.string(),
  order: z.object({ id: z.string(), customerRef: z.string().nullable(), yourNumber: z.object({ seq: z.number(), words: portalWords }).nullable() }),
  groups: z.array(
    z.object({
      key: z.string(),
      words: portalWords,
      files: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          kind: z.string(),
          category: z.string().nullable(),
          documentKind: z.string().nullable(),
          documentWords: portalWords.nullable(),
          /** What a plain file is, when it is more than its name: the design they said yes to. */
          said: portalWords.optional().catch(undefined),
          contentType: z.string(),
          sizeBytes: z.number(),
          versionNo: z.number(),
          at: z.string(),
          from: z.object({
            type: z.string(),
            id: z.string(),
            label: z.string().nullable(),
            // s3-files (contract § 4; § 9: read INSIDE `from`): who sent it — you, or "The factory" (never a floor name); absent: not said.
            side: z.enum(['CUSTOMER', 'FACTORY']).nullable().optional().catch(undefined),
            name: z.string().nullable().optional().catch(undefined),
          }),
          line: z.object({ id: z.string(), seq: z.number() }).nullable(),
          /** owr-s2-c6: the chat message this file came with (the customer reads it); null / absent: none. */
          inThread: z.object({ messageId: z.string() }).nullable().optional(),
          // ---- s3-files (contract § 4): what you may change on it (only your own files; absent: nothing), and on `?removed=true` the
          // removed file: when, by whom (you or the factory), whether you may put it back.
          canChange: z.object({ rename: z.boolean(), replace: z.boolean(), remove: z.boolean() }).optional().catch(undefined),
          status: z.string().nullable().optional().catch(undefined),
          removedAt: z.string().nullable().optional().catch(undefined),
          removedBy: z
            .union([z.object({ side: z.enum(['CUSTOMER', 'FACTORY']).nullable().optional().catch(undefined), name: z.string().nullable().optional() }), z.string()])
            .nullable()
            .optional()
            .catch(undefined),
          canPutBack: z.boolean().optional().catch(undefined),
          // ---- end s3-files
        }),
      ),
    }),
  ),
  total: z.number(),
  // owb-po-lm4 (S1 server owb-po-lms1 #2142, items 1–3): "Waiting for files" — the factory's open asks to you (its UPLOAD_DOCUMENT tasks on
  // the order, named by your own reference); what you may do here (add a file, download all as one zip; `ask` is always false: the
  // customer → factory ask is not built). Absent from an older answer: no row, and each door waits for its `may`.
  // owr-s2-12 P10 (the server's owr-s2-2 contract, portal-orders/files.ts): the customer's own asks to the factory (`from: 'YOU'`) carry
  // their version, who asked (you or a colleague by name), the file that answered and whether you may cancel it; all optional.
  asks: z
    .array(
      z.object({
        id: z.string(),
        from: z.enum(['FACTORY', 'YOU']),
        words: portalWords,
        dueOn: z.string().nullable(),
        lateDays: z.number(),
        state: z.enum(['OPEN', 'ARRIVED']),
        version: z.number().optional(),
        askedBy: z.object({ who: z.enum(['YOU', 'COLLEAGUE']), name: z.string().nullable() }).optional(),
        file: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
        mayWithdraw: z.boolean().optional(),
      }),
    )
    .optional()
    .catch(undefined),
  may: z.object({ add: z.boolean(), ask: z.boolean(), zip: z.boolean() }).optional().catch(undefined),
})
export type PortalOrderFiles = z.infer<typeof orderFilesSchema>
export type PortalFileAsk = NonNullable<PortalOrderFiles['asks']>[number]

/**
 * owr-s2-12 P10 (R5 P10; the server's owr-s2-2 contract customer-file-asks/contract.ts; prototype files.js `fask`): "Ask the factory for
 * a file…" — POST /portal/sales-orders/:orderId/file-asks { what (1–200), dueOn? } → 201 { ask } · "Cancel this ask" — POST
 * /portal/file-asks/:askId/withdraw { version }. The customer's OWN order only (another customer's: 404); the files read then lists it.
 */
const fileAskAnswer = z.object({ ask: z.object({ id: z.string(), version: z.number() }).passthrough() })
export const askFactoryForFile = (api: ApiClient, orderId: string, body: { what: string; dueOn?: string }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/file-asks`, { body: { ...body }, schema: fileAskAnswer, idempotencyKey })
export const withdrawFileAsk = (api: ApiClient, askId: string, body: { version: number }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/file-asks/${encodeURIComponent(askId)}/withdraw`, { body: { ...body }, schema: fileAskAnswer, idempotencyKey })
/**
 * owr-s2-17 (the server's owr-s2-9b contract customer-file-asks/contract.ts; prototype files.js:28 `fileAccept` / `fask|<order>|<ask>`):
 * "Accept" — POST /portal/file-asks/:askId/accept { version } → { ask } (ACCEPTED: the ask is closed) · "Ask again…" — POST
 * /portal/file-asks/:askId/ask-again { version, why 1–200 } → 201 { ask (the next round, OPEN), earlier (ASKED_AGAIN: it keeps its file) }.
 * The customer's OWN arrived ask only (another customer's: 404; not arrived: 409).
 */
export const ASK_AGAIN_WHY_MAX = 200
export const acceptFileAsk = (api: ApiClient, askId: string, body: { version: number }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/file-asks/${encodeURIComponent(askId)}/accept`, { body: { ...body }, schema: fileAskAnswer, idempotencyKey })
export const askFileAgain = (api: ApiClient, askId: string, body: { version: number; why: string }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/file-asks/${encodeURIComponent(askId)}/ask-again`, { body: { ...body }, schema: fileAskAnswer.passthrough(), idempotencyKey })

/** GET /portal/sales-orders/:orderId/files — the customer's own shared files of the order (another customer's: "not found"). */
export const fetchOrderFiles = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<PortalOrderFiles> => api.get(`/portal/sales-orders/${encodeURIComponent(orderId)}/files`, { schema: orderFilesSchema, signal })
// ---- end F-SA-238

// ---- s3-files (N11, N31; contract § 3, § 4): the ONE list on the portal — "Removed (n)", Remove / Put back, Rename…, Replace…, previews ----
/** GET /portal/sales-orders/:orderId/files?removed=true — the order's REMOVED files only (the same walls). */
export const fetchRemovedOrderFiles = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<PortalOrderFiles> =>
  api.get(`/portal/sales-orders/${encodeURIComponent(orderId)}/files`, { query: { removed: true }, schema: orderFilesSchema, signal })
const changedFile = z.object({ file: z.object({}).passthrough() }).passthrough()
const enc = encodeURIComponent
/** POST /portal/files/:fileId/remove { reason? } — your own file (and its copies) leaves the lists; it can come back. */
export const removePortalFile = (api: ApiClient, fileId: string, idempotencyKey: string = newIdempotencyKey()) => api.post(`/portal/files/${enc(fileId)}/remove`, { body: {}, schema: changedFile, idempotencyKey })
/** POST /portal/files/:fileId/put-back — a removed file of yours back in the lists. */
export const putBackPortalFile = (api: ApiClient, fileId: string, idempotencyKey: string = newIdempotencyKey()) => api.post(`/portal/files/${enc(fileId)}/put-back`, { body: {}, schema: changedFile, idempotencyKey })
/** POST /portal/files/:fileId/rename { name } — your own file's new name (a new version; the old name stays in the old one). */
export const renamePortalFile = (api: ApiClient, fileId: string, name: string, idempotencyKey: string = newIdempotencyKey()) => api.post(`/portal/files/${enc(fileId)}/rename`, { body: { name }, schema: changedFile, idempotencyKey })
/** POST /portal/files/:fileId/versions (the office's body), the bytes to the store, POST /portal/files/:newFileId/complete: Replace…. */
export async function replacePortalFile(api: ApiClient, fileId: string, file: File, name: string): Promise<{ readonly id: string; readonly status: string }> {
  const bytes = await file.arrayBuffer()
  const contentType = file.type || 'application/octet-stream'
  const made = await api.post(`/portal/files/${enc(fileId)}/versions`, { body: { originalName: name, contentType, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) }, schema: z.object({ file: z.object({ id: z.string() }).passthrough(), upload: presigned }), idempotencyKey: newIdempotencyKey() })
  await putToStore(made.upload, new Blob([bytes], { type: contentType }))
  const done = await api.post(`/portal/files/${enc(made.file.id)}/complete`, { body: {}, schema: z.object({ file: addedFile }), idempotencyKey: newIdempotencyKey() })
  return { id: done.file.id, status: done.file.status }
}
/** The four acts for the files of a lines grid (lib/lines-grid/draft/use-draft-files.ts). */
export const portalFileRoutes = (api: ApiClient): FileRoutes => ({
  rename: (file, name) => renamePortalFile(api, file.id, name),
  replace: (file, next) => replacePortalFile(api, file.id, next, next.name),
  remove: (file) => removePortalFile(api, file.id),
  putBack: (fileId) => putBackPortalFile(api, fileId),
})
/** GET /files/:fileId/preview — a file's inline address for its tile (the generic preview serves a partner its own shared files). */
export const previewPortalFile = (api: ApiClient, fileId: string) =>
  api.get(`/files/${enc(fileId)}/preview`, { schema: z.object({ preview: z.object({ url: z.string(), headers: z.record(z.string(), z.string()).optional(), expiresAt: z.string() }).passthrough() }) }).then((answer) => answer.preview)
// ---- end s3-files

// ---- owb-po-lm4 (S1 server owb-po-lms1 #2142, items 2 and 3): "Download all" (ONE zip of the files the read lists, a folder per group,
// logged) and "Add a file…" (announced on the order or one of its lines — LINES needs its line —, its bytes PUT to the store, completed;
// shared with the factory). Called only when the read's `may` says so (portal.upload for a file).
export async function downloadOrderFilesZip(api: ApiClient, orderId: string, idempotencyKey: string = newIdempotencyKey()): Promise<{ bytes: Uint8Array; fileName: string | null }> {
  let disposition: string | null = null
  const bytes = await api.bytes(`/portal/sales-orders/${encodeURIComponent(orderId)}/files/zip`, { method: 'POST', body: {}, idempotencyKey, onHeaders: (headers) => (disposition = headers.get('content-disposition')) })
  return { bytes, fileName: fileNameOf(disposition) }
}
export interface PortalFileAnnounce extends OrderFileAnnounce {
  readonly group: 'ORDER' | 'LINES'
  /** The line a LINES file lands on (required for LINES). */
  readonly lineId?: string
  /** owr-s1-p3 (FINISH PORTAL H6): "Attach a mockup" — the line's mockup (a PDF, a JPG or a PNG). */
  readonly mockup?: boolean
}
const addedFile = z.object({ id: z.string(), status: z.string(), /** The virus check still looks at it (else a file that is not there did not arrive whole, or is not safe). */ held: z.boolean().optional().catch(undefined) })
export const announcePortalOrderFile = (api: ApiClient, orderId: string, body: PortalFileAnnounce, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/files`, { body: { ...body }, schema: z.object({ file: addedFile, upload: presigned }), idempotencyKey })
export const completePortalOrderFile = (api: ApiClient, orderId: string, fileId: string, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/files/${encodeURIComponent(fileId)}/complete`, { body: {}, schema: z.object({ file: addedFile }), idempotencyKey }).then((answer) => answer.file)
// ---- end owb-po-lm4

export const downloadSchema = z.object({
  download: z.object({ mode: z.enum(['inline', 'download']), method: z.literal('GET'), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() }),
})
export type DocumentDownload = z.infer<typeof downloadSchema>['download']

/** One logged open (preview) or download: a presigned GET that lives 60 seconds. */
export const openDocument = (api: ApiClient, fileId: string, mode: 'download' | 'preview'): Promise<DocumentDownload> =>
  api.post(`/portal/customer-documents/${encodeURIComponent(fileId)}/download`, { body: { mode }, schema: downloadSchema, idempotencyKey: newIdempotencyKey() }).then((read) => read.download)

// ── the deposit paid online (B-W2b-185; FAKE provider only) ───────────────────────────────────────────────────────────
export const INTENT_STATUSES = ['CREATED', 'WAITING', 'SUCCEEDED', 'FAILED', 'CANCELLED'] as const
export const intentSchema = z.object({
  id: z.string(),
  method: z.enum(['CARD', 'SEPA_DEBIT']),
  amount: price,
  currency: z.string(),
  status: z.enum(INTENT_STATUSES),
  failureCode: z.string().nullable(),
  finishedAt: z.string().nullable(),
})
export type PaymentIntent = z.infer<typeof intentSchema>

export const openItemsSchema = z.object({
  deposits: z.array(z.object({ depositRequestId: z.string(), orderNumber: z.string().nullable(), dueDate: z.string(), open: price, total: price, currency: z.string(), payment: intentSchema.nullable(), canPay: z.boolean() })),
  card: z.object({ available: z.boolean(), methods: z.array(z.enum(['CARD', 'SEPA_DEBIT'])), provider: z.string().nullable(), mode: z.string().nullable() }),
  mayPay: z.boolean(),
})
export type OpenItems = z.infer<typeof openItemsSchema>

export const fetchOpenItems = (api: ApiClient, signal?: AbortSignal): Promise<OpenItems> => api.get('/portal/payments/open-items', { schema: openItemsSchema, signal })

export const startedSchema = z.object({
  intent: intentSchema,
  provider: z.object({ name: z.string(), mode: z.string(), clientSecret: z.string(), publishableKey: z.string().nullable() }).nullable(),
  resumed: z.boolean(),
})
export type StartedPayment = z.infer<typeof startedSchema>

export const startDepositPayment = (api: ApiClient, depositRequestId: string, method: 'CARD' | 'SEPA_DEBIT', idempotencyKey: string = newIdempotencyKey()): Promise<StartedPayment> =>
  api.post('/portal/payments/intents', { body: { depositRequestId, method }, schema: startedSchema, idempotencyKey })

export const fetchIntent = (api: ApiClient, intentId: string, signal?: AbortSignal): Promise<PaymentIntent> =>
  api.get(`/portal/payments/intents/${encodeURIComponent(intentId)}`, { schema: z.object({ intent: intentSchema }), signal }).then((read) => read.intent)

/** The FAKE provider's own fields (local and test only; 404 anywhere else): what a card or a bank would do. */
export const FAKE_SCENARIOS = ['succeed', 'decline', 'authenticate', 'fail_authentication', 'settle'] as const
export type FakeScenario = (typeof FAKE_SCENARIOS)[number]
export const confirmFake = (api: ApiClient, clientSecret: string, scenario: FakeScenario) =>
  api.post('/payment-fake/confirm', { body: { clientSecret, scenario }, schema: z.object({ state: z.string() }), idempotencyKey: newIdempotencyKey() })
