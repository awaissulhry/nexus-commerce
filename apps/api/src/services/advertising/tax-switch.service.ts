/**
 * The two switches "take the sales tax out of what a sale leaves for ads", one for Amazon and one for eBay (ads-core/market-tax.ts
 * reads them, ads-core/left-for-ads.ts counts).
 *
 *   state   on or off, since when and by whom, the last press, and which markets keep the number of today although it is on
 *   look    what changes at the first look, for each market how many numbers go down and up; what takes the number by itself; the ten
 *           that change most; for eBay the rates over the limit, and before "off" the rates that rules lowered meanwhile
 *   press   only for the look the person saw (`seen`): something else stands there now, so nothing is switched and the new look comes
 *           back. "Off" lets ads cost more again: it also needs the tick (`understood`) and the right to raise. When its look cannot
 *           be read, the person is told that, and the switch still turns off. The switch and its line in the log are written together
 *           or not at all.
 *
 * eBay's limits are stored, so a press writes them again at once; Amazon's are worked out at each reading.
 */
import { createHash } from 'node:crypto'
import { expandPermissions, OWNER_ROLE_KEY } from '@nexus/shared/permissions'
import { taxOffSays, taxSwitchSays, type AdsTaxLine, type AdsTaxLook, type AdsTaxLoss, type AdsTaxMarket, type AdsTaxMarketLook, type AdsTaxMarketState, type AdsTaxMover, type AdsTaxPressed, type AdsTaxShop, type AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { EBAY_MANAGED_STATUSES } from '../ads-core/campaign-status.js'
import { listingLimit, rebuildEbayListingEconomics } from '../ads-core/ebay-margin.js'
import { goalTogether, taxPair, type LimitForAds } from '../ads-core/left-for-ads.js'
import { openTax, taxMarket, type TaxView } from '../ads-core/market-tax.js'
import { AUTOMATION_ACTOR, stepDownForTax } from '../marketing/ebay-ads-automation.service.js'
import { flushAdsCache } from './ads-cache.js'
import { getAutomationState } from './ads-automation-state.service.js'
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
    return { market, taxPct: rate == null ? null : pct(rate), state: rate == null ? 'no_rate' : shop === 'AMAZON' && !tax.counts(market) ? 'not_proven' : 'works' }
  })
}

