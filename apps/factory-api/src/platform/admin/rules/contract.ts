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
  /** The answer that holds, and the usual one. Both null for a rule about money: it stands in `cost`, `margin` or `price`. */
  now: answer,
  usual: answer,
  cost: money.cost(output({ now: amountMinor().nullable(), currency: currency().nullable() })).optional(),
  margin: money.margin(output({ nowPct: z.string(), usualPct: z.string() })).optional(),
  price: money.price(output({ now: amountMinor().nullable(), currency: currency().nullable() })).optional(),
  /** The rule's own page says more: some roles, carriers or kinds of material have another answer than `now`. */
  others: output({ of: z.enum(['roles', 'carriers', 'kinds']), count: z.number().int() }).optional(),
  /** Somebody gave it another answer than the usual one, and it holds. */
  changed: z.boolean(),
  /** It holds another answer than the usual one, and nobody gave it: it was so from the start. */
  fromStart: z.boolean(),
  /** How often it was changed in the row the answer comes from (also when it is the usual one again). */
  times: z.number().int().min(0),
  /** Who changed it last and when (null: nobody did). */
  changedAt: instant().nullable(),
  changedBy: output({ id: id(), name: z.string() }).nullable(),
  /** When the reader changed it last, also when it was put back or changed by somebody else since (null: never). */
  mineAt: instant().nullable(),
  /** The reader may change it on its page. */
  mayChange: z.boolean(),
  /** It is not the usual answer, and one press here gives it that one again (./back). */
  mayGoBack: z.boolean(),
})

export const rulesContract = defineContract({
  querystring: input({ companyId: id(), siteId: id().optional() }),
  response: { 200: output({ rules: z.array(ruleView), changed: z.number().int().min(0) }) },
})
export type RuleView = z.infer<typeof ruleView>

/**
 * One rule back to the usual answer, or (`undo`) to the answer the reader's own press just took away. `seen` is the answer the reader saw: another
 * one stands there now, nothing is changed. `reason` is the person's own words, asked where a rule of law or safety gets softer (issue
 * body/reason). The answers now.
 */
export const backContract = defineContract({
  body: input({ rule: z.enum(RULE_IDS), companyId: id(), siteId: id().optional(), undo: z.boolean().default(false), seen: answer.optional(), reason: z.string().trim().min(1).max(500).optional() }),
  response: { 200: output({ rule: ruleView }) },
})
export type BackBody = z.output<typeof backContract.body>
