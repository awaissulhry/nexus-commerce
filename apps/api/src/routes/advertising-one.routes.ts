/**
 * The page of one campaign, one ad group and one portfolio (services/advertising/one/). Reads only, ads.view
 * (permissions-manifest.ts), `Cache-Control: no-store`; the workspace is the request's. The answers are the types of
 * @nexus/shared/ads-one. The lists on these pages are GET /advertising/manager/lines, asked with `campaign`, `group` or `portfolio`.
 *
 *   GET /advertising/one/campaign/:id, /group/:id, /portfolio/:id   what stands above the lists; `:id` can be the shop's number
 *   GET /advertising/one/campaign/:id/about, /portfolio/:id/about   its product, the other campaigns of it, over which ACoS it loses
 *   GET /advertising/one/portfolio/:id/products                     its advertised variations over all its campaigns
 *   GET /advertising/one/blocked?campaign=|group=                   blocked words and products
 *   GET /advertising/one/automation?campaign=|portfolio=            what is set up to change them (Amazon)
 *   GET /advertising/one/history?campaign=|group=|portfolio=        every change; from and to as days, `before` for older ones
 *
 * `from`, `to`: days, 30 finished days when none is asked. `fresh=1`: read now, not from the last five minutes. Money a person may
 * not see is taken out of the answer.
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHookWith, type MoneyKeys } from '../lib/auth/field-filter.js'
import { answerWithoutLimit } from '../lib/auth/limit-words.js'
import { blockedOf } from '../services/advertising/one/blocked.js'
import { oneAbout, oneCampaign, oneGroup, onePortfolio, portfolioProducts } from '../services/advertising/one/head.js'
import { historyOf } from '../services/advertising/one/history.js'
import { workersOf } from '../services/advertising/one/workers.js'
import { ADS_MANAGER_MONEY, DAY, answer, rightsOf } from './advertising-manager.routes.js'

const ADSPEND = FIELDS.financialsAdspendView
export const ADS_ONE_MONEY: MoneyKeys = { ...ADS_MANAGER_MONEY, maxClickCents: ADSPEND, sharePct: ADSPEND, rateCapPct: ADSPEND, rates: ADSPEND, losesOver: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView] }

const ID = z.string().trim().min(1).max(80).regex(/^[\w.:-]+$/, 'an id')
const WINDOW = z.object({ from: DAY.optional(), to: DAY.optional(), fresh: z.enum(['0', '1']).optional() }).transform(({ fresh, ...q }) => ({ ...q, fresh: fresh === '1' }))
const PICK = z.object({ campaign: ID.optional(), group: ID.optional(), portfolio: ID.optional() })
const one = (q: z.infer<typeof PICK>, ...of: Array<keyof z.infer<typeof PICK>>) => of.filter((k) => q[k]).length === 1
const DAY_MS = 86_400_000
const HISTORY = PICK.extend({ from: DAY.optional(), to: DAY.optional(), before: z.string().datetime().optional(), limit: z.coerce.number().int().min(10).max(500).default(200) })
  .refine((q) => one(q, 'campaign', 'group', 'portfolio'), 'one of campaign, group and portfolio')
  .transform(({ from, to, before, ...q }) => {
    const end = before ? new Date(Date.parse(before) - 1) : to ? new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS) : new Date()
    // Older changes are asked for 60 more days at a time.
    return { ...q, to: end, from: before ? new Date(end.getTime() - 60 * DAY_MS) : from ? new Date(Date.parse(`${from}T00:00:00Z`) - 2 * 3_600_000) : new Date(end.getTime() - 30 * DAY_MS) }
  })

const advertisingOneRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(ADS_ONE_MONEY))
  // A refused rate says in the log what a sale leaves for ads.
  app.addHook('preSerialization', async (request, _reply, body) => (rightsOf(request).margins ? body : answerWithoutLimit(body)))
  const found = <T>(reply: FastifyReply, what: string) => (body: T | null) => { if (body) return body; void reply.code(404); return { error: `This ${what} is not in Nexus. It can be archived at the shop, or belong to another business.` } }
  const heads = { campaign: oneCampaign, group: oneGroup, portfolio: onePortfolio } as const
  for (const of of ['campaign', 'group', 'portfolio'] as const) {
    app.get<{ Params: { id: string } }>(`/advertising/one/${of}/:id`, (request, reply) =>
      answer(reply, WINDOW, request.query, (q) => heads[of](request.params.id, q, rightsOf(request)).then(found<unknown>(reply, of === 'group' ? 'ad group' : of))))
  }
  for (const of of ['campaign', 'portfolio'] as const) {
    app.get<{ Params: { id: string } }>(`/advertising/one/${of}/:id/about`, (request, reply) => answer(reply, WINDOW, request.query, (q) => oneAbout(of, request.params.id, q, rightsOf(request)).then(found<unknown>(reply, of))))
  }
  app.get<{ Params: { id: string } }>('/advertising/one/portfolio/:id/products', (request, reply) => answer(reply, WINDOW, request.query, (q) => portfolioProducts(request.params.id, q, rightsOf(request)).then(found<unknown>(reply, 'portfolio'))))
  app.get('/advertising/one/blocked', (request, reply) => answer(reply, PICK.refine((q) => one(q, 'campaign', 'group'), 'one of campaign and group'), request.query, (q) => blockedOf(q).then(found<unknown>(reply, 'campaign'))))
  app.get('/advertising/one/automation', (request, reply) => answer(reply, PICK.refine((q) => one(q, 'campaign', 'portfolio'), 'one of campaign and portfolio'), request.query, (q) => workersOf(q)))
  app.get('/advertising/one/history', (request, reply) => answer(reply, HISTORY, request.query, (q) => historyOf(q, rightsOf(request)).then(found<unknown>(reply, 'campaign'))))
}

export default advertisingOneRoutes
