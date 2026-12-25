/**
 * The page Rank & share (services/advertising/rank-share/read.ts). Its list itself is GET /advertising/share-of-voice-page; here
 * is what stands beside it, one answer for the whole market and never one per line:
 *
 *   GET /api/advertising/rank-share/weeks?market=&week=     twelve weeks of every search, our best product in it, our bids, the money
 *                                                           of that week, the lists with their words, the bids that wait for a yes,
 *                                                           and how often our ads stood at the very top
 *   GET /api/advertising/rank-share/term?market=&q=&week=   one search: our products, every bid line with what holds it, each week
 *   GET /api/advertising/rank-share/markets                 the week each market shows, how good it is, and the report itself
 *   GET /api/advertising/rank-share/words?market=           words that a list can take over
 *   GET /api/advertising/rank-share/rules                   the numbers above the rules, and our share before and after each rule's
 *                                                           first change (the rules themselves: /advertising/bid-rules?family=rank)
 *
 * All reads: ads.view (lib/auth/permissions-manifest.ts). Money keys (RANK_MONEY) are taken out for a person without
 * financials.adspend.view, under the same switch as the response filter. Never cached: a bid that was set a moment ago shows.
 * No Prisma here (scripts/check-route-prisma-ratchet.mjs).
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { financialPayloadCopy } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { adsReadMarkets, marketParamRefusal } from '../services/advertising/ads-markets.service.js'
import { RANK_MONEY, readRankMarkets, readRankRules, readRankTerm, readRankWeeks, readRankWords } from '../services/advertising/rank-share/read.js'

const NO_PERMISSIONS: ResolvedPermissions = { isOwner: false, permissions: new Set() }
const MARKET = z.string().trim().toUpperCase().min(2).max(20), WEEK = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a day like 2026-12-06').optional()
// `line`, `portfolio`, `campaign`: only the products of one of them, in the words of the list's own read.
const ID = z.string().trim().min(1).max(64).optional(), SCOPE = { line: ID, portfolio: ID, campaign: ID }
const WEEKS_QUERY = z.object({ market: MARKET, week: WEEK, ...SCOPE }), TERM_QUERY = z.object({ market: MARKET, q: z.string().trim().min(1).max(300), week: WEEK, ...SCOPE }), WORDS_QUERY = z.object({ market: MARKET })

function withoutHiddenMoney<T>(request: FastifyRequest, payload: T): T {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return payload
  return financialPayloadCopy(payload, request.__rbacResolved ?? NO_PERMISSIONS, RANK_MONEY)
}
const refuse = (reply: FastifyReply, error: string) => { void reply.code(400).send({ error }) }

/** The query as this route takes it, its market one that Nexus reads; null when the answer is sent already. */
async function asked<T extends { market: string }>(schema: z.ZodType<T>, request: FastifyRequest, reply: FastifyReply): Promise<T | null> {
  reply.header('Cache-Control', 'no-store')
  const parsed = schema.safeParse(request.query ?? {})
  if (!parsed.success) { const issue = parsed.error.issues[0]; refuse(reply, issue ? `${issue.path.join('.') || 'query'}: ${issue.message}` : 'not a request this route takes'); return null }
  // A share belongs to one market: two of them cannot be added.
  const refusal = marketParamRefusal(parsed.data.market, await adsReadMarkets(), { allowAll: false })
  if (refusal) { refuse(reply, refusal); return null }
  return parsed.data
}

const advertisingRankShareRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/advertising/rank-share/weeks', async (request, reply) => {
    const q = await asked(WEEKS_QUERY, request, reply)
    return q ? withoutHiddenMoney(request, await readRankWeeks(q)) : reply
  })
  fastify.get('/advertising/rank-share/term', async (request, reply) => {
    const q = await asked(TERM_QUERY, request, reply)
    return q ? withoutHiddenMoney(request, await readRankTerm({ ...q, term: q.q })) : reply
  })
  fastify.get('/advertising/rank-share/words', async (request, reply) => {
    const q = await asked(WORDS_QUERY, request, reply)
    return q ? readRankWords(q.market) : reply
  })
  fastify.get('/advertising/rank-share/markets', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readRankMarkets() })
  fastify.get('/advertising/rank-share/rules', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readRankRules() })
}

export default advertisingRankShareRoutes
