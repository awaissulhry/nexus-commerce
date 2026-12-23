import { z } from 'zod'
import { DOCUMENT_KINDS, type DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import type { ApiClient } from '../../lib/api/client'
import { putToStore, sha256Hex } from '../store'

/** The signed papers a product still needs, and their upload where the work stopped for them (API compliance/add-paper, product/compliance). */
const papers = z.object({
  style: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  revision: z.object({ id: z.string(), revision: z.number() }).nullable(),
  papers: z.array(z.object({ kind: z.enum(DOCUMENT_KINDS), needed: z.array(z.string()), choices: z.array(z.string()) })),
  mayAdd: z.boolean(),
})
export type PapersToAdd = z.infer<typeof papers>

const query = (values: Record<string, string | null | undefined>) => new URLSearchParams(Object.entries(values).flatMap(([key, value]) => (value ? [[key, value]] : []))).toString()
export const readPapersToAdd = (api: ApiClient, styleId: string, workOrderId: string | null, signal?: AbortSignal): Promise<PapersToAdd> => api.get(`/compliance/papers-to-add?${query({ styleId, workOrderId })}`, { schema: papers, ...(signal ? { signal } : {}) })

const announced = z.object({ document: z.object({ id: z.string() }), file: z.object({ id: z.string() }), upload: z.object({ url: z.string(), method: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() }) })

/** A paper that is in: what takes it back. */
export interface AddedPaper {
  readonly documentId: string
  readonly fileId: string
}

/**
 * One signed PDF: announced, put into the store, confirmed. From then on it is the paper in force. `key` stays the same for a try again.
 * `holdsBoth`: somebody said that this PDF is the declaration and the paper for the user in one.
 */
export async function addPaper(api: ApiClient, styleId: string, paper: { readonly revisionId: string; readonly kind: DocumentKind; readonly language: string; readonly holdsBoth?: boolean }, file: File, key: string): Promise<AddedPaper> {
  const bytes = await file.arrayBuffer()
  const base = `/product/styles/${encodeURIComponent(styleId)}/compliance/documents`
  const answer = await api.post(base, { body: { ...paper, originalName: file.name, contentType: 'application/pdf', sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) }, schema: announced, idempotencyKey: key })
  await putToStore(answer.upload as Parameters<typeof putToStore>[0], bytes)
  await api.post(`${base}/${encodeURIComponent(answer.document.id)}/files/${encodeURIComponent(answer.file.id)}/complete`, { idempotencyKey: `${key}.done` })
  return { documentId: answer.document.id, fileId: answer.file.id }
}

/** The shipments that left with a copy of a paper taken back; the ones on their way out here lost it. */
const wentOut = z.object({ shipments: z.array(z.object({ id: z.string(), number: z.string(), pieces: z.number() })), /** How many more this reader does not see. */ others: z.number() })
export type WentOut = z.infer<typeof wentOut>
/** A new version took the place of one that left with these shipments (none, or no version before: null). */
export const confirmedPaper = z.object({ wentOut: wentOut.nullable().default(null) })
export const takenBack = z.object({ wentOut: wentOut.nullable(), /** The file is the one in force now. */ inForce: z.boolean() })

/** A wrong paper is no paper any more (the file is kept); `back`: it is one again. Where it went out already. */
export const takeBackPaper = async (api: ApiClient, styleId: string, paper: AddedPaper, key: string, back = false): Promise<WentOut | null> =>
  (await api.post(`/product/styles/${encodeURIComponent(styleId)}/compliance/documents/${encodeURIComponent(paper.documentId)}/files/${encodeURIComponent(paper.fileId)}/${back ? 'put-back' : 'take-back'}`, { schema: takenBack, idempotencyKey: key })).wentOut
