/**
 * What a write of the ads takes. The server drops a field that its route does not know, and answers "ok": so a page once said "saved"
 * and nothing was (the lock of a budget). Here such a field is written down, one line in the log: the route and the NAME, never the
 * value, and the same one at most once an hour. The answer and what is saved stay as they are.
 *
 * One line for each route: its names, and in brackets the names of what a list or a group holds. A name without brackets may hold
 * anything; the route itself judges it. `pressId` and `stopWindow` belong to every write (person-window.ts). A route that learns a
 * name learns it here too: a test holds each line against the code of its route, and holds that no page of ours sends a name that is
 * not in it (apps/web, `_shared/writesFit`).
 */
import type { FastifyInstance } from 'fastify'
import { logger } from '../../utils/logger.js'

const RULE = 'enabled mode name trigger action guardrails scope marketplace cooldownHours'
const SCHEDULE = 'name type campaigns windows timezone chartPrefs neverExpire excludeDates startDate endDate enabled'
const POOL = 'name description totalDailyBudgetCents strategy coolDownMinutes maxShiftPerRebalancePct'
const LEVEL = 'name placement targetISPct acosCapPct maxCpcCents biasPct floorBidCents jumpStartPct stepUpPct stepDownPct maxBiasPct keepClimbing pause allOut color sortOrder lanes bidMode bidValueCents bidDeltaPct'

export const TAKES: Readonly<Record<string, string>> = {
  // ── campaigns, their budgets and limits ──
  'PATCH /advertising/campaigns/:id': 'name portfolioId dailyBudget dailyBudgetCurrency expectedDailyBudget status biddingStrategy endDate reason applyImmediately confirmOwnLimits',
  'PATCH /advertising/campaigns/:id/pins': 'pinBids pinPlacement pinBudget pinNote',
  'PATCH /advertising/campaigns/:id/guardrails': 'maxBidChangePct maxWritesPerDay minBidCents maxBidCents minBudgetCents maxBudgetCents budgetBaselineCents',
  'PATCH /advertising/campaigns/:id/automation': 'bidAutomation targetAcos bidAlgorithm',
  'PATCH /advertising/campaigns/:id/live-writes': 'enabled',
  'POST /advertising/campaigns/live-writes/bulk': 'enabled campaignIds marketplace',
  'PATCH /advertising/campaigns/:id/cpc-ceiling': 'enabled multiple',
  'PATCH /advertising/campaigns/:id/placements': 'adjustments(placement percentage) partial biddingStrategy reason',
  'PATCH /advertising/placements/:campaignId/lane': 'lane percentage reason',
  'PUT /advertising/campaigns/:id/goal': 'targetAcos',
  'POST /advertising/budget-transfer': 'fromId toId cents fromCents toCents',
  'POST /advertising/budget-baselines/capture': 'campaignIds overwrite',
  'POST /advertising/budget-baselines/restore': 'campaignIds',
  // An older page still sends `applyImmediately` with a stop. A stop goes at once anyway.
  'POST /advertising/budget-manager/scenario/commit': 'changes(entityType entityId campaignId marketplace kind budgetCents minCents maxCents bidCents status biddingStrategy targetAcos placements) month dryRun confirmOwnLimits applyImmediately',
  'POST /advertising/budget-manager/plans': 'id marketplace tag month monthlyBudgetCents autoPacing stopOverSpend calendar(day pct) campaignLimits(campaignId minCents maxCents) createdBy switchesFromMonth',
  'POST /advertising/budget-manager/campaign-limit': 'marketplace month campaignId minCents maxCents',
  'POST /advertising/budget-pools': `${POOL} currency`,
  'PATCH /advertising/budget-pools/:id': `${POOL} enabled dryRun`,
  'POST /advertising/budget-pools/:id/allocations': 'campaignId targetSharePct minDailyBudgetCents maxDailyBudgetCents',
  'POST /advertising/budget-pools/:id/rebalance': '',
  'POST /advertising/budget-schedules': SCHEDULE,
  'PATCH /advertising/budget-schedules/:id': SCHEDULE,
  'POST /advertising/money-pages/set-budgets': 'changes(id budget saw) reason confirmOwnLimits',
  'POST /advertising/money-pages/start-values': 'values(id cents)',
  'POST /advertising/money-pages/set-places': 'changes(id top rest page) reason',
  'POST /advertising/money-pages/pay-less': 'campaigns(id best saw keep) lessPct',
  'POST /advertising/money-pages/pools': 'key name currency dayCents how mode restMinutes mostPct campaigns(id channel sharePct leastCents mostCents)',
  'POST /advertising/money-pages/pools/mode': 'key mode',
  'POST /advertising/money-pages/pools/remove': 'key',
  'PUT /advertising/spend-ceilings': 'grain scopeId label dailyCapCents enabled note',
  'PUT /advertising/today/limits': 'limits(trouble on n)',
  'POST /advertising/ads-settings/older-limit/drop': 'market understood',
  'POST /advertising/ads-settings/older-limit/back': 'market',

  // ── bids ──
  'PATCH /advertising/ad-groups/:id': 'name status defaultBidCents reason applyImmediately confirmOwnLimits',
  'PATCH /advertising/ad-targets/:id': 'bidCents status reason applyImmediately confirmOwnLimits releaseKeptPaused',
  'POST /advertising/ad-targets/bulk-bid': 'entries(adTargetId bidCents) reason applyImmediately confirmOwnLimits',
  'PATCH /advertising/product-ads/:id': 'status reason applyImmediately',
  'PUT /advertising/bid-policies': 'grain scopeId label minBidCents maxBidCents enabled note',
  'POST /advertising/bid-optimizer/apply': 'changes(targetId proposedBidCents) dryRun changeSetId',
  'POST /advertising/suggestions/enforce-max-bid': 'dryRun',
  'POST /advertising/rank-targets': `key ${LEVEL} scopeProductId scopeCampaignId`,
  'PATCH /advertising/rank-targets/:id': LEVEL,

  // ── eBay ──
  'POST /ebay-ads/automation/state': 'globalMode halted haltReason',
  'POST /ebay-ads/automation/ceilings': 'marketplace monthlyCapCents killSwitch',
  'POST /ebay-ads/automation/rules': 'name trigger action guardrails scope marketplace cooldownHours',
  'POST /ebay-ads/automation/rules/:id': RULE,
  'POST /ebay-ads/automation/rules/:id/revert': 'toVersion',
  'POST /ebay-ads/automation/evaluate': 'ruleId',
  'POST /ebay-ads/automation/proposals/decide': 'ids decision snoozeDays shown',
  'POST /ebay-ads/campaigns': 'name marketplace fundingModel targetingType channels ratePct adRateStrategy dynamicCapPct dynamicAdjustmentPct dailyBudgetCents maxCpcCents selectionRules autoSelectFutureInventory startDate',
  'POST /ebay-ads/campaigns/:id/action': 'action',
  'POST /ebay-ads/campaigns/:id/clone': 'name',
  'POST /ebay-ads/campaigns/:id/budget': 'dailyBudgetCents',
  'POST /ebay-ads/campaigns/:id/rate-strategy': 'adRateStrategy ratePct capPct adjustmentPct',
  'POST /ebay-ads/campaigns/:id/ad-rates': 'items(listingId ratePct) override(reason)',
  'POST /ebay-ads/campaigns/:id/ads/remove': 'listingIds',
  'POST /ebay-ads/campaigns/:id/ad-groups': 'name defaultBidCents',
  'POST /ebay-ads/campaigns/:id/keywords': 'adGroupId keywords(text matchType bidCents)',
  'POST /ebay-ads/campaigns/:id/keywords/update': 'updates(keywordId bidCents status)',
  'POST /ebay-ads/campaigns/:id/negatives': 'adGroupId negatives(text matchType)',
  'PATCH /ebay-ads/campaigns/:id/identification': 'name endDate',
  'PUT /ebay-ads/campaigns/:id/automation-policy': 'posture protected rateCapPct rateFloorPct bidCapCents bidFloorCents',
  'POST /ebay-ads/promote': 'productIds listingIds marketplace campaignId defaultRatePct perListing(listingId ratePct) override(reason)',
  'POST /ebay-ads/products/match': 'itemId marketplace productId',
  'POST /ebay-ads/products/cost': 'itemId marketplace costEur',
  'POST /ebay-ads/reconciliation/repair': 'campaignId kind listingId action',
  'POST /ebay-ads/import': 'csv dryRun anyway',
}
const OF_ALL: ReadonlySet<string> = new Set(['pressId', 'stopWindow'])

