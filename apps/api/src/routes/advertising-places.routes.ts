/**
 * The places of the advertising pages (services/advertising/places/): one channel in one market, and the numbers of any
 * choice of them. Two reads, ads.view (permissions-manifest.ts), `Cache-Control: no-store`; the workspace is the
 * request's. The answers are the types of @nexus/shared/ads-places, where the sum rules are written down.
 *
 *   GET /advertising/places?from=&to=
 *         every place of the business: channel, market, currency, may Nexus write there, when it was last read, its ads
 *         cost, clicks, views and orders in the window
 *   GET /advertising/places/summary?from=&to=&at=&channels=&markets=&split=
 *         at        single places, comma separated (`amazon-IT,ebay-DE`); then channels and markets do not count
 *         channels  `amazon,ebay`; none = all
 *         markets   `IT,DE`; none = all
 *         split     none · channel · market
 *
 * from and to are days (YYYY-MM-DD), both counted; none = the last 30 finished days. Money a person may not see is taken
 * out: ads money without financials.adspend.view, shop sales without financials.revenue.view, profit without
 * financials.margins.view — and then the order does not follow the cost either.
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { ADS_PLACE_SPLITS, isAdsMarketCode, parseAdsPlaceId } from '@nexus/shared/ads-places'
import { financialFilterHookWith, type MoneyKeys } from '../lib/auth/field-filter.js'
import { adsPlaces, adsPlacesSummary, PlacesQueryError } from '../services/advertising/places/places.service.js'

/** Money keys of these answers the shared registry does not name (it names spendCents, salesCents, acos, grossRevenueCents). */
export const ADS_PLACES_MONEY: MoneyKeys = {
  previousSpendCents: FIELDS.financialsAdspendView,
  spendChangePct: FIELDS.financialsAdspendView,
  previousSalesCents: FIELDS.financialsAdspendView,
  salesChangePct: FIELDS.financialsAdspendView,
  // Ads cost out of all sales: with one of the two in hand it gives the other away, so it needs both rights.
  tacos: [FIELDS.financialsAdspendView, FIELDS.financialsRevenueView],
  previousTacos: [FIELDS.financialsAdspendView, FIELDS.financialsRevenueView],
  previousGrossRevenueCents: FIELDS.financialsRevenueView,
  revenueChangePct: FIELDS.financialsRevenueView,
  shopSalesCents: FIELDS.financialsRevenueView,
  knownSalesCents: FIELDS.financialsRevenueView,
  profitBeforeAdsCents: FIELDS.financialsMarginsView,
  profitAfterAdsCents: FIELDS.financialsMarginsView,
  // The two profits, with the tax and without it: their difference is the tax, and from that everybody counts the sales. Both rights.
  profitAfterAdsTax: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
  // What a sale leaves, beside the profit, says how much was sold; so do the costs and the tax of a market that loses money. Both rights.
  leavesPct: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
  leavesTax: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
  losing: FIELDS.financialsMarginsView,
  soldCents: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
  costsCents: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
  taxCents: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
}

const DAY = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'a day written YYYY-MM-DD').refine((d) => { const at = new Date(`${d}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(d) }, 'no such day')
/** A comma list; an empty one is none at all. `all` says the same. */
const LIST = (ok: (x: string) => boolean, what: string) => z.string().trim().max(4000).optional().transform((s, ctx) => {
  const items = [...new Set((s ?? '').split(',').map((x) => x.trim()).filter(Boolean))]
  if (!items.length || (items.length === 1 && items[0]!.toLowerCase() === 'all')) return undefined
  if (items.length > 200) ctx.addIssue({ code: 'custom', message: 'at most 200' })
  for (const x of items) if (!ok(x)) ctx.addIssue({ code: 'custom', message: `"${x.slice(0, 40)}" is not ${what}` })
  return items
})
const WINDOW = { from: DAY.optional(), to: DAY.optional() }
const PLACES_QUERY = z.object(WINDOW)
const SUMMARY_QUERY = z.object({
  ...WINDOW,
  at: LIST((x) => parseAdsPlaceId(x) != null, 'a place like amazon-IT'),
  channels: LIST((x) => /^[a-z][a-z0-9]*$/i.test(x), 'a channel'),
  markets: LIST((x) => isAdsMarketCode(x.toUpperCase()), 'a market of two letters'),
  split: z.enum(ADS_PLACE_SPLITS as [string, ...string[]]).default('none'),
})

/** May this person see what the ads cost? */
export function seesAdSpend(request: FastifyRequest): boolean {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return true
  const resolved = request.__rbacResolved
  return !!resolved && (resolved.isOwner || resolved.permissions.has(FIELDS.financialsView) || resolved.permissions.has(FIELDS.financialsAdspendView))
}

async function answer<Q, T>(reply: FastifyReply, schema: z.ZodType<Q>, query: unknown, work: (q: Q) => Promise<T>) {
  const parsed = schema.safeParse(query)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return reply.code(400).send({ error: issue ? `${issue.path.join('.') || 'query'}: ${issue.message}` : 'the query is not one this read takes' })
  }
  try {
    const body = await work(parsed.data)
    reply.header('Cache-Control', 'no-store')
    return body
  } catch (error) {
    if (error instanceof PlacesQueryError) return reply.code(error.statusCode).send({ error: error.message })
    throw error
  }
}

const advertisingPlacesRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(ADS_PLACES_MONEY))

  app.get('/advertising/places', (request, reply) =>
    answer(reply, PLACES_QUERY, request.query, (q) => adsPlaces(q, { orderByCost: seesAdSpend(request) })))

  app.get('/advertising/places/summary', (request, reply) =>
    answer(reply, SUMMARY_QUERY, request.query, (q) => adsPlacesSummary({ ...q, split: q.split as (typeof ADS_PLACE_SPLITS)[number] }, { orderByCost: seesAdSpend(request) })))
}

export default advertisingPlacesRoutes