const rowOf = (shop: AdsTaxShop) => (shop === 'AMAZON'
  ? prisma.adsAutomationState.findUnique({ where: { id: 'singleton' }, select: { taxOutAt: true, taxOutBy: true } })
  : prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' }, select: { taxOutAt: true, taxOutBy: true } }))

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
type Found = Pick<AdsTaxLook, 'movers' | 'counts' | 'most' | 'losses' | 'lowered' | 'says'> & { byMarket: Map<string, { down: number; up: number; same: number }> }
const STEP = 0.0005
/** The number before the press and after it, in a market of this state. Only where the number without tax holds do they differ. */
function moveOf(l: LimitForAds, state: AdsTaxMarketState, to: To): { from: number; to: number; kind: 'down' | 'up' | 'same' } {
  const on = state === 'works' && l.withoutTax != null ? l.withoutTax : l.today, [a, b] = to === 'on' ? [l.today, on] : [on, l.today]
  return { from: a, to: b, kind: b < a - STEP ? 'down' : b > a + STEP ? 'up' : 'same' }
}
const isLower = (l: LimitForAds) => l.withoutTax != null && l.withoutTax < l.today - STEP
const fall = (l: LimitForAds) => (l.withoutTax == null ? 0 : l.today - l.withoutTax)
/** For each market and together: how many numbers go down, up, or stay. */
function countMoves(lines: ReadonlyArray<{ market: string; state: AdsTaxMarketState; limit: LimitForAds }>, to: To) {
  const byMarket: Found['byMarket'] = new Map(), all = { down: 0, up: 0, toZero: 0, waits: 0 }
  for (const l of lines) {
    const m = moveOf(l.limit, l.state, to), at = byMarket.get(l.market) ?? { down: 0, up: 0, same: 0 }
    at[m.kind]++; byMarket.set(l.market, at)
    if (m.kind !== 'same') { all[m.kind]++; if (m.to === 0) all.toZero++ } else if (isLower(l.limit)) all.waits++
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

interface GroupAds { id: string; name: string; campaign: string; market: string; state: AdsTaxMarketState; products: ProductBreakeven[] }
/** The ad groups in which a product with a loss pulls the number of the others down: further than the tax alone would. */
async function lossesOf(groups: readonly GroupAds[], to: To): Promise<AdsTaxLook['losses']> {
  const pulled = groups.flatMap((g) => {
    const { limit, losing } = goalTogether(g.products.map((x) => x.sold)); if (!limit?.loses || limit.withoutTax == null) return []
    const sold = g.products.reduce((n, x) => n + x.grossRevenueCents, 0), asZero = g.products.reduce((n, x) => n + (x.limit.withoutTax ?? 0) * x.grossRevenueCents, 0) / sold
    return limit.withoutTax < asZero - STEP ? [{ g, limit, losing }] : []
  })
  // Nothing moves yet (no market is proven): the ones that would.
  const moves = pulled.filter((x) => x.g.state === 'works'), list = (moves.length ? moves : to === 'on' ? pulled : []).sort((a, b) => fall(b.limit) - fall(a.limit) || a.g.id.localeCompare(b.g.id)), lines = list.slice(0, MOST)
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

async function amazonFound(markets: readonly AdsTaxMarket[], to: To): Promise<Found> {
  const [{ movers, accountTarget }, ads] = await Promise.all([
    amazonMovers(),
    prisma.adProductAd.findMany({ where: { productId: { not: null }, adGroup: { campaign: { status: { not: 'ARCHIVED' } } } }, select: { productId: true, adGroup: { select: { id: true, name: true, campaign: { select: { name: true, marketplace: true } } } } } }),
  ])
  const advertised = new Map<string, Set<string>>()
  for (const a of ads) { const m = taxMarket('AMAZON', a.adGroup.campaign.marketplace); advertised.set(m, (advertised.get(m) ?? new Set()).add(a.productId!)) }
  const read = await Promise.all(markets.map(async ({ market, state }) => ({ market, state, limits: await breakevenByProduct([...(advertised.get(taxMarket('AMAZON', market)) ?? [])], market === 'UK' ? ['UK', 'GB'] : [market]) })))
  const lines = read.flatMap(({ market, state, limits }) => [...limits].map(([id, x]) => ({ id, market, state, limit: x.limit })))
  const at = new Map(read.map((r) => [taxMarket('AMAZON', r.market), r])), groups = new Map<string, GroupAds>(), seen = new Set<string>()
  for (const { productId, adGroup: g } of ads) {
    const m = at.get(taxMarket('AMAZON', g.campaign.marketplace)), x = m?.limits.get(productId!); if (!m || !x || seen.has(`${g.id}|${productId}`)) continue
    seen.add(`${g.id}|${productId}`)
    const group = groups.get(g.id) ?? { id: g.id, name: g.name, campaign: g.campaign.name, market: m.market, state: m.state, products: [] }
    group.products.push(x); groups.set(g.id, group)
  }
  const { byMarket, all } = countMoves(lines, to), moves = lines.filter((l) => moveOf(l.limit, l.state, to).kind !== 'same')
  // Nothing moves yet (no market is proven): the ten that would.
  const most = [...(moves.length ? moves : to === 'on' ? lines.filter((l) => isLower(l.limit)) : [])].sort(by((l) => fall(l.limit), (l) => l.id)).slice(0, MOST)
  const [losses, named] = await Promise.all([lossesOf([...groups.values()], to), prisma.product.findMany({ where: { id: { in: most.map((l) => l.id) } }, select: { id: true, name: true, sku: true } })]), names = new Map(named.map((p) => [p.id, p]))
  const auto = movers.filter((m) => m.mode === 'auto').length
  return {
    movers, byMarket, counts: all, ...(losses ? { losses } : {}),
    most: most.map((l): AdsTaxLine => ({ id: l.id, name: names.get(l.id)?.name ?? l.id, code: names.get(l.id)?.sku ?? '', market: l.market, limitTax: taxPair(l.limit, pct) })),
    says: [
      'A target that you set for a product, a campaign or a word stays as it is.',
      ...(accountTarget ? ['You have a target for the whole account. It comes before this number, so bid rules and plans do not change.'] : []),
      auto ? 'A bid goes down by at most half in one day, in the Brain by at most a quarter.' : 'Nothing moves a bid by itself because of this now. The pages and the start numbers of new campaigns change.',
    ],
  }
}

/** A rule that takes ads out judges by the number of today, so it is not one of these. */
const EBAY_TAKES = new Set(['adjust_ad_rate', 'set_rate_to_breakeven_factor'])
/** Sets a rate by the limit, or raises it up to the limit: with a higher limit it can go up, at once. */
const canLift = (action: unknown) => { const a = action as { type?: unknown; deltaPct?: unknown } | null; return a?.type === 'set_rate_to_breakeven_factor' || (a?.type === 'adjust_ad_rate' && Number(a.deltaPct) > 0) }

// The ads are the ones that the rules change (ebay-ads-automation.service.ts): also those of a paused campaign.
async function ebayFound(tax: TaxView, to: To, since: Date | null): Promise<Found> {
  const [state, rules, searches, rows, ads, lowered] = await Promise.all([
    prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' }, select: { globalMode: true, halted: true } }),
    prisma.ebayAdsRule.findMany({ where: { enabled: true }, select: { id: true, name: true, mode: true, action: true }, orderBy: { name: 'asc' } }),
    prisma.ebayRateDiscoveryPlan.findMany({ where: { status: 'ACTIVE' }, select: { id: true, campaign: { select: { name: true } } } }),
    prisma.ebayListingEconomics.findMany({ where: { priceCents: { gt: 0 }, cogsCents: { not: null } }, select: { itemId: true, marketplace: true, priceCents: true, cogsCents: true, ebayFeesCents: true, shippingCostCents: true } }),
    prisma.ebayAd.findMany({ where: { listingId: { not: null }, status: 'ACTIVE', campaign: { fundingModel: 'COST_PER_SALE', status: { in: [...EBAY_MANAGED_STATUSES] } } }, select: { listingId: true, bidPercentage: true, campaign: { select: { marketplace: true, bidPercentage: true } } } }),
    since ? loweredSince(since) : null,
  ])
  const stopped = !state || state.halted || state.globalMode === 'OFF'
  const movers: AdsTaxMover[] = [
    ...rules.filter((r) => EBAY_TAKES.has(String((r.action as { type?: unknown } | null)?.type))).map((r): AdsTaxMover => ({ kind: 'rule', id: r.id, name: r.name, mode: stopped ? 'stopped' : state.globalMode === 'AUTO' && r.mode === 'AUTOPILOT' ? 'auto' : 'ask', ...(to === 'off' && canLift(r.action) ? { lifts: true } : {}) })),
    ...searches.map((s): AdsTaxMover => ({ kind: 'rate_search', id: s.id, name: s.campaign.name, mode: stopped ? 'stopped' : 'ask' })),
  ]
  const at = (market: string, item: string) => `${taxMarket('EBAY', market)}|${item}`, rate = new Map<string, number>()
  for (const a of ads) { const r = asText(a.bidPercentage ?? a.campaign.bidPercentage), key = at(a.campaign.marketplace, a.listingId!); if (r != null) rate.set(key, Math.max(rate.get(key) ?? 0, r)) }
  const lines = rows.flatMap((r) => {
    const key = at(r.marketplace, r.itemId), limit = listingLimit({ marketplace: r.marketplace, grossCents: r.priceCents!, costsCents: r.cogsCents! + (r.ebayFeesCents ?? 0) + (r.shippingCostCents ?? 0) }, tax)
    return limit && rate.has(key) ? [{ item: r.itemId, market: taxMarket('EBAY', r.marketplace), state: (limit.withoutTax == null ? 'no_rate' : 'works') as AdsTaxMarketState, limit, rate: rate.get(key)! }] : []
  })
  const { byMarket, all } = countMoves(lines, to), over = (l: (typeof lines)[number], limit: number | null) => limit != null && l.rate > pct(limit)
  // Before "on" the rates that must come down stand first, the ones most over the new limit on top; then the limits that move most.
  const mustFall = (l: (typeof lines)[number]) => to === 'on' && over(l, l.limit.withoutTax)
  const most = lines.filter((l) => moveOf(l.limit, l.state, to).kind !== 'same').sort((a, b) => Number(mustFall(b)) - Number(mustFall(a)) || (mustFall(a) ? b.rate - pct(b.limit.withoutTax!) - (a.rate - pct(a.limit.withoutTax!)) : fall(b.limit) - fall(a.limit)) || a.item.localeCompare(b.item)).slice(0, MOST)
  const titles = await titlesOf(most.map((l) => l.item)), rated = (at: 'from' | 'to') => lines.filter((l) => over(l, moveOf(l.limit, l.state, to)[at])).length
  return {
    movers, byMarket, lowered: lowered ?? undefined, counts: { ...all, ratesOverNow: rated('from'), ratesOverThen: rated('to') },
    most: most.map((l): AdsTaxLine => ({ id: `${l.market}:${l.item}`, name: titles.get(l.item) ?? l.item, code: l.item, market: l.market, limitTax: taxPair(l.limit, pct), ratePct: l.rate, firstRatePct: mustFall(l) ? stepDownForTax(l.rate, Math.max(2, Math.floor(l.limit.withoutTax! * 1000) / 10), l.rate) : null })),
    says: movers.some((m) => m.mode === 'auto') ? ['A rate goes down by at most a quarter in one look because of this, then the rule rests.'] : ['No rule lowers a rate by itself because of this now. A new rate over the limit needs a reason.'],
  }
}

const titlesOf = async (items: readonly string[]) => new Map((items.length ? await prisma.ebayListingIndex.findMany({ where: { itemId: { in: [...new Set(items)] } }, select: { itemId: true, title: true } }) : []).map((l) => [l.itemId, l.title ?? l.itemId]))

/**
 * The rates that rules lowered since then and that are still lower now: where each stood before the first step (eBay's own log), and
 * the rate of today. A rate that a person took back is not one of them. The log says of 100 listings of a write how it went; for the
 * others the rate of today says it.
 */
async function loweredSince(since: Date): Promise<NonNullable<AdsTaxLook['lowered']>> {
  const writes = await prisma.campaignAction.findMany({ where: { channel: 'EBAY', actionType: 'bulk_update_ad_rates', userId: AUTOMATION_ACTOR, createdAt: { gte: since } }, orderBy: { createdAt: 'asc' }, select: { entityId: true, payloadBefore: true, payloadAfter: true, createdAt: true } })
  const first = new Map<string, { from: number | null; at: string }>()
  for (const w of writes) {
    const before = (w.payloadBefore as { rates?: Record<string, unknown> } | null)?.rates ?? {}, after = (w.payloadAfter as { rates?: Record<string, unknown>; results?: Array<{ key?: string; ok?: boolean }> } | null) ?? {}
    const refused = new Set((after.results ?? []).filter((r) => !r.ok).map((r) => r.key))
    for (const item of Object.keys(after.rates ?? {})) {
      const key = `${w.entityId}|${item}`
      if (!refused.has(item)) first.set(key, { from: first.has(key) ? first.get(key)!.from : asText(before[item]), at: w.createdAt.toISOString() })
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
  const lines = down.slice(0, 200), titles = await titlesOf(lines.map((l) => l.item))
  return { count: down.length, lines: lines.map((l) => ({ ...l, name: titles.get(l.item) ?? l.item })) }
}

const fingerprint = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 24)

export async function taxLook(shop: AdsTaxShop, to: To): Promise<AdsTaxLook> {
  const [tax, row] = await Promise.all([openTax(shop), rowOf(shop)]), states = await marketsOf(shop, tax)
  const { byMarket, ...found } = shop === 'AMAZON' ? await amazonFound(states, to) : await ebayFound(tax, to, to === 'off' ? row?.taxOutAt ?? null : null)
  const markets: AdsTaxMarketLook[] = states.map((m) => ({ ...m, ...(byMarket.get(m.market) ?? { down: 0, up: 0, same: 0 }) }))
  const says = to === 'on' ? [...taxSwitchSays({ shop, on: false, markets }), ...found.says] : taxOffSays(shop, found.lowered?.count ?? 0, found.movers.filter((m) => m.lifts && m.mode === 'auto').length)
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
  const stands = (await rowOf(shop))?.taxOutAt != null
  if (stands === want.on) return { ok: true, changed: false, switch: await readTaxSwitch(shop), says: [] }
  const look = await lookBefore(shop, want.on ? 'on' : 'off'), word = want.on ? 'on' : 'off'
  if (want.seen !== look.seen) return { ok: false, look, error: want.seen ? `Something changed since you read what this does. Look at it again, then switch it ${word}.` : `Look first at what this changes, then switch it ${word}.` }
  if (look.raises && !want.understood) return { ok: false, look, error: 'Ads may cost more after this. Tick that you know it, then switch it off.' }
  const data = want.on ? { taxOutAt: new Date(), taxOutBy: by } : { taxOutAt: null, taxOutBy: null }
  const changed = await prisma.$transaction(async (tx) => {
    // The row may not be there yet, and two people may press at once: the second insert is then none, not an error.
    if (shop === 'AMAZON') await tx.adsAutomationState.createMany({ data: [{ id: 'singleton' }], skipDuplicates: true })
    else await tx.marketingAutomationState.createMany({ data: [{ channel: 'EBAY' }], skipDuplicates: true })
    // Its real key first: `singleton` is another key in each business, and only a read of one row translates it.
    const { id } = shop === 'AMAZON'
      ? await tx.adsAutomationState.findUniqueOrThrow({ where: { id: 'singleton' }, select: { id: true } })
      : await tx.marketingAutomationState.findFirstOrThrow({ where: { channel: 'EBAY' }, select: { id: true } })
    const where = { id, taxOutAt: want.on ? null : { not: null } }
    const moved = shop === 'AMAZON' ? await tx.adsAutomationState.updateMany({ where, data }) : await tx.marketingAutomationState.updateMany({ where, data })
    // Somebody else pressed it in the same moment: their line stands in the log, not a second one.
    if (!moved.count) return false
    await tx.advertisingActionLog.create({
      data: {
        userId: by, actionType: 'set_tax_out', entityType: 'TAX_SWITCH', entityId: shop, payloadBefore: { on: !want.on }, payloadAfter: { on: want.on },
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
