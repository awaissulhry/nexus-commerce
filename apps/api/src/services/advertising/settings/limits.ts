/**
 * Ads settings › Limits: the numbers no rule, plan or helper goes past, of every market in one table. Reads only: a limit is saved by the
 * ads strategy (`/advertising/automation/strategy`), by the raise limits (`/advertising/spend-ceilings`) and by the brakes
 * (`/advertising/automation/thresholds`), where they always were. What holds at a line, and from where, is the answer of the one
 * resolver every engine asks (`ads-strategy/effective.ts`), so the table can never say another number than the one that holds.
 */
import type { AdsLimitRow, AdsLimitsAnswer, AdsLimitValue, AdsRaiseLimit } from '@nexus/shared/ads-settings'
import prisma from '../../../db.js'
import { analyzeBudgetManager, currentMonth } from '../ads-budget-manager.service.js'
import { budgetDayStart } from '@nexus/shared/ads-budget-day'
import { adsMarketLists } from '../ads-markets.service.js'
import { authorisedIncreasesTodayCents } from '../ads-write-gate.js'
import { openStrategy, type EffectiveStrategy } from '../ads-strategy/effective.js'
import { bidPolicies } from '../ads-strategy/load.js'
import { scopeCapsThisMonth, type ScopeCap } from '../ads-strategy/spend.js'
import { peopleOf } from '../today/people.js'
import { FACE_IMAGE_ORDER_BY, FACE_IMAGE_SELECT, pickFaceImage } from '../../product-read-cache.service.js'

const DAYS = 7, LINES = 50
/** What a limit or a brake of a person refused; other refusals (a market that is only read, a shop's own range) are no limit of theirs. */
export const LIMIT_GATES = ['value_cap', 'portfolio_cap_limit', 'daily_cap', 'entity_bounds', 'keyword_protected', 'product_protected', 'spend_ceiling', 'budget_day_move', 'needs_confirmation'] as const

/** A number in force, and the line it comes from (null: this very line). Pure. */
export function valueAt(e: EffectiveStrategy, key: 'targetAcosPct' | 'minBidCents' | 'maxBidCents' | 'maxChangePct', scopeId: string | null, market: string): AdsLimitValue | null {
  const f = e.resolved.fields.get(key)
  if (typeof f?.value !== 'number' || !f.source) return null
  const own = scopeId === null ? f.source.level === 'market' : f.source.scopeId === scopeId
  return { value: f.value, from: own ? null : f.source.level === 'market' ? market : f.source.label.replace(/\s\([A-Z]{2,3}\)$/, '') }
}

interface Read { rows: AdsLimitRow[]; caps: Map<string, ScopeCap> }
async function marketLimits(market: string, currency: string, window: { start: Date; end: Date }, spent: number | undefined): Promise<Read> {
  const [view, older] = await Promise.all([openStrategy(market), bidPolicies(market, [])]), stored = await prisma.adsStrategy.findMany({ where: { channel: 'AMAZON', market }, orderBy: [{ level: 'asc' }, { label: 'asc' }] })
  const caps = (await scopeCapsThisMonth(view, window.start, window.end)).caps, capOf = new Map(caps.map((c) => [c.strategyId, c])), gone = new Map(view.orphans.map((o) => [o.strategyId, o.why]))
  const own = stored.find((r) => r.level === 'MARKET') ?? null, products = stored.filter((r) => r.level === 'PRODUCT'), each = await view.forEachProduct(products.map((r) => r.scopeId))
  const pictures = products.length ? new Map((await prisma.product.findMany({ where: { id: { in: products.map((r) => r.scopeId) } }, select: { id: true, name: true, images: { select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY } } })).map((p) => [p.id, { name: p.name, url: pickFaceImage(p.images) }])) : new Map<string, { name: string; url: string | null }>()
  const line = (r: (typeof stored)[number] | null, level: AdsLimitRow['level'], scopeId: string, e: EffectiveStrategy, month: AdsLimitRow['month']): AdsLimitRow => {
    const key = level === 'MARKET' ? null : scopeId, at = (k: Parameters<typeof valueAt>[1]) => valueAt(e, k, key, market), policy = level === 'MARKET' ? older.find((p) => p.grain === 'MARKET') : null
    return {
      id: level === 'MARKET' ? market : r!.id, market, currency, level, scopeId, name: level === 'MARKET' ? market : pictures.get(scopeId)?.name ?? r!.label.replace(/\s\([A-Z]{2,3}\)$/, ''), imageUrl: pictures.get(scopeId)?.url ?? null, version: r?.version ?? 0, updatedAt: r?.updatedAt.toISOString() ?? null, updatedBy: r?.updatedBy ?? null, stage: level === 'PRODUCT' ? r?.goal ?? null : null,
      targetAcosPct: at('targetAcosPct'), minBidCents: at('minBidCents'), maxBidCents: at('maxBidCents'), maxChangePct: at('maxChangePct'), older: policy && (policy.minBidCents != null || policy.maxBidCents != null) ? { minBidCents: policy.minBidCents, maxBidCents: policy.maxBidCents } : null, month, ...(level === 'MARKET' ? { spentCents: spent ?? 0 } : {}), gone: r ? gone.get(r.id) ?? null : null,
    }
  }
  const cap = own?.monthlySpendCapCents ?? 0, rows = [line(own, 'MARKET', market, view.forMarket(), cap > 0 ? { capCents: cap, spentCents: spent ?? 0, reached: (spent ?? 0) >= cap } : null)]
  for (const r of stored.filter((x) => x.level !== 'MARKET')) {
    const c = capOf.get(r.id), e = r.level === 'CATEGORY' ? await view.forCategory(r.scopeId) : each.get(r.scopeId) ?? view.forMarket()
    rows.push(line(r, r.level as AdsLimitRow['level'], r.scopeId, e, c ? { capCents: c.capCents, spentCents: c.spendCents, reached: c.reached } : null))
  }
  return { rows, caps: capOf }
}

