/**
 * The pages Budgets, New budget schedule, Placements and Budget Manager over HTTP (services/advertising/money-pages/). The schedules, the
 * rules, one budget, one lock and every yes or no are saved where they always were (/advertising/budget-schedules,
 * /automation-rules, /autonomy/rules, /campaigns/:id, /suggestions).
 *
 *   GET  /advertising/money-pages/budgets                 the Budgets page in one read
 *   GET  /advertising/money-pages/runs-out?days=14        the campaigns that run out of money, and when
 *   POST /advertising/money-pages/empty-hours             { campaignIds?, markets?, days, timezone? }: the hours without money
 *   GET  /advertising/money-pages/schedules/:id/effect    its campaigns before it began and now
 *   GET  /advertising/money-pages/schedules/:id/history   who changed it
 *   GET  /advertising/money-pages/places?days=30          the Placements page in one read
 *   GET  /advertising/money-pages/places/:id/days?days=30 one campaign day by day
 *   GET  /advertising/money-pages/pay-less?lessPct=20&at=c1:top   which bids a limit would hold, before the press
 *   GET  /advertising/money-pages/rules/:kind             the budget rules or the placement rules
 *   GET  /advertising/money-pages/rules/:kind/:id/days    the campaigns a rule changed, day by day
 *
 *   GET  /advertising/money-pages/month?month=2026-12     the ads money of a month, one line for each market and channel
 *   GET  /advertising/money-pages/month/past?place=       the months before, for one place
 *   GET  /advertising/money-pages/month/next-look         what "Keep the pace" and "Stop at the limit" would do now
 *   GET  /advertising/money-pages/month/limits            the month limits by product
 *   GET  /advertising/money-pages/pools                   shared money, both systems as one list
 *   GET  /advertising/money-pages/pools/look?key=         what one of them would share now
 *   GET  /advertising/money-pages/pools/history?key=      what it moved
 *
 *   POST /advertising/money-pages/month/bring-back   { campaignIds } or { place }: on again now what Nexus paused at the month limit
 *   POST /advertising/money-pages/month/keep-off     { campaignIds }: they stay off, and Nexus lets go of them
 *   POST /advertising/money-pages/month/brands       { place, on }: "Pause Brands at the limit" of one market
 *   POST /advertising/money-pages/pools          a new shared money, or a changed one, with its campaigns
 *   POST /advertising/money-pages/pools/mode     { key, mode }
 *   POST /advertising/money-pages/pools/remove   { key }: every campaign keeps its budget
 *   POST /advertising/money-pages/set-budgets    { changes: [{ id, budget, saw }], reason?, confirmOwnLimits? }
 *   POST /advertising/money-pages/start-values   { values: [{ id, cents | null }] }: stays in Nexus
 *   POST /advertising/money-pages/set-places     { changes: [{ id, top?, rest?, page? }] }: only the places named
 *   POST /advertising/money-pages/pay-less       { campaigns: [{ id, best, saw, keep? }], lessPct }: bids down, the best place's % up
 *   POST /advertising/money-pages/rules/:kind/:id/archive | unarchive
 *   (A month's budget, its two helpers and its days are saved by POST /advertising/budget-manager/plans, as before.)
 *
 * Every write to the shop takes `stopWindow: 'person'` and `pressId` (person-window.ts): all its lines wait 20 seconds together,
 * and POST /advertising/mutations/stop { pressId } takes all of them back.
 *
 * Many campaigns in one request keep the gates of the one-campaign routes: each line is asked, and answered, on its own. No
 * Prisma here (scripts/check-route-prisma-ratchet.mjs); rights in lib/auth/permissions-manifest.ts; money a person may not
 * see is taken out of every answer.
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { isAdsMonth } from '@nexus/shared/ads-month'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { financialFilterHookWith } from '../lib/auth/field-filter.js'
import type { AdsActor } from '../services/advertising/ads-mutation.service.js'
import { noteUnknownFields } from '../services/advertising/known-fields.js'
import { pressHooks } from '../services/advertising/person-window.js'
import { stopWindowOf } from '../services/advertising/stop-window.js'
import { budgetBoard, emptyHours, runsOut, scheduleEffect, scheduleHistory, setBudgets, setStartValues } from '../services/advertising/money-pages/budgets.js'
import { lookLess, payLess, placeDays, placesBoard, setPlaces } from '../services/advertising/money-pages/places.js'
import { listMoneyRules, moneyRuleDays, setMoneyRuleArchived } from '../services/advertising/money-pages/rules.js'
import type { PressResult } from '../services/advertising/limit-pause.service.js'
import { monthBoard, monthLimits, nextLook, pastMonths } from '../services/advertising/money-pages/month.js'
import { poolBoard, poolHistory, poolLook, removePool, savePool, setPoolMode } from '../services/advertising/money-pages/pools.js'
import { MONEY_PAGES_KEYS } from '../services/advertising/money-pages/shared.js'

/** `limitAcosPct`: up to which ACoS its products earn, so what a sale leaves; `limitAcosTax` the same with and without the tax. */
export const MONEY_PAGES_MONEY = { ...Object.fromEntries(MONEY_PAGES_KEYS.map((k) => [k, FIELDS.financialsAdspendView])), limitAcosPct: FIELDS.financialsMarginsView, limitAcosTax: FIELDS.financialsMarginsView }
const ID = z.string().trim().min(1).max(64)
const KIND = z.enum(['budget', 'placement'])
const DAYS = (d: number, max = 90) => z.object({ days: z.coerce.number().int().min(7).max(max).default(d) })
const HOURS = DAYS(60).extend({ campaignIds: z.array(ID).max(2000).nullish(), markets: z.array(z.string().trim().max(6)).max(60).nullish(), timezone: z.string().max(40).optional() })
const BUDGETS = z.object({ changes: z.array(z.object({ id: ID, budget: z.number().finite().min(1, 'Amazon’s smallest budget a day is 1').max(1_000_000), saw: z.number().finite() })).min(1).max(200), reason: z.string().trim().max(300).optional(), confirmOwnLimits: z.boolean().default(false) })
const STARTS = z.object({ values: z.array(z.object({ id: ID, cents: z.number().int().min(100, 'Amazon’s smallest budget a day is 1').nullable() })).min(1).max(500) })
const PCT = z.number().finite().min(0).max(900).optional()
const PLACES = z.object({ changes: z.array(z.object({ id: ID, top: PCT, rest: PCT, page: PCT })).min(1).max(50), reason: z.string().trim().max(300).optional() })
const SIDE = z.object({ bids: z.number().int(), atCents: z.number().int().nullable() })
/** `at`: campaign and its best place, "c1:top,c2:rest". */
const LESS_LOOK = z.object({ lessPct: z.coerce.number().int().min(5).max(50), at: z.string().max(4000).transform((s, ctx) => s.split(',').filter(Boolean).map((x) => { const i = x.lastIndexOf(':'), best = x.slice(i + 1); if (i < 1 || (best !== 'top' && best !== 'rest' && best !== 'page')) { ctx.addIssue({ code: 'custom', message: 'a campaign and its place' }); return z.NEVER } return { id: x.slice(0, i), best } as const })).refine((a) => a.length > 0 && a.length <= 20, 'at most 20') })
const LESS = z.object({ campaigns: z.array(z.object({ id: ID, best: z.enum(['top', 'rest', 'page']), saw: z.object({ middleBidCents: z.number().int().nullable(), pct: z.number().int() }).optional(), keep: z.object({ low: SIDE, high: SIDE, moreCents: z.number().int() }).optional() })).min(1).max(20), lessPct: z.number().int().min(5).max(50) })
const MONTH = z.object({ month: z.string().trim().refine(isAdsMonth, 'a month written YYYY-MM').optional() })
const PLACE = z.object({ place: z.string().trim().regex(/^[a-z]+-[A-Z]{2}$/, 'a place like amazon-IT') })
const OFF = z.object({ campaignIds: z.array(ID).min(1).max(500) })
const BACK = z.object({ campaignIds: OFF.shape.campaignIds.optional(), place: z.string().trim().regex(/^amazon-[A-Z]{2}$/, 'a place like amazon-IT').optional() }).refine((q) => q.campaignIds || q.place, 'which campaigns, or which place')
const BRANDS = z.object({ place: z.string().trim().regex(/^amazon-[A-Z]{2}$/, 'a place like amazon-IT'), on: z.boolean() })
const KEY = z.object({ key: z.string().trim().regex(/^[ax]:[\w-]{1,64}$/, 'not a shared money') })
const MODE = z.enum(['OFF', 'WATCH', 'AUTO', 'HAND'])
const MONEY_CENTS = z.number().int().min(100, 'Amazon’s smallest budget a day is 1').max(100_000_000)
const POOL = z.object({
  key: KEY.shape.key.optional(), name: z.string().trim().min(1, 'a name is missing').max(120), currency: z.string().trim().length(3).default('EUR'), dayCents: MONEY_CENTS,
  how: z.enum(['fixed', 'earn', 'stock', 'sell']), mode: MODE, restMinutes: z.number().int().min(15).max(10_080), mostPct: z.number().int().min(1).max(100),
  campaigns: z.array(z.object({ id: ID, channel: z.enum(['AMAZON', 'EBAY']), sharePct: z.number().min(0).max(100), leastCents: MONEY_CENTS, mostCents: MONEY_CENTS.nullable().default(null) })).min(2, 'two campaigns are the least that can share').max(200),
}).refine((p) => new Set(p.campaigns.map((c) => c.id)).size === p.campaigns.length, 'a campaign stands in it twice')
const CLOCKS: ReadonlySet<string> = new Set(['Europe/Rome', 'Europe/London', 'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin', 'America/Los_Angeles', 'America/New_York', 'UTC'])

