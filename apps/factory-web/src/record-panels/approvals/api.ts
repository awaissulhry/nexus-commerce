import { z } from 'zod'
import { APPROVAL_KINDS, APPROVAL_STATUSES, type ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import type { RecordKey } from '../api'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'

/**
 * "Ask a partner to approve" from a record (apps/factory-api platform/approvals-out office.ts, B-W2b-184; COL-064): the
 * record's requests (`GET /approvals-out?recordType&recordId`: the kinds it takes, why it may not be asked now, each
 * request with its state, answer, markup and links), the ask (`POST /approvals-out`: ONE command makes the request, its
 * APPROVAL link and the partner's task; `send` mails the link, else the API gives the link ONCE to pass on), and the
 * withdraw (`POST /approvals-out/:id/withdraw {version}`). Office only: partners.approvals.view / .ask plus the record's own
 * permission (the API checks both). No money here: only a revised order's link page shows the party its own prices.
 */

const words = z.object({ it: z.string(), en: z.string() })

export const officeRequestSchema = z.object({
  id: z.string(),
  companyId: z.string(),
  kind: z.enum(APPROVAL_KINDS),
  /** B-W2b-F16: the record's label in both languages; the kind, state and due are shown in our words from the codes. */
  record: z.object({ type: z.string(), id: z.string(), words }),
  party: z.object({ id: z.string(), name: z.string() }),
  contactId: z.string().nullable(),
  /** Null: its words can hold an amount, and this person reads no such words. */
  question: z.string().nullable(),
  dueAt: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  answer: z
    .object({
      at: z.string(),
      typedName: z.string(),
      words: z.string().nullable(),
      // B-PR-30a: OFFICE — decided for the customer by an office person (typedName / personName), with the reason it reads.
      via: z.enum(['LINK', 'PORTAL', 'OFFICE']),
      personName: z.string().nullable(),
      markup: z.object({ fileId: z.string(), page: z.number().nullable(), shapes: z.array(z.unknown()), note: z.string().nullable() }).nullable(),
    })
    .nullable(),
  /** The office took the answer back (absent: an older answer of the API). */
  reversed: z.object({ at: z.string(), byName: z.string().nullable().optional(), reason: z.string().nullable().optional() }).nullable().optional(),
  withdrawn: z.object({ at: z.string(), byName: z.string().nullable(), reason: z.string().nullable() }).nullable(),
  askedBy: z.string().nullable(),
  createdAt: z.string(),
  /** The order has another picture since the question went (absent: an older answer of the API). */
  pictureBefore: z.boolean().optional(),
  /** Of an order with several designs: the products this question is the last word about; none: a newer one took its place; null: it is about all (absent: an older answer of the API). */
  products: z.array(z.object({ line: z.number(), name: z.string() })).nullable().optional(),
  files: z.array(z.object({ id: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number() })),
  links: z.array(z.object({ id: z.string(), email: z.string().nullable(), expiresAt: z.string(), used: z.boolean(), revoked: z.boolean(), lastUsedAt: z.string().nullable() })),
  /** `takeFilesBack`: it is over and the customer still opens its files (absent: an older answer of the API). */
  may: z.object({ withdraw: z.boolean(), takeFilesBack: z.boolean().optional() }),
  version: z.number(),
})
export type OfficeRequest = z.infer<typeof officeRequestSchema>

export const recordRequestsSchema = z.object({
  record: z.object({ type: z.string(), id: z.string(), words }),
  kinds: z.array(z.enum(APPROVAL_KINDS)),
  held: z.string().nullable(),
  requests: z.array(officeRequestSchema),
  /** The designer's wall: a factory designer's design goes to the office, which sends it to the customer; absent: no designer. */
  toOffice: z.boolean().optional().catch(undefined),
  /** A designer's drawing waits for the office's look: these files go to the customer next, not the order's picture. Absent: none waits. */
  handedOver: z.object({ fileIds: z.array(z.string()).min(1), language: z.enum(['it', 'en']) }).optional(),
})
export type RecordRequests = z.infer<typeof recordRequestsSchema>

/** `request` null: a factory designer's design went to the office (`withOffice`), nothing to the customer. */
export const askAnswerSchema = z.object({ request: officeRequestSchema.nullable(), withOffice: z.object({ messageId: z.string(), told: z.number(), /** What waits: "take it back" until the office answered; absent: an older answer. */ passId: z.string().optional().catch(undefined), version: z.number().optional().catch(undefined) }).optional().catch(undefined), url: z.string().nullable(), delivery: z.enum(['SENT', 'FAILED', 'QUEUED']).nullable() })
export type AskAnswer = z.infer<typeof askAnswerSchema>

export interface AskBody {
  kind: ApprovalKind
  recordType: string
  recordId: string
  question: string
  dueAt: string
  fileIds: string[]
  /** A factory designer's word to the office beside the design; the customer never reads it. */
  officeNote?: string
  send: boolean
  email?: string
  language?: 'it' | 'en'
  /** owr-ov-a7 (BLOCKS A47): REPLACES_WAITING passed with the reason — the waiting request of the same kind is withdrawn. */
  override?: OverrideInput
}

export function readRecordRequests(api: ApiClient, record: RecordKey, signal?: AbortSignal): Promise<RecordRequests> {
  return api.get('/approvals-out', { query: { recordType: record.type, recordId: record.id }, schema: recordRequestsSchema, signal })
}

export function askApproval(api: ApiClient, body: AskBody): Promise<AskAnswer> {
  return api.post('/approvals-out', { body, schema: askAnswerSchema, idempotencyKey: newIdempotencyKey() })
}

export function withdrawApproval(api: ApiClient, requestId: string, version: number, reason: string | null): Promise<{ request: OfficeRequest }> {
  return api.post(`/approvals-out/${encodeURIComponent(requestId)}/withdraw`, { body: { version, reason }, schema: z.object({ request: officeRequestSchema }), idempotencyKey: newIdempotencyKey() })
}

/** A question that is over: the customer opens its files no more; the answer stays. */
export function takeFilesBack(api: ApiClient, requestId: string, version: number): Promise<{ request: OfficeRequest }> {
  return api.post(`/approvals-out/${encodeURIComponent(requestId)}/take-files-back`, { body: { version }, schema: z.object({ request: officeRequestSchema }), idempotencyKey: newIdempotencyKey() })
}
