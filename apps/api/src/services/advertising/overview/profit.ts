/**
 * The money the shop keeps, day by day (ProductProfitDaily: all orders of Amazon, with and without ads).
 *
 *   GET /advertising/overview/profit        the profit after ads of each day, for the curve. The same rows, places and rule as the tile
 *                                           (places/sums.ts): what the sales with a known cost leave, minus the whole ads cost there.
 *   GET /advertising/overview/days          one line for each product, market and day: filter, order, pages and sums at the server
 */
import { ADS_PROFIT_MIN_KNOWN_PCT } from '@nexus/shared/ads-places'
import type { AdsOverviewCost, AdsOverviewDay, AdsOverviewDays, AdsOverviewDaySort, AdsOverviewDaySums, AdsOverviewProfit } from '@nexus/shared/ads-overview'
import { taxInside } from '../../ads-core/left-for-ads.js'
import { openTax, type TaxView } from '../../ads-core/market-tax.js'
import { FAMILIES } from '../manager/products.js'
import { read } from '../manager/run.js'
import { managerScope, microsPerMinor, type ManagerPlace } from '../manager/scope.js'
import { amazonPlaces } from '../places/amazon.js'
import type { ChoiceQuery, WindowQuery } from '../places/places.service.js'
import { daysOf, hundredthsToMinor } from '../places/sums.js'

const own = (places: readonly ManagerPlace[]) => places.filter((p) => p.channel === 'AMAZON' && p.market && p.currency)

export async function overviewProfit(q: WindowQuery & ChoiceQuery): Promise<AdsOverviewProfit> {
  const scope = await managerScope(q, 'campaigns'), places = own(scope.places), { from, to } = scope.window, dates = daysOf(from, to)
  if (!places.length) return { places: [], knownPct: null, days: [] }
  const [ads, shop] = await Promise.all([amazonPlaces.ads(places, from, to), amazonPlaces.shop!(places, from, to)]), currency = new Map(places.map((p) => [p.id, p.currency!]))
  const all = shop.rows.reduce((a, r) => a + r.grossRevenueCents, 0), known = shop.profit.reduce((a, r) => a + r.knownSalesCents, 0), knownPct = all ? Math.min(100, (known / all) * 100) : null
  const left = new Map<string, number>(), spent = new Map<string, number>(), add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n)
  for (const r of shop.profit) add(left, `${r.date}|${currency.get(r.place)}`, r.profitBeforeAdsCents - (r.taxOut ? r.taxCents ?? 0 : 0))
  for (const r of ads.rows) add(spent, `${r.date}|${r.currency}`, Number(r.costMicros) / microsPerMinor(r.currency))
  // A day whose ads nobody read, or without a sale that Nexus holds, has no profit that could be said.
  const read1 = new Set(dates.filter((d) => places.some((p) => scope.places.find((x) => x.id === p.id)!.readDays.has(d)))), sold = new Set(shop.rows.map((r) => r.date))
  return {
    places: places.map((p) => p.id), knownPct,
    days: dates.map((date) => ({ date, sums: [...new Set(currency.values())].map((c) => { const spendCents = Math.round(spent.get(`${date}|${c}`) ?? 0); return { currency: c, spendCents, profitCents: knownPct != null && knownPct >= ADS_PROFIT_MIN_KNOWN_PCT && read1.has(date) && sold.has(date) ? Math.round((left.get(`${date}|${c}`) ?? 0) - spendCents) : null } }) })),
  }
}

export interface DaysQuery extends WindowQuery, ChoiceQuery { q?: string; cost: AdsOverviewCost; product?: string[]; sort: AdsOverviewDaySort; dir: 'asc' | 'desc'; page: number; size: number }
export const FEES = 'd."referralFeesCents" + d."fbaFulfillmentFeesCents" + d."fbaStorageFeesCents" + d."returnsRefundsCents" + d."otherFeesCents"'
/** What a line leaves after its ads, by the rule of the tile (places/amazon.ts): the stored profit leaves storage and other fees out. Null while the product cost is not known. */
export const LEFT = `CASE WHEN d."trueProfitCents" IS NOT NULL THEN d."grossRevenueCents" - d."cogsCents" - (${FEES}) - d."advertisingSpendCents" END`
/** The part of a sale that is tax, for each market. 0 while the switch is off or nobody knows the rate: then the tax stays in the profit, as on every other page. */
export const taxShares = (tax: TaxView, markets: readonly string[]): number[] => markets.map((m) => (tax.on ? taxInside(1, tax.rate(m)) ?? 0 : 0))
const ORDER: Record<AdsOverviewDaySort, string> = { date: 'date', units: 'units', sales: 'sales', product: 'cost', fees: 'fees', ads: 'ads', profit: 'profit', margin: 'margin' }
interface DbDay { id: string; day: string; market: string; units: number; sales: number; cost: number; fees: number; ads: number; profit: number | null; margin: number | null; fee: boolean | null; ship: boolean | null; est: boolean | null; pid: string; name: string; sku: string; family: string; img: string | null; n: number }
interface DbSum { market: string; lines: number; units: number; sales: number; cost: number; fees: number; ads: number; profit: number | null; knownsales: number; unknown: number }

