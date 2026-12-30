/**
 * The two switches "take the sales tax out of what a sale leaves for ads", one for Amazon and one for eBay (ads-core/market-tax.ts
 * reads them, ads-core/left-for-ads.ts counts).
 *
 *   state   on or off, since when and by whom, the last press, and which markets keep the number of today although it is on
 *   look    what changes at the first look, for each market how many numbers go down and up; what takes the number by itself; the ten
 *           that change most; for eBay the rates over the limit, and before "off" the rates that rules lowered meanwhile
 *   press   the markets that it showed are stored (`taxOutMarkets`). One that gets ready later (proven by a release, or a tax rate that
 *           somebody fills in) lowers nothing by itself: it waits for a press of its own, whose look shows only what changes there.
 *           Only for the look the person saw (`seen`): something else stands there now, so nothing is switched and the new look comes
 *           back. "Off" lets ads cost more again: it also needs the tick (`understood`) and the right to raise. When its look cannot
 *           be read, the person is told that, and the switch still turns off. The switch and its line in the log are written together
 *           or not at all.
 *
 *   rate    each of these markets counts with the tax rate that the window showed (`taxOutRates`). When a person sets another one on
 *           the Tax tab of Insights, the limits follow before the next look of the rules, with a line in the log (`followTaxRates`)
 *
 * eBay's limits are stored, so a press writes them again at once; Amazon's are worked out at each reading.
 */
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { expandPermissions, OWNER_ROLE_KEY } from '@nexus/shared/permissions'
import { taxOffSays, taxMovesProfit, taxSwitchSays, type AdsTaxLine, type AdsTaxLook, type AdsTaxLoss, type AdsTaxMarket, type AdsTaxMarketLook, type AdsTaxMarketState, type AdsTaxMover, type AdsTaxPressed, type AdsTaxShop, type AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { EBAY_MANAGED_STATUSES } from '../ads-core/campaign-status.js'
import { limitsBehindTax, listingLimit, rebuildEbayListingEconomics } from '../ads-core/ebay-margin.js'
import { goalTogether, taxPair, type LimitForAds } from '../ads-core/left-for-ads.js'
import { countedRates, openTax, taxMarket, taxPct, type TaxView } from '../ads-core/market-tax.js'
import { moveTaxRates } from '../ads-core/tax-rate-moves.js'
import { AUTOMATION_ACTOR, stepForTax } from '../marketing/ebay-ads-automation.service.js'
import { flushAdsCache } from './ads-cache.js'
import { getAutomationState } from './ads-automation-state.service.js'
import { marketsHeld } from '../marketing/ebay-month-limit.js'
import { personOf } from './ads-control-changes.service.js'
import { adsMarketLists } from './ads-markets.service.js'
import { breakevenByProduct, type ProductBreakeven } from './ads-target-acos.service.js'
import { brainOwnedCampaignIds } from './bid-brain/live.js'

const MOST = 10, NAMED = 3
const pct = (fraction: number) => Math.round(fraction * 1000) / 10
const asText = (v: unknown) => (v == null ? null : Number(String(v)))

// ── state ─────────────────────────────────────────────────────────────────────────────────────────────

async function namesOf(actors: ReadonlyArray<string | null>): Promise<(actor: string | null) => string> {
  const ids = [...new Set(actors.map(personOf).filter((x): x is string => !!x))]
  const people = ids.length ? await prisma.userProfile.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, email: true } }) : []
  const by = new Map(people.map((p) => [p.id, p.displayName?.trim() || p.email || 'A person']))
  return (actor) => { const id = personOf(actor); return id ? by.get(id) ?? 'A person' : 'A person' }
}

/** The markets whose ads Nexus reads, and whether the number without tax holds there when the switch is on. */
async function marketsOf(shop: AdsTaxShop, tax: TaxView): Promise<AdsTaxMarket[]> {
  const codes = shop === 'AMAZON'
    ? (await adsMarketLists({ currency: false })).read
    : [...new Set((await prisma.ebayCampaign.findMany({ distinct: ['marketplace'], select: { marketplace: true } })).map((c) => taxMarket('EBAY', c.marketplace)))].sort()
  return codes.map((market) => {
    const rate = tax.rate(market)
    return { market, taxPct: rate == null ? null : taxPct(rate), state: rate == null ? 'no_rate' : shop === 'AMAZON' && !tax.counts(market) ? 'not_proven' : tax.on && !tax.onIn(market) ? 'waits' : 'works' }
  })
}

