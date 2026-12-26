/**
 * Shared money: one amount a day for several campaigns. Two systems stand behind the one list of the Budget Manager, and
 * neither is changed here:
 *
 *   amazon   BudgetPool: Amazon campaigns only. Its engine moves money by itself when the pool is on and not in dry run
 *            (jobs/budget-pool-rebalance), by fixed parts, by profit, or by old stock.
 *   across   CampaignBudget: campaigns of any channel. Nothing runs it: it moves money only when a person presses, by fixed
 *            parts, by profit, or by sales for each euro.
 *
 *   poolBoard     both as one list, with their campaigns named as every other page names them
 *   poolLook      what one of them would share now; nothing is written
 *   poolHistory   what it moved, or would have moved
 *   savePool      a new one, or a changed one, with its campaigns, in one request
 */
import { adsPlaceId } from '@nexus/shared/ads-places'
import prisma from '../../../db.js'
import { patchBudgetPool } from '../ads-engine-settings.service.js'
import { deleteBudgetPool } from '../ads-budget-pool.service.js'
import { adsMarketCode } from '../ads-markets.service.js'
import { computeRebalance, type ProposedAllocation } from '../budget-pool-rebalancer.service.js'
import { ebayMarketCode } from '../places/ebay.js'
import { limitAcosOf, writeRule, type NoWrite } from './shared.js'

export type PoolSystem = 'amazon' | 'across'
/** fixed: the parts a person typed · earn: more to what earns · stock: more to old stock · sell: more to what sells */
export type PoolHow = 'fixed' | 'earn' | 'stock' | 'sell'
/** hand: it moves money, but only when a person presses. */
export type PoolMode = 'OFF' | 'WATCH' | 'AUTO' | 'HAND'

const HOW: Readonly<Record<string, PoolHow>> = { STATIC: 'fixed', PROFIT_WEIGHTED: 'earn', URGENCY_WEIGHTED: 'stock', ROAS_WEIGHTED: 'sell' }
const STRATEGY: Readonly<Record<PoolHow, string>> = { fixed: 'STATIC', earn: 'PROFIT_WEIGHTED', stock: 'URGENCY_WEIGHTED', sell: 'ROAS_WEIGHTED' }
/** What each system can do. The rest is shown as closed, never moved to the other system. */
export const POOL_HOWS: Readonly<Record<PoolSystem, readonly PoolHow[]>> = { amazon: ['earn', 'stock', 'fixed'], across: ['earn', 'sell', 'fixed'] }
const modeOf = (system: PoolSystem, p: { enabled: boolean; dryRun: boolean }): PoolMode => (!p.enabled ? 'OFF' : p.dryRun ? 'WATCH' : system === 'amazon' ? 'AUTO' : 'HAND')
const flagsOf = (mode: PoolMode) => ({ enabled: mode !== 'OFF', dryRun: mode === 'OFF' || mode === 'WATCH' })
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100), DAY = 86_400_000
/** `a:<id>` or `x:<id>`: which system, and its own id. */
export const poolKey = (system: PoolSystem, id: string) => `${system === 'amazon' ? 'a' : 'x'}:${id}`
export const readPoolKey = (key: string): { system: PoolSystem; id: string } | null => { const m = /^([ax]):(.+)$/.exec(key); return m ? { system: m[1] === 'a' ? 'amazon' : 'across', id: m[2]! } : null }

export interface PoolCampaign {
  /** The line of the pool. */
  partId: string
  /** The campaign's id in Nexus, as on every page; null: the campaign is gone. */
  campaignId: string | null
  name: string
  channel: string
  market: string | null
  place: string | null
  status: string
  budgetCents: number
  sharePct: number
  /** Never under, never over, inside this pool. */
  leastCents: number
  mostCents: number | null
  /** The campaign's own lowest and highest. */
  minCents: number | null
  maxCents: number | null
  limitAcosPct: number | null
  noWrite: NoWrite | null
}
export interface Pool {
  key: string
  system: PoolSystem
  name: string
  currency: string
  dayCents: number
  how: PoolHow
  hows: readonly PoolHow[]
  mode: PoolMode
  restMinutes: number
  mostPct: number
  lastLookAt: string | null
  madeAt: string
  /** Looks of 7 days that moved money, and looks that would have (it only watched). */
  moved7d: number
  would7d: number
  campaigns: PoolCampaign[]
}

