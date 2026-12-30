import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** What was open on the first day here: what customers owe (`/payments/from-before`) and what we owe suppliers (`/payables/from-before`). */

export type Side = 'CUSTOMER' | 'SUPPLIER'
const PATH: Readonly<Record<Side, string>> = { CUSTOMER: '/payments/from-before', SUPPLIER: '/payables/from-before' }

const listSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      party: z.object({ id: z.string(), name: z.string() }),
      number: z.string(),
      day: z.string(),
      due: z.string().nullable(),
      currency: z.string(),
      state: z.enum(['OPEN', 'DONE']),
      mayGoOut: z.boolean(),
      /** Absent for who does not see these sums. */
      amount: z.number().int().nullable().optional(),
      openAmount: z.number().int().nullable().optional(),
    }),
  ),
  known: z.array(z.object({ id: z.string(), name: z.string(), called: z.string().nullable(), currency: z.string() })),
  /** The company's own: what a sum without a currency is in. */
  currency: z.string(),
  may: z.object({ write: z.boolean(), newOnes: z.boolean() }),
})
export type OldList = z.infer<typeof listSchema>
export type OldRow = OldList['items'][number]
export type Known = OldList['known'][number]

export const getOldOnes = (api: ApiClient, side: Side, companyId: string): Promise<OldList> => api.get(PATH[side], { query: { companyId }, schema: listSchema })

export interface OldAsk {
  readonly partyId?: string
  readonly name?: string
  readonly number: string
  readonly day: string
  readonly due?: string
  readonly currency?: string
  readonly amount: number
}
const answerSchema = z.object({ rows: z.array(z.object({ state: z.enum(['IN', 'HERE', 'NO']), id: z.string().nullable(), why: z.string().nullable(), madeParty: z.boolean() })) })
export type OldAnswer = z.infer<typeof answerSchema>['rows'][number]

export const writeOldOnes = async (api: ApiClient, side: Side, companyId: string, rows: readonly OldAsk[], key: string): Promise<OldAnswer[]> =>
  (await api.post(PATH[side], { body: { companyId, rows }, schema: answerSchema, idempotencyKey: key })).rows

/** `stay`: the numbers of those something was paid on, or somebody said yes to, meanwhile. */
export const takeOut = (api: ApiClient, side: Side, ids: readonly string[], reason: string, key: string): Promise<{ out: number; stay: string[] }> =>
  api.post(`${PATH[side]}/out`, { body: { ids, reason }, schema: z.object({ out: z.number().int(), stay: z.array(z.string()) }), idempotencyKey: key })
