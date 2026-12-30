import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { AddressRead } from '@nexus/factory-domain/parties/address-approval'
import type { SizePick } from '@nexus/factory-domain/sales/other-products/planned-sizes'
import type { OptionPick } from '@nexus/factory-domain/sales/portal-ordering/option-picks'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { closeProductSchema, otherKindSchema } from '../confirm-row/api'
import type { LineTarget, NewProductBody } from '../confirm-row/model'
import type { MarkablePart, OrderDraftPort } from '../../../../lib/order-draft/api-port'
import { draftFileSchema, presignedSchema, recordSchema, rowsAnswerSchema, type CustomLineFields, type CustomLineKind, type DraftFile, type DraftFileAnnounce, type DraftRecord, type HeaderBody, type PersonFields } from '../../../../lib/order-draft/schema'

/**
 * The office's door to the ONE draft order (THE SIMPLE ORDER START, od-w2.1; 13-backend § 4): the SAME draft commands the portal calls,
 * on `/sales/order-requests/:id/…` — each answers the draft's record (the portal's shape, grain-filtered). The handler checks
 * `orders.manage` (reads: `orders.view`) over the company and THAT draft's customer first (404 out of reach: the brand wall); a body
 * names no party. The start names the customer (`partyId`, one only); the office read (`GET …/:id`) adds the draft's customer, the styles
 * made for it and what this reader may do (Confirm, Make style draft). `…/confirm` = send (if still a draft) + the existing accept.
 */

const path = (id: string) => `/sales/order-requests/${encodeURIComponent(id)}`

export const officeDraftPort = (api: ApiClient): OrderDraftPort => ({
  read: (id, signal) => api.get(`${path(id)}/draft`, { schema: recordSchema, signal }),
  header: (id, body, idempotencyKey) => api.request('PATCH', path(id), { body, schema: recordSchema, idempotencyKey }),
  changeLine: (id, lineId, body, idempotencyKey) => api.request('PUT', `${path(id)}/lines/${encodeURIComponent(lineId)}`, { body, schema: recordSchema, idempotencyKey }),
  removeLine: (id, lineId, version, idempotencyKey) => api.request('DELETE', `${path(id)}/lines/${encodeURIComponent(lineId)}`, { query: { version }, schema: recordSchema, idempotencyKey }),
  addCustomLine: (id, body: { version: number; line: { kind: CustomLineKind } & CustomLineFields }, idempotencyKey) => api.post(`${path(id)}/custom-lines`, { body, schema: recordSchema, idempotencyKey }),
  changeCustomLine: (id, lineId, body, idempotencyKey) => api.request('PUT', `${path(id)}/custom-lines/${encodeURIComponent(lineId)}`, { body, schema: recordSchema, idempotencyKey }),
  saveRows: (id, body, idempotencyKey) => api.request('PUT', `${path(id)}/rows`, { body, schema: rowsAnswerSchema, idempotencyKey }), // Session 2 PR 2
  addPeople: (id, lineId, body: { version: number; people: PersonFields[] }, idempotencyKey) => api.post(`${path(id)}/lines/${encodeURIComponent(lineId)}/people`, { body, schema: recordSchema, idempotencyKey }),
  changePerson: (id, lineId, personId, body, idempotencyKey) => api.request('PUT', `${path(id)}/lines/${encodeURIComponent(lineId)}/people/${encodeURIComponent(personId)}`, { body, schema: recordSchema, idempotencyKey }),
  removePerson: (id, lineId, personId, version, idempotencyKey) => api.request('DELETE', `${path(id)}/lines/${encodeURIComponent(lineId)}/people/${encodeURIComponent(personId)}`, { query: { version }, schema: recordSchema, idempotencyKey }),
  announceFile: (id, body: DraftFileAnnounce, idempotencyKey) => api.post(`${path(id)}/files`, { body, schema: z.object({ file: draftFileSchema, upload: presignedSchema }), idempotencyKey }),
  completeFile: (id, fileId, idempotencyKey): Promise<DraftFile> => api.post(`${path(id)}/files/${encodeURIComponent(fileId)}/complete`, { body: {}, schema: z.object({ file: draftFileSchema }), idempotencyKey }).then((answer) => answer.file),
  removeFile: (id, fileId, version, idempotencyKey) => api.request('DELETE', `${path(id)}/files/${encodeURIComponent(fileId)}`, { query: { version }, schema: recordSchema, idempotencyKey }),
  markFile: (id, fileId, body: { version: number; part: MarkablePart }, idempotencyKey) => api.request('PATCH', `${path(id)}/files/${encodeURIComponent(fileId)}`, { body, schema: recordSchema, idempotencyKey }),
  // Session 2 PR 2: the grid's ⋯ in the office too (the server's routes since owb-po1).
  copyLine: (id, lineId, version, idempotencyKey) => api.post(`${path(id)}/lines/${encodeURIComponent(lineId)}/copy`, { body: { version }, schema: recordSchema, idempotencyKey }),
  putBackLine: (id, lineId, version, idempotencyKey) => api.post(`${path(id)}/lines/${encodeURIComponent(lineId)}/put-back`, { body: { version }, schema: recordSchema, idempotencyKey }),
})

/** The office start: ONE customer and what was typed first (the mail's subject and message); nothing else is needed. */
export const createOfficeDraft = (api: ApiClient, body: { companyId: string; partyId: string } & HeaderBody, idempotencyKey: string = newIdempotencyKey()): Promise<DraftRecord> =>
  api.post('/sales/order-requests', { body, schema: recordSchema, idempotencyKey })

