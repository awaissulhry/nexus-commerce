import { z } from 'zod'
import { SAYS_OTHER } from '@nexus/factory-domain/payables/from-file/same'
import { TO_PAY_PARTS, TO_PAY_STATES } from '@nexus/factory-domain/payables/to-pay/rules'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { maybeSchema } from '../from-file/api'

/** What we must pay (`GET /payables/to-pay`), several said paid with one press, a wrong "paid" taken back. Amounts are absent without the cost right. */

const person = z.object({ id: z.string(), name: z.string().nullable() })
const base = {
  id: z.string(),
  companyId: z.string(),
  supplier: z.object({ id: z.string(), name: z.string() }),
  number: z.string(),
  issueDate: z.string(),
  what: z.string().nullable(),
  fromBefore: z.boolean().optional(),
  orders: z.array(z.object({ kind: z.enum(['PURCHASE', 'SUBCONTRACT']), id: z.string(), number: z.string() })),
  amount: z.number().optional(),
  currency: z.string(),
  dueDate: z.string().nullable(),
  version: z.number(),
}
const taxOffice = z.object({ why: z.enum(SAYS_OTHER), amount: z.number().optional(), currency: z.string() }).nullable().optional()
const rowSchema = z.object({
  ...base,
  state: z.enum(TO_PAY_STATES),
  part: z.enum(TO_PAY_PARTS),
  difference: z.number().nullable().optional(),
  yes: person.nullable(),
  mine: z.boolean(),
  account: z.object({ id: z.string(), masked: z.string(), holder: z.string() }).nullable(),
  /** It came from a file, and the tax office's own copy says something else. */
  taxOffice,
  inList: z.object({ id: z.string(), weekStart: z.string(), approved: z.boolean() }).nullable(),
  creditNotes: z.array(z.object({ id: z.string(), number: z.string(), amount: z.number().optional(), currency: z.string().optional(), hasYes: z.boolean(), named: z.boolean().optional() })),
  /** What is transferred now: the amount less the credit notes with a yes. */
  transfer: z.number().optional(),
  /** The bank has a payment for it already: is it this one? */
  /** Claims of broken goods of its order the supplier has not given the money back for. */
  claims: z.array(z.object({ id: z.string(), number: z.string(), status: z.enum(['SENT', 'ACCEPTED']), net: z.number().nullable().optional(), gross: z.number().nullable().optional(), /** Its sum can be kept back from the payment now. */ keep: z.boolean(), /** A credit note of theirs that names no claim: which one is it for? */ creditHere: z.object({ id: z.string(), number: z.string() }).nullable() })).default([]),
  bankSays: z.object({ matchId: z.string(), lineId: z.string(), day: z.string(), amount: z.number().optional(), accepted: z.boolean(), fits: z.boolean(), /** One transfer for several: the other invoices, by number. */ together: z.array(z.string()).default([]), /** It is right less these claims, to the cent. */ less: z.array(z.string()).default([]), may: z.boolean() }).nullable().optional(),
})
export type ToPayRow = z.infer<typeof rowSchema>
const paidSchema = z.object({ ...base, taxOffice, /** What left the bank: less the credit notes settled with it. */ wentOut: z.number().optional(), paidOn: z.string(), /** A line of the bank says so. */ byBank: z.boolean().optional(), words: z.string().nullable() })
export type PaidRow = z.infer<typeof paidSchema>
/** Kept back for a claim when an invoice was paid, and still open (payables API to-pay/claims.ts keptRows). */
export const keptSchema = z.object({
  claim: z.object({ id: z.string(), number: z.string() }),
  invoice: z.object({ id: z.string(), number: z.string(), version: z.number() }),
  supplier: z.object({ id: z.string(), name: z.string() }),
  companyId: z.string(),
  state: z.enum(['WAITS', 'CREDIT_WAITS', 'NO_CREDIT', 'REST', 'MORE']),
  amount: z.number().optional(),
  open: z.number().optional(),
  currency: z.string(),
  since: z.string(),
  credit: z.object({ id: z.string(), number: z.string() }).nullable(),
})
export type KeptRow = z.infer<typeof keptSchema>
export const toPaySchema = z.object({
  kept: z.array(keptSchema).default([]),
  rows: z.array(rowSchema), paid: z.array(paidSchema), credits: z.number(), weekEnds: z.string(), nextDue: z.string().nullable(), more: z.boolean(), readAt: z.string() })
export type ToPay = z.infer<typeof toPaySchema>

export const getToPay = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<ToPay> => api.get('/payables/to-pay', { query: { companyId }, schema: toPaySchema, signal })

