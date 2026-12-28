/**
 * The older reads of the ads, and the money in them. They were written before a right to see money existed, so whoever may open the ads
 * read all of it: what the ads cost and sold, bids, budgets and their limits, what a product costs and what a sale leaves.
 *
 *   OLDER_CLOSED  no page asks them any more, or they are money from top to bottom: without ALL the rights named there is no answer (403)
 *   OLDER_HIDDEN  a page still asks them: the answer goes out without the names that these rights open. `words`: the amounts in its
 *                 sentences go too
 *
 * A key that means money everywhere stands in lib/auth/financial-fields.ts, and is no work for this list. Each address has its line in
 * routes/ads-money-rights-older.vitest.test.ts, where a new read of the ads fails until it has one.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { financialPayloadCopy, type MoneyKeys } from '../../lib/auth/field-filter.js'
import { seesRight } from '../../lib/auth/sees-money.js'
import { wordsWithoutAmounts } from './one/history.js'

const SPEND = FIELDS.financialsAdspendView, SALES = FIELDS.financialsRevenueView, LEFT = FIELDS.financialsMarginsView
/** The orders of the shop, its fees and what the goods cost, in one row. */
const ALL = [FIELDS.financialsView] as const
type Rights = readonly [string, ...string[]]
const each = <T>(value: T, routes: readonly string[]): Record<string, T> => Object.fromEntries(routes.map((r) => [`/advertising/${r}`, value]))

export const OLDER_CLOSED: Readonly<Record<string, Rights>> = {
  ...each<Rights>(ALL, ['economics', 'profit/daily']),
  // What a sale leaves, and the ads cost of all sales: with the cost beside it the sales can be counted.
  ...each<Rights>([SPEND, SALES, LEFT], ['summary', 'trends', 'target-acos', 'target-acos/fleet']),
  ...each<Rights>([SPEND], [
    'campaigns/:id', 'budget-manager/enforcement', 'budget-binding', 'budget-grid', 'bid-grid', 'placements', 'placements/preview', 'profit/by-campaign', 'insights', 'reconcile', 'incrementality',
    'product-ads', 'reports/search-terms', 'reports/negative-keyword-candidates', 'coverage/scoreboard', 'coverage/contests', 'share-of-voice', 'keyword-tracker/term', 'apply-rules/cursor', 'suggestions/pricing', 'events', 'alerts', 'drift', 'schedules',
    'autopilot-plans', 'autopilot-plans/:id', 'autopilot-plans/:id/decisions', 'autopilot-plans/:id/backtest', 'keyword-actions/proposals', 'keyword-actions/ceilings',
    // Finished text: nothing can be taken out of the letter of the week, nor out of a stream.
    'digest/weekly/preview', 'autopilot-plans/:id/decisions/stream',
    // The raw reports of Amazon, for whoever looks for a fault.
    'debug/advertised-product-report', 'debug/product-ad-reconcile', 'debug/report-download/:jobId', 'debug/report-status/:jobId', 'debug/export-status', 'debug/target-breakdown', 'marketing-stream/debug-sample', 'brand-metrics/debug',
  ]),
}

const names = (right: MoneyKeys[string], keys: readonly string[]): MoneyKeys => Object.fromEntries(keys.map((k) => [k, right]))
export const OLDER_HIDDEN: Readonly<Record<string, { names: MoneyKeys; words?: true }>> = {
  // `asp`: with the pieces beside it the sales can be counted.
  '/advertising/campaigns': {
    names: names(SPEND, ['spend', 'sales', 'sameSkuSales', 'otherSales', 'asp', 'ntbSales', 'kindleRoyalties', 'curBudgetUtilBudget', 'targetAcos', 'minBidCents', 'maxBidCents', 'minBudgetCents', 'maxBudgetCents', 'budgetBaselineCents']),
  },
  '/advertising/campaigns/:id/settings': { names: names(SPEND, ['targetAcos']) },
  // Bids that an old hourly plan left low: what they are, and what they go back to.
  '/advertising/rank-release/enabled-orphans': { names: names(SPEND, ['currentCents', 'backCents', 'floorCents']) },
  // The budgets it has set so far, before and after.
  '/advertising/budget-schedules/:id': { names: names(SPEND, ['lastApplied']) },
  '/advertising/budget-manager': { names: names(SPEND, ['daily', 'forecastSpendCents']) },
  '/advertising/budget-manager/campaigns': { names: names(SPEND, ['dailyBudgetCents', 'minCents', 'maxCents']) },
  '/advertising/digest/weekly': { names: names(SPEND, ['maxHourlySpendCents', 'peakHourSpendCents', 'spendNote', 'budgetDeltaCents', 'spendAtStakeCents', 'recoverableCents']), words: true },
  '/advertising/spend-ceilings': { names: names(SPEND, ['dailyCapCents']) },
  '/advertising/bid-policies': { names: names(SPEND, ['minBidCents', 'maxBidCents']) },
  '/advertising/write-refusals': { names: names(SPEND, ['payloadValueCents']) }, // its sentences: in the route
  '/advertising/share-of-voice-page': { names: names(SPEND, ['cpcCents']) },
  '/advertising/keyword-actions/preview': {
    names: names(SPEND, ['requestedBidCents', 'floorCents', 'highestUniformAllowedCents', 'commitmentCents', 'capCents', 'remainingCents', 'committedCents', 'committedBeforeReversalsCents', 'pendingCents', 'amazonSpendCents', 'bidCents', 'minBidCents', 'maxBidCents', 'dailyCapCents', 'requestedCents', 'fromCents', 'toCents', 'message', 'confirmationText']),
  },
  // "Lamp (9.5% vs BE 7.29%)": the rate of an ad, and what the sale leaves for it.
  '/ebay-ads/dashboard': { names: names([SPEND, LEFT], ['samples']) },
}

const routeOf = (request: FastifyRequest) => (request.routeOptions.url ?? '').replace(/^\/api/, '')
const filtering = () => process.env.NEXUS_RBAC_MODE === 'enforce' || process.env.NEXUS_WORKSPACES_ENABLED === '1'
const own = <T>(list: Readonly<Record<string, T>>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(list, key) ? list[key] : undefined)
export const NEEDS_MONEY = 'You need the permission to see the money of the ads for this.'

/** Both lists for the routes of one file. Only a read is closed: a save has its own right. The names go out of the answer to a save, too. */
export function olderMoney(app: FastifyInstance): void {
  app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    const rights = request.method === 'GET' || request.method === 'HEAD' ? own(OLDER_CLOSED, routeOf(request)) : undefined
    if (rights && !rights.every(seesRight(request))) return reply.code(403).send({ error: NEEDS_MONEY, code: 'forbidden' })
  })
  app.addHook('preSerialization', async (request: FastifyRequest, _reply: FastifyReply, payload: unknown) => {
    const hidden = own(OLDER_HIDDEN, routeOf(request))
    if (!hidden || !filtering()) return payload
    const out = financialPayloadCopy(payload, request.__rbacResolved ?? { isOwner: false, permissions: new Set<string>() }, hidden.names)
    return hidden.words && !seesRight(request)(SPEND) ? wordsWithoutAmounts(out) : out
  })
}
