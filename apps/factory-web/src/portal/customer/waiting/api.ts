import { z } from 'zod'
import { APPROVAL_DECISIONS, APPROVAL_KINDS, APPROVAL_STATUSES } from '@nexus/factory-domain/approvals-out/kinds'
import type { ApiClient } from '../../../lib/api/client'

/**
 * F-PR-14 — what Waiting for you reads (production plan §5; 06-tree B.3; wall PW-P05), each answer checked: GET /portal/approvals
 * (B-W2b-184; B-PR-29 `waitingFor`, the named approver's name to the others; F-PR-14 `waitingForBuyer`, a priced counter-offer the
 * reader may not answer) — the session's own party only. The answer itself is the Approve pop-up's (home/api: the request's page,
 * its files, POST …/answer); the payments are the documents' open items (documents/api). The web reads only what it uses.
 */

const words = z.object({ it: z.string(), en: z.string() })
const file = z.object({ id: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number() })

export const waitingApprovalSchema = z.object({
  id: z.string(),
  kind: z.enum(APPROVAL_KINDS),
  /** The record's label in both languages ("JK-210 Rider jacket", "#12 · revision 2"): its own order and quote numbers, never the office's series (F-PR-16). */
  words,
  question: z.string(),
  dueAt: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  /** B-PR-29: another colleague answers it (the customer's named approver): their name; null: the reader may. */
  waitingFor: z.string().nullable().catch(null),
  /** F-PR-14: a priced counter-offer the reader may not answer: their buyer does (an older answer without it: false). */
  waitingForBuyer: z.boolean().default(false),
  /** The own colleagues who may answer it then (they see prices). */
  colleagues: z.array(z.string()).default([]),
  /** N14 (owner round 2026-12-17, Session 3): the order it is about (or the Draft / Sent order); null or absent: another record. */
  order: z.object({ kind: z.enum(['order', 'request']), id: z.string() }).nullable().optional().catch(undefined),
  version: z.number().optional(),
  /** How the customer names it (the product, its order's subject); null: the kind says it. */
  name: z.string().nullable().optional(),
  files: z.array(file).default([]),
  /** So many more files show prices, and this reader sees none (an older answer: not said). */
  moreFiles: z.number().optional(),
  /** Somebody of the reader's own customer sees them. */
  moreFilesSeen: z.boolean().optional(),
  /** Whether THIS person may answer it now (an older answer: not said). */
  may: z.object({ answer: z.boolean(), withChanges: z.boolean() }).optional(),
  /** The order has another design since it was asked: nobody answers this one, a new question comes. */
  changed: z.boolean().optional(),
  /** An answer that can still be taken back; null: none. */
  held: z.object({ holdId: z.string(), decision: z.enum(APPROVAL_DECISIONS) }).nullable().optional(),
})
export type WaitingApproval = z.infer<typeof waitingApprovalSchema>

export const waitingListSchema = z.object({ state: z.enum(['OPEN', 'DONE']), items: z.array(waitingApprovalSchema), /** There is more: read on after this one. */ next: z.string().nullable().default(null) })
export type WaitingList = z.infer<typeof waitingListSchema>

/**
 * What we ask the organisation now (OPEN), the soonest due first (the API's order), and ALL of it: a page that knew only the soonest hundred opened
 * an older window for the next one. `order`: only what is asked about that order (or that Draft / Sent order).
 */
export async function fetchWaiting(api: ApiClient, options: { readonly order?: string; readonly signal?: AbortSignal } = {}): Promise<WaitingList> {
  const { order, signal } = options
  const items: WaitingApproval[] = []
  const read = new Set<string>()
  for (let after: string | undefined; ; ) {
    const page = await api.get('/portal/approvals', { query: { state: 'OPEN', order, after }, schema: waitingListSchema, signal })
    items.push(...page.items)
    // The list comes a hundred at a time. A server that would send the same hundred again ends it too.
    if (page.next === null || read.has(page.next)) break
    read.add(page.next)
    after = page.next
  }
  return { state: 'OPEN', items, next: null }
}

// The answer (the request's page, its files, the signed answer) is the Approve pop-up's own: one answering family.
export { answerApproval, approvalFileBytes, fetchApproval, type ApprovalAnswer, type ApprovalRead } from '../home/api'
// The payments that wait: the documents' open items (deposits and invoices; amounts only with the price grain).
export { fetchOpenItems, type OpenItemsRead } from '../documents/api'