export interface PayItem {
  readonly id: string
  readonly version: number
}
const result = { id: z.string(), status: z.string().nullable(), version: z.number().nullable(), refusals: z.array(z.object({ code: z.string(), message: z.string() })) }
const paidAnswer = z.object({ results: z.array(z.object({ ...result, paid: z.boolean() })), paid: z.number(), refused: z.number() })
export type PaidAnswer = z.infer<typeof paidAnswer>
export const sayPaid = (api: ApiClient, body: { readonly items: readonly (PayItem & { /** Claims whose sum is kept back now. */ readonly lessClaims?: readonly string[] })[]; readonly paidOn: string; readonly paymentRef?: string; /** Paid as they are although a credit note is open. */ readonly whole?: boolean; /** The bank has a payment for one already, and this is another one. */ readonly bankOther?: boolean; readonly periodLockOverride?: { readonly reason: string } }, key: string = newIdempotencyKey()): Promise<PaidAnswer> =>
  api.post('/payables/invoices/pay', { body, schema: paidAnswer, idempotencyKey: key })

/** "Yes, it is this one": the bank's line and the invoice it paid; the day and the words are the bank's. */
export async function payFromBank(api: ApiClient, invoice: PayItem, matchId: string, lessClaims: readonly string[], lockReason: string, key: string): Promise<{ id: string; version: number }> {
  const body = { version: invoice.version, matchId, ...(lessClaims.length > 0 ? { lessClaims } : {}), ...(lockReason ? { periodLockOverride: { reason: lockReason } } : {}) }
  return (await api.post(`/payables/invoices/${encodeURIComponent(invoice.id)}/pay-from-bank`, { body, schema: z.object({ invoice: z.object({ id: z.string(), version: z.number() }) }), idempotencyKey: key })).invoice
}

const backAnswer = z.object({ results: z.array(z.object({ ...result, takenBack: z.boolean() })), takenBack: z.number(), refused: z.number() })
export type BackAnswer = z.infer<typeof backAnswer>
export const takeBackPaid = (api: ApiClient, body: { readonly items: readonly PayItem[]; readonly reason: string; /** The bank's line that says so goes back too. */ readonly bankLine?: boolean; readonly periodLockOverride?: { readonly reason: string } }, key: string = newIdempotencyKey()): Promise<BackAnswer> =>
  api.post('/payables/invoices/take-back', { body, schema: backAnswer, idempotencyKey: key })

/** A supplier's whole account number (its own right, a fresh code, and who looked is written down). */
export async function wholeAccount(api: ApiClient, partyId: string, accountId: string): Promise<string> {
  return (await api.post(`/purchasing/suppliers/${encodeURIComponent(partyId)}/bank/${encodeURIComponent(accountId)}/reveal`, { body: {}, schema: z.object({ grouped: z.string() }), idempotencyKey: newIdempotencyKey() })).grouped
}

const newSuppliersSchema = z.object({
  rows: z.array(
    z.object({
      itemId: z.string(),
      version: z.number().int(),
      receivedOn: z.string(),
      fileName: z.string(),
      sender: z.object({ name: z.string().nullable(), taxNumber: z.string().nullable() }).nullable(),
      known: z.object({ id: z.string(), name: z.string() }).nullable(),
      maybe: maybeSchema,
      invoices: z.array(z.object({ number: z.string(), day: z.string(), kind: z.enum(['INVOICE', 'CREDIT_NOTE']), amount: z.number().int().optional(), currency: z.string(), dueDate: z.string().nullable() })),
    }),
  ),
  may: z.boolean(),
  who: z.array(z.string()),
})
/** The first invoices of suppliers nobody typed in yet; `may`: this person adds them, else `who` may. */
export type NewSuppliers = z.infer<typeof newSuppliersSchema>
export type NewSupplierRow = NewSuppliers['rows'][number]
export const getNewSuppliers = (api: ApiClient, companyId: string): Promise<NewSuppliers> => api.get('/payables/new-suppliers', { query: { companyId }, schema: newSuppliersSchema })
/** The sender becomes a supplier and the invoice comes in; `waits`: something else still keeps it. */
export const addNewSupplier = (api: ApiClient, row: Pick<NewSupplierRow, 'itemId' | 'version'>, /** "Is it ours?": who it is, or null: somebody else; left out: not asked. */ ours: string | null | undefined, idempotencyKey: string) =>
  api.post(`/payables/new-suppliers/${encodeURIComponent(row.itemId)}/add`, {
    body: { version: row.version, ...(ours === undefined ? {} : { ours }) },
    schema: z.object({ supplier: z.object({ id: z.string(), name: z.string(), created: z.boolean() }), invoices: z.array(z.object({ id: z.string(), number: z.string() })), waits: z.string().nullable() }),
    idempotencyKey,
  })

/** What stayed open of a sum that was kept back is settled today; `done: false` takes that word back. */
export const sayKeptDone = (api: ApiClient, claimId: string, body: { readonly invoiceVersion: number; readonly done: boolean; readonly paidOn?: string }, key: string): Promise<{ done: boolean; invoiceVersion: number }> =>
  api.post(`/payables/claims/${encodeURIComponent(claimId)}/kept-back`, { body, schema: z.object({ done: z.boolean(), invoiceVersion: z.number() }), idempotencyKey: key })
