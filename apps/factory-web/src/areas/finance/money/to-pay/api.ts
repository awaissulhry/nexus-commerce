import { z } from 'zod'
import { TO_PAY_PARTS, TO_PAY_STATES } from '@nexus/factory-domain/payables/to-pay/rules'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'

/** What we must pay (`GET /payables/to-pay`), several said paid with one press, a wrong "paid" taken back. Amounts are absent without the cost right. */

const person = z.object({ id: z.string(), name: z.string().nullable() })
const base = {
  id: z.string(),
  companyId: z.string(),
  supplier: z.object({ id: z.string(), name: z.string() }),
  number: z.string(),
  issueDate: z.string(),
  what: z.string().nullable(),
  orders: z.array(z.object({ kind: z.enum(['PURCHASE', 'SUBCONTRACT']), id: z.string(), number: z.string() })),
  amount: z.number().optional(),
  currency: z.string(),
  dueDate: z.string().nullable(),
  version: z.number(),
}
const rowSchema = z.object({
  ...base,
  state: z.enum(TO_PAY_STATES),
  part: z.enum(TO_PAY_PARTS),
  difference: z.number().nullable().optional(),
  yes: person.nullable(),
  mine: z.boolean(),
  account: z.object({ id: z.string(), masked: z.string(), holder: z.string() }).nullable(),
  inList: z.object({ id: z.string(), weekStart: z.string(), approved: z.boolean() }).nullable(),
  creditNotes: z.array(z.object({ id: z.string(), number: z.string(), amount: z.number().optional(), currency: z.string().optional(), hasYes: z.boolean(), named: z.boolean().optional() })),
  /** What is transferred now: the amount less the credit notes with a yes. */
  transfer: z.number().optional(),
})
export type ToPayRow = z.infer<typeof rowSchema>
const paidSchema = z.object({ ...base, /** What left the bank: less the credit notes settled with it. */ wentOut: z.number().optional(), paidOn: z.string(), words: z.string().nullable() })
export type PaidRow = z.infer<typeof paidSchema>
export const toPaySchema = z.object({ rows: z.array(rowSchema), paid: z.array(paidSchema), credits: z.number(), weekEnds: z.string(), nextDue: z.string().nullable(), more: z.boolean(), readAt: z.string() })
export type ToPay = z.infer<typeof toPaySchema>

export const getToPay = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<ToPay> => api.get('/payables/to-pay', { query: { companyId }, schema: toPaySchema, signal })

export interface PayItem {
  readonly id: string
  readonly version: number
}
const result = { id: z.string(), status: z.string().nullable(), version: z.number().nullable(), refusals: z.array(z.object({ code: z.string(), message: z.string() })) }
const paidAnswer = z.object({ results: z.array(z.object({ ...result, paid: z.boolean() })), paid: z.number(), refused: z.number() })
export type PaidAnswer = z.infer<typeof paidAnswer>
export const sayPaid = (api: ApiClient, body: { readonly items: readonly PayItem[]; readonly paidOn: string; readonly paymentRef?: string; /** Paid as they are although a credit note is open. */ readonly whole?: boolean; readonly periodLockOverride?: { readonly reason: string } }, key: string = newIdempotencyKey()): Promise<PaidAnswer> =>
  api.post('/payables/invoices/pay', { body, schema: paidAnswer, idempotencyKey: key })

const backAnswer = z.object({ results: z.array(z.object({ ...result, takenBack: z.boolean() })), takenBack: z.number(), refused: z.number() })
export type BackAnswer = z.infer<typeof backAnswer>
export const takeBackPaid = (api: ApiClient, body: { readonly items: readonly PayItem[]; readonly reason: string; readonly periodLockOverride?: { readonly reason: string } }, key: string = newIdempotencyKey()): Promise<BackAnswer> =>
  api.post('/payables/invoices/take-back', { body, schema: backAnswer, idempotencyKey: key })

/** A supplier's whole account number (its own right, a fresh code, and who looked is written down). */
export async function wholeAccount(api: ApiClient, partyId: string, accountId: string): Promise<string> {
  return (await api.post(`/purchasing/suppliers/${encodeURIComponent(partyId)}/bank/${encodeURIComponent(accountId)}/reveal`, { body: {}, schema: z.object({ grouped: z.string() }), idempotencyKey: newIdempotencyKey() })).grouped
}