const rowOf = (shop: AdsTaxShop) => (shop === 'AMAZON'
  ? prisma.adsAutomationState.findUnique({ where: { id: 'singleton' }, select: { taxOutAt: true, taxOutBy: true, taxOutMarkets: true, taxOutRates: true } })
  : prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' }, select: { taxOutAt: true, taxOutBy: true, taxOutMarkets: true, taxOutRates: true } }))

export async function readTaxSwitch(shop: AdsTaxShop): Promise<AdsTaxSwitch> {
  const [tax, row, log] = await Promise.all([
    openTax(shop), rowOf(shop),
    prisma.advertisingActionLog.findFirst({ where: { actionType: 'set_tax_out', entityId: shop }, orderBy: { createdAt: 'desc' }, select: { userId: true, createdAt: true, payloadAfter: true } }),
  ])
  const [markets, name] = await Promise.all([marketsOf(shop, tax), namesOf([row?.taxOutBy ?? null, log?.userId ?? null])]), on = row?.taxOutAt != null
  return {
    shop, on, since: row?.taxOutAt?.toISOString() ?? null, by: on ? name(row!.taxOutBy) : null,
    last: log && { on: (log.payloadAfter as { on?: boolean } | null)?.on === true, at: log.createdAt.toISOString(), by: name(log.userId) },
    markets, says: taxSwitchSays({ shop, on, markets }),
  }
}

// ── what changes ──────────────────────────────────────────────────────────────────────────────────────

type To = 'on' | 'off'
/** Does the number without the tax hold in a market before the press, and after it. */
interface Way { now: boolean; then: boolean }
const wayOf = (state: AdsTaxMarketState, on: boolean, to: To): Way => ({ now: on && state === 'works', then: to === 'on' && (state === 'works' || state === 'waits') })
type Found = Pick<AdsTaxLook, 'movers' | 'counts' | 'most' | 'losses' | 'lowered' | 'says'> & { byMarket: Map<string, { down: number; up: number; same: number }> }
const STEP = 0.0005
/** The number before the press and after it. */
function moveOf(l: LimitForAds, way: Way): { from: number; to: number; kind: 'down' | 'up' | 'same' } {
  const at = (without: boolean) => (without && l.withoutTax != null ? l.withoutTax : l.today), a = at(way.now), b = at(way.then)
  return { from: a, to: b, kind: b < a - STEP ? 'down' : b > a + STEP ? 'up' : 'same' }
}
const isLower = (l: LimitForAds) => l.withoutTax != null && l.withoutTax < l.today - STEP
const fall = (l: LimitForAds) => (l.withoutTax == null ? 0 : l.today - l.withoutTax)
/** For each market and together: how many numbers go down, up, or stay. */
function countMoves(lines: ReadonlyArray<{ market: string; way: Way; limit: LimitForAds }>) {
  const byMarket: Found['byMarket'] = new Map(), all = { down: 0, up: 0, toZero: 0, waits: 0 }
  for (const l of lines) {
    const m = moveOf(l.limit, l.way), at = byMarket.get(l.market) ?? { down: 0, up: 0, same: 0 }
    at[m.kind]++; byMarket.set(l.market, at)
    if (m.kind !== 'same') { all[m.kind]++; if (m.to === 0) all.toZero++ } else if (!l.way.now && !l.way.then && isLower(l.limit)) all.waits++
  }
  return { byMarket, all }
}
const by = <T>(of: (x: T) => number, name: (x: T) => string) => (a: T, b: T) => of(b) - of(a) || name(a).localeCompare(name(b))

/** Bid rules and plans that work their target out from the product, and the Brain. A target of the whole account comes before it. */
async function amazonMovers(): Promise<{ movers: AdsTaxMover[]; accountTarget: boolean }> {
  const [state, rules, plans, owned] = await Promise.all([
    getAutomationState(),
    prisma.automationRule.findMany({ where: { enabled: true }, select: { id: true, name: true, actions: true, autonomyLevel: true, dryRun: true }, orderBy: { name: 'asc' } }),
    prisma.autopilotPlan.findMany({ where: { enabled: true, goal: 'PROFIT', autonomy: { not: 'OFF' } }, select: { id: true, name: true, autonomy: true, guardrails: true }, orderBy: { name: 'asc' } }),
    brainOwnedCampaignIds(),
  ])
  const accountTarget = (state.defaultTargetAcosPct ?? 0) > 0
  const mode = (auto: boolean): AdsTaxMover['mode'] => (state.effectivelyStopped ? 'stopped' : auto && state.autonomy === 'AUTO' ? 'auto' : 'ask')
  const takes = (a: Record<string, unknown>) => a.type === 'bid_to_target_acos' && (a.profitMode === true || a.profitMode === 'true') && typeof a.targetAcos !== 'number'
  const movers: AdsTaxMover[] = accountTarget ? [] : [
    ...rules.filter((r) => Array.isArray(r.actions) && (r.actions as Array<Record<string, unknown>>).some((a) => a && takes(a))).map((r): AdsTaxMover => ({ kind: 'rule', id: r.id, name: r.name, mode: mode(r.autonomyLevel === 'AUTO' && !r.dryRun) })),
    ...plans.filter((p) => typeof (p.guardrails as { targetAcosPct?: unknown } | null)?.targetAcosPct !== 'number').map((p): AdsTaxMover => ({ kind: 'plan', id: p.id, name: p.name, mode: mode(p.autonomy === 'AUTO') })),
  ]
  if (owned.size) movers.push({ kind: 'brain', id: null, name: 'Nexus Brain', mode: mode(true), campaigns: owned.size })
  return { movers, accountTarget }
}

interface GroupAds { id: string; name: string; campaign: string; market: string; way: Way; products: ProductBreakeven[] }
/** The ad groups in which a product with a loss pulls the number of the others down: further than the tax alone would. */
async function lossesOf(groups: readonly GroupAds[], to: To): Promise<AdsTaxLook['losses']> {
  const pulled = groups.flatMap((g) => {
    const { limit, losing } = goalTogether(g.products.map((x) => x.sold), { shop: 'AMAZON', lossAsZero: true }); if (!limit?.loses || limit.withoutTax == null) return []
    const sold = g.products.reduce((n, x) => n + x.grossRevenueCents, 0), asZero = g.products.reduce((n, x) => n + (x.limit.withoutTax ?? 0) * x.grossRevenueCents, 0) / sold
    return limit.withoutTax < asZero - STEP ? [{ g, limit, losing }] : []
  })
  // Nothing moves yet (no market is proven): the ones that would.
  const moves = pulled.filter((x) => x.g.way.now !== x.g.way.then), list = (moves.length ? moves : to === 'on' ? pulled.filter((x) => !x.g.way.now) : []).sort((a, b) => fall(b.limit) - fall(a.limit) || a.g.id.localeCompare(b.g.id)), lines = list.slice(0, MOST)
  if (!lines.length) return undefined
  const names = new Map((await prisma.product.findMany({ where: { id: { in: [...new Set(lines.flatMap((x) => x.losing.slice(0, NAMED).map((l) => l.id)))] } }, select: { id: true, name: true, sku: true } })).map((p) => [p.id, p]))
  return {
    count: list.length,
    lines: lines.map(({ g, limit, losing }): AdsTaxLoss => ({
      id: g.id, campaign: g.campaign, group: g.name, market: g.market, limitTax: taxPair(limit, pct)!,
      products: losing.slice(0, NAMED).map((l) => ({ id: l.id, name: names.get(l.id)?.name ?? l.id, code: names.get(l.id)?.sku ?? '' })), more: Math.max(0, losing.length - NAMED),
    })),
  }
}

/** While no market is ready, no limit moves: how far a bid goes down in a day would read as if bids did. One that waits is switched on by this press. */
const limitsMove = (markets: readonly AdsTaxMarket[]): boolean => markets.some((m) => m.state === 'works' || m.state === 'waits')

async function amazonFound(markets: readonly AdsTaxMarket[], on: boolean, to: To): Promise<Found> {
  const [{ movers, accountTarget }, ads] = await Promise.all([
    amazonMovers(),
    prisma.adProductAd.findMany({ where: { productId: { not: null }, adGroup: { campaign: { status: { not: 'ARCHIVED' } } } }, select: { productId: true, adGroup: { select: { id: true, name: true, campaign: { select: { name: true, marketplace: true } } } } } }),
  ])
  const advertised = new Map<string, Set<string>>()
  for (const a of ads) { const m = taxMarket('AMAZON', a.adGroup.campaign.marketplace); advertised.set(m, (advertised.get(m) ?? new Set()).add(a.productId!)) }
  const read = await Promise.all(markets.map(async ({ market, state }) => ({ market, way: wayOf(state, on, to), limits: await breakevenByProduct([...(advertised.get(taxMarket('AMAZON', market)) ?? [])], market === 'UK' ? ['UK', 'GB'] : [market]) })))
  const lines = read.flatMap(({ market, way, limits }) => [...limits].map(([id, x]) => ({ id, market, way, limit: x.limit })))
  const at = new Map(read.map((r) => [taxMarket('AMAZON', r.market), r])), groups = new Map<string, GroupAds>(), seen = new Set<string>()
  for (const { productId, adGroup: g } of ads) {
    const m = at.get(taxMarket('AMAZON', g.campaign.marketplace)), x = m?.limits.get(productId!); if (!m || !x || seen.has(`${g.id}|${productId}`)) continue
    seen.add(`${g.id}|${productId}`)
    const group = groups.get(g.id) ?? { id: g.id, name: g.name, campaign: g.campaign.name, market: m.market, way: m.way, products: [] }
    group.products.push(x); groups.set(g.id, group)
  }
  const { byMarket, all } = countMoves(lines), moves = lines.filter((l) => moveOf(l.limit, l.way).kind !== 'same')
  // Nothing moves yet (no market is proven): the ten that would.
  const most = [...(moves.length ? moves : to === 'on' ? lines.filter((l) => !l.way.now && isLower(l.limit)) : [])].sort(by((l) => fall(l.limit), (l) => l.id)).slice(0, MOST)
  const [losses, named] = await Promise.all([lossesOf([...groups.values()], to), prisma.product.findMany({ where: { id: { in: most.map((l) => l.id) } }, select: { id: true, name: true, sku: true } })]), names = new Map(named.map((p) => [p.id, p]))
  const auto = movers.filter((m) => m.mode === 'auto').length
  return {
    movers, byMarket, counts: all, ...(losses ? { losses } : {}),
    most: most.map((l): AdsTaxLine => ({ id: l.id, name: names.get(l.id)?.name ?? l.id, code: names.get(l.id)?.sku ?? '', market: l.market, limitTax: taxPair(l.limit, pct) })),
    says: [
      'A target that you set for a product, a campaign or a word stays as it is.',
      ...(accountTarget ? ['You have a target for the whole account. It comes before this number, so bid rules and plans do not change.'] : []),
      ...(!limitsMove(markets) ? [] : [auto ? 'A bid goes down by at most half in one day, in the Brain by at most a quarter.' : 'Nothing moves a bid by itself because of this now. The pages and the start numbers of new campaigns change.']),
    ],
  }
}

/** A rule that takes ads out judges by the number of today, so it is not one of these. */
const EBAY_TAKES = new Set(['adjust_ad_rate', 'set_rate_to_breakeven_factor'])
/** Sets a rate by the limit, or raises it up to the limit: with a higher limit it can go up, at once. */
const canLift = (action: unknown) => { const a = action as { type?: unknown; deltaPct?: unknown } | null; return a?.type === 'set_rate_to_breakeven_factor' || (a?.type === 'adjust_ad_rate' && Number(a.deltaPct) > 0) }

// The ads are the ones that the rules change (ebay-ads-automation.service.ts): also those of a paused campaign.
async function ebayFound(tax: TaxView, markets: readonly AdsTaxMarket[], to: To, since: Date | null): Promise<Found> {
  const stateOf = new Map(markets.map((m) => [m.market, m.state]))
  const [state, held, rules, searches, rows, ads, lowered] = await Promise.all([
    prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' }, select: { globalMode: true, halted: true } }), marketsHeld(),
    prisma.ebayAdsRule.findMany({ where: { enabled: true }, select: { id: true, name: true, mode: true, action: true, marketplace: true }, orderBy: { name: 'asc' } }),
    prisma.ebayRateDiscoveryPlan.findMany({ where: { status: 'ACTIVE' }, select: { id: true, campaign: { select: { name: true, marketplace: true } } } }),
    prisma.ebayListingEconomics.findMany({ where: { priceCents: { gt: 0 }, cogsCents: { gt: 0 } }, select: { itemId: true, marketplace: true, priceCents: true, cogsCents: true, ebayFeesCents: true, shippingCostCents: true } }),
    prisma.ebayAd.findMany({ where: { listingId: { not: null }, status: 'ACTIVE', campaign: { fundingModel: 'COST_PER_SALE', status: { in: [...EBAY_MANAGED_STATUSES] } } }, select: { listingId: true, bidPercentage: true, campaign: { select: { marketplace: true, bidPercentage: true } } } }),
    since ? loweredSince(since) : null,
  ])
  const stopped = !state || state.halted || state.globalMode === 'OFF'
  const movers: AdsTaxMover[] = [
    ...rules.filter((r) => EBAY_TAKES.has(String((r.action as { type?: unknown } | null)?.type))).map((r): AdsTaxMover => ({ kind: 'rule', id: r.id, name: r.name, mode: stopped || (r.marketplace && held.has(r.marketplace)) ? 'stopped' : state.globalMode === 'AUTO' && r.mode === 'AUTOPILOT' ? 'auto' : 'ask', ...(to === 'off' && canLift(r.action) ? { lifts: true } : {}) })),
    ...searches.map((s): AdsTaxMover => ({ kind: 'rate_search', id: s.id, name: s.campaign.name, mode: stopped || held.has(s.campaign.marketplace) ? 'stopped' : 'ask' })),
  ]
  const at = (market: string, item: string) => `${taxMarket('EBAY', market)}|${item}`, rate = new Map<string, number>()
  for (const a of ads) { const r = asText(a.bidPercentage ?? a.campaign.bidPercentage), key = at(a.campaign.marketplace, a.listingId!); if (r != null) rate.set(key, Math.max(rate.get(key) ?? 0, r)) }
  const lines = rows.flatMap((r) => {
    const key = at(r.marketplace, r.itemId), limit = listingLimit({ marketplace: r.marketplace, grossCents: r.priceCents!, costsCents: r.cogsCents! + (r.ebayFeesCents ?? 0) + (r.shippingCostCents ?? 0) }, tax)
    return limit && rate.has(key) ? [{ item: r.itemId, market: taxMarket('EBAY', r.marketplace), way: wayOf(stateOf.get(taxMarket('EBAY', r.marketplace)) ?? 'no_rate', tax.on, to), limit, rate: rate.get(key)! }] : []
  })
  const { byMarket, all } = countMoves(lines), over = (l: (typeof lines)[number], limit: number | null) => limit != null && l.rate > pct(limit)
  // Before "on" the rates that must come down stand first, the ones most over the new limit on top; then the limits that move most.
  // The highest rate under a limit, as a rule sets it. A rate that is over the limit of today already goes under that one at once.
  const under = (limit: number) => Math.max(2, Math.floor(limit * 1000) / 10)
  const mustFall = (l: (typeof lines)[number]) => to === 'on' && over(l, l.limit.withoutTax)
  const most = lines.filter((l) => moveOf(l.limit, l.way).kind !== 'same').sort((a, b) => Number(mustFall(b)) - Number(mustFall(a)) || (mustFall(a) ? b.rate - pct(b.limit.withoutTax!) - (a.rate - pct(a.limit.withoutTax!)) : fall(b.limit) - fall(a.limit)) || a.item.localeCompare(b.item)).slice(0, MOST)
  const titles = await titlesOf(most.map((l) => l.item)), rated = (at: 'from' | 'to') => lines.filter((l) => over(l, moveOf(l.limit, l.way)[at])).length
  return {
    movers, byMarket, lowered: lowered ?? undefined, counts: { ...all, ratesOverNow: rated('from'), ratesOverThen: rated('to') },
    most: most.map((l): AdsTaxLine => ({ id: `${l.market}:${l.item}`, name: titles.get(l.item) ?? l.item, code: l.item, market: l.market, limitTax: taxPair(l.limit, pct), ratePct: l.rate, firstRatePct: mustFall(l) ? stepForTax(l.rate, under(l.limit.withoutTax!), Math.min(l.rate, under(l.limit.today))) : null })),
    says: !limitsMove(markets) ? [] : movers.some((m) => m.mode === 'auto') ? ['A rate goes down by at most a quarter in one look because of this, then the rule rests.'] : ['No rule lowers a rate by itself because of this now. A new rate over the limit needs a reason.'],
  }
}

const titlesOf = async (items: readonly string[]) => new Map((items.length ? await prisma.ebayListingIndex.findMany({ where: { itemId: { in: [...new Set(items)] } }, select: { itemId: true, title: true } }) : []).map((l) => [l.itemId, l.title ?? l.itemId]))

/** When the switch of eBay was on: every time since the first press, the one that runs now too. */
async function timesOn(since: Date): Promise<Array<{ from: Date; to: Date | null }>> {
  const log = await prisma.advertisingActionLog.findMany({ where: { actionType: 'set_tax_out', entityId: 'EBAY', createdAt: { lt: since } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true, payloadAfter: true } })
  const out: Array<{ from: Date; to: Date | null }> = []
  for (const l of log) {
    const on = (l.payloadAfter as { on?: boolean } | null)?.on === true, open = out.at(-1)?.to === null
    if (on && !open) out.push({ from: l.createdAt, to: null }); else if (!on && open) out.at(-1)!.to = l.createdAt
  }
  return out.at(-1)?.to === null ? out : [...out, { from: since, to: null }]
}
/**
 * The rates that rules lowered while the switch was on, this time or an earlier one, and that are still lower now: where each stood before
 * the first step (eBay's own log), and the rate of today. A rate that a person set since then is theirs, whether up or down. The log says
 * of 100 listings of a write how it went; for the others the rate of today says it.
 */
async function loweredSince(since: Date): Promise<NonNullable<AdsTaxLook['lowered']>> {
  const times = await timesOn(since), wasOn = (at: Date) => times.some((t) => at >= t.from && (!t.to || at < t.to))
  const writes = await prisma.campaignAction.findMany({ where: { channel: 'EBAY', actionType: 'bulk_update_ad_rates', createdAt: { gte: times[0]!.from } }, orderBy: { createdAt: 'asc' }, select: { entityId: true, userId: true, payloadBefore: true, payloadAfter: true, createdAt: true } })
  const first = new Map<string, { from: number | null; at: string }>()
  for (const w of writes) {
    const before = (w.payloadBefore as { rates?: Record<string, unknown> } | null)?.rates ?? {}, after = (w.payloadAfter as { rates?: Record<string, unknown>; results?: Array<{ key?: string; ok?: boolean }> } | null) ?? {}
    const refused = new Set((after.results ?? []).filter((r) => !r.ok).map((r) => r.key))
    for (const item of Object.keys(after.rates ?? {})) {
      const key = `${w.entityId}|${item}`, known = first.get(key)
      if (refused.has(item)) continue
      if (w.userId !== AUTOMATION_ACTOR) first.delete(key)
      else if (known || wasOn(w.createdAt)) first.set(key, { from: known ? known.from : asText(before[item]), at: w.createdAt.toISOString() })
    }
  }
  if (!first.size) return { count: 0, lines: [] }
  const ads = await prisma.ebayAd.findMany({
    where: { status: 'ACTIVE', listingId: { not: null }, campaign: { externalCampaignId: { in: [...new Set(writes.map((w) => w.entityId))] } } },
    select: { listingId: true, bidPercentage: true, campaign: { select: { externalCampaignId: true, bidPercentage: true } } },
  })
  const down = ads.flatMap((a) => {
    const id = `${a.campaign.externalCampaignId}|${a.listingId}`, was = first.get(id), own = asText(a.campaign.bidPercentage)
    // An ad without a rate of its own had the one of its campaign.
    const from = was ? was.from ?? own : null, to = asText(a.bidPercentage) ?? own
    return was && from != null && to != null && to < from ? [{ id, item: a.listingId!, fromPct: from, toPct: to, at: was.at }] : []
  }).sort((a, b) => b.fromPct - b.toPct - (a.fromPct - a.toPct) || a.item.localeCompare(b.item))
  const titles = await titlesOf(down.map((l) => l.item))
  return { count: down.length, lines: down.map((l) => ({ ...l, name: titles.get(l.item) ?? l.item })) }
}

const fingerprint = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 24)

