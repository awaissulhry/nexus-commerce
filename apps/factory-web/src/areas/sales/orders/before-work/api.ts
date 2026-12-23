import { DESIGN_STEPS } from '@nexus/factory-domain/sales/before-work/rules'
import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import type { PriceOf } from '../price/api'

/** Who has the design of an order before its Confirm, and the day it would get (the API's sales/orders/before-work). */
const person = z.object({ id: z.string(), name: z.string() })
const beforeSchema = z.object({
  design: z.object({ step: z.enum(DESIGN_STEPS), designer: person.nullable(), giveTo: person.nullable(), since: z.string().nullable(), version: z.number(), approvalId: z.string().nullable(), words: z.string().nullable() }),
  day: z.object({ wanted: z.string().nullable(), today: z.string(), usual: z.object({ day: z.string(), days: z.number(), orders: z.number(), of: z.enum(['CUSTOMER', 'FACTORY']) }).nullable() }),
})
export type BeforeWork = z.infer<typeof beforeSchema>
export const readBeforeWork = (api: ApiClient, requestId: string, signal?: AbortSignal): Promise<BeforeWork> => api.get(`/sales/orders/requests/${encodeURIComponent(requestId)}/before-work`, { schema: beforeSchema, signal })

/** "Remind": one bell for whoever has it; `at` is older than now when they were reminded a moment ago. */
export const remind = (api: ApiClient, of: PriceOf, what: 'PRICE' | 'DESIGN'): Promise<{ who: string[]; at: string }> =>
  api.post('/sales/orders/remind', { body: { kind: of.kind, recordId: of.recordId, what }, schema: z.object({ who: z.array(z.string()), at: z.string() }), idempotencyKey: newIdempotencyKey() })
