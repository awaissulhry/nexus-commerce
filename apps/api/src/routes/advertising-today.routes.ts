/**
 * Suggestions, Alerts & health and Change log (services/advertising/today/): Amazon and eBay in one shape. The answers are the
 * types of @nexus/shared/ads-today; the workspace is the request's; `Cache-Control: no-store`.
 *
 *   GET  /advertising/today/questions?from=&view=   the questions of one source (rule, goal, idea, ebay, asked): waiting, you, no, old, quiet
 *   GET  /advertising/today/kinds                   how far Nexus goes with each kind of change, as the rules stand today
 *   GET  /advertising/today/judge                   did it help? What the judge found in 30 days, and its switch
 *   POST /advertising/today/answers                 { say: no | quiet | again | wake, days?, items } → a result for each. No ad changes
 *   POST /advertising/today/ideas                   { ideas, stopWindow, pressId? } → a yes to ideas of Nexus, as part of a press
 *
 * A yes to every other question goes to the route that holds it (suggestions/bulk, ai-decisions/bulk, ebay-ads/…/decide); many of
 * them are one press through POST /advertising/press.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ADS_TODAY_FROM, ADS_TODAY_VIEWS, type AdsTodayAsks, type AdsTodayValue } from '@nexus/shared/ads-today'
import { inboxViewer } from '../services/agent-fleet/approval-inbox.service.js'
import { answerAsks } from '../services/advertising/today/answers.js'
import { asksOf } from '../services/advertising/today/asks.js'
import { IDEAS_BODY, yesToIdeas } from '../services/advertising/today/ideas.js'
import { judgeNow, kindsNow } from '../services/advertising/today/kinds.js'
import { stopWindowOf } from '../services/advertising/stop-window.js'
import { pressHooks } from '../services/advertising/person-window.js'
import { answer, rightsOf } from './advertising-manager.routes.js'

const QUESTIONS = z.object({ from: z.enum(ADS_TODAY_FROM), view: z.enum(ADS_TODAY_VIEWS).default('waiting') })
const ANSWERS = z.object({
  say: z.enum(['no', 'quiet', 'again', 'wake']), days: z.number().int().min(1).max(365).nullable().default(null),
  items: z.array(z.object({ from: z.enum(ADS_TODAY_FROM), ref: z.string().min(1).max(300), label: z.string().max(300).optional() })).min(1).max(1000),
})
const personOf = (request: FastifyRequest): string => { const id = (request as { authUser?: { id?: string } }).authUser?.id, asked = request.headers['x-actor-id']; return id ? `user:${id}` : typeof asked === 'string' && asked ? `user:${asked}` : 'operator' }

/** Money a person may not see leaves the answer: the sums, the bids and the reasons, which name them. */
function withoutMoney(a: AdsTodayAsks): AdsTodayAsks {
  const hide = (v: AdsTodayValue | null | undefined): AdsTodayValue | null => (v?.unit === 'money' ? null : v ?? null)
  return { ...a, items: a.items.map((i) => ({ ...i, now: hide(i.now), next: hide(i.next), why: null, checks: null, money: null, numbers: i.numbers && { ...i.numbers, costCents: null, salesCents: null }, lands: i.lands.map((l) => ({ ...l, bidCents: null })), apply: undefined, noYes: i.noYes ?? 'no_money', done: i.done && { ...i.done, from: hide(i.done.from), to: hide(i.done.to), note: null, error: null } })) }
}

const advertisingTodayRoutes: FastifyPluginAsync = async (app) => {
  pressHooks(app)
  app.get('/advertising/today/questions', (request, reply) => answer(reply, QUESTIONS, request.query, async (q) => { const a = await asksOf(q, q.from === 'asked' ? await inboxViewer(request) : null), r = rightsOf(request); return r.adSpend && r.revenue ? a : withoutMoney(a) }))
  app.get('/advertising/today/kinds', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return kindsNow() })
  app.get('/advertising/today/judge', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return judgeNow() })
  app.post('/advertising/today/answers', (request, reply) => answer(reply, ANSWERS, request.body, async (b) => ({ results: await answerAsks(b.say, b.items, { by: personOf(request), days: b.days }) })))
  app.post('/advertising/today/ideas', { bodyLimit: 2 * 1024 * 1024 }, (request, reply) => answer(reply, IDEAS_BODY, request.body, async (b) => { const id = personOf(request); return { results: await yesToIdeas(b.ideas, stopWindowOf((request.body as { stopWindow?: string }).stopWindow), id === 'operator' ? undefined : id) } }))
}

export default advertisingTodayRoutes
