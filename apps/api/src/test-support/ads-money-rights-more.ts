/**
 * More of the small business of ads-money-rights.ts, for the pages that came after the lists: limits in the Ads settings, a goal, a keyword
 * that two campaigns bid on, a size without a cost, a budget plan for a day, and a rule with limits of its own. Made up; no amount of it
 * stands anywhere else.
 */
import { ago, NOW } from './ads-money-rights.js'

const day = (n: number) => new Date(`${ago(n).toISOString().slice(0, 10)}T00:00:00Z`)
export async function fillMorePages(c: any): Promise<void> {
  const { currency } = await c.marketplace.findFirstOrThrow({ where: { channel: 'AMAZON', code: 'IT' }, select: { currency: true } })
  // Ads settings: the numbers of the market and of one product, the older limit, and how much budgets may go up in a day.
  const strategy = { channel: 'AMAZON', market: 'IT', version: 1, targetKind: 'ACOS' }
  await c.adsStrategy.create({ data: { ...strategy, id: 'own-it', level: 'MARKET', scopeId: '*', label: 'IT market', goal: 'GROW', targetPct: 23, monthlySpendCapCents: 913_711, minBidCents: 1_117, maxBidCents: 8_123, maxChangePct: 31, updatedBy: 'user:u1' } })
  await c.adsStrategy.create({ data: { ...strategy, id: 'own-lamp', level: 'PRODUCT', scopeId: 'lamp', label: 'Test lamp', goal: 'LAUNCH', targetPct: 37, monthlySpendCapCents: 187_661, maxBidCents: 7_321, updatedBy: 'user:u1' } })
  await c.adBidPolicy.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', maxBidCents: 9_127, enabled: true } })
  await c.adSpendCeiling.create({ data: { grain: 'PORTFOLIO', scopeId: 'PF-1', label: 'Test portfolio', dailyCapCents: 31_019, enabled: true } })

  // What a limit stopped: the bid and the limit stand in a sentence.
  await c.adWriteRefusal.create({ data: { deniedAt: 'entity_bounds', reason: 'bid 7129¢ exceeds the 7121¢ ceiling (Campaign.maxBidCents on words)', entityType: 'AD_TARGET', entityId: 't-words', campaignId: 'words', marketplace: 'IT', payloadValueCents: 7_129, createdAt: ago(1) } })

  // A size without a cost, beside one that has it.
  await c.product.create({ data: { id: 'lamp-m', sku: 'LAMP-M', name: 'Test lamp M', parentId: 'lamp', basePrice: '513.71', status: 'ACTIVE' } })

  // The same keyword for the same product in a second campaign: the two bid against each other.
  await c.campaign.create({ data: { id: 'again', name: 'Again', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', targetingType: 'MANUAL', status: 'ENABLED', marketplace: 'IT', externalCampaignId: 'X-again', dailyBudget: '291.89', dailyBudgetCurrency: currency, startDate: day(60), deliveryStatus: 'DELIVERING', liveBidWritesEnabled: true } })
  await c.adGroup.create({ data: { id: 'g-again', campaignId: 'again', externalAdGroupId: 'X-g-again', name: 'group again', defaultBidCents: 3_371 } })
  await c.adProductAd.create({ data: { id: 'a-again', adGroupId: 'g-again', productId: 'lamp-s', asin: 'B0LAMP0001', externalAdId: 'X-a-again', status: 'ENABLED' } })
  await c.adTarget.create({ data: { id: 't-again', adGroupId: 'g-again', externalTargetId: 'X-t-again', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'warm lamp', bidCents: 2_861, status: 'ENABLED' } })
  for (const n of [2, 3, 4, 5]) for (const [entityType, id, local] of [['CAMPAIGN', 'X-again', 'again'], ['AD_TARGET', 'X-t-again', 't-again'], ['PRODUCT_AD', 'X-a-again', 'a-again']] as const) {
    await c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day(n), entityType, entityId: id, localEntityId: local, impressions: 500, clicks: 10, costMicros: BigInt(11_287) * 10_000n, currencyCode: currency, sales7dCents: 25_717, orders7d: 1, units7d: 1, reportedAt: ago(1) } })
  }

  // A keyword that a stop had put low: Amazon refused its old bid twice in the last day, and writes the bid and the budget into its reason.
  await c.adTarget.create({ data: { id: 't-refused', adGroupId: 'g-again', externalTargetId: 'X-t-refused', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'dim lamp', bidCents: 2, suppressedFromBidCents: 2_683, status: 'ENABLED' } })
  for (const hours of [2, 9]) await c.adMutation.create({ data: { entityType: 'AD_TARGET', entityId: 't-refused', field: 'bid', intendedValue: '2683', previousValue: '2', state: 'FAILED', lastError: 'amazon_rejected: [{"message":"Bid 26.83 is over the budget 291.89"}]', actor: 'automation:low-bid-finish', settledAt: new Date(NOW.getTime() - hours * 3_600_000), createdAt: new Date(NOW.getTime() - hours * 3_600_000) } })

  // A goal with its plan, its limits and the budget of its product.
  const plan = await c.autopilotPlan.create({ data: { id: 'goal-plan', name: 'Test goal of lamps', marketplace: 'IT', goal: 'BALANCED', autonomy: 'SUGGEST', campaignIds: ['words'], guardrails: { targetAcosPct: 29, maxBidCents: 5_417, bidMinCents: 1_213, bidMaxCents: 6_427, dailyBudgetCents: 23_801 } } })
  await c.adProductGoal.create({ data: { id: 'lamps', name: 'Test goal of lamps', aiTarget: 'SALES', budgetMode: 'SHARED', totalBudgetCents: 23_801, marketplace: 'IT', targetAcosPct: 29, bidMinCents: 1_213, bidMaxCents: 6_427, planId: plan.id, status: 'ACTIVE', products: [{ productId: 'lamp-s', asin: 'B0LAMP0001', sku: 'LAMP-S', name: 'Test lamp S', budgetCents: 23_801 }] } })

  // Tomorrow the budget of a campaign is set to an amount; and a rule may move so much in one change and in one day.
  await c.budgetSchedule.create({ data: { id: 'day-plan', name: 'Test day', type: 'daily', enabled: true, neverExpire: true, startDate: day(1), timezone: 'UTC', campaigns: [{ id: 'cups', name: 'Cups', dailyBudget: 427.31 }], windows: Array.from({ length: 7 }, (_, d) => ({ day: d, start: '06:00', end: '18:00', adj: 'set', value: 389.41 })) } })
  await c.automationRule.update({ where: { id: 'r-bid' }, data: { maxValueCentsEur: 1_913, maxDailyAdSpendCentsEur: 47_123 } })
}