/** The raise limits with what of them is used today, counted as the write gate counts it. */
async function raiseLimits(currencyOf: (market: string | null) => string): Promise<AdsRaiseLimit[]> {
  const all = await prisma.adSpendCeiling.findMany({ orderBy: [{ grain: 'desc' }, { label: 'asc' }] })
  return Promise.all(all.map(async (c): Promise<AdsRaiseLimit> => {
    const where = c.grain === 'CAMPAIGN' ? { id: c.scopeId } : c.grain === 'PORTFOLIO' ? { portfolioId: c.scopeId } : c.grain === 'MARKET' ? { marketplace: c.scopeId } : { adGroups: { some: { productAds: { some: { product: { parentId: c.scopeId } } } } } }
    const campaigns = await prisma.campaign.findMany({ where, select: { id: true, marketplace: true } }), markets = new Set(campaigns.map((x) => x.marketplace)), market = c.grain === 'MARKET' ? c.scopeId : markets.size === 1 ? [...markets][0]! : null
    return { id: c.id, grain: c.grain as AdsRaiseLimit['grain'], scopeId: c.scopeId, label: c.label, market, currency: currencyOf(market), capCents: c.dailyCapCents, usedCents: await authorisedIncreasesTodayCents(campaigns.map((x) => x.id), budgetDayStart(new Date(), market)), enabled: c.enabled, note: c.note }
  }))
}
async function stoppedByLimits(now: Date): Promise<AdsLimitsAnswer['stopped']> {
  const where = { createdAt: { gte: new Date(now.getTime() - DAYS * 86_400_000) }, deniedAt: { in: [...LIMIT_GATES] } }
  const [by, last] = await Promise.all([prisma.adWriteRefusal.groupBy({ by: ['deniedAt'], where, _count: { _all: true } }), prisma.adWriteRefusal.findMany({ where, orderBy: { createdAt: 'desc' }, take: LINES })])
  const ids = [...new Set(last.flatMap((r) => r.campaignId ?? []))], names = new Map(ids.length ? (await prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]) : [])
  const byGate = by.map((b) => ({ by: b.deniedAt, count: b._count._all })).sort((a, b) => b.count - a.count)
  return { days: DAYS, total: byGate.reduce((n, b) => n + b.count, 0), byGate, lines: last.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), by: r.deniedAt, reason: r.reason, market: r.marketplace, campaign: r.campaignId ? { id: r.campaignId, name: names.get(r.campaignId) ?? 'A campaign that is gone' } : null, entityType: r.entityType })) }
}

export async function readLimits(now = new Date()): Promise<AdsLimitsAnswer> {
  const { read, write, markets } = await adsMarketLists({ currency: true }), currency = (m: string | null) => markets.find((x) => x.code === m)?.currency ?? 'EUR', month = currentMonth(), [y, m] = month.split('-').map(Number) as [number, number], start = new Date(Date.UTC(y, m - 1, 1)), end = new Date(Date.UTC(y, m, 1)), unread: string[] = []
  const part = async <T>(what: string, does: () => Promise<T>, else_: T): Promise<T> => { try { return await does() } catch { unread.push(what); return else_ } }
  const budget = await part('What the ads cost this month', () => analyzeBudgetManager({ month, now }), null)
  const perMarket = await Promise.all(read.map((code) => part(`The limits of ${code}`, () => marketLimits(code, currency(code), { start, end }, budget?.rows.find((r) => r.marketplace === code && r.tag === null)?.spendCents), null)))
  const [raises, stopped] = await Promise.all([part('The limits for raising budgets', () => raiseLimits(currency), []), part('What your limits stopped', () => stoppedByLimits(now), { days: DAYS, total: 0, byGate: [], lines: [] })])
  const rows = perMarket.flatMap((x) => x?.rows ?? []), who = await part<(actor: string | null) => string | null>('The names of people', () => peopleOf(rows.map((r) => r.updatedBy)), () => null)
  return {
    markets: read.map((code) => ({ code, currency: currency(code), write: write.includes(code) })), rows: rows.map((r) => ({ ...r, updatedBy: who(r.updatedBy) ?? r.updatedBy })),
    month: { name: month, day: budget?.dayOfMonth ?? Math.min(now.getUTCDate(), 31), days: budget?.daysInMonth ?? new Date(Date.UTC(y, m, 0)).getUTCDate(), through: budget?.dataThrough ?? null }, raises, stopped, unread,
  }
}