export async function poolBoard(now: Date = new Date()): Promise<{ pools: Pool[] }> {
  const week = { gte: new Date(now.getTime() - 7 * DAY) }
  const [own, across, ran, ranAcross, mayWrite] = await Promise.all([
    prisma.budgetPool.findMany({ include: { allocations: { orderBy: { id: 'asc' } } } }),
    prisma.campaignBudget.findMany({ where: { scope: 'POOL' }, include: { allocations: { orderBy: { id: 'asc' }, include: { campaign: { select: { id: true, name: true, channel: true, status: true, budgetCents: true, links: { select: { externalId: true, marketplace: true } } } } } } } }),
    prisma.budgetPoolRebalance.groupBy({ by: ['budgetPoolId', 'dryRun'], where: { createdAt: week, totalShiftCents: { gt: 0 } }, _count: { _all: true } }),
    prisma.campaignBudgetRebalance.groupBy({ by: ['budgetId', 'dryRun'], where: { createdAt: week, totalShiftCents: { gt: 0 } }, _count: { _all: true } }),
    writeRule(),
  ])
  const shopIds = [...new Set(across.flatMap((b) => b.allocations.flatMap((a) => a.campaign.links.flatMap((l) => (l.externalId ? [l.externalId] : [])))))]
  const [campaigns, ebay] = await Promise.all([
    prisma.campaign.findMany({
      where: { OR: [{ id: { in: own.flatMap((p) => p.allocations.flatMap((a) => (a.campaignId ? [a.campaignId] : []))) } }, ...(shopIds.length ? [{ externalCampaignId: { in: shopIds } }] : [])] },
      select: { id: true, name: true, marketplace: true, status: true, dailyBudget: true, externalCampaignId: true, minBudgetCents: true, maxBudgetCents: true, liveBidWritesEnabled: true },
    }),
    prisma.ebayCampaign.findMany({ where: { externalCampaignId: { in: shopIds } }, select: { id: true, name: true, marketplace: true, status: true, dailyBudget: true, externalCampaignId: true } }),
  ])
  const limits = await limitAcosOf(campaigns), byId = new Map(campaigns.map((c) => [c.id, c] as const)), byShop = new Map(campaigns.map((c) => [c.externalCampaignId, c] as const)), ebayBy = new Map(ebay.map((c) => [c.externalCampaignId, c] as const))
  const part = (a: { id: string; targetSharePct: unknown; minDailyBudgetCents: number; maxDailyBudgetCents: number | null }) => ({ partId: a.id, sharePct: Number(a.targetSharePct), leastCents: a.minDailyBudgetCents, mostCents: a.maxDailyBudgetCents })
  const amazon = (a: Parameters<typeof part>[0], c: (typeof campaigns)[number] | undefined, name: string, market: string | null): PoolCampaign => {
    const code = adsMarketCode(c?.marketplace ?? market) || null
    return { ...part(a), campaignId: c?.id ?? null, name: c?.name ?? name, channel: 'AMAZON', market: code, place: code && adsPlaceId('AMAZON', code), status: String(c?.status ?? 'ARCHIVED'), budgetCents: cents(c?.dailyBudget), minCents: c?.minBudgetCents ?? null, maxCents: c?.maxBudgetCents ?? null, limitAcosPct: (c && limits.get(c.id)) ?? null, noWrite: c ? mayWrite(c) : null }
  }
  const ran7 = (rows: ReadonlyArray<{ dryRun: boolean; _count: { _all: number } }>, dry: boolean) => rows.filter((r) => r.dryRun === dry).reduce((n, r) => n + r._count._all, 0)
  const base = (system: PoolSystem, p: { id: string; name: string; currency: string; strategy: string; enabled: boolean; dryRun: boolean; coolDownMinutes: number; maxShiftPerRebalancePct: number; lastRebalancedAt: Date | null; createdAt: Date }) => ({
    key: poolKey(system, p.id), system, name: p.name, currency: p.currency, how: HOW[p.strategy] ?? 'fixed', hows: POOL_HOWS[system], mode: modeOf(system, p),
    restMinutes: p.coolDownMinutes, mostPct: p.maxShiftPerRebalancePct, lastLookAt: p.lastRebalancedAt?.toISOString() ?? null, madeAt: p.createdAt.toISOString(),
  })
  const pools: Pool[] = [
    ...own.map((p) => { const r = ran.filter((x) => x.budgetPoolId === p.id); return { ...base('amazon', p), dayCents: p.totalDailyBudgetCents, moved7d: ran7(r, false), would7d: ran7(r, true), campaigns: p.allocations.map((a) => amazon(a, a.campaignId ? byId.get(a.campaignId) : undefined, 'A campaign that is gone', a.marketplace)) } }),
    ...across.map((p) => {
      const r = ranAcross.filter((x) => x.budgetId === p.id)
      return { ...base('across', p), dayCents: p.totalDailyCents, moved7d: ran7(r, false), would7d: ran7(r, true), campaigns: p.allocations.map((a): PoolCampaign => {
        const shop = a.campaign.links.find((l) => l.externalId)?.externalId ?? ''
        if (a.campaign.channel === 'AMAZON') return amazon(a, byShop.get(shop), a.campaign.name, a.marketplace)
        const e = ebayBy.get(shop), market = ebayMarketCode(e?.marketplace ?? a.marketplace), channel = String(a.campaign.channel)
        return { ...part(a), campaignId: e?.id ?? null, name: e?.name ?? a.campaign.name, channel, market, place: market && adsPlaceId(channel, market), status: e?.status ?? String(a.campaign.status), budgetCents: e ? cents(e.dailyBudget) : a.campaign.budgetCents ?? 0, minCents: null, maxCents: null, limitAcosPct: null, noWrite: null }
      }) }
    }),
  ]
  const order: Record<PoolMode, number> = { AUTO: 0, HAND: 1, WATCH: 2, OFF: 3 }
  return { pools: pools.sort((a, b) => order[a.mode] - order[b.mode] || a.name.localeCompare(b.name)) }
}

