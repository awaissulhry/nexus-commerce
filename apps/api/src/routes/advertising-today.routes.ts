/**
 * Suggestions, Alerts & health and Change log (services/advertising/today/): Amazon and eBay in one shape. The answers are the
 * types of @nexus/shared/ads-today; the workspace is the request's; `Cache-Control: no-store`.
 *
 *   GET  /advertising/today/questions?from=&view=   the questions of one source (rule, goal, idea, ebay, asked): waiting, you, no, old, quiet
 *   GET  /advertising/today/kinds                   how far Nexus goes with each kind of change, as the rules stand today
 *   GET  /advertising/today/judge                   did it help? What the judge found in 30 days, and its switch
 *   GET  /advertising/today/alerts?days=7|14|30     what goes wrong, one alert for each trouble, with the lines a repair would send
 *   GET  /advertising/today/health                  stock and buy box by product, the helpers of Nexus, the rules
 *   GET  /advertising/today/limits, PUT …/limits    "when to warn me"
 *   POST /advertising/today/marks                   { state: seen | quiet | fixed | read | open, days?, items } → what a person said about an alert or a week
 *   GET  /advertising/today/log, /log-head, /log.csv   the changes of both shops: a page, the tiles, the file of the whole choice
 *   GET  /advertising/today/runs?from=&to=, /run?id=   look by look, and the changes of one look
 *   GET  /advertising/today/weeks, /week?monday=    the last 12 weeks, and one of them
 *   POST /advertising/today/notes                   { note, words?, day?, product? } → a line of the change log, a flag on the charts
 *   POST /advertising/today/answers                 { say: no | quiet | again | wake | done, days?, items } → a result for each. No ad changes
 *   POST /advertising/today/ideas                   { ideas, stopWindow, pressId? } → a yes to ideas of Nexus, as part of a press
 *
 * A yes to every other question goes to the route that holds it (suggestions/bulk, ai-decisions/bulk, ebay-ads/…/decide); many of
 * them are one press through POST /advertising/press.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ADS_TODAY_FROM, ADS_TODAY_MAKERS, ADS_TODAY_VIEWS, type AdsTodayAlerts, type AdsTodayAsk, type AdsTodayAsks, type AdsTodayValue } from '@nexus/shared/ads-today'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { csvDocument } from '../lib/csv.js'
import { inboxViewer } from '../services/agent-fleet/approval-inbox.service.js'
import { addCustomEvent } from '../services/advertising/ads-events.service.js'
import { alertsNow } from '../services/advertising/today/alerts.js'
import { limitsList } from '../services/advertising/today/alerts-pure.js'
import { answerAsks } from '../services/advertising/today/answers.js'
import { asksOf } from '../services/advertising/today/asks.js'
import { healthNow } from '../services/advertising/today/helpers.js'
import { IDEAS_BODY, yesToIdeas, type IdeaAnswer } from '../services/advertising/today/ideas.js'
import { judgeNow, kindsNow } from '../services/advertising/today/kinds.js'
import { LOG_SORTS, logHead, logLines, logOf, type LogQuery } from '../services/advertising/today/log.js'
import { LIMITS_BODY, limitsNow, mark, MARKS_BODY, setLimits } from '../services/advertising/today/marks.js'
import { runLines, runsOf } from '../services/advertising/today/runs.js'
import { weekOf, weeksOf } from '../services/advertising/today/weeks.js'
import { withoutAmounts } from '../services/advertising/makers/money.js'
import { changedWithoutAmounts } from '../services/advertising/yes-shown.js'
import { romeMidnight } from '../services/advertising/top-bar/top-bar.service.js'
import { stopWindowOf } from '../services/advertising/stop-window.js'
import { pressHooks } from '../services/advertising/person-window.js'
import { answerWithoutLimit } from '../lib/auth/limit-words.js'
import { DAY, answer, rightsOf } from './advertising-manager.routes.js'
import { hasPermission } from '../lib/auth/rbac.js'
import { seesRight } from '../lib/auth/sees-money.js'
import { noteUnknownFields } from '../services/advertising/known-fields.js'

const QUESTIONS = z.object({ from: z.enum(ADS_TODAY_FROM), view: z.enum(ADS_TODAY_VIEWS).default('waiting'), older: z.enum(['1']).optional().transform((v) => v === '1') })
const ANSWERS = z.object({
  say: z.enum(['no', 'quiet', 'again', 'wake', 'done']), days: z.number().int().min(1).max(365).nullable().default(null),
  items: z.array(z.object({ from: z.enum(ADS_TODAY_FROM), ref: z.string().min(1).max(300), label: z.string().max(300).optional() })).min(1).max(1000),
})
const DAYS = z.object({ days: z.enum(['7', '14', '30']).default('7').transform((d) => Number(d) as 7 | 14 | 30) })
const NOTE = z.object({ note: z.string().trim().min(1).max(500), words: z.string().trim().max(2000).optional(), day: DAY.optional(), product: z.string().max(80).optional() })
const list = <T extends string>(of?: readonly T[]) => z.string().max(4000).optional().transform((s) => { const all = (s ?? '').split(',').map((x) => x.trim()).filter(Boolean) as T[]; return of ? all.filter((x) => of.includes(x)) : all })
const on = z.enum(['0', '1']).optional().transform((v) => v === '1')

/** The days of a person are days in Rome: a change of half past midnight belongs to its own day. At most 92 of them; none asked: the last 7. */
const DAY_MS = 86_400_000, MOST_DAYS = 92
const SPAN = z.object({ from: DAY.optional(), to: DAY.optional() })
export function spanOf(q: { from?: string; to?: string }, now = new Date()): { from: Date; to: Date } {
  const start = (day: string) => romeMidnight(new Date(`${day}T12:00:00Z`)), to = q.to ? new Date(Math.min(now.getTime(), start(q.to).getTime() + DAY_MS - 1)) : now
  const from = q.from ? start(q.from) : romeMidnight(new Date(now.getTime() - 6 * DAY_MS))
  return { from: new Date(Math.max(from.getTime(), to.getTime() - MOST_DAYS * DAY_MS)), to }
}
const text = z.string().max(200).optional().transform((s) => s || null)
const LOG = SPAN.extend({
  hourly: on, channels: list(), markets: list(), at: list(), maker: list(ADS_TODAY_MAKERS), what: list(), went: list(), by: z.string().max(8000).optional().transform((s) => s || null), campaign: text, portfolio: text, product: text, help: list(['better', 'same', 'worse', 'few'] as const), q: z.string().max(200).default(''), back: on, noname: on, noreason: on,
  page: z.coerce.number().int().min(1).max(1000).default(1), per: z.coerce.number().int().min(1).max(200).default(50), sort: z.enum(LOG_SORTS).default('when'), dir: z.enum(['asc', 'desc']).default('desc'),
}).transform((q): LogQuery => ({ ...spanOf(q), hourly: q.hourly, channels: q.channels.length ? q.channels : null, markets: q.markets.length ? q.markets : null, places: q.at.length ? q.at : null, maker: q.maker, what: q.what, went: q.went, by: q.by, campaign: q.campaign, portfolio: q.portfolio, product: q.product, help: q.help, q: q.q, canBack: q.back, noName: q.noname, noReason: q.noreason, page: q.page, per: q.per, sort: q.sort, dir: q.dir }))
const personOf = (request: FastifyRequest): string => { const id = (request as { authUser?: { id?: string } }).authUser?.id, asked = request.headers['x-actor-id']; return id ? `user:${id}` : typeof asked === 'string' && asked ? `user:${asked}` : 'operator' }

