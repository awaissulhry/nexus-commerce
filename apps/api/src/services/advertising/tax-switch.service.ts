/**
 * The two switches "take the sales tax out of what a sale leaves for ads", one for Amazon and one for eBay (ads-core/market-tax.ts
 * reads them, ads-core/left-for-ads.ts counts).
 *
 *   state   on or off, since when and by whom, the last press, and which markets keep the number of today although it is on
 *   look    what changes at the first look: what takes the number by itself, how many products get a lower one, the ten that
 *           change most; for eBay the rates over the limit, and before "off" the rates that rules lowered meanwhile
 *   press   on only for the look the person saw (`seen`): something else stands there now, so nothing is switched and the new look
 *           comes back. Off always, at once. The switch and its line in the log are written together or not at all.
 *
 * eBay's limits are stored, so a press writes them again at once; Amazon's are worked out at each reading.
 */
import { createHash } from 'node:crypto'
import { taxOffSays, taxSwitchSays, type AdsTaxLine, type AdsTaxLook, type AdsTaxMarket, type AdsTaxMover, type AdsTaxPressed, type AdsTaxShop, type AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { EBAY_MANAGED_STATUSES } from '../ads-core/campaign-status.js'
import { listingLimit, rebuildEbayListingEconomics } from '../ads-core/ebay-margin.js'
import { taxPair, type LimitForAds } from '../ads-core/left-for-ads.js'
import { openTax, taxMarket, type TaxView } from '../ads-core/market-tax.js'
import { AUTOMATION_ACTOR, stepDownForTax } from '../marketing/ebay-ads-automation.service.js'
import { flushAdsCache } from './ads-cache.js'
import { getAutomationState } from './ads-automation-state.service.js'
import { personOf } from './ads-control-changes.service.js'
import { adsMarketLists } from './ads-markets.service.js'
import { breakevenByProduct } from './ads-target-acos.service.js'
import { brainOwnedCampaignIds } from './bid-brain/live.js'

const MOST = 10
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

type Found = Pick<AdsTaxLook, 'movers' | 'counts' | 'most' | 'lowered' | 'says'>
const isLower = (l: LimitForAds) => l.withoutTax != null && l.withoutTax < l.today - 0.0005
const fall = (l: LimitForAds) => (l.withoutTax == null ? 0 : l.today - l.withoutTax)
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

async function amazonFound(markets: readonly AdsTaxMarket[]): Promise<Found> {
  const [{ movers, accountTarget }, ads] = await Promise.all([
    amazonMovers(),
    prisma.adProductAd.findMany({ where: { productId: { not: null }, adGroup: { campaign: { status: { not: 'ARCHIVED' } } } }, select: { productId: true, adGroup: { select: { campaign: { select: { marketplace: true } } } } } }),
  ])
  const advertised = new Map<string, Set<string>>()
  for (const a of ads) { const m = taxMarket('AMAZON', a.adGroup.campaign.marketplace); advertised.set(m, (advertised.get(m) ?? new Set()).add(a.productId!)) }
  const lines = (await Promise.all(markets.map(async ({ market, state }) => {
    const limits = await breakevenByProduct([...(advertised.get(taxMarket('AMAZON', market)) ?? [])], market === 'UK' ? ['UK', 'GB'] : [market])
    return [...limits].filter(([, x]) => isLower(x.limit)).map(([id, x]) => ({ id, market, state, limit: x.limit }))
  }))).flat()
  const now = lines.filter((l) => l.state === 'works'), most = [...(now.length ? now : lines)].sort(by((l) => fall(l.limit), (l) => l.id)).slice(0, MOST)
  const names = new Map((await prisma.product.findMany({ where: { id: { in: most.map((l) => l.id) } }, select: { id: true, name: true, sku: true } })).map((p) => [p.id, p]))
  const auto = movers.filter((m) => m.mode === 'auto').length
  return {
    movers, counts: { lower: now.length, toZero: now.filter((l) => l.limit.withoutTax === 0).length, waits: lines.length - now.length },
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

// The ads are the ones that the rules change (ebay-ads-automation.service.ts): also those of a paused campaign.
async function ebayFound(tax: TaxView, since: Date | null): Promise<Found> {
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
    ...rules.filter((r) => EBAY_TAKES.has(String((r.action as { type?: unknown } | null)?.type))).map((r): AdsTaxMover => ({ kind: 'rule', id: r.id, name: r.name, mode: stopped ? 'stopped' : state.globalMode === 'AUTO' && r.mode === 'AUTOPILOT' ? 'auto' : 'ask' })),
    ...searches.map((s): AdsTaxMover => ({ kind: 'rate_search', id: s.id, name: s.campaign.name, mode: stopped ? 'stopped' : 'ask' })),
  ]
  const at = (market: string, item: string) => `${taxMarket('EBAY', market)}|${item}`, rate = new Map<string, number>()
  for (const a of ads) { const r = asText(a.bidPercentage ?? a.campaign.bidPercentage), key = at(a.campaign.marketplace, a.listingId!); if (r != null) rate.set(key, Math.max(rate.get(key) ?? 0, r)) }
  const lines = rows.flatMap((r) => {
    const key = at(r.marketplace, r.itemId), limit = listingLimit({ marketplace: r.marketplace, grossCents: r.priceCents!, costsCents: r.cogsCents! + (r.ebayFeesCents ?? 0) + (r.shippingCostCents ?? 0) }, tax)
    return limit && rate.has(key) ? [{ item: r.itemId, market: taxMarket('EBAY', r.marketplace), limit, rate: rate.get(key)! }] : []
  })
  const now = lines.filter((l) => isLower(l.limit)), over = (l: (typeof lines)[number], limit: number | null) => limit != null && l.rate > pct(limit)
  // The rates that must come down first, the ones most over the new limit on top; then the limits that fall most.
  const most = [...now].sort((a, b) => Number(over(b, b.limit.withoutTax)) - Number(over(a, a.limit.withoutTax)) || (over(a, a.limit.withoutTax) ? b.rate - pct(b.limit.withoutTax!) - (a.rate - pct(a.limit.withoutTax!)) : fall(b.limit) - fall(a.limit)) || a.item.localeCompare(b.item)).slice(0, MOST)
  const titles = await titlesOf(most.map((l) => l.item))
  return {
    movers, lowered: lowered ?? undefined,
    counts: { lower: now.length, toZero: now.filter((l) => l.limit.withoutTax === 0).length, waits: lines.filter((l) => l.limit.withoutTax == null).length, ratesOverToday: lines.filter((l) => over(l, l.limit.today)).length, ratesOverThen: lines.filter((l) => over(l, l.limit.withoutTax ?? l.limit.today)).length },
    most: most.map((l): AdsTaxLine => ({ id: `${l.market}:${l.item}`, name: titles.get(l.item) ?? l.item, code: l.item, market: l.market, limitTax: taxPair(l.limit, pct), ratePct: l.rate, firstRatePct: over(l, l.limit.withoutTax) ? stepDownForTax(l.rate, Math.max(2, Math.floor(l.limit.withoutTax! * 1000) / 10), l.rate) : null })),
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

export async function taxLook(shop: AdsTaxShop, to: 'on' | 'off'): Promise<AdsTaxLook> {
  const [tax, row] = await Promise.all([openTax(shop), rowOf(shop)]), markets = await marketsOf(shop, tax)
  const found = shop === 'AMAZON' ? await amazonFound(markets) : await ebayFound(tax, to === 'off' ? row?.taxOutAt ?? null : null)
  const says = to === 'on' ? [...taxSwitchSays({ shop, on: false, markets }), ...found.says] : taxOffSays(shop, found.lowered?.count ?? 0)
  // What a person decides on: the markets, who acts and how, how many. Not the ten lines: their numbers move with each sale.
  const seen = createHash('sha256').update(JSON.stringify([shop, to, markets, found.movers, found.counts])).digest('hex').slice(0, 24)
  return { shop, to, seen, markets, ...found, says }
}

// ── the press ─────────────────────────────────────────────────────────────────────────────────────────

/** Not switched: what the person saw is not what stands there now. */
export interface TaxRefused { ok: false; error: string; look: AdsTaxLook }

export async function pressTaxSwitch(shop: AdsTaxShop, want: { on: boolean; seen?: string | null }, by: string): Promise<AdsTaxPressed | TaxRefused> {
  const stands = (await rowOf(shop))?.taxOutAt != null
  if (stands === want.on) return { ok: true, changed: false, switch: await readTaxSwitch(shop), says: [] }
  // "Off" does not wait for its look: when that cannot be read, the switch still turns off.
  const look = await (want.on ? taxLook(shop, 'on') : taxLook(shop, 'off').catch((e: unknown) => {
    logger.warn('[ads-tax] what "off" leaves could not be read', { error: e instanceof Error ? e.message : String(e) })
    return null
  }))
  if (want.on && look && want.seen !== look.seen) {
    return { ok: false, look, error: want.seen ? 'Something changed since you read what this does. Look at it again, then switch it on.' : 'Look first at what this changes, then switch it on.' }
  }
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
        amazonResponseStatus: 'SUCCESS', evidence: { metric: 'operator_autonomy', note: `${shop}: ${want.on ? 'without the tax' : 'with the tax in it'}`, ...(look ? { counts: look.counts, markets: look.markets.map((m) => `${m.market} ${m.state}`) } : {}) },
      },
    })
    return true
  })
  const words = want.on ? null : look?.says ?? taxOffSays(shop, null), failed: string[] = []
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
