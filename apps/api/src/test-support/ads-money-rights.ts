/**
 * One small business whose amounts nothing else in it has, and the look at an answer for a person who may not see money. For the tests of
 * the ads routes (routes/ads-money-rights*.vitest.test.ts); every name and number is made up.
 *
 *   keys      no key that ends in Cents or Micros, and none that names money, has a value
 *   amounts   no amount the owner's answer has stands anywhere in it, under whatever name, nor in a sentence or in a file
 *   people    NOBODY sees no money; SPEND sees what the ads cost and sold, and nothing of what a sale leaves; MARGINS the other way round
 */
import type { FastifyInstance } from 'fastify'
import { expect } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { RESTRICTED_FIELDS } from '../lib/auth/financial-fields.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { createOutboundRow } from '../services/outbound-rows.js'

const may = (...fields: string[]): ResolvedPermissions => ({ isOwner: false, permissions: new Set<string>([FEATURES.adsView, FEATURES.adsExport, FEATURES.adsCampaignsManage, ...fields]) })
export const OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }, NOBODY = may(), SPEND = may(FIELDS.financialsAdspendView), MARGINS = may(FIELDS.financialsMarginsView)
/** What the two test markets pay in: it stands in their rows, and everything else reads it there. */
const PAYS = 'EUR'
/** A Friday, half past two in Rome. */
export const NOW = new Date('2026-03-20T13:30:00Z')
const day = (d: string) => new Date(`${d}T00:00:00Z`), dayAgo = (n: number) => day(ago(n).toISOString().slice(0, 10))
export const ago = (n: number) => new Date(NOW.getTime() - n * 86_400_000)