/** Money under a name the shared list does not have. The sales here are those from ads, so one right opens all of it. */
export const ADS_TODAY_MONEY: Readonly<Record<string, string>> = Object.fromEntries(['moneyCents', 'cents', 'minCents', 'maxCents', 'budgetDeltaCents', 'spendAtStakeCents', 'recoverableCents'].map((k) => [k, FIELDS.financialsAdspendView]))
/** Under each of these names there is nothing (null, as the types say) for a person who may not see it. The last net: whatever a read forgot. */
const emptied = (v: unknown): unknown => (Array.isArray(v) ? v.map(emptied) : v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Object.prototype.hasOwnProperty.call(ADS_TODAY_MONEY, k) ? null : emptied(x)])) : v)
/** Money a person may not see leaves the answer: the sums, the bids and the reasons, which name them. */
function withoutMoney(a: AdsTodayAsks): AdsTodayAsks {
  // The ad rate of eBay is what an ad costs, as a bid is.
  const hide = (i: AdsTodayAsk, v: AdsTodayValue | null | undefined): AdsTodayValue | null => (v?.unit === 'money' || i.does === 'rate' ? null : v ?? null)
  // The list comes with the most money first: that order would tell it. The oldest question first, then.
  return { ...a, items: [...a.items].sort((x, y) => (a.view === 'waiting' ? x.askedAt.localeCompare(y.askedAt) || x.id.localeCompare(y.id) : 0)).map((i) => ({ ...i, stampMoney: undefined, says: undefined, now: hide(i, i.now), next: hide(i, i.next), goal: i.does === 'rate' ? null : i.goal, why: null, checks: null, money: null, numbers: i.numbers && { ...i.numbers, spendCents: null, salesCents: null }, lands: i.lands.map((l) => ({ ...l, bidCents: null })), apply: undefined, noYes: i.noYes ?? 'no_money', done: i.done && { ...i.done, from: hide(i, i.done.from), to: hide(i, i.done.to), note: null, error: null } })) }
}

