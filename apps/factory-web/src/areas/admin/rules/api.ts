import { z } from 'zod'
import { RULE_IDS } from '@nexus/factory-domain/org/rules'
import type { ApiClient } from '../../../lib/api/client'

/** GET /admin/rules (apps/factory-api platform/admin/rules): every rule of a company, and of a site of it, that this person may read. */

const answer = z.union([z.string(), z.number(), z.boolean()]).nullable()
const ruleSchema = z.object({
  id: z.enum(RULE_IDS),
  now: answer,
  usual: answer,
  cost: z.object({ now: z.number().nullish(), currency: z.string().nullable() }).optional(),
  margin: z.object({ nowPct: z.string().optional(), usualPct: z.string().optional() }).optional(),
  changed: z.boolean(),
  changedAt: z.string().nullable(),
  changedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  mayChange: z.boolean(),
})
export type RuleFact = z.infer<typeof ruleSchema>
const listSchema = z.object({ rules: z.array(ruleSchema), changed: z.number() })
export type RuleList = z.infer<typeof listSchema>

export const readRules = (api: ApiClient, place: { readonly companyId: string; readonly siteId: string | null }): Promise<RuleList> =>
  api.get('/admin/rules', { query: { companyId: place.companyId, ...(place.siteId ? { siteId: place.siteId } : {}) }, schema: listSchema })
