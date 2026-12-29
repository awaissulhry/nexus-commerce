import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'

/** A paid deposit whose own invoice is due and not made (`GET /invoicing/work`, `GET /invoicing/orders/:id/waits`). */
export const depositWaitSchema = z.object({
  depositRequestId: z.string(),
  companyId: z.string(),
  party: z.object({ id: z.string(), name: z.string() }),
  order: z.object({ id: z.string(), number: z.string() }).nullable(),
  amount: z.number().optional(),
  currency: z.string(),
  paidOn: z.string(),
  until: z.string(),
  daysLeft: z.number(),
  problems: z.array(z.object({ code: z.string(), path: z.string(), message: z.string() })),
  vatFirst: z.boolean(),
  byItself: z.boolean(),
  mayMake: z.boolean(),
})
export type DepositWait = z.infer<typeof depositWaitSchema>

export const readOrderWaits = async (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<DepositWait[]> =>
  (await api.get(`/invoicing/orders/${encodeURIComponent(orderId)}/waits`, { schema: z.object({ rows: z.array(depositWaitSchema) }), signal })).rows