/** What a sale of a listing leaves is a margin: the number itself, and the reasons of the rule that name it. */
const withoutMargins = (a: AdsTodayAsks): AdsTodayAsks => ({ ...a, items: a.items.map((i) => (i.from !== 'ebay' ? i : { ...i, goal: null, leavesPct: undefined, leavesTax: undefined, why: i.why && /break-?even/i.test(i.why) ? null : i.why, checks: i.checks && /break_?even/i.test(i.checks) ? null : i.checks })) })

/** A yes that was refused says why, often with an amount: "converted 2 orders (€…)". */
const ideaWithoutMoney = (r: IdeaAnswer): IdeaAnswer => { const out = changedWithoutAmounts(r, false); return out.error ? { ...out, error: withoutAmounts(out.error) } : out }
/** The same for the alerts: that there is trouble may be seen, not what it costs (nor by their order), nor the bids a repair would write. */
const alertsWithoutMoney = (a: AdsTodayAlerts): AdsTodayAlerts => ({ ...a, alerts: [...a.alerts].sort((x, y) => Number(y.serious) - Number(x.serious) || x.id.localeCompare(y.id)).map((x) => ({ ...x, facts: { n: x.campaigns.length }, moneyCents: null, chart: null, choices: [] })), fixed: [], quiet: [] })
/** Money in whole units for a spreadsheet; the rest as it is. */
const valueOut = (unit: string, v: string | null): string => (v === null ? '' : unit === 'money' && Number.isFinite(Number(v)) ? (Number(v) / 100).toFixed(2) : v)
const COLUMNS = ['when', 'shop', 'market', 'who', 'name', 'what', 'about', 'campaign', 'before', 'after', 'unit', 'currency', 'changes', 'at the shop', 'why', 'error']

/** The questions of eBay's rules have a right of their own (`/ebay-ads/automation/proposals/decide`): no other door may be wider. Those of Amazon do not. */
function mayAutomate(request: FastifyRequest): boolean {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return true
  return !!request.__rbacResolved && hasPermission(request.__rbacResolved, FEATURES.adsAutomationManage)
}
/** What a product costs has a right of its own, beside the one of the ad spend. */
const seesCosts = (request: FastifyRequest): boolean => rightsOf(request).adSpend && seesRight(request)(FIELDS.financialsCostsView)