export async function taxLook(shop: AdsTaxShop, to: To): Promise<AdsTaxLook> {
  const [tax, row] = await Promise.all([openTax(shop), rowOf(shop)]), states = await marketsOf(shop, tax)
  const { byMarket, ...found } = shop === 'AMAZON' ? await amazonFound(states, tax.on, to) : await ebayFound(tax, states, to, to === 'off' ? row?.taxOutAt ?? null : null)
  const markets: AdsTaxMarketLook[] = states.map((m) => ({
    // Before a press for a market that waits: it is one that this press switches on, and the others count without the tax already.
    ...m, ...(to === 'on' && m.state === 'waits' ? { state: 'works' as const } : {}), ...(byMarket.get(m.market) ?? { down: 0, up: 0, same: 0 }), ...(to === 'on' && tax.on && m.state === 'works' ? { already: true as const } : {}),
  }))
  const says = to === 'on' ? [...taxSwitchSays({ shop, on: tax.on, markets }), ...found.says] : taxOffSays(shop, found.lowered?.count ?? 0, found.movers.filter((m) => m.lifts && m.mode === 'auto').length, taxMovesProfit({ shop, markets }))
  // All that stands in the window: the markets with their counts, who acts and how, the ten lines (in whole percent, as they are read)
  // and the rates that stay down. When one of them is another one now, the person has not seen it.
  const shown = found.most.map((l) => [l.id, Math.round(l.limitTax?.withTax ?? -1), Math.round(l.limitTax?.withoutTax ?? -1), l.ratePct, l.firstRatePct])
  return { shop, to, seen: fingerprint([shop, to, markets, found.movers, found.counts, shown, found.lowered?.lines.map((l) => [l.id, l.toPct]), found.losses && [found.losses.count, found.losses.lines.map((l) => [l.id, Math.round(l.limitTax.withTax!), Math.round(l.limitTax.withoutTax!), l.products.map((p) => p.id), l.more])]]), raises: to === 'off', markets, ...found, says }
}

