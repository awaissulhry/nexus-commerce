/**
 * GET /advertising/overview/places — where the ads of Amazon stood: cost, sales and clicks by place, for the chosen markets and days.
 * The same report as the page Placements (AmazonAdsPlacementReport). A label of Amazon that Nexus does not know is counted, not
 * guessed. The other channels do not tell where an ad was shown.
 */
import type { AdsOverviewStand, AdsOverviewStands } from '@nexus/shared/ads-overview'
import { KEY_BY_LANE, REPORT_TO_BID_KEY } from '../placement-grid.service.js'
import { read } from '../manager/run.js'
import { managerScope, microsPerMinor } from '../manager/scope.js'
import type { ChoiceQuery, WindowQuery } from '../places/places.service.js'
import { hundredthsToMinor } from '../places/sums.js'

interface Row { label: string; market: string; currency: string | null; micros: number; sales: number; orders: number; clicks: number; views: number }
export async function overviewStands(q: WindowQuery & ChoiceQuery): Promise<AdsOverviewStands> {
  const scope = await managerScope(q, 'campaigns'), own = scope.places.filter((p) => p.channel === 'AMAZON')
  if (!own.length) return { places: [], unknown: 0 }
  const ofMarket = new Map(own.flatMap((p) => p.raws.map((raw) => [raw, p.currency] as const)))
  const rows = await read<Row>(`SELECT p.placement AS label, p.marketplace AS market, p."currencyCode" AS currency, SUM(p."costMicros")::float8 AS micros, COALESCE(SUM(p."sales7dCents"), 0)::float8 AS sales, COALESCE(SUM(p."orders7d"), 0)::float8 AS orders, SUM(p.clicks)::float8 AS clicks, SUM(p.impressions)::float8 AS views
      FROM "AmazonAdsPlacementReport" p WHERE p.marketplace = ANY($1::text[]) AND p.date BETWEEN $2::date AND $3::date GROUP BY 1, 2, 3`, [own.flatMap((p) => p.raws), scope.window.from, scope.window.to])
  const by = new Map<string, AdsOverviewStand>(); let unknown = 0
  for (const r of rows) {
    const lane = REPORT_TO_BID_KEY[r.label], currency = r.currency ?? ofMarket.get(r.market); if (!lane || !currency) { unknown += r.clicks; continue }
    const key = KEY_BY_LANE[lane], k = `${key}|${currency}`, at = by.get(k) ?? { place: key === 'product' ? 'page' : key, currency, spendCents: 0, salesCents: 0, orders: 0, clicks: 0, views: 0, acos: null } satisfies AdsOverviewStand
    by.set(k, { ...at, spendCents: at.spendCents + Math.round(r.micros / microsPerMinor(currency)), salesCents: at.salesCents + hundredthsToMinor(r.sales, currency), orders: at.orders + r.orders, clicks: at.clicks + r.clicks, views: at.views + r.views })
  }
  return { places: [...by.values()].map((p) => ({ ...p, acos: p.salesCents ? (p.spendCents / p.salesCents) * 100 : null })).sort((a, b) => b.spendCents - a.spendCents), unknown }
}
