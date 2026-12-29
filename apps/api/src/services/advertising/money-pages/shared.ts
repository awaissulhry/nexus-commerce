/**
 * What the reads of the Budgets and Placements pages share: whether Nexus may change a campaign (and why not), the money of
 * its market, what its product earns up to, the names of who moved something, and the money keys of the answers.
 */
import prisma from '../../../db.js'
import { adsMarketCode, adsMarketLists } from '../ads-markets.service.js'
import { taxPair, type LimitForAds } from '../../ads-core/left-for-ads.js'
import { breakevenByProduct, togetherOf } from '../ads-target-acos.service.js'
import { marketCurrency, marketCurrencyRows } from '../../pim/market-currency.js'
import { adProductOf } from '@nexus/shared/ads-ad-product'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import type { MoverKind } from './pure.js'

/** Money keys of these answers the shared registry does not name. */
export const MONEY_PAGES_KEYS = [
  'budgetCents', 'ownBudgetCents', 'startCents', 'minCents', 'maxCents', 'setCents', 'beforeCents', 'dailyBudget', 'nextCents', 'spendCents', 'salesCents', 'middleBidCents', 'limitAcosPct', 'acosPct', 'normalCents', 'fromCents', 'toCents', 'exampleBidCents',
  'dailySpendCents', 'settingsLimitCents', 'todayCents', 'leftCents', 'limitCents', 'dayCents', 'leastCents', 'mostCents', 'movedCents', 'atCents', 'moreCents',
] as const

export type Program = 'sp' | 'sb' | 'sd'
export const programOf = (c: { adProduct: string | null; type: unknown }): Program => {
  const p = adProductOf({ adProduct: c.adProduct, type: c.type == null ? null : String(c.type) } as never)
  return p === 'SPONSORED_BRANDS' ? 'sb' : p === 'SPONSORED_DISPLAY' ? 'sd' : 'sp'
}

/** `read`: the whole market is only read; `closed`: this campaign is closed for Nexus. */
export interface NoWrite { kind: 'read' | 'closed'; why: string }
export type MayWrite = (c: { marketplace: string | null; liveBidWritesEnabled: boolean }) => NoWrite | null
export async function writeRule(): Promise<MayWrite> {
  const lists = await adsMarketLists({ currency: false })
  const why = new Map(lists.markets.map((m) => [m.code, m.whyNoWrite]))
  return (c) => {
    const market = adsMarketCode(c.marketplace)
    if (!market) return { kind: 'read', why: 'This campaign has no market, so Nexus changes nothing there.' }
    const closed = why.has(market) ? why.get(market)! : `No Amazon Ads account of ${market} is connected, so Nexus changes nothing there.`
    if (closed) return { kind: 'read', why: closed }
    return c.liveBidWritesEnabled ? null : { kind: 'closed', why: 'Nexus is not let into this campaign: changes are switched off for it.' }
  }
}

export async function currencyOf(): Promise<(marketplace: string | null) => string | null> {
  const rows = await marketCurrencyRows('AMAZON')
  return (marketplace) => { try { return marketCurrency('AMAZON', adsMarketCode(marketplace), rows) } catch { return null } }
}

/**
 * Up to which ACoS a campaign earns: the break-even of the products it advertises (30 days, their real costs), the bigger
 * seller counting more. A campaign without a product with a known cost is absent: not known is not zero.
 */
export async function limitsOf(campaigns: ReadonlyArray<{ id: string; marketplace: string | null }>): Promise<Map<string, LimitForAds>> {
  const out = new Map<string, LimitForAds>()
  if (!campaigns.length) return out
  const marketOf = new Map(campaigns.map((c) => [c.id, c.marketplace]))
  const ads = await prisma.adProductAd.findMany({ where: { productId: { not: null }, adGroup: { campaignId: { in: [...marketOf.keys()] } } }, select: { productId: true, adGroup: { select: { campaignId: true } } } })
  const products = new Map<string, Set<string>>()
  for (const a of ads) products.set(a.adGroup.campaignId, (products.get(a.adGroup.campaignId) ?? new Set()).add(a.productId!))
  const byMarket = new Map<string, Set<string>>()
  for (const [id, ps] of products) { const m = marketOf.get(id); if (m) { const s = byMarket.get(m) ?? new Set<string>(); ps.forEach((p) => s.add(p)); byMarket.set(m, s) } }
  const even = new Map(await Promise.all([...byMarket].map(async ([m, ps]) => [m, await breakevenByProduct([...ps], [m, ...(adsMarketCode(m) ? [adsMarketCode(m)!] : [])])] as const)))
  for (const [id, ps] of products) {
    const limit = togetherOf([...ps].flatMap((p) => even.get(marketOf.get(id) ?? '')?.get(p) ?? []))
    if (limit) out.set(id, limit)
  }
  return out
}

/** One of them as an answer names it: the number in force, and both beside it. */
export function limitAnswer(l: LimitForAds | undefined): { limitAcosPct: number | null; limitAcosTax?: AdsTaxPair } {
  const pct = (x: number) => Math.round(x * 1000) / 10, tax = l && taxPair(l, pct)
  return { limitAcosPct: l ? pct(l.inForce) : null, ...(tax ? { limitAcosTax: tax } : {}) }
}

/** Only the number in force, in percent. */
export async function limitAcosOf(campaigns: ReadonlyArray<{ id: string; marketplace: string | null }>): Promise<Map<string, number>> {
  return new Map([...(await limitsOf(campaigns))].map(([id, l]) => [id, limitAnswer(l).limitAcosPct!]))
}

/** The names of the rules, budget schedules and hourly plans behind a list of movers. */
export async function moverNames(movers: ReadonlyArray<{ kind: MoverKind; id: string | null }>): Promise<Map<string, string>> {
  const ids = (kind: MoverKind) => [...new Set(movers.flatMap((m) => (m.kind === kind && m.id ? [m.id] : [])))]
  const [rules, schedules, plans] = [ids('rule'), ids('schedule'), ids('plan')]
  const [r, s, p] = await Promise.all([
    rules.length ? prisma.automationRule.findMany({ where: { id: { in: rules } }, select: { id: true, name: true } }) : [],
    schedules.length ? prisma.budgetSchedule.findMany({ where: { id: { in: schedules } }, select: { id: true, name: true } }) : [],
    plans.length ? prisma.adSchedule.findMany({ where: { id: { in: plans } }, select: { id: true, name: true } }) : [],
  ])
  return new Map([...r, ...s, ...p].map((x) => [x.id, x.name]))
}
/** The names of the persons behind these actors (`user:<id>`). */
export async function peopleNames(actors: ReadonlyArray<string | null>): Promise<Map<string, string>> {
  const users = [...new Set(actors.flatMap((a) => (a?.startsWith('user:') ? [a.slice(5)] : [])))]
  const rows = users.length ? await prisma.userProfile.findMany({ where: { id: { in: users } }, select: { id: true, displayName: true } }) : []
  return new Map(rows.filter((r) => r.displayName).map((r) => [`user:${r.id}`, r.displayName]))
}
