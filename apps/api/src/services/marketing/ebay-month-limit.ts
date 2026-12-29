/**
 * The month limit of eBay, market by market: what a market spent, and the stop when its limit is used up.
 *
 * The stop holds only its own market. There Nexus changes nothing more, and a person neither, as before; the ads go on at eBay. All other
 * markets go on. It stands in `MarketingSpendCeiling.spentAt`, beside the limit, and never in the switch of all eBay
 * (`MarketingAutomationState.halted`): that one is a person's, and nothing here lifts it. The market's own switch (`killSwitch`) neither.
 *
 *   stops         the sum of the month reaches the limit
 *   starts again  the month is over: `spentAt` counts only in its own month, by the same border as the sum (midnight UTC). No job is needed.
 *                 the limit is raised over the sum, or taken away: at once
 *                 a corrected report brings the sum clearly under the limit (CLEARLY_UNDER). Only a little under, it stays: a sum that goes
 *                 up and down by a few cents would stop and start the market night after night. And never before the reports of the next
 *                 night (NEXT_NIGHT_MS): the first report on listings of a day can be half empty, so to wait for "a report" is not enough.
 *
 * Going back to the version before is safe: it does not know `spentAt`, adds the month up itself, and stops all of eBay again within the
 * hour, and before its rules run. What it leaves (`halted` by LIMIT_STOP) becomes a stop of the markets here again.
 */
import { Prisma } from '@nexus/database'
import { workspaceKey } from '@nexus/database/workspace-context'
import { CLEARLY_UNDER, limitRose } from '@nexus/shared/ads-ebay-stop'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { newlyCounted } from './ebay-ads-campaign-day.js'
import { formatMoney } from './ebay-ads-digest-money.js'
import { ebayMarketCurrencies } from './ebay-ads-read.service.js'

/** Who stopped all of eBay when the limit still did that. */
export const LIMIT_STOP = 'auto:spend-ceiling'
/** After this time the reports of the next night are in: they are asked for at 02:40, once a day. */
const NEXT_NIGHT_MS = 30 * 3_600_000

export interface CeilingRow {
  marketplace: string; currency: string; mtdCents: number; /** Of these, the fees of Priority that Nexus did not count before (ebay-ads-campaign-day.ts). */ newCents: number; capCents: number; pct: number
  /** The limit holds this market now, and since when. */
  halted: boolean; since: string | null
}
type Spent = Omit<CeilingRow, 'halted' | 'since'> & { id: string; spentAt: Date | null }

/** The first moment of the month, for the sum and for the stop. */
export const monthStart = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
/** Pure: does the limit hold this market at this moment? */
export const holdsNow = (c: { monthlyCapCents: number; spentAt: Date | null }, now: Date): boolean => c.monthlyCapCents > 0 && !!c.spentAt && c.spentAt >= monthStart(now)
/** Pure: must it hold? `since`: it holds since then; null: it does not. `raised`: the limit has just been raised. */
export const mustHold = (mtdCents: number, capCents: number, since: Date | null, raised: boolean, now: Date): boolean =>
  capCents > 0 && (mtdCents >= capCents || (!!since && !raised && (mtdCents >= capCents * CLEARLY_UNDER || now.getTime() - since.getTime() < NEXT_NIGHT_MS)))

/** The markets that their limit holds now (EBAY_IT …). */
export async function marketsHeld(now = new Date()): Promise<Map<string, Date>> {
  const rows = await prisma.marketingSpendCeiling.findMany({ where: { channel: 'EBAY', monthlyCapCents: { gt: 0 }, spentAt: { gte: monthStart(now) } }, select: { marketplace: true, spentAt: true } })
  return new Map(rows.map((r) => [r.marketplace, r.spentAt!]))
}
/** What a refused change says about it: the reason the limit was reached; null: the limit does not hold this market. */
export async function heldByLimit(marketplace: string, now = new Date()): Promise<{ rose: boolean } | null> {
  const row = await prisma.marketingSpendCeiling.findFirst({ where: { channel: 'EBAY', marketplace }, select: { monthlyCapCents: true, spentAt: true } })
  if (!row || !holdsNow(row, now)) return null
  const spent = (await spendOfMonth(now, marketplace))[0]
  return { rose: !!spent && limitRose(spent) }
}

/** What each market spent this month against its limit. Only reads: a page asks this. */
export async function readSpendCeilings(now = new Date()): Promise<CeilingRow[]> {
  return (await spendOfMonth(now)).map(({ id: _id, spentAt, ...r }) => { const halted = holdsNow({ monthlyCapCents: r.capCents, spentAt }, now); return { ...r, halted, since: halted ? spentAt!.toISOString() : null } })
}

/**
 * The check that ACTS. It runs where the answer can change, so nobody has to open a page for it: when a report brought new spend
 * (ebay-ads-reports.service.ts), when a limit is saved (`raised`), when a person starts eBay again, every hour as a net (runAnomalyGuard),
 * and before the rules run. One moment counts for all of it: a look over midnight must not stop the new month with the old sum.
 */
