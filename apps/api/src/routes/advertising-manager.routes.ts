/**
 * The lists of the Ad Manager (services/advertising/manager/): products, portfolios, campaigns, ad groups, keywords, searches and
 * ads of any choice of places, in one shape. Reads only, ads.view (permissions-manifest.ts), `Cache-Control: no-store`; the
 * workspace is the request's. The answers are the types of @nexus/shared/ads-manager, where the rules are written down.
 *
 *   GET /advertising/manager/lines     one page of a level, the totals of ALL lines that fit
 *   GET /advertising/manager/compare   the same question and `keys`: the change against the days before
 *   GET /advertising/manager/tabs      how many lines each level has
 *   GET /advertising/manager/choices   names for the filters (portfolios from Nexus' own copy)
 *
 * The choice (from, to, at, channels, markets) is the one of /advertising/places. Then:
 *   level   products · portfolios · campaigns · groups · keywords · searches · ads
 *   page, size (25 · 50 · 100 · 200), sort, dir (asc · desc), q (words)
 *   sets    more columns of campaigns, comma separated: settings, delivery, auto, orders, new; keywords: orders
 *   fresh   1 = read the numbers now, not from the last five minutes
 *   filters, each a comma list: product, portfolio (`none` = in none), campaign, group, status, kind, shop, low, lock, may, rule, who,
 *           self, hide, target, match, state, job, show, goal, type, cap
 *   ranges  budget, bid, spend, sales, acos, roas, orders, clicks, cpc, ctr, cvr, views, target: `10..50`, `10..` or `..50`; money in
 *           whole euro (pounds …), percent in points
 *
 * Money a person may not see is taken out of the answer, and nothing is sorted or filtered by it: the order falls back to the
 * name (`sorted.instead` says so), a filter by it is a 403.
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { isAdsMarketCode, parseAdsPlaceId } from '@nexus/shared/ads-places'
import {
  ADS_MANAGER_KINDS, ADS_MANAGER_LEVELS, ADS_MANAGER_PAGE_SIZES, ADS_MANAGER_RANGES, ADS_MANAGER_SETS, ADS_MANAGER_SETTERS, ADS_MANAGER_SHOP_STATES, ADS_MANAGER_SORTS, ADS_MANAGER_STATUSES,
} from '@nexus/shared/ads-manager'
import { financialFilterHookWith, type MoneyKeys } from '../lib/auth/field-filter.js'
import { managerCompare } from '../services/advertising/manager/compare.js'
import { managerLines } from '../services/advertising/manager/lines.service.js'
import { ManagerForbidden, type ManagerQuery, type ManagerRights, type Range } from '../services/advertising/manager/query.js'
import { managerChoices, managerTabs } from '../services/advertising/manager/tabs.js'
import { PlacesQueryError } from '../services/advertising/places/places.service.js'
import { ADS_PLACES_MONEY } from './advertising-places.routes.js'

const money = (permission: string, keys: string[]) => Object.fromEntries(keys.map((k) => [k, permission]))
/** Money keys of these answers the shared registry does not name (it names spendCents, salesCents, acos, roas, budgetCents, bidCents, grossRevenueCents). */
export const ADS_MANAGER_MONEY: MoneyKeys = {
  ...ADS_PLACES_MONEY,
  ...money(FIELDS.financialsAdspendView, [
    'cpcCents', 'cpaCents', 'aovCents', 'aspCents', 'lowNowCents', 'floorCents', 'minBidCents', 'maxBidCents', 'minBudgetCents', 'maxBudgetCents', 'budgetsCents', 'amountCents', 'ratePct', 'usedPct', 'targetAcosPct',
    'sameProductSalesCents', 'otherSalesCents', 'bookMoneyCents', 'cost',
  ]),
  ...money(FIELDS.financialsMarginsView, ['profit']),
  // What a sale leaves for ads, beside the profit and the ads cost, says how much was sold: both rights, as in the summary of the places.
  losesOverPct: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView], losesOverTax: [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView],
}