/** The look before "off" when what changes cannot be read: that is said, and it is something a person can tick. The way back is never shut. */
const unreadLook = (shop: AdsTaxShop): AdsTaxLook => ({ shop, to: 'off', seen: fingerprint([shop, 'off', 'unread']), raises: true, unread: true, markets: [], movers: [], counts: { down: 0, up: 0, toZero: 0, waits: 0 }, most: [], says: taxOffSays(shop, null) })

export async function lookBefore(shop: AdsTaxShop, to: To): Promise<AdsTaxLook> {
  if (to === 'on') return taxLook(shop, 'on')
  return taxLook(shop, 'off').catch((e: unknown) => {
    logger.warn('[ads-tax] what "off" changes could not be read', { error: e instanceof Error ? e.message : String(e) })
    return unreadLook(shop)
  })
}

/** The people of this business who hold all of these rights, by name. For a person who does not: whom to ask. */
export async function whoHolds(rights: readonly string[]): Promise<string[]> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } },
    select: { user: { select: { displayName: true, email: true } }, roles: { select: { role: { select: { key: true, permissions: true } } } } },
  })
  return rows.filter((m) => { const all = expandPermissions(m.roles.flatMap((r) => r.role.permissions)); return m.roles.some((r) => r.role.key === OWNER_ROLE_KEY) || rights.every((r) => all.has(r)) })
    .map((m) => m.user.displayName?.trim() || m.user.email.split('@')[0] || 'A person').sort((a, b) => a.localeCompare(b)).slice(0, 5)
}