/** The office read's own facts (the host cards): the draft's customer, the styles made for it, what this reader may do. */
const officeReadSchema = z.object({
  request: z.object({
    id: z.string(),
    party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
    styles: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), status: z.string() })).optional().catch(undefined),
    /** How it was answered, and by whom (absent: an older read). */
    status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN']).optional(),
    decidedBy: z.string().nullable().optional(),
    decidedAt: z.string().nullable().optional(),
    // owr-s2-fl4 (full list row 10): Restrict on the floor of a Draft / Sent order — by whom and when; null: open; absent: an older read.
    restricted: z.object({ by: z.string(), at: z.string() }).nullable().optional(),
  }),
  may: z.object({ order: z.boolean(), quote: z.boolean(), refuse: z.boolean().optional(), confirm: z.boolean().optional(), styleDraft: z.boolean().optional() }),
  /** A private customer: the VAT (percent) they pay on top of each price here. */
  vatOnTop: z.string().nullable().optional(),
})
export type OfficeRead = z.infer<typeof officeReadSchema>

export const readOfficeRequest = (api: ApiClient, id: string, signal?: AbortSignal): Promise<OfficeRead> => api.get(path(id), { schema: officeReadSchema, signal })

/** One row of the Confirm window's map: the line it becomes — its product and colour (there already, or made by the Confirm: confirm-row/model
 * `targetOf`), and what the office types over its sizes and its price. */
export interface ConfirmInto extends LineTarget {
  sizes?: { size: string; quantity: number }[]
  unitPrice?: string
}

/** today's accept body (`POST …/confirm` = send if still a draft + accept): as ORDER or QUOTE, the rows mapped, the prices typed. */
export interface ConfirmBody {
  version: number
  as: 'ORDER' | 'QUOTE'
  promiseDate?: string | null
  lines?: { lineId: string; unitPrice: string }[]
  map?: { lineId: string; into: ConfirmInto[] }[]
  /** Session 2 PR 4 (D3): the new products of this customer the rows name by `newProductKey`. */
  newProducts?: NewProductBody[]
  /** owr-s2-ov2a (BLOCKS A8, A12; the override kit): each stop's yes — its tick, or its words (./questions answersBody). */
  override?: OverrideInput
  /** What was picked for each size in words that names none. */
  sizePicks?: SizePick[]
  /** What was picked where a product wants a choice first. */
  optionPicks?: OptionPick[]
  /** The window said "the price comes later". */
  priceLater?: boolean
  /** The customer's own order number, typed in the window. */
  customerRef?: string
  /** The new delivery addresses the window showed, each at the version it showed. */
  addressesRead?: AddressRead[]
}

const confirmAnswer = z.object({
  made: z.object({
    as: z.enum(['ORDER', 'QUOTE']),
    salesOrderId: z.string().nullable(),
    quoteId: z.string().nullable(),
    number: z.string(),
    /** An order that waits for somebody is made, and not confirmed yet. */
    confirmed: z.boolean().optional().default(true),
    waitsFor: z.enum(['CREDIT', 'YES', 'MEASUREMENTS']).nullable().optional().default(null),
    /** The customer reads the news in the portal (after the Undo's seconds). */
    told: z.boolean().optional().default(false),
    /** Session 2 PR 4: what the office reads beside what was made, in both languages; what a quote left out of the lines asked. */
    warnings: z.array(z.object({ it: z.string(), en: z.string() })),
    dropped: z.array(z.object({ seq: z.number().int(), size: z.string().nullable() })),
  }),
})
export type ConfirmAnswer = z.infer<typeof confirmAnswer>

/** owr-s2-fl4 (full list row 10): POST /sales/order-requests/:id/restrict — Restrict on the floor (or open it again) before Confirm. */
export const restrictRequest = (api: ApiClient, id: string, body: { readonly version: number; readonly restricted: boolean }, idempotencyKey: string = newIdempotencyKey()): Promise<DraftRecord & { readonly changed?: boolean | undefined }> =>
  api.post(`/sales/order-requests/${encodeURIComponent(id)}/restrict`, { body, schema: recordSchema.extend({ changed: z.boolean().optional() }), idempotencyKey })

export const confirmDraft = (api: ApiClient, id: string, body: ConfirmBody, idempotencyKey: string = newIdempotencyKey()): Promise<ConfirmAnswer> =>
  api.post(`${path(id)}/confirm`, { body, schema: confirmAnswer, idempotencyKey })

/** The small pictures of the request's files, many in one call (lib/files-cell). */
export const requestPreviewsRoute = (id: string): string => `${path(id)}/files/previews`

const otherRowsSchema = z.object({ mayMake: z.boolean(), rows: z.array(z.object({ lineId: z.string(), words: z.string().nullable(), kind: otherKindSchema, close: z.array(closeProductSchema) })) })
export type OtherRows = z.infer<typeof otherRowsSchema>
/** Session 2 PR 4 (D3, N13): the rows that name no product yet — their words, their kind, "Did you mean …?", and whether this reader may make one. */
export const readOtherRows = (api: ApiClient, id: string, signal?: AbortSignal): Promise<OtherRows> => api.get(`/sales/order-requests/${encodeURIComponent(id)}/other-rows`, { schema: otherRowsSchema, signal })

/** Make style draft on the open draft: the Inquiry's body; the brand is the DRAFT's customer (never one the body names). */
export const makeDraftStyle = (api: ApiClient, id: string, body: { version: number; code: string; name?: string; productType: string; sizeScaleId?: string; season?: string; fileIds: string[] }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`${path(id)}/style-draft`, { body, schema: z.object({ styleId: z.string(), code: z.string(), version: z.number() }), idempotencyKey })
