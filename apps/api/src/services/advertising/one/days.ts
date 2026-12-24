/**
 * The days of one campaign, ad group or portfolio, in the shape of the pages' own summary (places/sums.ts): so the tiles and
 * the graph of these pages are the ones of the Ad Manager, with the same rules for a day nobody read.
 *
 *   campaign, portfolio   the campaign report: the same rows as their lines in the lists
 *   ad group              the only one of its campaign: the campaign's days. Else the shop's report below the campaign, by day
 *                         (Amazon: its ads; eBay: its keywords). It can differ a little from the campaign report
 */
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import prisma from '../../../db.js'
import { excludeAmsDailySql } from '../../ads-core/ams-daily.js'
import { daysSql } from '../manager/numbers.js'
import { chosenPlaces, sourcesOf, windowOf, type WindowQuery } from '../places/places.service.js'
import { dayOf } from '../places/source.js'
import { summarize, type DayFact, type PlaceRow } from '../places/sums.js'

interface Row { currency: string; date: Date; cost: number; clicks: number; views: number; orders: number; sales: number }
const NO_SHOP = { shop: [], shopKnown: new Map(), profit: [], profitChannels: new Set<string>() }
const SUMS = 'SUM(p."costMicros")::float8 AS cost, SUM(p.clicks)::float8 AS clicks, SUM(p.impressions)::float8 AS views, COALESCE(SUM(p."orders7d"), 0)::float8 AS orders, COALESCE(SUM(p."sales7dCents"), 0)::float8 AS sales'
const EBAY_SUMS = 'SUM(p."adFeesCents")::float8 * 10000 AS cost, SUM(p.clicks)::float8 AS clicks, SUM(p.impressions)::float8 AS views, COALESCE(SUM(p."soldQty"), 0)::float8 AS orders, COALESCE(SUM(p."salesCents"), 0)::float8 AS sales'

/** `keys`: the ids in the report: campaigns by the shop's number; ads by Nexus' id; eBay's keywords by eBay's number. */
export type DaysOf = { channel: 'AMAZON' | 'EBAY'; entity: 'CAMPAIGN' | 'PRODUCT_AD' | 'KEYWORD'; keys: string[] }

function rowsOf(of: DaysOf, from: string, to: string): Promise<Row[]> {
  if (!of.keys.length) return Promise.resolve([])
  if (of.channel === 'EBAY') return prisma.$queryRawUnsafe<Row[]>(`SELECT p.currency, p.date, ${EBAY_SUMS} FROM "EbayAdsDailyPerformance" p WHERE p."entityType" = '${of.entity}' AND p."entityId" = ANY($1::text[]) AND p.date = ${daysSql('$2', '$3')} GROUP BY 1, 2`, of.keys, from, to)
  const key = of.entity === 'CAMPAIGN' ? '"entityId"' : '"localEntityId"'
  // Display has a report of its own below the campaign; its sales count 14 days.
  const display = of.entity === 'CAMPAIGN' ? '' : ` UNION ALL SELECT p."currencyCode", p.date, SUM(p."costMicros")::float8, SUM(p.clicks)::float8, SUM(p.impressions)::float8, COALESCE(SUM(p."orders14d"), 0)::float8, COALESCE(SUM(p."sales14dCents"), 0)::float8
      FROM "AmazonAdsSdDailyPerformance" p WHERE p."entityType" = '${of.entity}' AND p."localEntityId" = ANY($1::text[]) AND p.date = ${daysSql('$2', '$3')} GROUP BY 1, 2`
  return prisma.$queryRawUnsafe<Row[]>(`SELECT p."currencyCode" AS currency, p.date, ${SUMS} FROM "AmazonAdsDailyPerformance" p WHERE p."entityType" = '${of.entity}' AND p.${key} = ANY($1::text[]) AND p.date = ${daysSql('$2', '$3')} AND ${excludeAmsDailySql('p')} GROUP BY 1, 2${display}`, of.keys, from, to)
}

export async function summaryOf(place: string, of: DaysOf, q: WindowQuery): Promise<AdsPlacesSummary | null> {
  const w = windowOf(q)
  const { places } = await chosenPlaces({ at: [place] })
  const own = places[0] as PlaceRow | undefined
  if (!own) return null
  const { source } = sourcesOf([own])[0]!
  const [from, to] = [w.comparison?.previousFrom ?? w.window.from, w.window.to]
  const [rows, readDays] = await Promise.all([rowsOf(of, from, to), source.readDays([own], from, to)])
  const ads = rows.map((r): DayFact => ({ place: own.id, date: dayOf(r.date), currency: r.currency, costMicros: BigInt(Math.round(r.cost)), clicks: r.clicks, views: r.views, orders: r.orders, salesCents: r.sales }))
  return summarize({ ...w, places: [{ ...own, hasAds: true }], every: [own], cards: [source.card], split: 'none', unknown: [], noMarket: [], facts: { ads, readDays, ...NO_SHOP } })
}
