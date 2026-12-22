import { z } from 'zod'
import { PAPER_ACTS, PAPERS, type MissingPaper } from '@nexus/factory-domain/compliance/missing/rules'
import type { ApiClient } from '../../../lib/api/client'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { announceDocument, confirmDocument } from '../../products/styles/api'

/** Certificates & papers › Missing (apps/factory-api modules/compliance/missing). */

const paper = z.object({
  paper: z.enum(PAPERS),
  stops: z.array(z.enum(['PRODUCTION', 'LABELS', 'SHIPPING'])),
  endsBefore: z.boolean(),
  urgency: z.enum(['NOW', 'SOON', 'LATER']),
  languages: z.array(z.string()),
  made: z.object({ documentId: z.string(), language: z.string(), at: z.string() }).nullable(),
  who: z.array(z.object({ id: z.string(), name: z.string() })),
  asked: z.object({ taskId: z.string(), who: z.string().nullable(), at: z.string() }).nullable(),
  acts: z.array(z.enum(PAPER_ACTS)),
})
export type Paper = z.infer<typeof paper>

const product = z.object({
  style: z.object({ id: z.string(), code: z.string(), name: z.string(), companyId: z.string().nullable() }),
  revision: z.object({ id: z.string(), revision: z.number() }).nullable(),
  day: z.string().nullable(),
  orders: z.array(z.object({ id: z.string(), number: z.string(), day: z.string().nullable() })),
  ordersCount: z.number(),
  workOrdersCount: z.number(),
  papers: z.array(paper),
})
export type Product = z.infer<typeof product>

const missingSchema = z.object({ today: z.string(), products: z.array(product), complete: z.number(), more: z.boolean() })
export type Missing = z.infer<typeof missingSchema>

export const readMissing = (api: ApiClient, signal?: AbortSignal) => api.get('/compliance/missing', { schema: missingSchema, signal })

export const askForPaper = (api: ApiClient, body: { styleId: string; paper: MissingPaper; day?: string }, idempotencyKey: string) =>
  api.post('/compliance/missing/ask', { body, schema: z.object({ taskId: z.string(), who: z.string(), already: z.boolean() }), idempotencyKey })

/** "Ask…" taken back: its task is cancelled. */
export const takeBackAsk = async (api: ApiClient, taskId: string, idempotencyKey: string) => {
  const { task } = await api.get(`/tasks/${encodeURIComponent(taskId)}`, { schema: z.object({ task: z.object({ version: z.number() }) }) })
  await api.post(`/tasks/${encodeURIComponent(taskId)}/status`, { body: { version: task.version, status: 'CANCELLED' }, idempotencyKey })
}

/** The signed paper (a PDF) put on file: from now on the goods may go. */
export async function addSigned(api: ApiClient, styleId: string, input: { readonly revisionId: string; readonly kind: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION'; readonly language: string; readonly file: File }): Promise<void> {
  const bytes = await input.file.arrayBuffer()
  const announced = await announceDocument(api, styleId, { revisionId: input.revisionId, kind: input.kind, language: input.language, number: null, originalName: input.file.name || 'paper.pdf', contentType: 'application/pdf', sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) })
  await putToStore(announced.upload, bytes)
  await confirmDocument(api, styleId, announced.documentId, announced.fileId)
}