export async function checkSpendCeilings(opts: { raised?: string } = {}): Promise<CeilingRow[]> {
  const now = new Date(), start = monthStart(now), out: CeilingRow[] = []
  /** Only the look that really moved it writes the line in the log. One that still has the limit of before a person raised it moves nothing. */
  const move = async (c: Spent, spentAt: Date | null, reason: string, at: Date): Promise<boolean> => {
    if (!(await prisma.marketingSpendCeiling.updateMany({ where: { id: c.id, spentAt: c.spentAt, monthlyCapCents: c.capCents }, data: { spentAt } })).count) return false
    c.spentAt = spentAt; await note(spentAt ? 'limit_stop' : 'limit_start', c.marketplace, !!spentAt, reason, at)
    return true
  }
  for (const c of await spendOfMonth(now)) {
    if (c.spentAt && c.spentAt < start) await move(c, null, 'new_month', start)
    const since = c.spentAt && c.spentAt >= start ? c.spentAt : null, was = !!since, holds = mustHold(c.mtdCents, c.capCents, since, opts.raised === c.marketplace, now)
    if (holds && !was && (await move(c, now, 'used_up', now))) logger.error(`[E5][ebay-ads] MONTH LIMIT USED UP ${c.marketplace}: ${formatMoney(c.mtdCents, c.currency)} / ${formatMoney(c.capCents, c.currency)} — this market is stopped until the 1st or a higher limit`)
    if (!holds && was) await move(c, null, c.capCents <= 0 ? 'removed' : opts.raised === c.marketplace ? 'raised' : 'corrected', now)
    const { id: _id, spentAt, ...row } = c
    out.push({ ...row, halted: holds, since: holds ? (spentAt ?? now).toISOString() : null })
  }
  // After the markets, so that the one that is over is never free in between.
  await onlyItsMarket(now)
  return out
}

/** One line in eBay's log, for the Change log. A line that cannot be written never undoes the stop. */
async function note(actionType: string, entityId: string, halted: boolean, reason: string, createdAt: Date): Promise<void> {
  await prisma.campaignAction.create({ data: { userId: null, channel: 'EBAY', actionType, entityType: 'AUTOMATION', entityId, payloadBefore: { halted: !halted }, payloadAfter: { halted, reason, _mode: 'local' }, channelResponseStatus: 'SUCCESS', createdAt } })
    .catch((error: unknown) => logger.warn('[EBAY-LIMIT] the line in the log is not written', { actionType, entityId, error: String(error) }))
}

/**
 * The version before stopped all of eBay when one market was over. Such a stop ends here: the markets that are over hold themselves now.
 * It could also write over the stop of a person. The log still knows that one: when a person's stop is the last thing a person did with
 * the switch, it comes back with its reason instead.
 */
async function onlyItsMarket(now: Date): Promise<void> {
  const where = { channel: 'EBAY', halted: true, haltedBy: LIMIT_STOP }
  const all = await prisma.marketingAutomationState.findFirst({ where, select: { id: true } })
  if (!all) return
  const last = await prisma.campaignAction.findFirst({ where: { channel: 'EBAY', entityType: 'AUTOMATION', actionType: { in: ['halt_automation', 'resume_automation'] } }, orderBy: { createdAt: 'desc' }, select: { actionType: true, userId: true, payloadAfter: true } })
  if (last?.actionType === 'halt_automation') {
    const reason = (last.payloadAfter as { reason?: unknown } | null)?.reason
    await prisma.marketingAutomationState.updateMany({ where: { id: all.id, ...where }, data: { haltReason: typeof reason === 'string' && reason ? reason : 'operator halt', haltedBy: last.userId ?? 'operator' } })
    return
  }
  const { count } = await prisma.marketingAutomationState.updateMany({ where: { id: all.id, ...where }, data: { halted: false, haltReason: null, haltedBy: null } })
  if (count) await note('resume_automation', 'ebay-ads', false, 'limit_by_market', now)
}

async function spendOfMonth(now: Date, marketplace?: string): Promise<Spent[]> {
  const ceilings = await prisma.marketingSpendCeiling.findMany({ where: { channel: 'EBAY', ...(marketplace ? { marketplace } : {}) } })
  // AM-21 — each market's fees are reported in its own currency (EBAY_GB in GBP); the stored ceiling's currency is the
  // fallback for a market with no row yet.
  const reported = ceilings.length ? await ebayMarketCurrencies() : new Map<string, string>()
  const out: Spent[] = []
  for (const c of ceilings) {
    const days = { entityType: 'CAMPAIGN', marketplace: c.marketplace, date: { gte: monthStart(now) } }
    const agg = await prisma.ebayAdsDailyPerformance.aggregate({ where: days, _sum: { adFeesCents: true } })
    const newCents = newlyCounted(await prisma.ebayAdsDailyPerformance.findMany({ where: { ...days, extra: { not: Prisma.DbNull } }, select: { adFeesCents: true, extra: true } }))
    const mtdCents = agg._sum.adFeesCents ?? 0, pct = c.monthlyCapCents > 0 ? (mtdCents / c.monthlyCapCents) * 100 : 0
    out.push({ id: c.id, spentAt: c.spentAt, marketplace: c.marketplace, currency: reported.get(c.marketplace) ?? c.currency ?? 'EUR', mtdCents, newCents, capCents: c.monthlyCapCents, pct: Math.round(pct * 10) / 10 })
  }
  return out
}

/** Saves the limit of a market, and looks at once: over the sum the market starts, under it it stops. */
export async function saveLimit(body: { marketplace: string; monthlyCapCents: number; killSwitch?: boolean }) {
  const { marketplace, monthlyCapCents, killSwitch } = body, key = { channel_marketplace: workspaceKey({ channel: 'EBAY', marketplace }) }
  const was = (await prisma.marketingSpendCeiling.findUnique({ where: key, select: { monthlyCapCents: true } }))?.monthlyCapCents ?? 0, own = killSwitch !== undefined ? { killSwitch } : {}
  const { spentAt: _then, ...saved } = await prisma.marketingSpendCeiling.upsert({ where: key, create: { channel: 'EBAY', marketplace, monthlyCapCents, ...own }, update: { monthlyCapCents, ...own } })
  await checkSpendCeilings(monthlyCapCents > was ? { raised: marketplace } : {})
  return saved
}