/** The names of one level; null: anything may stand there. */
export type Names = ReadonlyMap<string, Names | null>
export function namesOf(line: string): Names {
  const words = line.match(/[A-Za-z_]\w*|[()]/g) ?? []
  let at = 0
  const level = (): Names => {
    const out = new Map<string, Names | null>()
    while (at < words.length && words[at] !== ')') { const name = words[at++]!; if (words[at] === '(') { at++; out.set(name, level()); at++ } else out.set(name, null) }
    return out
  }
  return level()
}
/** Every name that the route does not know, each once, with its place ("changes[].budget"). Pure. */
export function unknownNames(body: unknown, names: Names, at = ''): string[] {
  if (Array.isArray(body)) return [...new Set(body.flatMap((x) => unknownNames(x, names, at)))]
  if (body === null || typeof body !== 'object') return []
  return [...new Set(Object.entries(body).flatMap(([name, value]) => {
    const inside = names.get(name), place = at ? `${at}.${name}` : name
    if (inside === undefined) return !at && OF_ALL.has(name) ? [] : [place]
    return inside ? unknownNames(value, inside, Array.isArray(value) ? `${place}[]` : place) : []
  }))]
}
const READ: ReadonlyMap<string, Names> = new Map(Object.entries(TAKES).map(([route, line]) => [route, namesOf(line)]))

const HOUR = 3_600_000, MOST = 1_000
/** The same route and name at most once an hour, for each process. `MOST`: a sender with ever new names does not fill the memory. */
export class OnceAnHour {
  private readonly at = new Map<string, number>()
  may(key: string, now = Date.now()): boolean {
    const last = this.at.get(key)
    if (last !== undefined && now - last < HOUR) return false
    if (this.at.size >= MOST) { for (const [k, t] of this.at) if (now - t >= HOUR) this.at.delete(k); if (this.at.size >= MOST) return false }
    this.at.set(key, now)
    return true
  }
}
/** A name is short and has only signs of a name. Anything else could be a value, so it is not told. */
const saidName = (field: string): string => (/^[A-Za-z_][\w.[\]-]{0,79}$/.test(field) ? field : '(not a name)')

/** Writes down a field that its route does not know. It changes no answer and stops no write, also when it fails itself. */
export function noteUnknownFields(app: FastifyInstance, once = new OnceAnHour()): void {
  app.addHook('preHandler', async (request) => {
    try {
      const route = `${request.method} ${(request.routeOptions.url ?? '').replace(/^\/api/, '')}`, names = READ.get(route)
      if (!names || !request.body) return
      for (const field of new Set(unknownNames(request.body, names).map(saidName))) if (once.may(`${route} ${field}`)) logger.warn('[ads-unknown-field] a write holds a field that its route does not know; it is dropped', { route, field })
    } catch { /* a note never stops a write */ }
  })
}