// ── what it would share now ─────────────────────────────────────────────────────────────

/** least · most: the limit inside the pool holds it · step: the biggest move of one look · held: somebody else holds the budget */
export type PoolClamp = 'least' | 'most' | 'step' | 'held'
export interface PoolLook {
  /** off: it is off, so nothing is worked out. nothing: no profit, no old stock or no sale is known, so it would move nothing. */
  dead: 'off' | 'empty' | 'nothing' | null
  parts: Array<{ partId: string; nextCents: number; clamp: PoolClamp | null; heldBy: string | null }>
}
const CLAMP: Readonly<Record<NonNullable<ProposedAllocation['clampedReason']>, PoolClamp>> = { floor: 'least', hard_floor: 'least', ceiling: 'most', max_shift_pct: 'step' }

export async function poolLook(key: string): Promise<PoolLook | null> {
  const at = readPoolKey(key); if (!at) return null
  if (at.system === 'amazon') {
    const o = await computeRebalance({ poolId: at.id, triggeredBy: 'user:look', ignoreCoolDown: true })
    if (o.skipped === 'pool_not_found') return null
    if (o.skipped) return { dead: o.skipped === 'no_allocations' ? 'empty' : 'off', parts: [] }
    // The engine says it in one of its warnings; a pool with fixed parts always has something to share by.
    return { dead: o.warnings.some((w) => /weight sum is 0/.test(w)) ? 'nothing' : null, parts: o.proposed.map((p) => ({ partId: p.allocationId, nextCents: p.proposedBudgetCents, clamp: p.heldBy ? 'held' : p.clampedReason ? CLAMP[p.clampedReason] : null, heldBy: p.heldBy ?? null })) }
  }
  const budget = await prisma.campaignBudget.findUnique({ where: { id: at.id }, select: { id: true, _count: { select: { allocations: true } } } })
  if (!budget) return null
  if (!budget._count.allocations) return { dead: 'empty', parts: [] }
  const { computeRebalance: across } = await import('../../marketing/marketing-budget.service.js')
  const o = await across(at.id)
  return { dead: null, parts: o.proposals.map((p) => ({ partId: p.allocationId, nextCents: p.proposedCents, clamp: o.capped ? 'step' : p.proposedCents === p.minCents && p.shiftCents !== 0 ? 'least' : p.maxCents != null && p.proposedCents === p.maxCents ? 'most' : null, heldBy: null })) }
}

