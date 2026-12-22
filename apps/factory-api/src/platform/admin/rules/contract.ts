import { z } from 'zod'
import { amountMinor, currency, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { RULE_IDS } from '@nexus/factory-domain/org/rules'

/**
 * The rules of a company, and of one of its sites when it is named. Only the rules the reader may read on their own page stand in the
 * answer. A rule that is an amount is left out for a reader who may not see that money.
 */

const answer = z.union([z.string(), z.number(), z.boolean()]).nullable()

export const ruleView = output({
  id: z.enum(RULE_IDS),
  /** The answer that holds, and the usual one. Both null for a rule about money: it stands in `cost` or `margin`. */
  now: answer,
  usual: answer,
  cost: money.cost(output({ now: amountMinor().nullable(), currency: currency().nullable() })).optional(),
  margin: money.margin(output({ nowPct: z.string(), usualPct: z.string() })).optional(),
  /** It is not the usual answer. */
  changed: z.boolean(),
  /** Who gave it this answer and when (null: usual, or nobody recorded it). */
  changedAt: instant().nullable(),
  changedBy: output({ id: id(), name: z.string() }).nullable(),
  /** The reader may change it on its page. */
  mayChange: z.boolean(),
})

export const rulesContract = defineContract({
  querystring: input({ companyId: id(), siteId: id().optional() }),
  response: { 200: output({ rules: z.array(ruleView), changed: z.number().int().min(0) }) },
})
export type RuleView = z.infer<typeof ruleView>
