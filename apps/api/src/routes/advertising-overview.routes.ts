/**
 * The reads of the Overview of the advertising beside the numbers of its places (advertising-places.routes.ts) and the lists of the
 * Ad Manager (advertising-manager.routes.ts). All read only, ads.view; the workspace is the request's. The answers are the types of
 * @nexus/shared/ads-overview. `from`, `to`, `at`, `channels` and `markets` are those of /advertising/places/summary.
 *
 *   GET /advertising/overview/today            Amazon today by the hour, against the same weekday a week ago
 *   GET /advertising/overview/movers?by=       products · campaigns · keywords: far from a normal day of the last 14
 *   GET /advertising/overview/profit           the profit after ads of each day
 *   GET /advertising/overview/days             profit by product, market and day: q, cost, product, sort, dir, page, size
 *   GET /advertising/overview/places           where the ads of Amazon stood: cost, sales and clicks by place
 *   GET /advertising/overview/flags            the days on which somebody changed something
 *   GET /advertising/overview/product?id=      the money of one product
 *   GET /advertising/overview/gaps             what is not set up yet; /gaps/:id its lines
 *   GET /advertising/overview/export           the page as Excel (what=page), or one table as CSV (what=table, by=)
 */
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { ADS_OVERVIEW_COST, ADS_OVERVIEW_DAY_SORTS, ADS_OVERVIEW_GAPS, ADS_OVERVIEW_MOVERS } from '@nexus/shared/ads-overview'
import { isAdsMarketCode, parseAdsPlaceId } from '@nexus/shared/ads-places'
import { financialFilterHookWith, type MoneyKeys } from '../lib/auth/field-filter.js'
import { ManagerForbidden } from '../services/advertising/manager/query.js'
import { OVERVIEW_TABLES, overviewFile } from '../services/advertising/overview/export.js'
import { overviewFlags } from '../services/advertising/overview/flags.js'
import { overviewGapLines, overviewGaps } from '../services/advertising/overview/gaps.js'
import { overviewMovers } from '../services/advertising/overview/movers.js'
import { overviewProduct } from '../services/advertising/overview/product.js'
import { overviewDays, overviewProfit } from '../services/advertising/overview/profit.js'
import { overviewStands } from '../services/advertising/overview/stands.js'
import { overviewToday } from '../services/advertising/overview/today.js'
import { ADS_MANAGER_MONEY, answer, DAY, rightsOf } from './advertising-manager.routes.js'

export const ADS_OVERVIEW_MONEY: MoneyKeys = {
  ...ADS_MANAGER_MONEY,
  ...Object.fromEntries(['usualCents', 'usualDayCents'].map((k) => [k, FIELDS.financialsAdspendView])),
  ...Object.fromEntries(['profitCents', 'productCostCents', 'feesCents', 'earnsPct', 'earnsTax', 'nearCents'].map((k) => [k, FIELDS.financialsMarginsView])),
  // The profit out of the sales, beside the profit, says how much was sold: both rights.
  marginPct: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
}
const LIST = (ok: (x: string) => boolean, what: string) => z.string().trim().max(4000).optional().transform((s, ctx) => {
  const items = [...new Set((s ?? '').split(',').map((x) => x.trim()).filter(Boolean))]
  if (!items.length || (items.length === 1 && items[0]!.toLowerCase() === 'all')) return undefined
  if (items.length > 200) ctx.addIssue({ code: 'custom', message: 'at most 200' })
  for (const x of items) if (!ok(x)) ctx.addIssue({ code: 'custom', message: `"${x.slice(0, 40)}" is not ${what}` })
  return items
})
const ID = z.string().trim().regex(/^[\w-]{1,64}$/, 'not an id')
const CHOICE = z.object({ at: LIST((x) => parseAdsPlaceId(x) != null, 'a place like amazon-IT'), channels: LIST((x) => /^[a-z][a-z0-9]*$/i.test(x), 'a channel'), markets: LIST((x) => isAdsMarketCode(x.toUpperCase()), 'a market of two letters') })
const WINDOW = CHOICE.extend({ from: DAY.optional(), to: DAY.optional() })
const DAYS = WINDOW.extend({
  q: z.string().trim().max(200).optional(), cost: z.enum(ADS_OVERVIEW_COST).default('all'), product: LIST((x) => /^[\w-]{1,64}$/.test(x), 'an id'), sort: z.enum(ADS_OVERVIEW_DAY_SORTS).default('date'), dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(100_000).default(1), size: z.coerce.number().int().min(1).max(200).default(50),
})
const HIDDEN = 'You may not see the money of the ads.'

const advertisingOverviewRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(ADS_OVERVIEW_MONEY))
  app.get('/advertising/overview/today', (request, reply) => answer(reply, CHOICE, request.query, (q) => overviewToday(q)))
  // Their order alone would tell what a person may not see.
  app.get('/advertising/overview/movers', (request, reply) => answer(reply, CHOICE.extend({ by: z.enum(ADS_OVERVIEW_MOVERS).default('products') }), request.query, async (q) => { if (!rightsOf(request).adSpend) throw new ManagerForbidden(HIDDEN); return overviewMovers(q) }))
  app.get('/advertising/overview/profit', (request, reply) => answer(reply, WINDOW, request.query, (q) => overviewProfit(q)))
  app.get('/advertising/overview/days', (request, reply) => answer(reply, DAYS, request.query, (q) => {
    const r = rightsOf(request), may = q.sort === 'date' || q.sort === 'units' || (q.sort === 'sales' ? r.revenue : q.sort === 'ads' ? r.adSpend : q.sort === 'margin' ? r.margins && r.revenue : r.margins)
    return overviewDays(may ? q : { ...q, sort: 'date', dir: 'desc' })
  }))
  app.get('/advertising/overview/places', (request, reply) => answer(reply, WINDOW, request.query, (q) => overviewStands(q)))
  app.get('/advertising/overview/flags', (request, reply) => answer(reply, WINDOW, request.query, (q) => overviewFlags(q, !rightsOf(request).adSpend)))
  app.get('/advertising/overview/product', (request, reply) => answer(reply, WINDOW.extend({ id: ID }), request.query, async (q) => (await overviewProduct(q, rightsOf(request))) ?? reply.code(404).send({ error: 'This product is not in Nexus any more.' })))
  app.get('/advertising/overview/gaps', (request, reply) => answer(reply, CHOICE, request.query, (q) => overviewGaps(q, rightsOf(request))))
  app.get<{ Params: { id: string } }>('/advertising/overview/gaps/:id', (request, reply) => answer(reply, CHOICE.extend({ id: z.enum(ADS_OVERVIEW_GAPS) }), { ...(request.query as object), id: request.params.id }, (q) => overviewGapLines(q, rightsOf(request))))
  app.get('/advertising/overview/export', (request, reply) => answer(reply, WINDOW.extend({ what: z.enum(['page', 'table']).default('page'), by: z.enum(OVERVIEW_TABLES).default('product') }), request.query, async (q) => {
    const f = await overviewFile(q, rightsOf(request))
    return reply.header('Content-Type', f.type).header('Content-Disposition', `attachment; filename="${f.name}"`).send(f.body)
  }))
}

export default advertisingOverviewRoutes