export interface PoolHistoryLine { id: string; at: string; by: 'you' | 'nexus'; sent: boolean; movedCents: number; moves: Array<{ name: string; fromCents: number; toCents: number }> }
export async function poolHistory(key: string, take = 50): Promise<{ items: PoolHistoryLine[] } | null> {
  const at = readPoolKey(key); if (!at) return null
  const rows: Array<{ id: string; createdAt: Date; triggeredBy: string; appliedAt: Date | null; totalShiftCents: number; outputs: unknown }> = at.system === 'amazon'
    ? await prisma.budgetPoolRebalance.findMany({ where: { budgetPoolId: at.id }, orderBy: { createdAt: 'desc' }, take })
    : await prisma.campaignBudgetRebalance.findMany({ where: { budgetId: at.id }, orderBy: { createdAt: 'desc' }, take })
  type Out = { campaignId?: string | null; campaignName?: string; oldBudgetCents?: number; proposedBudgetCents?: number; currentCents?: number; proposedCents?: number; shiftCents?: number }
  const outs = rows.map((r) => { const o = r.outputs; return (Array.isArray(o) ? o : ((o as { proposed?: unknown } | null)?.proposed ?? [])) as Out[] })
  const ids = [...new Set(outs.flat().flatMap((o) => (o.campaignId && !o.campaignName ? [o.campaignId] : [])))]
  const name = new Map((ids.length ? await prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((c) => [c.id, c.name]))
  return { items: rows.map((r, i) => ({
    id: r.id, at: r.createdAt.toISOString(), by: r.triggeredBy.startsWith('user:') && !r.triggeredBy.startsWith('user:cron') ? 'you' : 'nexus', sent: r.appliedAt != null, movedCents: r.totalShiftCents,
    moves: outs[i]!.filter((o) => (o.shiftCents ?? 0) !== 0).map((o) => ({ name: o.campaignName ?? name.get(o.campaignId ?? '') ?? 'A campaign that is gone', fromCents: o.oldBudgetCents ?? o.currentCents ?? 0, toCents: o.proposedBudgetCents ?? o.proposedCents ?? 0 })),
  })) }
}

// ── writes: what is saved for a pool. No budget moves here ────────────────────────────────

export interface PoolSave {
  key?: string
  name: string
  currency: string
  dayCents: number
  how: PoolHow
  mode: PoolMode
  restMinutes: number
  mostPct: number
  campaigns: Array<{ id: string; channel: string; sharePct: number; leastCents: number; mostCents: number | null }>
}
export type Saved = { ok: true; key: string } | { ok: false; error: string }
class Refused extends Error {}

/** A pool only of Amazon campaigns runs by itself; one more channel, or "more to what sells", is the other system. */
export const systemFor = (p: Pick<PoolSave, 'how' | 'campaigns'>): PoolSystem => (p.how === 'sell' || p.campaigns.some((c) => c.channel !== 'AMAZON') ? 'across' : 'amazon')

export async function savePool(p: PoolSave, by: string): Promise<Saved> {
  const at = p.key ? readPoolKey(p.key) : null
  if (p.key && !at) return { ok: false, error: 'This shared money is not there any more.' }
  const system = at?.system ?? systemFor(p)
  if (!POOL_HOWS[system].includes(p.how)) return { ok: false, error: system === 'amazon' ? 'Shared money of Amazon alone cannot share by sales. Pick another way.' : 'Shared money over two shops cannot share by old stock. Pick another way.' }
  if (system === 'amazon' && p.campaigns.some((c) => c.channel !== 'AMAZON')) return { ok: false, error: 'This shared money is for Amazon campaigns only. Make a new one for campaigns of two shops.' }
  if (system === 'across' && p.mode === 'AUTO') return { ok: false, error: 'Over two shops Nexus does not move money alone.' }
  if (system === 'amazon' && p.mode === 'HAND') return { ok: false, error: 'Shared money of Amazon alone is Off, Watch or Auto.' }
  try {
    const id = system === 'amazon' ? await saveAmazon(at?.id ?? null, p, by) : await saveAcross(at?.id ?? null, p, by)
    return { ok: true, key: poolKey(system, id) }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message }
    if (/Unique constraint/.test((e as Error).message)) return { ok: false, error: 'One of these campaigns is in another shared money. Nothing is saved.' }
    throw e
  }
}
const data = (p: PoolSave) => ({ name: p.name, currency: p.currency, strategy: STRATEGY[p.how], coolDownMinutes: p.restMinutes, maxShiftPerRebalancePct: p.mostPct, ...flagsOf(p.mode) })
const partOf = (c: PoolSave['campaigns'][number]) => ({ targetSharePct: c.sharePct, minDailyBudgetCents: c.leastCents, maxDailyBudgetCents: c.mostCents })

async function saveAmazon(id: string | null, p: PoolSave, by: string): Promise<string> {
  const found = await prisma.campaign.findMany({ where: { id: { in: p.campaigns.map((c) => c.id) } }, select: { id: true, marketplace: true } }), market = new Map(found.map((c) => [c.id, c.marketplace]))
  const gone = p.campaigns.find((c) => !market.get(c.id))
  if (gone) throw new Refused('A campaign you picked is not there any more. Nothing is saved.')
  return prisma.$transaction(async (tx) => {
    const pool = id
      ? await tx.budgetPool.update({ where: { id }, data: { ...data(p), totalDailyBudgetCents: p.dayCents }, select: { id: true } }).catch(() => { throw new Refused('This shared money is not there any more.') })
      : await tx.budgetPool.create({ data: { ...data(p), totalDailyBudgetCents: p.dayCents, createdBy: by }, select: { id: true } })
    await tx.budgetPoolAllocation.deleteMany({ where: { budgetPoolId: pool.id, OR: [{ campaignId: null }, { campaignId: { notIn: p.campaigns.map((c) => c.id) } }] } })
    const has = new Map((await tx.budgetPoolAllocation.findMany({ where: { budgetPoolId: pool.id }, select: { id: true, campaignId: true } })).map((a) => [a.campaignId, a.id]))
    for (const c of p.campaigns) {
      if (has.has(c.id)) await tx.budgetPoolAllocation.update({ where: { id: has.get(c.id)! }, data: partOf(c) })
      else await tx.budgetPoolAllocation.create({ data: { budgetPoolId: pool.id, marketplace: market.get(c.id)!, campaignId: c.id, ...partOf(c) } })
    }
    return pool.id
  })
}

