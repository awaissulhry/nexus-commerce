import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import { keptSchema } from '../../money/to-pay/api'

/** The claims of broken goods an invoice or a credit note has to do with (payables API; sums only for who sees costs). */
const claim = { id: z.string(), number: z.string(), status: z.string(), net: z.number().nullable().optional() }
export const invoiceClaimsSchema = z.object({
  /** An invoice: the open claims of its order. */
  beside: z.array(z.object({ ...claim, gross: z.number().nullable().optional() })),
  /** A credit note: the claims it may be for, the one whose sum fits first. */
  mayBeFor: z.array(z.object({ ...claim, fits: z.boolean(), sameThing: z.boolean(), /** Kept back when that invoice was paid: this credit note is settled with it; `open`: still to pay then (below zero: they give more). */ kept: z.object({ invoice: z.string(), amount: z.number().optional(), open: z.number().optional() }).nullish() })),
  /** A paid invoice: what was kept back from it and is still open. */
  kept: z.array(keptSchema).default([]),
  /** This person says which claim it is for. */
  may: z.boolean(),
})
export type InvoiceClaims = z.infer<typeof invoiceClaimsSchema>

const at = (invoiceId: string, rest: string) => `/payables/invoices/${encodeURIComponent(invoiceId)}${rest}`
export const readInvoiceClaims = (api: ApiClient, invoiceId: string, signal?: AbortSignal): Promise<InvoiceClaims> => api.get(at(invoiceId, '/claims'), { schema: invoiceClaimsSchema, signal })
export const settleClaim = (api: ApiClient, invoiceId: string, version: number, claimId: string, idempotencyKey: string) =>
  api.post(at(invoiceId, '/settle-claim'), { body: { version, claimId }, schema: z.object({ claim: z.object({ number: z.string() }), claimClosed: z.boolean(), invoice: z.object({ status: z.string(), version: z.number() }) }), idempotencyKey })