export async function fillMoneyWorld(c: any): Promise<void> {
  let currency = ''
  for (const channel of ['AMAZON', 'EBAY']) currency = (await c.marketplace.create({ data: { channel, code: 'IT', name: `${channel} IT`, region: 'EU', currency: PAYS, language: 'en', vatRate: 22, taxInclusive: true } })).currency
  await c.amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', isActive: true, mode: 'production', writesEnabledAt: day('2026-01-01') } })
  await c.userProfile.create({ data: { id: 'u1', displayName: 'Test person', email: 'u1@example.test' } })
  const product = (id: string, name: string, data = {}) => c.product.create({ data: { id, sku: id.toUpperCase(), name, basePrice: '513.71', status: 'ACTIVE', ...data } })
  await product('lamp', 'Test lamp', { isParent: true }); await product('lamp-s', 'Test lamp S', { parentId: 'lamp', costPrice: '203.17', amazonAsin: 'B0LAMP0001' }); await product('cup', 'Test cup', { costPrice: '57.13' }); await product('mat', 'Test mat')

  await c.amazonAdsPortfolio.create({ data: { id: 'pf', profileId: 'P-IT', externalPortfolioId: 'PF-1', name: 'Test portfolio' } })
  const campaign = (id: string, name: string, budget: string, data = {}) => c.campaign.create({ data: { id, name, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', targetingType: 'MANUAL', marketplace: 'IT', externalCampaignId: `X-${id}`, dailyBudget: budget, dailyBudgetCurrency: currency, startDate: day('2026-01-01'), deliveryStatus: 'DELIVERING', liveBidWritesEnabled: true, ...data } })
  await campaign('words', 'Words', '713.17', { portfolioId: 'PF-1', minBudgetCents: 31_337, maxBudgetCents: 91_373 }); await campaign('cups', 'Cups', '427.31')
  for (const [g, p] of [['words', 'lamp-s'], ['cups', 'cup']] as const) { await c.adGroup.create({ data: { id: `g-${g}`, campaignId: g, externalAdGroupId: `X-g-${g}`, name: `group ${g}`, defaultBidCents: 3_371 } }); await c.adProductAd.create({ data: { id: `a-${g}`, adGroupId: `g-${g}`, productId: p, asin: g === 'words' ? 'B0LAMP0001' : 'B0CUP00001', sku: p.toUpperCase(), externalAdId: `X-a-${g}` } }) }
  const target = (id: string, group: string, words: string, data = {}) => c.adTarget.create({ data: { id, adGroupId: group, externalTargetId: `X-${id}`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: words, bidCents: 3_719, ...data } })
  await target('t-words', 'g-words', 'warm lamp'); await target('t-cups', 'g-cups', 'tea cup', { bidCents: 4_127 }); await target('t-off', 'g-words', 'old lamp', { status: 'PAUSED' })

  // "Words" costs a lot and sells nothing, "Cups" sells and costs more than it earns.
  const row = (entityType: string, id: string, local: string, date: Date, spend: number, sales: number) => c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date, entityType, entityId: id, localEntityId: local, impressions: 900, clicks: 30, costMicros: BigInt(spend) * 10_000n, currencyCode: currency, orders7d: sales ? 1 : 0, sales7dCents: sales, units7d: sales ? 1 : 0, reportedAt: ago(1) } })
  for (let n = 1; n <= 40; n++) {
    await row('CAMPAIGN', 'X-words', 'words', dayAgo(n), 21_347, 0); await row('CAMPAIGN', 'X-cups', 'cups', dayAgo(n), 17_939, 25_717)
    if (n <= 20) { await row('AD_TARGET', 'X-t-words', 't-words', dayAgo(n), 21_347, 0); await row('AD_TARGET', 'X-t-cups', 't-cups', dayAgo(n), 17_939, 25_717); await row('PRODUCT_AD', 'X-a-words', 'a-words', dayAgo(n), 21_347, 0); await row('PRODUCT_AD', 'X-a-cups', 'a-cups', dayAgo(n), 17_939, 25_717) }
  }
  for (const n of [8, 9, 10]) await row('AD_TARGET', 'X-t-off', 't-off', dayAgo(n), 16_661, 0)
  const search = (query: string, words: string, n: number, clicks: number, cents: number, orders = 0) => c.amazonAdsSearchTerm.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: dayAgo(n), campaignId: `X-${words}`, adGroupId: `X-g-${words}`, matchedKeywordId: `X-t-${words}`, matchType: 'EXACT', query, impressions: clicks * 20, clicks, costMicros: BigInt(cents) * 10_000n, currencyCode: currency, orders7d: orders, sales7dCents: orders * 25_717 } })
  for (const n of [8, 14, 22, 30]) { await search('cold lamp', 'words', n, 400, 13_931); await search('cold lamp red', 'words', n, 390, 13_627); await search('warm lamp', 'words', n, 50, 11_813); await search('tea cup blue', 'cups', n, 300, 15_991, 25) }
  for (const [placement, spend, sales] of [['Top of Search on-Amazon', 14_243, 25_717], ['Detail Page on-Amazon', 7_103, 0]] as const) for (const n of [2, 3, 4]) await c.amazonAdsPlacementReport.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: dayAgo(n), campaignId: 'X-words', placement, impressions: 500, clicks: 40, costMicros: BigInt(spend) * 10_000n, currencyCode: currency, orders7d: sales ? 1 : 0, sales7dCents: sales } })
  for (const [date, h] of [['2026-03-20', 8], ['2026-03-20', 11], ['2026-03-13', 11]] as const) await c.amazonAdsHourlyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day(date), hour: h, entityType: 'CAMPAIGN', entityId: 'X-words', impressions: 100, clicks: 5, costMicros: 137_110_000n, currencyCode: currency, orders7d: 1, sales7dCents: 29_327, reportedAt: ago(1) } })
  for (const n of [2, 3, 4]) for (const [id, gross, cost] of [['lamp-s', 101_917, 40_627], ['mat', 33_527, null]] as const) {
    await c.dailySalesAggregate.create({ data: { sku: id.toUpperCase(), channel: 'AMAZON', marketplace: 'IT', day: dayAgo(n), unitsSold: 2, grossRevenue: String(gross / 100), ordersCount: 2 } })
    await c.productProfitDaily.create({ data: { productId: id, marketplace: 'IT', date: dayAgo(n), unitsSold: 2, grossRevenueCents: gross, cogsCents: cost ?? 0, referralFeesCents: 15_289, advertisingSpendCents: 21_347, trueProfitCents: cost == null ? null : 24_654, coverage: cost == null ? {} : { hasCostPrice: true, hasReferralFee: true, hasFbaFee: true, hasAdSpend: true } } })
  }

  // Budgets, plans, shared money and the rules about them.
  const plan = (month: string, cents: number) => c.adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: cents, autoPacing: true, stopOverSpend: true } })
  await plan('2026-03', 611_953); await plan('2026-02', 523_987)
  await c.budgetPool.create({ data: { id: 'pool', name: 'Test pool', totalDailyBudgetCents: 114_047, enabled: true, dryRun: true, allocations: { create: [{ marketplace: 'IT', campaignId: 'words', targetSharePct: '50', minDailyBudgetCents: 12_211 }, { marketplace: 'IT', campaignId: 'cups', targetSharePct: '50', minDailyBudgetCents: 12_211, maxDailyBudgetCents: 81_799 }] } } })
  await c.budgetSchedule.create({ data: { id: 'plan', name: 'Test plan', campaigns: [{ id: 'words', dailyBudget: 713.17 }], windows: [], enabled: true } })
  const rule = (id: string, name: string, trigger: string, actions: unknown[], conditions: unknown[] = []) => c.automationRule.create({ data: { id, name, domain: 'advertising', trigger, enabled: true, autonomyLevel: 'PROPOSE', scopeMarketplace: 'IT', actions, conditions } })
  await rule('r-bid', 'Test bids', 'TARGET_PERFORMANCE', [{ type: 'bid', windowDays: 30, bidFloor: '14.09', bidCeiling: '61.13', campaigns: [{ id: 'words' }] }], [{ conditions: [{ metric: 'Spend', op: 'gte', value: '163.63' }], action: { op: 'decPct', value: '20' } }])
  await rule('r-budget', 'Test budgets', 'BUDGET', [{ type: 'budget', campaigns: [{ id: 'words' }], budgetFloor: '163.63', budgetCeiling: '873.83' }]); await rule('r-place', 'Test places', 'PLACEMENT', [{ type: 'placement', campaigns: [{ id: 'words' }] }]); await rule('r-waste', 'Test waste', 'SEARCH_TERM_WASTING', [{ type: 'add_negative_exact' }]); await rule('r-harvest', 'Test harvest', 'SEARCH_TERM_CONVERTING', [{ type: 'promote_to_exact', bidEur: '29.03' }])

  // What Nexus asks: a rule, a goal, eBay, Claude. And what was said yes to.
  const said = (id: string, data = {}) => c.adsRuleSuggestion.create({ data: { id, ruleId: 'r-bid', ruleName: 'Test bids', trigger: 'TARGET_PERFORMANCE', marketplace: 'IT', entityType: 'AD_TARGET', entityId: 't-words', entityName: 'warm lamp', proposedAction: { type: 'bid_apply', op: 'decPct', value: 20, campaignId: 'words', windowDays: 30, currentBidCents: 3_719, newBidCents: 2_903, metrics: { impressions: 900, clicks: 60, orders: 0, spendCents: 42_694, salesCents: 0 } }, proposedKey: `bid_apply:set:${id}`, ...data } })
  await said('s3', { entityType: 'CAMPAIGN', entityId: 'words', entityName: 'Words', proposedAction: { type: 'budget_apply', op: 'decPct', value: 20, campaignId: 'words', windowDays: 30, currentBudgetCents: 71_317, newBudgetCents: 57_054, metrics: { clicks: 60, orders: 0, spendCents: 42_694, salesCents: 0 } } })
  await said('s1'); await said('s2', { status: 'applied', decidedAt: ago(1), decidedBy: 'user:u1', entityId: 't-cups', entityName: 'tea cup', appliedResult: { output: { bidCents: 2_903, previousBidCents: 4_127 } } })
  await c.autopilotPlan.create({ data: { id: 'goal', name: 'Test goal', marketplace: 'IT', campaignIds: ['words'], decisions: { create: [{ cycle: 'slow', module: 'budget', campaignId: 'words', action: 'BUDGET_DOWN', before: { cents: 71_317 }, after: { cents: 55_213 }, reason: 'It cost €213.47 a day' }] } } })
  await c.ebayAdsProposal.create({ data: { kind: 'adjust_bid', entityRef: { campaignId: 'keys', campaignName: 'eBay keywords', keywordId: 'k1', marketplace: 'EBAY_IT' }, proposedAction: { field: 'bid', from: 50.09, to: 40.01 }, reasoning: { rule: 'Clicks and no sale: lower the bid', inputs: { adFeesCents: 10_471 } }, estimatedImpact: { monthlyCents: 18_427 }, proposedKey: 'adjust_bid:k1' } })
  const run = await c.agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'awaiting_approval', via: 'claude' } })
  await c.agentApproval.create({ data: { id: 'ask-pause', agentRunId: run.id, toolName: 'pause-ads', riskTier: 'medium', args: { targetIds: ['t-words'], why: 'It cost €213.47 a day' }, status: 'pending', requestedAt: ago(1), expiresAt: new Date(NOW.getTime() + 86_400_000) } })

  // What was changed, in both shops, with the reason of each.
  const change = (entityType: string, entityId: string, field: string, before: string, after: string, data = {}) => c.campaignBidHistory.create({ data: { entityType, entityId, campaignId: 'words', field, oldValue: before, newValue: after, changedBy: 'user:u1', changedAt: ago(1), reason: 'It cost €213.47 a day and sold nothing', ...data } })
  await change('CAMPAIGN', 'words', 'dailyBudget', '713.17', '552.13'); await change('AD_TARGET', 't-words', 'bid', '3719', '2903'); await change('CAMPAIGN', 'words', 'dailyBudget', '552.13', '713.17', { changedBy: 'automation:budget-schedule-plan' })
  await c.advertisingActionLog.create({ data: { id: 'log-bid', userId: 'automation:r-bid', actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: 't-cups', payloadBefore: { bidCents: 4_127 }, payloadAfter: { bidCents: 2_903, reason: 'It cost €213.47 a day' }, evidence: { spendCents: 21_347, clicks: 30 }, amazonResponseStatus: 'SUCCESS', createdAt: ago(1) } })
  await change('AD_TARGET', 't-cups', 'bid', '4127', '2903', { campaignId: 'cups', changedBy: 'automation:r-bid' })
  await c.adMutation.create({ data: { entityType: 'AD_TARGET', entityId: 't-words', field: 'bid', intendedValue: '2903', previousValue: '3719', state: 'FAILED', lastError: 'bid €41.27 exceeds the 4001¢ ceiling', actor: 'user:u1', settledAt: ago(1), createdAt: ago(1) } })
  await c.advertisingActionLog.create({ data: { userId: 'user:u1', actionType: 'AD_ENTITY_STATE_UPDATE', entityType: 'AD_TARGET', entityId: 't-off', payloadBefore: { status: 'ENABLED' }, payloadAfter: { status: 'PAUSED' }, amazonResponseStatus: 'SUCCESS', createdAt: ago(5) } })
  for (const [by, actionType, before, after] of [['r-budget', 'AD_BUDGET_UPDATE', { dailyBudget: '713.17' }, { dailyBudget: '661.19' }], ['r-place', 'update_placement_bidding', { top: 0 }, { top: 20 }]] as const) await c.advertisingActionLog.create({ data: { userId: `automation:${by}`, actionType, entityType: 'CAMPAIGN', entityId: 'words', payloadBefore: before, payloadAfter: after, amazonResponseStatus: 'SUCCESS', createdAt: ago(17) } })
  // One bid that waits, one that Amazon refused, and an hourly plan that keeps the bids from before it.
  const line = (syncStatus: 'PENDING' | 'FAILED', more = {}) => createOutboundRow(c, { data: { targetChannel: 'AMAZON', syncType: 'AD_BID_UPDATE', syncStatus, payload: { entityType: 'AD_TARGET', entityId: 't-words', fieldChanges: [{ field: 'bid', oldValue: '3719', newValue: '2903' }] }, ...more } })
  await line('PENDING', { holdUntil: ago(-1) }); await line('FAILED', { errorMessage: 'bid €41.27 exceeds the 4001¢ ceiling', syncedAt: ago(1) })
  await c.rankScheduleGroup.create({ data: { id: 'hours', name: 'Test hours', windows: [{ days: [1, 2, 3, 4, 5], startHour: 8, endHour: 20, targetKey: 'own' }], targetOverrides: { own: { maxCpcCents: 5_009, bidCents: 4_001 } }, enabled: true } })
  await c.adSchedule.create({ data: { id: 'hours-words', groupId: 'hours', campaignId: 'words', name: 'Test hours', windows: [], originalBids: { 't-words': 3_719 }, targetOverrides: { own: { maxCpcCents: 5_009 } }, enabled: true } })
  await c.campaignAction.create({ data: { channel: 'EBAY', actionType: 'set_campaign_budget', entityType: 'CAMPAIGN', entityId: 'E-2', userId: 'user:u1', payloadBefore: { dailyBudgetCents: 34_019 }, payloadAfter: { dailyBudgetCents: 45_007 }, channelResponseStatus: 'SUCCESS', createdAt: ago(1) } })

  // eBay: one campaign by the sale, one by the click with a budget and a limit of the month.
  const seller = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } })).id, ebay = { channelConnectionId: seller, marketplace: 'EBAY_IT', status: 'RUNNING', startDate: day('2026-01-01') }
  await c.ebayCampaign.create({ data: { ...ebay, id: 'rates', externalCampaignId: 'E-1', name: 'Rates', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', bidPercentage: '12.70' } }); await c.ebayCampaign.create({ data: { ...ebay, id: 'keys', externalCampaignId: 'E-2', name: 'eBay keywords', fundingStrategy: 'ADVANCED', fundingModel: 'COST_PER_CLICK', dailyBudget: '450.07' } })
  for (const n of [2, 3, 4]) await c.ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_CLICK', entityType: 'CAMPAIGN', entityId: 'E-2', date: dayAgo(n), impressions: 100, clicks: 20, adFeesCents: 10_471, salesCents: 38_197, soldQty: 1, currency, reportedAt: ago(1) } })
  await c.marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_IT', monthlyCapCents: 60_037 } })
  for (const [itemId, earns] of [['1001', '8.10'], ['1002', '8.10']] as const) { await c.ebayListingIndex.create({ data: { marketplace: 'IT', itemId, title: `Lamp ${itemId}`, price: '427.93', currency, productIds: ['lamp-s'] } }); await c.ebayListingEconomics.create({ data: { marketplace: 'IT', itemId, dataStatus: 'COMPLETE', breakEvenAdRatePct: earns } }) }
  await c.ebayAd.create({ data: { campaignId: 'rates', marketplace: 'EBAY_IT', listingId: '1001', status: 'ACTIVE' } })

  // Rank & share, and the start of a maker.
  for (const n of [12, 19]) await c.searchQueryPerformance.create({ data: { marketplace: 'IT', reportPeriod: 'WEEK', startDate: dayAgo(n), searchQuery: 'warm lamp', asin: 'B0LAMP0001', searchQueryVolume: 1_200, searchQueryRank: 3, impressionsTotal: 20_000, impressionsBrand: 600, clicksTotal: 400, clicksBrand: 12, cartAddsTotal: 50, cartAddsBrand: 1, purchasesTotal: 10, purchasesBrand: 1 } })
  // Page one of the portfolio: the searches a person named, with their limits.
  await c.keywordCoverageSet.create({ data: { id: 'page-one', portfolioId: 'PF-1', marketplace: 'IT', name: 'Test portfolio', enabled: true, dailySpendCapCents: 28_019, acosCapPct: '31.70', terms: { create: [{ id: 'term-1', term: 'warm lamp', leadAsin: 'B0LAMP0001', maxCpcCents: 4_703, targetSharePct: '35' }] } } })
  await c.adBlueprintApplication.create({ data: { id: 'start', productToken: 'Test start', marketplace: 'IT', status: 'APPLIED', startedAt: ago(2), appliedAt: ago(2), plan: {}, launchMode: 'floor', actor: 'user:u1', options: { source: 'maker', maker: 'single', channel: 'amazon', startAt: 'low' }, progress: { done: 1, total: 1, campaign: null }, createdCampaignIds: ['words'] } })
}

// ── asking, and looking at the answer ───────────────────────────────────────────────────────────

/** `money`: the owner's answer has amounts here, so the comparison proves something. `none`: it has none to hide, in this business. `closed`: without the right there is no answer. */
export type Says = 'money' | 'none' | 'closed'
/** A route, what to ask it (a query, or the parts of its address), and a body when it takes one. */
export interface Asked { says: Says; url: string; route: string; body?: object }
/** What may stand there although its name says money, with why: the route (empty: everywhere), the end of the way to it. */
export type Allowed = ReadonlyArray<[route: string, path: string, why: string]>
export const PRICE: Allowed = [['', 'priceCents', 'the price in the shop: every buyer sees it']]

/** A key that names money, or something that gives money away. */
const NAMES_MONEY = /(Cents|Micros|Eur|DailyBudget)$|^(acos|roas|tacos|acosPct|roasPct|marginPct|earns|earnsPct|losesOver|losesOverPct|cost|costs|spend|profit|revenue|budget|bid|cpc|cpa|money|dailyBudget|xCpa|bidPercentage|ratePct)$/
/** The amounts of the business above, in cents: whatever an answer calls them. The price in the shop is not one of them. */
export const SPENT = [/* a day of all campaigns, with and without "Again" */ 39_286, 50_573, 71_317, 42_731, 31_337, 91_373, 3_371, 3_719, 4_127, 21_347, 17_939, 25_717, 13_931, 13_627, 11_813, 15_991, 14_243, 7_103, 13_711, 29_327, 611_953, 523_987, 114_047, 12_211, 81_799, 2_903, 42_694, 55_213, 5_009, 4_001, 10_471, 18_427, 66_119, 34_019, 45_007, 38_197, 60_037, 16_661]
export const LEFT = [20_317, 5_713, 101_917, 40_627, 33_527, 15_289, 24_654]
/** What a sale leaves: the right to see ad spend does not open it. ("targetAcos" has "tAcos" in it, and is a goal of the ads.) */
const NAMES_MARGIN = /profit|margin|earns|losesOver|break_?even|limitAcos|cogs|productCost|grossRevenue|soldCents|^feesCents$|(?<!targe)tacos|costPrice/i
const own = (x: object, k: string) => Object.prototype.hasOwnProperty.call(x, k)
/** "losesOver.min": the name stands one step higher. */
export const ofMargin = (k: string, path: string) => NAMES_MARGIN.test(k) || /losesOver/.test(path)
export const isMoney = (k: string) => NAMES_MONEY.test(k) || own(RESTRICTED_FIELDS, k)
type See = (key: string, value: unknown, path: string, byUnit: boolean) => void
/** Every value of an answer with the way to it ("alerts[].moneyCents"), and whether it is money by the unit beside it: { unit: 'money', v }. */
export function walk(v: unknown, see: See, path = '', key = '', byUnit = false): void {
  if (Array.isArray(v)) { for (const x of v) walk(x, see, `${path}[]`, key); return }
  if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) walk(x, see, path ? `${path}.${k}` : k, k, (v as { unit?: unknown }).unit === 'money' && ['v', 'value', 'to', 'before', 'after'].includes(k)); return }
  see(key, v, path, byUnit)
}


