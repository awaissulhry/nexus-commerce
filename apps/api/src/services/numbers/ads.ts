/**
 * What the ads cost, read only from what Advertising already gives. In euro, without VAT, on the day of the ad.
 *
 *   Amazon   the daily report of the CAMPAIGNS. The same euros stand again in the rows per keyword, per ad and per product:
 *            only one level may be added.
 *            Per product: the report of the advertised products (Sponsored Products). The rest of the campaigns' cost
 *            (brand and display ads, an ad without a product) belongs to no product and stands in its own row.
 *   eBay     the ad fees per day
 *   Google, Meta   the account's cost per day. They belong to no marketplace, so they stand in their own row, and are left
 *            out when a channel or a market is chosen (`leftOut` says it).
 *
 * Amazon sends a day about two days later. A day that is not here yet is the average of the last 7 days that are here:
 * ESTIMATE. When the last day is older than 4 days the report itself is late: then the days are named, not guessed.
 */
import prisma from '../../db.js'
import { productSpendThisMonth } from '../advertising/ads-strategy/spend.js'
import { ebayAdsTrend, ebayMarketCurrencies } from '../marketing/ebay-ads-read.service.js'
import { googleAdsOverview } from '../marketing/google-ads/read.service.js'
import { metaAdsOverview } from '../marketing/meta-ads/read.service.js'
import { logger } from '../../utils/logger.js'
import { addDays, dayOf, daysBetween, daysOf } from './period.js'
import type { Reading } from './sales.js'

export type AdSource = 'AMAZON' | 'EBAY' | 'GOOGLE' | 'META'
export interface AdLine { source: AdSource; market: string | null; day: string; eur: number; how: 'REAL' | 'ESTIMATE' }
export interface AdsReading {
  lines: AdLine[]
  /** Euro per product and market; a part of `lines`, never more than them. */
  byProduct: Array<{ productId: string; market: string; eur: number }>
  /** The last day Amazon sent. */
  amazonThrough: string | null
  /** Days of the period without Amazon's report, that are not guessed. */
  missingDays: string[]
  /** Sources that cost money in the period but cannot be split by the chosen channel or market. */
  leftOut: AdSource[]
  /** Sources that could not be read now. */
  failed: AdSource[]
}
export interface AdSpan { firstDay: string; lastDay: string; /** 0 to 1: how much of the last day counts (today is not over). */ lastDayShare: number }

const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const LATE_AFTER_DAYS = 4

export interface AmazonDay { market: string; day: string; eur: number }

/** Fills the days Amazon has not sent yet. Pure. `through`: the last day sent, per market. */
export function fillAmazonDays(rows: readonly AmazonDay[], through: ReadonlyMap<string, string>, span: AdSpan, today: string): { lines: AdLine[]; missing: string[] } {
  const lines: AdLine[] = []
  const missing = new Set<string>()
  for (const [market, last] of through) {
    const own = new Map<string, number>()
    for (const r of rows) if (r.market === market) own.set(r.day, (own.get(r.day) ?? 0) + r.eur)
    const usual = Math.round(daysOf(addDays(last, -6), last).reduce((s, d) => s + (own.get(d) ?? 0), 0) / 7)
    const late = daysBetween(last, today) > LATE_AFTER_DAYS
    for (const day of daysOf(span.firstDay, span.lastDay)) {
      if (day > today) break
      const part = day === span.lastDay ? span.lastDayShare : 1
      const eur = day <= last ? own.get(day) ?? 0 : usual
      if (day > last && late) { if (usual > 0) missing.add(day); continue }
      if (eur > 0) lines.push({ source: 'AMAZON', market, day, eur: Math.round(eur * part), how: day <= last ? 'REAL' : 'ESTIMATE' })
    }
  }
  return { lines, missing: [...missing].sort() }
}

