import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import type { DraftFilePart } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import type { AskRowInput } from '../../../../lib/lines-grid/order/asks'
import { askFileSchema, askShape } from '../../../../lib/lines-grid/order/schema'
import type { LineLayout } from '../../../../lib/order-draft/schema'
import { putToStore, sha256Hex } from '../../../../record-panels/store'

/**
 * Session 2 PR 4 — the new lines a customer asks for after Confirm, from the portal (apps/factory-api modules/sales/line-asks/portal):
 * the list, many rows in ONE write with an answer per row, take one back, ask again, a file of one; and the Lines grid's columns kept on the
 * order. No answer holds a price.
 */
const words = z.object({ it: z.string(), en: z.string() })

const portalAskSchema = z.object({ ...askShape, mine: z.boolean() })
export type PortalLineAsk = z.infer<typeof portalAskSchema>
const listShape = {
  asOf: z.string(),
  orderId: z.string(),
  /** Whether the order takes a new line now; why not, in words. */
  newLines: z.object({ possible: z.boolean(), words: words.nullable() }),
  asks: z.array(portalAskSchema),
}
export const lineAsksSchema = z.object(listShape)
export type LineAsksRead = z.infer<typeof lineAsksSchema>

const askVerdictSchema = z.discriminatedUnion('ok', [
  z.object({ key: z.string(), ok: z.literal(true), askId: z.string() }),
  z.object({ key: z.string(), ok: z.literal(false), askId: z.string().nullable(), code: z.string(), words, issues: z.array(z.object({ path: z.string(), message: z.string() })) }),
])
export type AskVerdict = z.infer<typeof askVerdictSchema>
export const askRowsAnswerSchema = z.object({ ...listShape, rows: z.array(askVerdictSchema) })

const enc = encodeURIComponent
const base = (orderId: string) => `/portal/sales-orders/${enc(orderId)}/line-asks`

export const fetchLineAsks = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<LineAsksRead> => api.get(base(orderId), { schema: lineAsksSchema, signal })
export const putAskRows = (api: ApiClient, orderId: string, rows: readonly AskRowInput[], idempotencyKey: string = newIdempotencyKey()): Promise<z.infer<typeof askRowsAnswerSchema>> => api.request('PUT', `${base(orderId)}/rows`, { body: { rows }, schema: askRowsAnswerSchema, idempotencyKey })
export const withdrawAsk = (api: ApiClient, orderId: string, ask: { readonly id: string; readonly version: number }): Promise<LineAsksRead> => api.post(`${base(orderId)}/${enc(ask.id)}/withdraw`, { body: { version: ask.version }, schema: lineAsksSchema, idempotencyKey: newIdempotencyKey() })
export const askAgain = (api: ApiClient, orderId: string, askId: string): Promise<LineAsksRead> => api.post(`${base(orderId)}/${enc(askId)}/again`, { body: {}, schema: lineAsksSchema, idempotencyKey: newIdempotencyKey() })

const presigned = z.object({ method: z.enum(['PUT', 'GET']), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() })
/** A file of a new line, in two steps: announced, its bytes to the store, completed. */
export async function addAskFile(api: ApiClient, orderId: string, askId: string, part: DraftFilePart, file: File): Promise<z.infer<typeof askFileSchema>> {
  const bytes = await file.arrayBuffer()
  const contentType = file.type || 'application/octet-stream'
  const made = await api.post(`${base(orderId)}/${enc(askId)}/files`, { body: { part, originalName: file.name, contentType, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) }, schema: z.object({ file: askFileSchema, upload: presigned }), idempotencyKey: newIdempotencyKey() })
  await putToStore(made.upload, new Blob([bytes], { type: contentType }))
  return (await api.post(`${base(orderId)}/${enc(askId)}/files/${enc(made.file.id)}/complete`, { body: {}, schema: z.object({ file: askFileSchema }), idempotencyKey: newIdempotencyKey() })).file
}

/** The grid's columns on this order (null: as they start). */
export const saveOrderLayout = (api: ApiClient, orderId: string, lineLayout: LineLayout | null) => api.request('PUT', `/portal/sales-orders/${enc(orderId)}/line-layout`, { body: { lineLayout }, schema: z.object({}).passthrough(), idempotencyKey: newIdempotencyKey() })
