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
  price: z.object({ now: z.number().nullish(), currency: z.string().nullable() }).optional(),
  /** Some roles, carriers or kinds of material have another answer, on the rule's own page. */
  others: z.object({ of: z.enum(['roles', 'carriers', 'kinds']), count: z.number() }).optional(),
  changed: z.boolean(),
  /** Not the usual answer, and nobody gave it: so from the start. */
  fromStart: z.boolean().optional(),
  /** How often it was changed, also when it is the usual one again. */
  times: z.number().optional(),
  /** When this person changed it last, also when it was put back since. */
  mineAt: z.string().nullish(),
  changedAt: z.string().nullable(),
  changedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  mayChange: z.boolean(),
  /** One press gives it the usual answer again. */
  mayGoBack: z.boolean().optional(),
})
export type RuleFact = z.infer<typeof ruleSchema>
const listSchema = z.object({ rules: z.array(ruleSchema), changed: z.number() })
export type RuleList = z.infer<typeof listSchema>

export const readRules = (api: ApiClient, place: { readonly companyId: string; readonly siteId: string | null }): Promise<RuleList> =>
  api.get('/admin/rules', { query: { companyId: place.companyId, ...(place.siteId ? { siteId: place.siteId } : {}) }, schema: listSchema })

const oneSchema = z.object({ rule: ruleSchema })
/** POST /admin/rules/back: one rule back to the usual answer, or (`undo`) to the answer this person just took away. */
export const goBack = (api: ApiClient, ask: { readonly rule: RuleFact['id']; readonly companyId: string; readonly siteId: string | null; readonly undo: boolean; readonly seen?: RuleFact['now']; readonly reason?: string }, idempotencyKey: string): Promise<{ rule: RuleFact }> =>
  api.post('/admin/rules/back', { body: { rule: ask.rule, companyId: ask.companyId, ...(ask.siteId ? { siteId: ask.siteId } : {}), undo: ask.undo, ...(ask.seen === undefined ? {} : { seen: ask.seen }), ...(ask.reason ? { reason: ask.reason } : {}) }, schema: oneSchema, idempotencyKey })