async function amazonAds(span: AdSpan, ctx: Reading, markets: readonly string[], today: string) {
  const code = (m: string) => (m === 'GB' ? 'UK' : m)
  const known = await prisma.amazonAdsDailyPerformance.groupBy({ by: ['marketplace'], where: { entityType: 'CAMPAIGN' }, _max: { date: true } })
  const through = new Map<string, string>()
  for (const m of known) if (m._max.date && (!markets.length || markets.includes(code(m.marketplace)))) through.set(code(m.marketplace), m._max.date.toISOString().slice(0, 10))
  const none = { lines: [] as AdLine[], missing: [] as string[], byProduct: [] as AdsReading['byProduct'], through: null as string | null }
  if (!through.size) return none
  const oldest = [span.firstDay, ...[...through.values()].map((d) => addDays(d, -6))].sort()[0]
  const stored = known.map((m) => m.marketplace).filter((m) => through.has(code(m)))
  const [rows, products] = await Promise.all([
    prisma.amazonAdsDailyPerformance.groupBy({ by: ['marketplace', 'date', 'currencyCode'], where: { entityType: 'CAMPAIGN', marketplace: { in: stored }, date: { gte: utc(oldest), lte: utc(span.lastDay) } }, _sum: { costMicros: true } }),
    Promise.all(stored.map(async (m) => ({ market: code(m), ...(await productSpendThisMonth(m, utc(span.firstDay), utc(addDays(span.lastDay, 1)))) }))),
  ])
  const currency = new Map<string, string>()
  const days = rows.flatMap((r): AmazonDay[] => {
    const day = r.date.toISOString().slice(0, 10)
    currency.set(code(r.marketplace), r.currencyCode)
    const rate = ctx.perEuro(r.currencyCode, day)
    return rate ? [{ market: code(r.marketplace), day, eur: Math.round(Number(r._sum.costMicros ?? 0n) / 10_000 / rate) }] : []
  })
  const filled = fillAmazonDays(days, through, span, today)
  const byProduct = products.flatMap((p) => {
    const rate = ctx.perEuro(currency.get(p.market) ?? 'EUR', span.lastDay)
    return rate ? [...p.byProduct].map(([productId, cents]) => ({ productId, market: p.market, eur: Math.round(cents / rate) })).filter((x) => x.eur > 0) : []
  })
  return { lines: filled.lines, missing: filled.missing, byProduct: capped(byProduct, filled.lines), through: [...through.values()].sort().at(-1) ?? null }
}

/** The products can never cost more than their campaigns: a late campaign report would give a minus in "no product". */
export function capped(products: AdsReading['byProduct'], lines: readonly AdLine[]): AdsReading['byProduct'] {
  const of = (list: ReadonlyArray<{ market: string | null; eur: number }>, market: string) => list.filter((x) => x.market === market).reduce((s, x) => s + x.eur, 0)
  const scale = new Map([...new Set(products.map((p) => p.market))].map((m) => [m, Math.min(1, of(lines, m) / Math.max(1, of(products, m)))]))
  return products.map((p) => ({ ...p, eur: Math.floor(p.eur * scale.get(p.market)!) })).filter((p) => p.eur > 0)
}

export async function readAds(span: AdSpan, ctx: Reading, filter: { channels: readonly string[]; markets: readonly string[] }, now: Date = new Date()): Promise<AdsReading> {
  const today = dayOf(now, ctx.place.timeZone)
  const wants = (channel: string) => !filter.channels.length || filter.channels.includes(channel)
  const out: AdsReading = { lines: [], byProduct: [], amazonThrough: null, missingDays: [], leftOut: [], failed: [] }
  /** One source that cannot be read leaves the others standing, and is named. */
  const safely = async (source: AdSource, work: () => Promise<void>) => {
    try { await work() } catch (error) {
      out.failed.push(source)
      logger.warn('[numbers] ads not read', { source, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const daily = (source: AdSource, market: string | null, currency: string | null, days: ReadonlyArray<{ date: string; cents: number | null; provisional?: boolean }>) => {
    for (const d of days) {
      if (!d.cents || d.date < span.firstDay || d.date > span.lastDay) continue
      const rate = ctx.perEuro(currency ?? 'EUR', d.date)
      const part = d.date === span.lastDay && d.date !== today ? span.lastDayShare : 1
      if (rate) out.lines.push({ source, market, day: d.date, eur: Math.round((d.cents / rate) * part), how: d.provisional ? 'ESTIMATE' : 'REAL' })
    }
  }
  const range = { from: span.firstDay, to: span.lastDay }
  await Promise.all([
    wants('AMAZON') && safely('AMAZON', async () => {
      const a = await amazonAds(span, ctx, filter.markets, today)
      out.lines.push(...a.lines)
      Object.assign(out, { byProduct: a.byProduct, amazonThrough: a.through, missingDays: a.missing })
    }),
    wants('EBAY') && safely('EBAY', async () => {
      const code = (site: string) => site.replace(/^EBAY_/, '').replace('GB', 'UK')
      const sites = [...(await ebayMarketCurrencies()).keys()].filter((site) => !filter.markets.length || filter.markets.includes(code(site)))
      await Promise.all(sites.map(async (marketplace) => {
        const t = await ebayAdsTrend({ preset: 'custom', startDate: span.firstDay, endDate: span.lastDay, marketplace })
        daily('EBAY', code(marketplace), t.currency, t.points.map((p) => ({ date: p.date, cents: p.adFeesCents })))
      }))
    }),
    safely('GOOGLE', async () => {
      const g = await googleAdsOverview(range, now)
      if (filter.channels.length || filter.markets.length) { if (g.totals?.spendCents) out.leftOut.push('GOOGLE') } else daily('GOOGLE', null, g.currency, g.days.map((d) => ({ date: d.date, cents: d.spendCents, provisional: d.provisional })))
    }),
    safely('META', async () => {
      const m = await metaAdsOverview(range, now)
      if (filter.channels.length || filter.markets.length) { if (m.totals?.spendCents) out.leftOut.push('META') } else daily('META', null, m.currency, m.days.map((d) => ({ date: d.date, cents: d.spendCents, provisional: d.provisional })))
    }),
  ])
  return out
}
