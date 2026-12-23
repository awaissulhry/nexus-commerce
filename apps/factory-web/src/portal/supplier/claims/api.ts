import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { uploadPortalFile } from '../../shell/thread/chat-media'

/**
 * Our claims about goods a supplier sent, as the supplier reads and answers them (apps/factory-api modules/purchasing/claims): the list, one claim
 * with its lines and pictures, the one answer (a credit note, new goods by a day, or no with why) and the files that go with it. Nothing here is
 * money and nothing names a customer: the schemas hold no such field, and one the API might add is dropped.
 */

const words = z.object({ it: z.string(), en: z.string() })

export const CLAIM_SHOWS = ['waiting', 'open', 'all'] as const
export type ClaimShow = (typeof CLAIM_SHOWS)[number]
export const CLAIM_ANSWERS = ['CREDIT', 'REPLACEMENT', 'NO'] as const
export type ClaimAnswer = (typeof CLAIM_ANSWERS)[number]
export const CLAIM_STATES = ['WAITS_YOU', 'YOU_SAID_YES', 'YOU_SAID_NO', 'CLOSED'] as const
export type ClaimState = (typeof CLAIM_STATES)[number]

const card = z.object({
  id: z.string(),
  number: z.string(),
  state: z.enum(CLAIM_STATES),
  sentAt: z.string(),
  what: words.nullable(),
  order: z.object({ id: z.string(), number: z.string() }).nullable(),
  things: z.number(),
  first: z.object({ name: z.string(), colour: z.string().nullable(), quantity: z.string(), uom: z.string() }).nullable(),
  asked: z.enum(['CREDIT', 'REPLACEMENT']),
  goodsBack: z.boolean(),
  canAnswer: z.boolean(),
  version: z.number(),
})
export type ClaimCard = z.infer<typeof card>

const live = z.object({ events: z.array(z.string()) })
export const claimsSchema = z.object({ asOf: z.string(), counts: z.object({ waiting: z.number(), open: z.number(), all: z.number() }), items: z.array(card), more: z.boolean(), live })
export type ClaimsRead = z.infer<typeof claimsSchema>

const file = z.object({ id: z.string(), name: z.string(), kind: z.enum(['LETTER', 'PHOTO', 'YOURS', 'OURS']), contentType: z.string(), sizeBytes: z.number(), ready: z.boolean() })
export type ClaimFile = z.infer<typeof file>

const claim = card.extend({
  company: z.string(),
  words: z.string().nullable(),
  delivery: z.object({ number: z.string(), day: z.string().nullable() }).nullable(),
  lines: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      code: z.string().nullable(),
      yourCode: z.string().nullable(),
      colour: z.string().nullable(),
      quantity: z.string(),
      uom: z.string(),
      yourLot: z.string().nullable(),
      yourHide: z.string().nullable(),
      words: z.string().nullable(),
    }),
  ),
  /** Our delivery note, when the goods went back. */
  returnNote: z.object({ number: z.string(), day: z.string().nullable() }).nullish(),
  files: z.array(file),
  /** Without words: told us by phone or by mail, and written down by our office. */
  answer: z.object({ said: z.enum(CLAIM_ANSWERS), words: z.string().nullable(), at: z.string(), by: z.string().nullish() }).nullable(),
  askedAgain: z.boolean(),
})
export const claimSchema = z.object({ claim })
export type Claim = z.infer<typeof claim>
export type ClaimLine = Claim['lines'][number]

export interface AnswerBody {
  readonly version: number
  readonly answer: ClaimAnswer
  readonly words?: string
  /** The day the new goods come (with REPLACEMENT). */
  readonly by?: string
  readonly fileIds?: readonly string[]
}

const path = (id: string) => `/portal/claims/${encodeURIComponent(id)}`

export const fetchClaims = (api: ApiClient, show: ClaimShow, signal?: AbortSignal): Promise<ClaimsRead> => api.get('/portal/claims', { query: { show }, schema: claimsSchema, signal })

export const fetchClaim = async (api: ApiClient, id: string, signal?: AbortSignal): Promise<Claim> => (await api.get(path(id), { schema: claimSchema, signal })).claim

export const answerClaim = async (api: ApiClient, id: string, body: AnswerBody, idempotencyKey: string): Promise<Claim> => (await api.post(`${path(id)}/answer`, { body, schema: claimSchema, idempotencyKey })).claim

/** One file of the answer, through the conversation's own door. Its id goes with the answer; null: it is still being checked, and cannot go yet. */
export const sendClaimFile = async (api: ApiClient, id: string, chosen: File): Promise<string | null> =>
  uploadPortalFile(api, 'SupplierClaim', id, { name: chosen.name, contentType: chosen.type === 'image/jpg' ? 'image/jpeg' : chosen.type, blob: chosen })