export const DAY = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'a day written YYYY-MM-DD').refine((d) => { const at = new Date(`${d}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(d) }, 'no such day')
const words = (s: string | undefined) => [...new Set((s ?? '').split(',').map((x) => x.trim()).filter(Boolean))]
/** A comma list; an empty one is none at all, and so is `all`. */
const LIST = (ok: (x: string) => boolean, what: string, max = 200) => z.string().max(20_000).optional().transform((s, ctx) => {
  const items = words(s)
  if (!items.length || (items.length === 1 && items[0]!.toLowerCase() === 'all')) return undefined
  if (items.length > max) ctx.addIssue({ code: 'custom', message: `at most ${max}` })
  for (const x of items) if (!ok(x)) ctx.addIssue({ code: 'custom', message: `"${x.slice(0, 40)}" is not ${what}` })
  return items
})
const OF = <T extends string>(values: readonly T[]) => LIST((x) => (values as readonly string[]).includes(x), `one of ${values.join(', ')}`) as unknown as z.ZodType<T[] | undefined>
const ONE = <T extends string>(...values: [T, ...T[]]) => z.enum(values).optional()
const IDS = LIST((x) => /^[\w.:-]{1,80}$/.test(x), 'an id', 500)
const RANGE = z.string().trim().max(60).optional().transform((s, ctx): Range | undefined => {
  if (!s) return undefined
  const m = /^(-?\d+(?:\.\d+)?)?\.\.(-?\d+(?:\.\d+)?)?$/.exec(s)
  if (!m || (m[1] == null && m[2] == null)) { ctx.addIssue({ code: 'custom', message: 'a range like 10..50, 10.. or ..50' }); return undefined }
  return { min: m[1] == null ? null : Number(m[1]), max: m[2] == null ? null : Number(m[2]) }
})

const CHOICE = {
  from: DAY.optional(), to: DAY.optional(),
  at: LIST((x) => parseAdsPlaceId(x) != null, 'a place like amazon-IT'), channels: LIST((x) => /^[a-z][a-z0-9]*$/i.test(x), 'a channel'), markets: LIST((x) => isAdsMarketCode(x.toUpperCase()), 'a market of two letters'),
}
const CHOICE_QUERY = z.object(CHOICE)
const LINES = z.object({
  ...CHOICE,
  level: z.enum(ADS_MANAGER_LEVELS), page: z.coerce.number().int().min(1).max(100_000).default(1),
  size: z.coerce.number().int().refine((n) => (ADS_MANAGER_PAGE_SIZES as readonly number[]).includes(n), `one of ${ADS_MANAGER_PAGE_SIZES.join(', ')}`).default(50),
  sort: z.enum(ADS_MANAGER_SORTS).optional(), dir: ONE('asc', 'desc'), sets: OF(ADS_MANAGER_SETS), fresh: ONE('0', '1'), q: z.string().trim().max(200).optional(),
  product: IDS, portfolio: IDS, campaign: IDS, group: IDS,
  status: OF([...ADS_MANAGER_STATUSES, 'budget_used_up'] as const), kind: OF(ADS_MANAGER_KINDS), shop: OF(ADS_MANAGER_SHOP_STATES), low: ONE('yes', 'no'), lock: OF(['places', 'bids', 'budget', 'none'] as const),
  may: OF(['yes', 'only_you', 'read'] as const), rule: ONE('yes', 'no'), who: OF(ADS_MANAGER_SETTERS), self: ONE('on', 'off'), hide: OF(['gone', 'no_stock', 'budget_yesterday'] as const), target: z.string().optional(),
  match: OF(['exact', 'phrase', 'broad', 'product', 'auto', 'audience', 'other'] as const), state: OF(['new', 'keyword', 'blocked'] as const), job: ONE('sold_no_keyword', 'clicks_no_sale'),
  show: OF(['loses_money', 'low_stock', 'no_ads', 'only_in_nexus'] as const), goal: LIST((x) => /^[a-z_]+$/.test(x), 'a goal'), type: LIST((x) => x.length <= 80, 'a kind of product'), cap: OF(['has', 'none', 'over_90'] as const),
  ...Object.fromEntries(ADS_MANAGER_RANGES.filter((k) => k !== 'target').map((k) => [k, RANGE])) as Record<Exclude<(typeof ADS_MANAGER_RANGES)[number], 'target'>, typeof RANGE>,
}).transform((x, ctx): ManagerQuery & { fresh: boolean } => {
  const { from, to, at, channels, markets, level, page, size, sort, dir, sets, fresh, target, budget, bid, spend, sales, acos, roas, orders, clicks, cpc, ctr, cvr, views, ...filters } = x
  const ranges: ManagerQuery['filters']['ranges'] = Object.fromEntries(Object.entries({ budget, bid, spend, sales, acos, roas, orders, clicks, cpc, ctr, cvr, views }).filter(([, v]) => v))
  // `target` is both: has one (yes, no), or from and to.
  let has: 'yes' | 'no' | undefined
  if (target === 'yes' || target === 'no') has = target
  else if (target) {
    const r = RANGE.safeParse(target)
    if (r.success && r.data) ranges.target = r.data
    else ctx.addIssue({ code: 'custom', path: ['target'], message: 'yes, no, or a range like 10..30' })
  }
  if (level !== 'products' && (sort === 'tacos' || sort === 'profit' || sort === 'stock')) ctx.addIssue({ code: 'custom', path: ['sort'], message: `${sort} is a number of products only` })
  if (level === 'searches' && sort === 'status') ctx.addIssue({ code: 'custom', path: ['sort'], message: 'searches have no status to sort by' })
  return { from, to, at, channels, markets, level, page, size, sort, dir, sets: sets ?? [], fresh: fresh === '1', filters: { ...filters, target: has, ranges } }
})
/** The keys of the lines on the page; without them only the totals are compared. */
const KEYS = z.object({ keys: LIST((x) => /^[\w.:-]{1,120}$/.test(x), 'the key of a line', 200) })

export function rightsOf(request: FastifyRequest): ManagerRights {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return { adSpend: true, revenue: true, margins: true }
  const resolved = request.__rbacResolved
  const may = (field: string) => !!resolved && (resolved.isOwner || resolved.permissions.has(FIELDS.financialsView) || resolved.permissions.has(field))
  return { adSpend: may(FIELDS.financialsAdspendView), revenue: may(FIELDS.financialsRevenueView), margins: may(FIELDS.financialsMarginsView) }
}

export async function answer<Q, T>(reply: FastifyReply, schema: z.ZodType<Q>, query: unknown, work: (q: Q) => Promise<T>) {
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
    if (error instanceof PlacesQueryError || error instanceof ManagerForbidden) return reply.code(error.statusCode).send({ error: error.message })
    throw error
  }
}

const advertisingManagerRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(ADS_MANAGER_MONEY))

  app.get('/advertising/manager/lines', (request, reply) => answer(reply, LINES, request.query, (q) => managerLines(q, rightsOf(request))))
  app.get('/advertising/manager/compare', (request, reply) =>
    answer(reply, LINES, request.query, async (q) => {
      const keys = KEYS.safeParse(request.query)
      if (!keys.success) throw new PlacesQueryError(`keys: ${keys.error.issues[0]?.message ?? 'not a list of keys'}`)
      return managerCompare({ ...q, keys: keys.data.keys ?? [] }, rightsOf(request))
    }))
  app.get('/advertising/manager/tabs', (request, reply) => answer(reply, CHOICE_QUERY, request.query, managerTabs))
  app.get('/advertising/manager/choices', (request, reply) => answer(reply, CHOICE_QUERY, request.query, managerChoices))
}

export default advertisingManagerRoutes