async function saveAcross(id: string | null, p: PoolSave, by: string): Promise<string> {
  // The pages name a campaign by the id of its own channel; this system keeps a copy of each campaign, tied by the shop's id.
  const [amazon, ebay] = await Promise.all([
    prisma.campaign.findMany({ where: { id: { in: p.campaigns.filter((c) => c.channel === 'AMAZON').map((c) => c.id) } }, select: { id: true, externalCampaignId: true } }),
    prisma.ebayCampaign.findMany({ where: { id: { in: p.campaigns.filter((c) => c.channel === 'EBAY').map((c) => c.id) } }, select: { id: true, externalCampaignId: true } }),
  ])
  const shop = new Map([...amazon, ...ebay].map((c) => [c.id, c.externalCampaignId]))
  const links = await prisma.marketingCampaignLink.findMany({ where: { externalId: { in: [...shop.values()].filter((v): v is string => !!v) } }, select: { externalId: true, marketplace: true, campaign: { select: { id: true, channel: true } } } })
  const copy = p.campaigns.map((c) => { const l = links.find((x) => x.externalId === shop.get(c.id) && x.campaign.channel === c.channel); if (!l) throw new Refused('Nexus copies the campaigns once a night, and one of these is not copied yet. Try again tomorrow. Nothing is saved.'); return { ...c, copyId: l.campaign.id, marketplace: l.marketplace } })
  return prisma.$transaction(async (tx) => {
    const budget = id
      ? await tx.campaignBudget.update({ where: { id }, data: { ...data(p), totalDailyCents: p.dayCents }, select: { id: true } }).catch(() => { throw new Refused('This shared money is not there any more.') })
      : await tx.campaignBudget.create({ data: { ...data(p), totalDailyCents: p.dayCents, scope: 'POOL', createdBy: by }, select: { id: true } })
    await tx.campaignBudgetAllocation.deleteMany({ where: { budgetId: budget.id, campaignId: { notIn: copy.map((c) => c.copyId) } } })
    const has = new Map((await tx.campaignBudgetAllocation.findMany({ where: { budgetId: budget.id }, select: { id: true, campaignId: true } })).map((a) => [a.campaignId, a.id]))
    for (const c of copy) {
      if (has.has(c.copyId)) await tx.campaignBudgetAllocation.update({ where: { id: has.get(c.copyId)! }, data: partOf(c) })
      else await tx.campaignBudgetAllocation.create({ data: { budgetId: budget.id, campaignId: c.copyId, channel: c.channel as never, marketplace: c.marketplace, ...partOf(c) } })
    }
    return budget.id
  })
}

/** Off, Watch, Auto (or By hand) for one of them: only the two flags. */
export async function setPoolMode(key: string, mode: PoolMode): Promise<Saved | null> {
  const at = readPoolKey(key); if (!at) return null
  if (at.system === 'across' ? mode === 'AUTO' : mode === 'HAND') return { ok: false, error: at.system === 'across' ? 'Over two shops Nexus does not move money alone.' : 'Shared money of Amazon alone is Off, Watch or Auto.' }
  const done = at.system === 'amazon' ? await patchBudgetPool(at.id, flagsOf(mode)) : await prisma.campaignBudget.update({ where: { id: at.id }, data: flagsOf(mode), select: { id: true } }).catch(() => null)
  return done ? { ok: true, key } : null
}

/** The shared money goes; every campaign keeps the budget it has. */
export async function removePool(key: string): Promise<{ ok: true } | null> {
  const at = readPoolKey(key); if (!at) return null
  const done = at.system === 'amazon' ? await deleteBudgetPool(at.id) : await prisma.campaignBudget.delete({ where: { id: at.id }, select: { id: true } }).then(() => true, () => false)
  return done ? { ok: true } : null
}
