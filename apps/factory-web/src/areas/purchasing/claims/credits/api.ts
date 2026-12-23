import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** The supplier's credit notes that settle a claim, or that may be for it, the one that fits first (payables API; the sum only for who sees costs). */
export const claimCreditsSchema = z.object({
  tied: z.array(z.object({ id: z.string(), number: z.string(), version: z.number(), /** The app said it: supplier, order and sum are the same. */ byItself: z.boolean() })),
  mayBe: z.array(z.object({ id: z.string(), number: z.string(), version: z.number(), issueDate: z.string(), status: z.string(), gross: z.number().optional(), fits: z.boolean(), sameThing: z.boolean(), saidNo: z.boolean() })),
  /** This person says which one it is. */
  may: z.boolean(),
})
export type ClaimCredits = z.infer<typeof claimCreditsSchema>

const invoice = (invoiceId: string, rest: string) => `/payables/invoices/${encodeURIComponent(invoiceId)}${rest}`
export const readClaimCredits = (api: ApiClient, claimId: string): Promise<ClaimCredits> => api.get(`/payables/claims/${encodeURIComponent(claimId)}/credit-notes`, { schema: claimCreditsSchema })
export const isForClaim = (api: ApiClient, credit: { readonly id: string; readonly version: number }, claimId: string, idempotencyKey: string) =>
  api.post(invoice(credit.id, '/settle-claim'), { body: { version: credit.version, claimId }, schema: z.object({ claimClosed: z.boolean() }), idempotencyKey })
export const isNotForClaim = (api: ApiClient, credit: { readonly id: string; readonly version: number }, claimId: string, idempotencyKey: string) =>
  api.post(invoice(credit.id, '/not-for-claim'), { body: { version: credit.version, claimId }, schema: z.object({ claimOpened: z.boolean() }), idempotencyKey })
