import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'

/** `GET /admin/settings` (apps/factory-api platform/admin/settings): what is set and what is missing, each part null when it is not the reader's. */

const company = { companyId: z.string(), name: z.string() }
const factsSchema = z.object({
  bank: z.array(z.object({ ...company, set: z.boolean(), may: z.boolean() })).nullable(),
  mail: z.array(z.object({ ...company, state: z.enum(['WORKS', 'TEST', 'PAUSED', 'STOPPED', 'NONE']) })).nullable(),
  office: z.object({ people: z.number(), thisWeek: z.number(), waiting: z.number() }).nullable(),
  roles: z.object({ all: z.number(), own: z.number() }).nullable(),
  papers: z.array(z.object({ ...company, logo: z.boolean(), look: z.boolean(), may: z.boolean() })).nullable(),
  floorLanguages: z.array(z.string()).nullable(),
  prints: z.object({ lastAt: z.string().nullable(), failed: z.number() }).nullable(),
})
export type SettingsFacts = z.infer<typeof factsSchema>

export const readSettingsFacts = (api: ApiClient): Promise<SettingsFacts> => api.get('/admin/settings', { schema: factsSchema })