const advertisingTodayRoutes: FastifyPluginAsync = async (app) => {
  noteUnknownFields(app) // known-fields.ts
  pressHooks(app)
  app.addHook('preSerialization', async (request, _reply, body) => { const may = rightsOf(request), said = may.margins ? body : answerWithoutLimit(body); return may.adSpend ? said : emptied(said) })
  app.get('/advertising/today/questions', (request, reply) => answer(reply, QUESTIONS, request.query, async (q) => { const a = await asksOf(q, q.from === 'asked' ? await inboxViewer(request) : null); const may = rightsOf(request), b = may.margins ? a : withoutMargins(a); return may.adSpend ? b : withoutMoney(b) }))
  app.get('/advertising/today/kinds', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return kindsNow() })
  app.get('/advertising/today/judge', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return judgeNow() })
  app.get('/advertising/today/alerts', (request, reply) => answer(reply, DAYS, request.query, async (q) => { const a = await alertsNow(q.days); return rightsOf(request).adSpend ? a : alertsWithoutMoney(a) }))
  app.get('/advertising/today/health', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return healthNow() })
  app.get('/advertising/today/limits', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return { limits: limitsList(await limitsNow()) } })
  app.put('/advertising/today/limits', (request, reply) => answer(reply, LIMITS_BODY, request.body, (b) => setLimits(b, personOf(request))))
  app.post('/advertising/today/marks', (request, reply) => answer(reply, MARKS_BODY, request.body, (b) => mark(b, personOf(request))))
  app.get('/advertising/today/log', (request, reply) => answer(reply, LOG, request.query, (q) => logOf(q, !rightsOf(request).adSpend, seesCosts(request))))
  app.get('/advertising/today/log-head', (request, reply) => answer(reply, LOG, request.query, (q) => logHead(q, !rightsOf(request).adSpend, seesCosts(request))))
  app.get('/advertising/today/log.csv', async (request, reply) => {
    const q = LOG.safeParse(request.query)
    if (!q.success) return reply.code(400).send({ error: 'the query is not one this file takes' })
    const may = rightsOf(request), { lines: all, older, unread } = await logLines(q.data, !may.adSpend, seesCosts(request)), lines = may.margins ? all : answerWithoutLimit(all), day = (d: Date) => d.toISOString().slice(0, 10)
    // A file goes on without its page: what is missing has to stand in it, and with a whole part missing there is none.
    if (unread.some((part) => part !== 'hourly')) return reply.code(503).send({ error: `The file was not made: ${unread.join(', ')} could not be read. Try again.` })
    const cut = older ? [[older, '', '', '', '', 'not in this file', 'Every change before this time: there are more in these days than one file holds. Choose fewer days.', '', '', '', '', '', '', '', '', '']] : []
    const body = csvDocument(COLUMNS, [...lines.map((l) => [l.at, l.channel, l.market ?? '', l.maker, l.by ?? '', l.what, l.name, l.campaign?.name ?? '', valueOut(l.unit, l.before), valueOut(l.unit, l.after), l.unit, l.currency ?? '', l.count, l.went, l.why ?? '', l.error ?? '']), ...cut])
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="ads-changes_${day(q.data.from)}_${day(q.data.to)}.csv"`).header('Cache-Control', 'no-store').send(`\uFEFF${body}`)
  })
  app.get('/advertising/today/runs', (request, reply) => answer(reply, SPAN, request.query, async (q) => { const { from, to } = spanOf(q); return { from: from.toISOString(), to: to.toISOString(), runs: await runsOf(from, to) } }))
  app.get('/advertising/today/run', (request, reply) => answer(reply, z.object({ id: z.string().min(3).max(300) }), request.query, async (q) => {
    const lines = await runLines(q.id, !rightsOf(request).adSpend)
    if (!lines) { void reply.code(404); return { error: 'This look is not in the log any more.' } }
    return { lines }
  }))
  app.get('/advertising/today/weeks', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return weeksOf() })
  app.get('/advertising/today/week', (request, reply) => answer(reply, z.object({ monday: DAY }), request.query, async (q) => {
    if (!rightsOf(request).adSpend) { void reply.code(403); return { error: 'The letter of a week is about money: it needs the right to see the ads cost.' } }
    return weekOf(q.monday)
  }))
  app.post('/advertising/today/notes', (request, reply) => answer(reply, NOTE, request.body, async (b) => {
    const past = b.day && b.day !== new Date().toISOString().slice(0, 10) ? { at: new Date(`${b.day}T10:00:00Z`) } : {}
    const row = await addCustomEvent({ note: b.words ? `${b.note}\n${b.words}` : b.note, ...(b.product ? { entityType: 'PRODUCT', entityId: b.product } : {}), userId: personOf(request), ...past })
    return { ok: true, id: row.id }
  }))
  app.post('/advertising/today/answers', (request, reply) => answer(reply, ANSWERS, request.body, async (b) => ({ results: await answerAsks(b.say, b.items, { by: personOf(request), days: b.days, mayEbay: mayAutomate(request) }) })))
  app.post('/advertising/today/ideas', { bodyLimit: 2 * 1024 * 1024 }, (request, reply) => answer(reply, IDEAS_BODY, request.body, async (b) => { const id = personOf(request); const results = await yesToIdeas(b.ideas, stopWindowOf((request.body as { stopWindow?: string }).stopWindow), id === 'operator' ? undefined : id); return { results: rightsOf(request).adSpend ? results : results.map(ideaWithoutMoney) } }))
}

export default advertisingTodayRoutes