async function answer<Q, T>(reply: FastifyReply, schema: z.ZodType<Q>, asked: unknown, work: (q: Q) => Promise<T>, gone = 'It is not there any more.') {
  const parsed = schema.safeParse(asked ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return reply.code(400).send({ error: issue ? `${issue.path.join('.') || 'question'}: ${issue.message}` : 'not a request this route takes' })
  }
  const out = await work(parsed.data)
  return out === null ? reply.code(404).send({ error: gone }) : out
}
/** Who presses: the signed-in person, else the header the rule routes read. */
function person(request: FastifyRequest): AdsActor {
  const user = (request as { authUser?: { id?: string } }).authUser?.id, header = request.headers['x-actor-id']
  return (user ? `user:${user}` : typeof header === 'string' && header ? `user:${header}` : 'user:anonymous') as AdsActor
}
/** The manifest gives a path one right; bids and a place together need the right to change bids too. */
function mayBids(request: FastifyRequest): boolean {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return true
  const r = request.__rbacResolved
  return !!r && (r.isOwner || r.permissions.has(F.adsBidsEdit))
}
const wait = (request: FastifyRequest) => stopWindowOf((request.body as { stopWindow?: unknown } | null | undefined)?.stopWindow)
const params = (request: FastifyRequest) => request.params as { id?: string; kind?: string }
const RULE = z.object({ kind: KIND, id: ID })
const limitPause = () => import('../services/advertising/limit-pause.service.js')
/** `results`: the same, as the Ad Manager reads what became of a change. */
const pressed = (items: PressResult[]) => ({ items, results: items.map((x) => ({ entityId: x.campaignId, ok: x.ok, error: x.why })) })

const advertisingMoneyPagesRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(MONEY_PAGES_MONEY))
  app.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store') })
  noteUnknownFields(app) // known-fields.ts
  pressHooks(app) // one press, one time, one id
  // The reads other pages keep for some minutes begin again after a write, as after the one-campaign routes.
  app.addHook('onResponse', async (request, reply) => {
    if (request.method === 'GET' || reply.statusCode >= 400 || request.url.includes('/empty-hours')) return
    const { flushAdsCache } = await import('../services/advertising/ads-cache.js')
    void flushAdsCache()
  })

  app.get('/advertising/money-pages/budgets', (_request, reply) => answer(reply, z.object({}), {}, () => budgetBoard()))
  app.get('/advertising/money-pages/runs-out', (request, reply) => answer(reply, DAYS(14, 56), request.query, (q) => runsOut(q)))
  app.post('/advertising/money-pages/empty-hours', (request, reply) => answer(reply, HOURS, request.body, (q) => emptyHours({ ...q, timezone: CLOCKS.has(q.timezone ?? '') ? q.timezone : undefined })))
  app.get('/advertising/money-pages/schedules/:id/effect', (request, reply) => answer(reply, ID, params(request).id, (id) => scheduleEffect(id), 'This schedule is not there any more.'))
  app.get('/advertising/money-pages/schedules/:id/history', (request, reply) => answer(reply, ID, params(request).id, async (id) => ({ items: await scheduleHistory(id) })))
  app.get('/advertising/money-pages/places', (request, reply) => answer(reply, DAYS(30), request.query, (q) => placesBoard(q)))
  app.get('/advertising/money-pages/pay-less', (request, reply) => answer(reply, LESS_LOOK, request.query, (q) => lookLess(q.at, q.lessPct)))
  app.get('/advertising/money-pages/places/:id/days', (request, reply) => answer(reply, DAYS(30).extend({ id: ID }), { ...(request.query as object), id: params(request).id }, async (q) => { const items = await placeDays(q.id, q.days); return items && { items } }, 'This campaign is not there any more.'))
  app.get('/advertising/money-pages/rules/:kind', (request, reply) => answer(reply, KIND, params(request).kind, (kind) => listMoneyRules(kind)))
  app.get('/advertising/money-pages/rules/:kind/:id/days', (request, reply) => answer(reply, RULE, params(request), async (q) => { const days = await moneyRuleDays(q.kind, q.id, 28); return days && { days } }, 'This rule is not there any more.'))

  app.get('/advertising/money-pages/month', (request, reply) => answer(reply, MONTH, request.query, (q) => monthBoard(q)))
  app.get('/advertising/money-pages/month/past', (request, reply) => answer(reply, PLACE, request.query, (q) => pastMonths(q.place), 'There are no ads there.'))
  app.get('/advertising/money-pages/month/next-look', (_request, reply) => answer(reply, z.object({}), {}, () => nextLook()))
  app.get('/advertising/money-pages/month/limits', (_request, reply) => answer(reply, z.object({}), {}, () => monthLimits()))
  app.post('/advertising/money-pages/month/bring-back', (request, reply) => answer(reply, BACK, request.body, async (q) => pressed(await (await limitPause()).bringBack({ ...(q.place ? { market: q.place.slice(-2) } : {}), ...(q.campaignIds ? { campaignIds: q.campaignIds } : {}), actor: person(request) }))))
  app.post('/advertising/money-pages/month/keep-off', (request, reply) => answer(reply, OFF, request.body, async (q) => pressed(await (await limitPause()).keepOff({ ...q, actor: person(request) }))))
  app.post('/advertising/money-pages/month/brands', (request, reply) => answer(reply, BRANDS, request.body, async (q) => (await limitPause()).setLimitPause(q.place.slice(-2), q.on, person(request))))
  const GONE = 'This shared money is not there any more.'
  app.get('/advertising/money-pages/pools', (_request, reply) => answer(reply, z.object({}), {}, () => poolBoard()))
  app.get('/advertising/money-pages/pools/look', (request, reply) => answer(reply, KEY, request.query, (q) => poolLook(q.key), GONE))
  app.get('/advertising/money-pages/pools/history', (request, reply) => answer(reply, KEY, request.query, (q) => poolHistory(q.key), GONE))
  app.post('/advertising/money-pages/pools', { bodyLimit: 1024 * 1024 }, (request, reply) => answer(reply, POOL, request.body, (q) => savePool(q, person(request))))
  app.post('/advertising/money-pages/pools/mode', (request, reply) => answer(reply, KEY.extend({ mode: MODE }), request.body, (q) => setPoolMode(q.key, q.mode), GONE))
  app.post('/advertising/money-pages/pools/remove', (request, reply) => answer(reply, KEY, request.body, (q) => removePool(q.key), GONE))

  app.post('/advertising/money-pages/set-budgets', { bodyLimit: 1024 * 1024 }, (request, reply) => answer(reply, BUDGETS, request.body, async (q) => ({ lines: await setBudgets(q.changes, { ...wait(request), actor: person(request), reason: q.reason ?? 'set on the page Budgets', confirmOwnLimits: q.confirmOwnLimits }) })))
  app.post('/advertising/money-pages/start-values', { bodyLimit: 1024 * 1024 }, (request, reply) => answer(reply, STARTS, request.body, async (q) => ({ lines: await setStartValues(q.values.map((v) => ({ id: v.id, cents: v.cents ?? null })), person(request)) })))
  app.post('/advertising/money-pages/set-places', (request, reply) => answer(reply, PLACES, request.body, async (q) => ({ lines: await setPlaces(q.changes, { ...wait(request), actor: person(request), reason: q.reason ?? 'set on the page Placements' }) })))
  app.post('/advertising/money-pages/pay-less', (request, reply) => (mayBids(request)
    ? answer(reply, LESS, request.body, async (q) => ({ lines: await payLess(q.campaigns, { ...wait(request), lessPct: q.lessPct, actor: person(request) }) }))
    : reply.code(403).send({ error: 'You may not change bids. Ask the owner of the business.' })))
  const archive = (archived: boolean) => (request: FastifyRequest, reply: FastifyReply) => answer(reply, RULE, params(request), (q) => setMoneyRuleArchived(q.kind, q.id, archived, person(request)), 'This rule is not there any more.')
  app.post('/advertising/money-pages/rules/:kind/:id/archive', archive(true))
  app.post('/advertising/money-pages/rules/:kind/:id/unarchive', archive(false))
}

export default advertisingMoneyPagesRoutes