export async function overviewDays(q: DaysQuery): Promise<AdsOverviewDays> {
  const scope = await managerScope(q, 'campaigns'), places = own(scope.places), none: AdsOverviewDays = { adsThrough: null, items: [], page: { number: q.page, size: q.size, pages: 1, lines: 0 }, sums: [] }
  if (!places.length) return none
  const values: unknown[] = [places.map((p) => p.market), scope.window.from, scope.window.to], where: string[] = [], put = (v: unknown) => `$${values.push(v)}`
  if (q.q) { const w = put(`%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`); where.push(`(p.name ILIKE ${w} OR p.sku ILIKE ${w})`) }
  if (q.product?.length) where.push(`(f.family = ANY(${put(q.product)}::text[]) OR d."productId" = ANY($${values.length}::text[]))`)
  if (q.cost !== 'all') where.push(`d."trueProfitCents" IS ${q.cost === 'known' ? 'NOT ' : ''}NULL`)
  const tax = put(taxShares(await openTax('AMAZON'), places.map((p) => p.market!)))
  const lines = `WITH ${FAMILIES}, x AS MATERIALIZED (
    SELECT d.id, d.date, d.marketplace AS market, d."unitsSold" AS units, d."grossRevenueCents"::float8 AS sales, d."cogsCents"::float8 AS cost, (${FEES})::float8 AS fees, d."advertisingSpendCents"::float8 AS ads, ((${LEFT}) - d."grossRevenueCents" * COALESCE(tx.share, 0))::float8 AS profit,
           CASE WHEN d."grossRevenueCents" > 0 THEN ((${LEFT}) - d."grossRevenueCents" * COALESCE(tx.share, 0))::float8 / (d."grossRevenueCents" * (1 - COALESCE(tx.share, 0))) * 100 END AS margin, d."grossRevenueCents" * (1 - COALESCE(tx.share, 0)) AS net,
           (d.coverage->>'hasReferralFee')::boolean AS fee, (d.coverage->>'hasFbaFee')::boolean AS ship, (d.coverage->>'costEstimated')::boolean AS est, p.id AS pid, p.name, p.sku, COALESCE(f.family, p.id) AS family
      FROM "ProductProfitDaily" d JOIN "Product" p ON p.id = d."productId" LEFT JOIN fam f ON f.id = d."productId" LEFT JOIN unnest($1::text[], ${tax}::float8[]) AS tx(market, share) ON tx.market = d.marketplace
     WHERE d.marketplace = ANY($1::text[]) AND d.date BETWEEN $2::date AND $3::date${where.map((w) => ` AND ${w}`).join('')})`
  const currencyOf = new Map(places.map((p) => [p.market!, p.currency!]))
  const [rows, sums] = await Promise.all([
    read<DbDay>(`${lines} SELECT x.*, x.date::text AS day, (SELECT i.url FROM "ProductImage" i WHERE i."productId" IN (x.pid, x.family) ORDER BY (i.type = 'MAIN') DESC, i."sortOrder" LIMIT 1) AS img
      FROM x ORDER BY ${ORDER[q.sort]} ${q.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, date DESC, sales DESC, id LIMIT ${q.size} OFFSET ${(q.page - 1) * q.size}`, values),
    read<DbSum>(`${lines} SELECT market, COUNT(*)::int AS lines, SUM(units)::int AS units, SUM(sales) AS sales, SUM(cost) AS cost, SUM(fees) AS fees, SUM(ads) AS ads, SUM(profit) AS profit,
      COALESCE(SUM(net) FILTER (WHERE profit IS NOT NULL), 0)::float8 AS knownsales, (COUNT(*) FILTER (WHERE profit IS NULL))::int AS unknown FROM x GROUP BY 1`, values),
  ])
  const money = (r: { units: number; sales: number; cost: number; fees: number; ads: number; profit: number | null }, currency: string, marginPct: number | null): AdsOverviewDaySums => {
    const m = (v: number) => hundredthsToMinor(v, currency)
    return { units: r.units, grossRevenueCents: m(r.sales), productCostCents: m(r.cost), feesCents: m(r.fees), spendCents: m(r.ads), profitAfterAdsCents: r.profit == null ? null : m(r.profit), marginPct }
  }
  const byCurrency = new Map<string, DbSum>()
  for (const s of sums) {
    const c = currencyOf.get(s.market)!, at = byCurrency.get(c)
    byCurrency.set(c, at ? { ...at, lines: at.lines + s.lines, units: at.units + s.units, sales: at.sales + s.sales, cost: at.cost + s.cost, fees: at.fees + s.fees, ads: at.ads + s.ads, profit: at.profit == null && s.profit == null ? null : (at.profit ?? 0) + (s.profit ?? 0), knownsales: at.knownsales + s.knownsales, unknown: at.unknown + s.unknown } : { ...s })
  }
  const total = sums.reduce((a, s) => a + s.lines, 0)
  return {
    adsThrough: places.flatMap((p) => [...p.readDays]).sort().at(-1) ?? null,
    items: rows.map((r): AdsOverviewDay => {
      const currency = currencyOf.get(r.market)!
      return {
        key: r.id, date: r.day, market: r.market, currency, ...money(r, currency, r.margin), product: { id: r.pid, name: r.name, sku: r.sku, familyId: r.family, imageUrl: r.img }, estimated: r.est === true,
        missing: [...(r.profit == null ? ['product_cost' as const] : []), ...(r.fee === false && r.sales > 0 ? ['fee' as const] : []), ...(r.ship === false && r.sales > 0 ? ['shipping' as const] : [])],
      }
    }),
    page: { number: q.page, size: q.size, pages: Math.max(1, Math.ceil(total / q.size)), lines: total },
    sums: [...byCurrency].map(([currency, s]) => ({ currency, lines: s.lines, unknown: s.unknown, ...money(s, currency, s.profit != null && s.knownsales > 0 ? (s.profit / s.knownsales) * 100 : null) })).sort((a, b) => b.grossRevenueCents - a.grossRevenueCents),
  }
}
