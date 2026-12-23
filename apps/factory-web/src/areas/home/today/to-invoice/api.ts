import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** "Shipped, not invoiced", one row for each order (GET /invoicing/to-invoice); empty for who may not issue its invoice or sees no prices. */
const schema = z.object({
  rows: z.array(
    z.object({
      orderId: z.string(),
      number: z.string(),
      companyId: z.string(),
      party: z.object({ id: z.string(), name: z.string() }),
      amount: z.number().optional(),
      currency: z.string(),
      leftOn: z.string(),
      pick: z.string(),
      draftId: z.string().nullable(),
    }),
  ),
})
export type ToInvoiceRow = z.infer<typeof schema>['rows'][number]

export const readToInvoice = async (api: ApiClient, companyId: string | null, signal?: AbortSignal): Promise<readonly ToInvoiceRow[]> =>
  (await api.get('/invoicing/to-invoice', { query: { companyId: companyId ?? undefined }, schema, signal })).rows
