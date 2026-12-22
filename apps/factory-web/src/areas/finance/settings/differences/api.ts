import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** The small-difference rule of a company (GET | PUT /payments/write-offs/tolerance; receivables.view, receivables.settings.manage). */
const row = z.object({ settingsId: z.string(), version: z.number(), amount: z.number().nullable().optional() })
export const toleranceSchema = z.object({
  companyId: z.string(),
  inForce: z.object({ amount: z.number().nullable().optional(), source: z.enum(['COMPANY', 'TENANT']).nullable() }),
  company: row.nullable(),
  mayChange: z.boolean(),
})
export type Tolerance = z.infer<typeof toleranceSchema>

export const getTolerance = (api: ApiClient, companyId: string): Promise<Tolerance> => api.get('/payments/write-offs/tolerance', { query: { companyId }, schema: toleranceSchema })
export const putTolerance = async (api: ApiClient, body: { companyId: string; amount: number | null; version?: number }, idempotencyKey: string): Promise<Tolerance> => {
  const answer = await api.request('PUT', '/payments/write-offs/tolerance', { body, schema: z.object({ tolerance: toleranceSchema.nullable() }), idempotencyKey })
  return answer.tolerance!
}
