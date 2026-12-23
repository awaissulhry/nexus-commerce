import { z } from 'zod'
import { APPROVAL_DECISIONS, type ApprovalDecision } from '@nexus/factory-domain/approvals-out/kinds'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/**
 * Answers that can be taken back for some seconds: one press sends one or many, the server keeps them and gives them to the factory when the
 * time is over (so a closed tab loses nothing), and Undo takes them back until then. The name that signs them is the signed-in person's, set
 * by the server.
 */

const refusal = z.object({ code: z.string(), message: z.string() }).nullable()

const holdSchema = z.object({
  rows: z.array(z.object({ requestId: z.string(), holdId: z.string().nullable(), held: z.boolean(), refusal })),
  notFound: z.number(),
  /** How many seconds Undo still stands, counted by the server (this computer's clock may be wrong). */
  undoSeconds: z.number().nullable(),
})
export type HoldRead = z.infer<typeof holdSchema>

const undoSchema = z.object({ rows: z.array(z.object({ holdId: z.string(), requestId: z.string(), takenBack: z.boolean(), refusal })), notFound: z.number() })

const waitingSchema = z.object({ asOf: z.string(), items: z.array(z.object({ holdId: z.string(), requestId: z.string(), decision: z.enum(APPROVAL_DECISIONS), mine: z.boolean(), finalAt: z.string(), undoSeconds: z.number().nullable() })) })
export type WaitingHolds = z.infer<typeof waitingSchema>
export type WaitingHold = WaitingHolds['items'][number]

export interface Answer {
  readonly requestId: string
  readonly version: number
  readonly decision: ApprovalDecision
  readonly answer: string | null
  /** The files that were on the screen: the yes is for them, and for no other picture. */
  readonly files?: readonly string[] | undefined
}

export const sendAnswers = (api: ApiClient, answers: readonly Answer[], idempotencyKey: string): Promise<HoldRead> => api.post('/portal/approvals/hold', { body: { answers }, schema: holdSchema, idempotencyKey })

/** How many came back, and the server's words for the first that did not. */
export async function takeAnswersBack(api: ApiClient, holdIds: readonly string[], idempotencyKey: string): Promise<{ readonly back: number; readonly refused: string | null }> {
  const read = await api.post('/portal/approvals/holds/undo', { body: { holdIds }, schema: undoSchema, idempotencyKey })
  return { back: read.rows.filter((row) => row.takenBack).length, refused: read.rows.find((row) => !row.takenBack)?.refusal?.message ?? null }
}

/** "Ask Bianca": the colleagues who may answer it read it in their bell; `again`: they were asked today already. */
export const askColleague = (api: ApiClient, requestId: string, idempotencyKey: string = newIdempotencyKey()): Promise<{ readonly names: readonly string[]; readonly again: boolean }> =>
  api.post(`/portal/approvals/${encodeURIComponent(requestId)}/ask-colleague`, { body: {}, schema: z.object({ names: z.array(z.string()), again: z.boolean() }), idempotencyKey })

export const fetchWaitingAnswers = (api: ApiClient, signal?: AbortSignal): Promise<WaitingHolds> => api.get('/portal/approvals/holds', { schema: waitingSchema, signal })