// ── the press ─────────────────────────────────────────────────────────────────────────────────────────

/** Not switched: not ticked, or what the person saw is not what stands there now. */
export interface TaxRefused { ok: false; error: string; look: AdsTaxLook }

export async function pressTaxSwitch(shop: AdsTaxShop, want: { on: boolean; seen?: string | null; understood?: boolean }, by: string): Promise<AdsTaxPressed | TaxRefused> {
  const row = await rowOf(shop), stands = row?.taxOutAt != null, was = row?.taxOutMarkets ?? []
  // On already, and no market waits for a press: nothing to do.
  if (stands === want.on) { const now = await readTaxSwitch(shop); if (!want.on || !now.markets.some((m) => m.state === 'waits')) return { ok: true, changed: false, switch: now, says: [] } }
  const look = await lookBefore(shop, want.on ? 'on' : 'off'), word = want.on ? 'on' : 'off'
  if (want.seen !== look.seen) return { ok: false, look, error: want.seen ? `Something changed since you read what this does. Look at it again, then switch it ${word}.` : `Look first at what this changes, then switch it ${word}.` }
  if (look.raises && !want.understood) return { ok: false, look, error: 'Ads may cost more after this. Tick that you know it, then switch it off.' }
  // Only what the window showed: these markets count without the tax from now on. Those from before stay, also when one is not read just now.
  const markets = want.on ? [...new Set([...(stands ? was : []), ...look.markets.filter((m) => m.state === 'works').map((m) => m.market)])].sort() : []
  // And with the tax rate that it showed; a market from before keeps the one it counts with.
  const counted = stands ? countedRates(row?.taxOutRates) : {}, rates = Object.fromEntries(markets.flatMap((m) => { const shown = look.markets.find((x) => x.market === m)?.taxPct; return counted[m] ? [[m, counted[m]]] : shown == null ? [] : [[m, { pct: shown }]] }))
  const data = want.on ? { ...(stands ? {} : { taxOutAt: new Date(), taxOutBy: by }), taxOutMarkets: markets, taxOutRates: rates } : { taxOutAt: null, taxOutBy: null, taxOutMarkets: [], taxOutRates: Prisma.DbNull }
  const changed = await prisma.$transaction(async (tx) => {
    // The row may not be there yet, and two people may press at once: the second insert is then none, not an error.
    if (shop === 'AMAZON') await tx.adsAutomationState.createMany({ data: [{ id: 'singleton' }], skipDuplicates: true })
    else await tx.marketingAutomationState.createMany({ data: [{ channel: 'EBAY' }], skipDuplicates: true })
    // Its real key first: `singleton` is another key in each business, and only a read of one row translates it.
    const { id } = shop === 'AMAZON'
      ? await tx.adsAutomationState.findUniqueOrThrow({ where: { id: 'singleton' }, select: { id: true } })
      : await tx.marketingAutomationState.findFirstOrThrow({ where: { channel: 'EBAY' }, select: { id: true } })
    const where = { id, taxOutAt: stands ? { not: null } : null, ...(stands && want.on ? { taxOutMarkets: { equals: was }, taxOutRates: { equals: row?.taxOutRates == null ? Prisma.DbNull : (row.taxOutRates as Prisma.InputJsonValue) } } : {}) }
    const moved = shop === 'AMAZON' ? await tx.adsAutomationState.updateMany({ where, data }) : await tx.marketingAutomationState.updateMany({ where, data })
    // Somebody else pressed it in the same moment: their line stands in the log, not a second one.
    if (!moved.count) return false
    await tx.advertisingActionLog.create({
      data: {
        userId: by, actionType: 'set_tax_out', entityType: 'TAX_SWITCH', entityId: shop, payloadBefore: { on: stands, markets: was }, payloadAfter: { on: want.on, markets },
        amazonResponseStatus: 'SUCCESS', evidence: { metric: 'operator_autonomy', note: `${shop}: ${want.on ? 'without the tax' : 'with the tax in it'}`, counts: { ...look.counts }, markets: look.markets.map((m) => `${m.market} ${m.state}, ${m.down} down, ${m.up} up`), ...(look.unread ? { unread: true } : {}) },
      },
    })
    return true
  })
  const words = want.on ? null : look.says, failed: string[] = []
  if (changed && shop === 'EBAY') {
    await rebuildEbayListingEconomics().catch((e: unknown) => {
      logger.error('[ads-tax] the limits of the eBay listings could not be written after the switch', { error: e instanceof Error ? e.message : String(e) })
      failed.push('The limits of the listings could not be written now. They follow with the next nightly run; until then the ones of before hold.')
    })
  }
  await flushAdsCache()
  const now = await readTaxSwitch(shop)
  // The first word of "off" says that the limits are back at once: not when they could not be written.
  return { ok: true, changed, switch: now, says: [...failed, ...(words ? words.slice(failed.length) : now.says)] }
}

/**
 * Before the rules look: a tax rate that changed since the last time is taken over, with its line in the log, and eBay's stored limits
 * are written again with it. Could they not be written, the next look does it, although the rate itself has moved by then. Nothing to do
 * while both switches are off.
 */
export async function followTaxRates(): Promise<number> {
  const amazon = await moveTaxRates('AMAZON'), ebay = await moveTaxRates('EBAY')
  const behind = ebay.length > 0 || await limitsBehindTax()
  if (behind) await rebuildEbayListingEconomics()
  if (behind || amazon.length) await flushAdsCache()
  return amazon.length + ebay.length
}
