/**
 * Analytics and Reporting (services/advertising/insight/): what buyers search on Amazon and how much of it we get, the searches where two
 * of our campaigns want the same buyer, and the hours of the day in Rome time. The answers are the types of @nexus/shared/ads-insight; never cached.
 *
 *   GET  /advertising/insight/market?markets=&week=         every search of a week with our part at each step, and the twelve weeks behind
 *   GET  /advertising/insight/search?market=&word=&week=    one search: its weeks, our keywords and what sets their bids
 *   GET  /advertising/insight/clashes?markets=              two running campaigns, the same product, the same search
 *   GET  /advertising/insight/hours?market=&days=           today by hour beside the same weekday, and which hour of the week sells
 *   POST /advertising/insight/clashes/stop { items }        the second one stops there: one request, approved by the person, runs after its seconds
 *   POST /advertising/insight/clashes/drop { approvalId }   what is left of a stopped press is closed
 *
 * Reads: ads.view, money (INSIGHT_MONEY) only with the right to see it. "Not for me" and "Leave it so" are marks: POST /advertising/today/marks.
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { financialPayloadCopy } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { requestPrincipal, ToolAccessError, type UserPrincipal } from '../services/agents/call-tool.js'
import { DROP_BODY, dropClashStop, STOP_BODY, stopClashes } from '../services/advertising/insight/clash-stop.js'
import { readClashes } from '../services/advertising/insight/clashes.js'
import { readHours } from '../services/advertising/insight/hours.js'
import { readMarket } from '../services/advertising/insight/market.js'
import { readSearch } from '../services/advertising/insight/search.js'
import { answer, DAY } from './advertising-manager.routes.js'

const NO_PERMISSIONS: ResolvedPermissions = { isOwner: false, permissions: new Set() }
const SPEND = ['spendCents', 'acosPct', 'bidCents', 'maxCents', 'minCents', 'secondCents', 'spentCents', 'budgetCents'], SALES = ['salesCents']
export const INSIGHT_MONEY: Readonly<Record<string, string>> = Object.fromEntries([...SPEND.map((k) => [k, FIELDS.financialsAdspendView]), ...SALES.map((k) => [k, FIELDS.financialsRevenueView])])
/** The answer as this person may read it. The goals stay: they are settings, not money. */
function mine<T>(request: FastifyRequest, payload: T): T {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return payload
  return financialPayloadCopy(payload, request.__rbacResolved ?? NO_PERMISSIONS, INSIGHT_MONEY)
}
const MARKET = z.string().trim().toUpperCase().regex(/^[A-Z]{2,20}$/, 'a market like IT')
const MARKETS = z.string().max(400).optional().transform((s) => { const all = (s ?? '').toUpperCase().split(',').map((x) => x.trim()).filter(Boolean); return all.length ? all : null })
const WEEK = DAY.optional()

async function personOf(request: FastifyRequest, reply: FastifyReply): Promise<UserPrincipal | null> {
  try { return await requestPrincipal(request) } catch (error) {
    if (!(error instanceof ToolAccessError)) throw error
    await reply.code(error.statusCode).send({ error: error.message, code: error.code })
    return null
  }
}

const advertisingInsightRoutes: FastifyPluginAsync = async (app) => {
  app.get('/advertising/insight/market', (request, reply) => answer(reply, z.object({ markets: MARKETS, week: WEEK }), request.query, async (q) => mine(request, await readMarket(q))))
  app.get('/advertising/insight/search', (request, reply) => answer(reply, z.object({ market: MARKET, word: z.string().trim().min(1).max(300), week: WEEK }), request.query, async (q) => mine(request, await readSearch(q))))
  app.get('/advertising/insight/hours', (request, reply) => answer(reply, z.object({ market: MARKET, days: z.coerce.number().int().min(7).max(180).default(60) }), request.query, async (q) => mine(request, await readHours(q))))
  app.get('/advertising/insight/clashes', (request, reply) => answer(reply, z.object({ markets: MARKETS }), request.query, async (q) => mine(request, await readClashes(q))))
  app.post('/advertising/insight/clashes/stop', async (request, reply) => {
    const person = await personOf(request, reply)
    if (!person) return reply
    return answer(reply, STOP_BODY, request.body, async (b) => { const out = await stopClashes(b.items, person); void reply.code(out.http); return out.body })
  })
  app.post('/advertising/insight/clashes/drop', async (request, reply) => {
    const person = await personOf(request, reply)
    if (!person) return reply
    return answer(reply, DROP_BODY, request.body, async (b) => { const out = await dropClashStop(b.approvalId, person); if (!out.ok) void reply.code(409); return out })
  })
}

export default advertisingInsightRoutes
