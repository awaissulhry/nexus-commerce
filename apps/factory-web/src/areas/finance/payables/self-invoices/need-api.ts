import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import { SELF_INVOICE_KINDS } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'

/** Whether a bill from abroad still needs our own Italian document, by when, and who makes them for the company (apps/factory-api invoicing/self-invoices/needs.ts). */
export const MADE_BY = ['US', 'ACCOUNTANT'] as const
export type MadeBy = (typeof MADE_BY)[number]
const billNeedSchema = z.object({
  need: z
    .object({ kind: z.enum(SELF_INVOICE_KINDS).nullable(), eu: z.boolean(), viaCustoms: z.boolean(), stands: z.enum(['NONE', 'DRAFT', 'NOT_SENT']), invoiceId: z.string().nullable(), deadline: z.string(), state: z.enum(['OPEN', 'DUE_SOON', 'LATE', 'DONE']), daysLeft: z.number().int() })
    .nullable(),
  madeBy: z.enum(MADE_BY).nullable(),
  customs: z.boolean(),
  may: z.object({ make: z.boolean(), say: z.boolean() }),
})
export type BillNeed = z.infer<typeof billNeedSchema>

export const readBillNeed = (api: ApiClient, supplierInvoiceId: string, signal?: AbortSignal): Promise<BillNeed> => api.get(`/invoicing/self-invoices/needs/${encodeURIComponent(supplierInvoiceId)}`, { schema: billNeedSchema, signal })
export const sayCustoms = (api: ApiClient, supplierInvoiceId: string, customs: boolean, idempotencyKey: string): Promise<unknown> => api.post(`/invoicing/self-invoices/needs/${encodeURIComponent(supplierInvoiceId)}/customs`, { body: { customs }, schema: z.object({ supplierInvoiceId: z.string(), customs: z.boolean() }), idempotencyKey })
export const sayMadeBy = (api: ApiClient, companyId: string, by: MadeBy, idempotencyKey: string): Promise<unknown> => api.post('/invoicing/self-invoices/made-by', { body: { companyId, by }, schema: z.object({ companyId: z.string(), by: z.enum(MADE_BY) }), idempotencyKey })
