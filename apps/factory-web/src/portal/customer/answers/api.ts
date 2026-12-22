import { z } from 'zod'
import { APPROVAL_DECISIONS, type ApprovalDecision } from '@nexus/factory-domain/approvals-out/kinds'
import type { ApiClient } from '../../../lib/api/client'

/**
 * Answers that can be taken back for some seconds: one press sends one or many, the server keeps them and gives them to the factory when the
 * time is over (so a closed tab loses nothing), and Undo takes them back until then. The name that signs them is the signed-in person's, set
 * by the server.
 */

const refusal = z.object({ code: z.string(), message: z.string() }).nullable()

const holdSchema = z.object({
  rows: z.array(z.object({ requestId: z.string(), holdId: z.string().nullable(), held: z.boolean(), refusal })),
  notFound: z.number(),
  undoUntil: z.string().nullable(),
})
export type HoldRead = z.infer<typeof holdSchema>

const undoSchema = z.object({ rows: z.array(z.object({ holdId: z.string(), requestId: z.string(), takenBack: z.boolean(), refusal })), notFound: z.number() })

const waitingSchema = z.object({ asOf: z.string(), items: z.array(z.object({ holdId: z.string(), requestId: z.string(), decision: z.enum(APPROVAL_DECISIONS), mine: z.boolean(), undoUntil: z.string().nullable() })) })
export type WaitingHolds = z.infer<typeof waitingSchema>

export interface Answer {
  readonly requestId: string
  readonly version: number
  readonly decision: ApprovalDecision
  readonly answer: string | null
  /** The files that were on the screen: the yes is for them, and for no other picture. */
  readonly files?: readonly string[] | undefined
}

export const sendAnswers = (api: ApiClient, answers: readonly Answer[], idempotencyKey: string): Promise<HoldRead> => api.post('/portal/approvals/hold', { body: { answers }, schema: holdSchema, idempotencyKey })

/** A refused take-back is an error with the server's own words, so the message says why. */
export async function takeAnswersBack(api: ApiClient, holdIds: readonly string[], idempotencyKey: string): Promise<{ readonly refused: string | null }> {
  const read = await api.post('/portal/approvals/holds/undo', { body: { holdIds }, schema: undoSchema, idempotencyKey })
  return { refused: read.rows.find((row) => !row.takenBack)?.refusal?.message ?? null }
}

export const fetchWaitingAnswers = (api: ApiClient, signal?: AbortSignal): Promise<WaitingHolds> => api.get('/portal/approvals/holds', { schema: waitingSchema, signal })