/** A file as lines of text: an amount is a number with two decimals in both kinds. */
async function fileText(type: string, raw: Buffer): Promise<string> {
  if (!type.includes('spreadsheetml')) return raw.toString('utf8')
  const book = new (await import('exceljs')).default.Workbook(), lines: string[] = []
  await book.xlsx.load(raw as never)
  book.eachSheet((sheet) => sheet.eachRow((row) => { lines.push((row.values as unknown[]).slice(1).map((v) => (typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(2) : String(v ?? ''))).join(',')) }))
  return lines.join('\n')
}

export interface Answer { status: number; body: string; json: unknown }
export type Ask = (url: string, as: ResolvedPermissions, body?: object) => Promise<Answer>
export const asker = (app: () => FastifyInstance, as: (p: ResolvedPermissions) => void): Ask => async (url, person, body) => {
  as(person)
  const r = await app().inject({ method: body ? 'POST' : 'GET', url: `/api${url}`, ...(body ? { payload: body } : {}) }), type = String(r.headers['content-type']), json = type.includes('json')
  return { status: r.statusCode, body: json ? r.body : await fileText(type, r.rawPayload), json: json ? r.json() as unknown : null }
}
/** "/a/:id/b" and "x" → "/a/x/b"; what begins with "?" is the query. A `~` stands between two parts of an address. */
export function reads(table: Readonly<Record<string, ReadonlyArray<[Says, string]>>>): Asked[] {
  return Object.entries(table).flatMap(([route, asked]) => asked.map(([says, q]) => {
    const [parts, query = ''] = q.split('?'), ids = parts ? parts.split('~') : []
    return { says, route, url: route.replace(/:\w+/g, () => ids.shift() ?? 'nothing') + (query ? `?${query}` : '') }
  }))
}

