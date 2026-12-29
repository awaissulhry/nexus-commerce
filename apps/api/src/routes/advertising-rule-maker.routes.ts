/**
 * What the page "New rule" / "Change a rule" of Nexus Advertising reads (services/advertising/rule-maker/); the answers are
 * the types of @nexus/shared/ads-rule-maker. Reads only, ads.view (permissions-manifest.ts), `Cache-Control: no-store`; the
 * workspace is the request's. The rule itself is made and changed by /advertising/automation-rules, as before.
 *
 *   GET  /advertising/rule-maker/places?groups=1   the campaigns, ad groups, portfolios and products a rule can be given
 *   POST /advertising/rule-maker/try               { actions, conditions, scopeMarketplace, ruleId? }: the rule on this
 *                                                  screen, run by the engine as a test (a POST only because a rule is too
 *                                                  long for an address)
 *
 * Money a person may not see is taken out of both answers.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHookWith } from '../lib/auth/field-filter.js'
import { ruleMakerPlaces } from '../services/advertising/rule-maker/places.js'
import { tryRule } from '../services/advertising/rule-maker/try.js'

const SCOPES = ['', 'tos:', 'pdp:', 'ros:']
const MONEY_CHECKS = ['Spend', 'Sales', 'ACOS', 'ROAS', 'CPC', 'Current Bid', 'Budget Utilization']
/** Money keys of these answers the shared registry does not name; a check's value stands under the check's own name. */
export const RULE_MAKER_MONEY: Readonly<Record<string, string>> = Object.fromEntries(
  ['dailyBudget', 'topBidCents', 'nowCents', 'nextCents', 'bidCents', ...SCOPES.flatMap((s) => MONEY_CHECKS.map((m) => `${s}${m}`))].map((k) => [k, FIELDS.financialsAdspendView]),
)

const TRY = z.object({
  actions: z.array(z.record(z.string(), z.unknown())).min(1).max(4),
  conditions: z.array(z.record(z.string(), z.unknown())).max(50),
  scopeMarketplace: z.string().trim().max(20).nullable().default(null),
  ruleId: z.string().trim().max(64).nullable().optional(),
})

function seesAdSpend(request: FastifyRequest): boolean {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return true
  const resolved = request.__rbacResolved
  return !!resolved && (resolved.isOwner || resolved.permissions.has(FIELDS.financialsView) || resolved.permissions.has(FIELDS.financialsAdspendView))
}

const advertisingRuleMakerRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preSerialization', financialFilterHookWith(RULE_MAKER_MONEY))
  fastify.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store') })

  fastify.get('/advertising/rule-maker/places', async (request) => ruleMakerPlaces({ groups: (request.query as { groups?: string }).groups === '1' }))

  fastify.post('/advertising/rule-maker/try', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const parsed = TRY.safeParse(request.body ?? {})
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return reply.code(400).send({ error: issue ? `${issue.path.join('.') || 'rule'}: ${issue.message}` : 'not a rule this test takes' })
    }
    const out = await tryRule(parsed.data)
    if (!out.ok) return reply.code(400).send(out)
    // Without the money the lines are not ordered by it either: the order would give it away.
    return seesAdSpend(request) ? out : { ...out, rows: [...out.rows].sort((a, b) => Number(!!a.stays) - Number(!!b.stays) || a.name.localeCompare(b.name)) }
  })
}

export default advertisingRuleMakerRoutes
