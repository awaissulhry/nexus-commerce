import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** The small-difference rule of a company (GET | PUT /payments/write-offs/tolerance; read with receivables.view, set by the Owner). */
const row = z.object({ settingsId: z.string(), version: z.number(), amount: z.number().nullable().optional() })
export const toleranceSchema = z.object({
  companyId: z.string(),
  inForce: z.object({ amount: z.number().nullable().optional(), source: z.enum(['COMPANY', 'TENANT']).nullable() }),
  company: row.nullable(),
  most: z.number().optional(),
  mayChange: z.boolean(),
})
export type Tolerance = z.infer<typeof toleranceSchema>

/** What was closed this month and still stands, by who did it (GET /payments/write-offs/month). */
export const monthSchema = z.object({
  month: z.string(),
  people: z.array(z.object({ person: z.object({ id: z.string(), name: z.string().nullable() }), count: z.number(), sums: z.array(z.object({ currency: z.string(), short: z.number(), over: z.number() })).optional() })),
})
export type DifferencesMonth = z.infer<typeof monthSchema>
export const getDifferencesMonth = (api: ApiClient, companyId: string): Promise<DifferencesMonth> => api.get('/payments/write-offs/month', { query: { companyId }, schema: monthSchema })

export const getTolerance = (api: ApiClient, companyId: string): Promise<Tolerance> => api.get('/payments/write-offs/tolerance', { query: { companyId }, schema: toleranceSchema })
export const putTolerance = async (api: ApiClient, body: { companyId: string; amount: number | null; version?: number }, idempotencyKey: string): Promise<Tolerance> => {
  const answer = await api.request('PUT', '/payments/write-offs/tolerance', { body, schema: z.object({ tolerance: toleranceSchema.nullable() }), idempotencyKey })
  return answer.tolerance!
}