const amountWords = (x: number) => [(x / 100).toFixed(2), (x / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })]
/** A number with decimals is money, in a file as well: "6404.1" too. */
const DECIMALS = /(?<![\d.])\d+\.\d{1,2}(?![\d.])/, LEFT_NAMES = /profit|product cost|fees|all shop sales|out of all sales/i
/** What a file says of the money that a sale leaves: under a head of that name, or in a line of that name. "Sales" beside "Product cost" are those of the shop. */
export function leftInFile(text: string): string[] {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.split(',')), head = rows[0] ?? [], shop = head.some((h) => /product cost/i.test(h))
  const under = head.flatMap((h, i) => (LEFT_NAMES.test(h) || (shop && h === 'Sales') ? [i] : []))
  return rows.slice(1).flatMap((cells) => [...under.filter((i) => cells[i]?.trim()).map((i) => `${head[i]} = ${cells[i]}`), ...(LEFT_NAMES.test(cells[0] ?? '') && cells.slice(1).some((c) => /\d/.test(c)) ? [cells.join(',').slice(0, 100)] : [])])
}
/** What a person without a right to money finds in the answer to the same question, and must not. Empty: clean. */
export async function moneySeen(ask: Ask, a: Asked, allow: Allowed): Promise<string[]> {
  const allowed = (path: string) => allow.some(([r, p]) => (!r || r === a.route) && (path === p || path.endsWith(`.${p}`)))
  const o = await ask(a.url, OWNER, a.body), n = await ask(a.url, NOBODY, a.body), s = await ask(a.url, SPEND, a.body)
  if (a.says === 'closed') { expect(o.status, o.body.slice(0, 300)).toBe(200); expect(n.status).toBe(403); expect(n.body).not.toMatch(/\d{4}/) }
  else { expect([200, 404], o.body.slice(0, 300)).toContain(o.status); expect(n.status).toBe(o.status) }

  const amounts = new Set<number>(), left = new Set<number>(), other = new Set<number>(), seen = new Set<string>()
  if (o.json) walk(o.json, (k, v, path, byUnit) => {
    if (byUnit && v != null) amounts.add(Math.abs(Math.round(Number(v))))
    else if (typeof v === 'number') (isMoney(k) && !allowed(path) ? (ofMargin(k, path) ? left : amounts) : other).add(Math.abs(Math.round(v)))
  })
  const big = (xs: Set<number>, not: Set<number>) => [...xs].filter((x) => x >= 1000 && !not.has(x)), secret = [...big(new Set([...amounts, ...left]), other), ...SPENT, ...LEFT], margin = [...big(left, new Set([...other, ...amounts])), ...LEFT]
  if (a.says === 'money') expect(o.json ? secret.some((x) => new RegExp(`(?<!\\d)(${x}|${amountWords(x)[0]!.replace('.', '\\.')})(?!\\d)`).test(o.body)) : DECIMALS.test(o.body), 'the owner sees no amount here: this line proves nothing').toBeTruthy()

  const look = (who: string, x: Answer, names: (k: string, path: string) => boolean, hidden: number[]) => walk(x.json, (k, v, path, byUnit) => {
    if (v == null || v === '' || allowed(path)) return
    if (byUnit && who === 'no money') seen.add(`${who}: ${path} is money: ${String(v)}`)
    if (names(k, path) && typeof v !== 'boolean') seen.add(`${who}: ${path} = ${String(v).slice(0, 40)}`)
    if (typeof v === 'number' && hidden.includes(Math.abs(Math.round(v)))) seen.add(`${who}: ${path} is an amount: ${v}`)
    if (typeof v === 'string' && ((who === 'no money' && /[€£$]\s?\d|\d\s?(?:[€£¢]|(?:EUR|GBP|cents?)\b)/.test(v)) || hidden.some((h) => new RegExp(`(?<![\\d.,])(${h}|${amountWords(h).map((w) => w.replace(/[.]/g, '\\.')).join('|')})(?![\\d]|[.,]\\d)`).test(v)))) seen.add(`${who}: ${path} says: ${v.slice(0, 80)}`)
  })
  if (a.says !== 'closed' && n.json) look('no money', n, (k, path) => isMoney(k) || ofMargin(k, path), secret)
  // In a file every number with decimals is money, and so is a line that is named after it, even with only its change in it.
  else if (n.status === 200) for (const l of [...(n.body.match(/^(Ads cost|Sales from|All shop sales|Profit)[^\r\n]*/gm) ?? []), ...(n.body.match(/[^\r\n]*(?:[€£$]\s?\d|(?<![\d.])\d+\.\d{1,2}(?![\d.]))[^\r\n]*/g) ?? [])].slice(0, 3)) seen.add(`no money: the file says: ${l.slice(0, 120)}`)
  if (s.status === 200 && s.json) look('ad spend only', s, ofMargin, margin)
  else if (s.status === 200) for (const l of leftInFile(s.body).slice(0, 3)) seen.add(`ad spend only: the file says: ${l}`)
  return [...seen]
}
/** The same look for a person who may see what a sale leaves, and not the money of the ads: no bid, no budget, no ads cost. Empty: clean. */
export async function adMoneySeen(ask: Ask, a: Asked, allow: Allowed): Promise<string[]> {
  const m = await ask(a.url, MARGINS, a.body), seen = new Set<string>(), allowed = (path: string) => allow.some(([r, p]) => (!r || r === a.route) && (path === p || path.endsWith(`.${p}`)))
  if (a.says === 'closed') { expect(m.status).toBe(403); return [] }
  if (m.json) walk(m.json, (k, v, path, byUnit) => {
    if (v == null || v === '' || typeof v === 'boolean' || allowed(path) || ofMargin(k, path)) return
    if (byUnit || isMoney(k)) seen.add(`margins only: ${path} = ${String(v).slice(0, 40)}`)
    if (typeof v === 'number' && SPENT.includes(Math.abs(Math.round(v)))) seen.add(`margins only: ${path} is an amount: ${v}`)
    if (typeof v === 'string' && /\d\s?¢/.test(v)) seen.add(`margins only: ${path} says: ${v.slice(0, 80)}`)
    if (typeof v === 'string' && SPENT.some((x) => new RegExp(`(?<![\\d.,])(${x}|${amountWords(x).map((w) => w.replace(/[.]/g, '\\.')).join('|')})(?![\\d]|[.,]\\d)`).test(v))) seen.add(`margins only: ${path} says: ${v.slice(0, 80)}`)
  })
  return [...seen]
}
