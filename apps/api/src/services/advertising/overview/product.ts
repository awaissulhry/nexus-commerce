/**
 * GET /advertising/overview/product — the money of one product over the chosen places. Its ads, its shop sales and its profit are the
 * line of the Ad Manager's list "Products" (manager/products.ts), so the window and the table never say two numbers; what the
 * product cost and the fees took, and each day, come from the rows that line is made of.
 */
import type { AdsManagerAnswer, AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsOverviewProduct } from '@nexus/shared/ads-overview'
import prisma from '../../../db.js'
import { openTax } from '../../ads-core/market-tax.js'
import { managerLines } from '../manager/lines.service.js'
import { FAMILIES } from '../manager/products.js'
import type { ManagerRights } from '../manager/query.js'
import { read } from '../manager/run.js'
import { managerScope } from '../manager/scope.js'
import type { ChoiceQuery, WindowQuery } from '../places/places.service.js'
import { hundredthsToMinor } from '../places/sums.js'
import { FEES, LEFT, taxShares } from './profit.js'

interface DayRow { day: string; market: string; units: number; sales: number; cost: number; fees: number; ads: number; profit: number | null; known: number }

export async function overviewProduct(q: WindowQuery & ChoiceQuery & { id: string }, rights: ManagerRights): Promise<AdsOverviewProduct | null> {
  const [family] = await read<{ family: string }>(`WITH ${FAMILIES} SELECT f.family FROM fam f WHERE f.id = $1`, [q.id])
  if (!family) return null
  const window = { from: q.from, to: q.to, at: q.at, channels: q.channels, markets: q.markets }
  const [answer, product, scope] = await Promise.all([
    managerLines({ ...window, level: 'products', page: 1, size: 25, sets: [], filters: { product: [family.family], ranges: {} } }, rights) as Promise<AdsManagerAnswer<AdsManagerProductLine>>,
    prisma.product.findUnique({ where: { id: family.family }, select: { id: true, name: true, sku: true, basePrice: true } }), managerScope(window, 'campaigns'),
  ])
  const line = answer.lines.find((l) => l.id === family.family), places = scope.places.filter((p) => p.channel === 'AMAZON' && p.market && p.currency), currencyOf = new Map(places.map((p) => [p.market!, p.currency!]))
  if (!product) return null
  const rows = places.length ? await read<DayRow>(`WITH ${FAMILIES}
    SELECT d.date::text AS day, d.marketplace AS market, SUM(d."unitsSold")::int AS units, SUM(d."grossRevenueCents")::float8 AS sales, SUM(d."cogsCents")::float8 AS cost,
           SUM(${FEES})::float8 AS fees, SUM(d."advertisingSpendCents")::float8 AS ads,
           CASE WHEN BOOL_AND(d."trueProfitCents" IS NOT NULL) THEN SUM(${LEFT})::float8 END AS profit, COALESCE(SUM(d."grossRevenueCents") FILTER (WHERE d."trueProfitCents" IS NOT NULL), 0)::float8 AS known
      FROM "ProductProfitDaily" d JOIN fam f ON f.id = d."productId" WHERE f.family = $4 AND d.marketplace = ANY($1::text[]) AND d.date BETWEEN $2::date AND $3::date GROUP BY 1, 2`,
  [[...currencyOf.keys()], scope.window.from, scope.window.to, family.family]) : []
  const markets = [...currencyOf.keys()], shares = taxShares(await openTax('AMAZON'), markets), days = new Map<string, DayRow & { currency: string }>()
  for (const x of rows) {
    // With the switch on the tax is no profit: it goes off the days as it does off the sum.
    const share = shares[markets.indexOf(x.market)] ?? 0, r = { ...x, profit: x.profit == null ? null : x.profit - x.known * share, known: x.known * (1 - share) }
    const currency = currencyOf.get(r.market)!, k = `${r.day}|${currency}`, at = days.get(k)
    days.set(k, at ? { ...at, units: at.units + r.units, sales: at.sales + r.sales, cost: at.cost + r.cost, fees: at.fees + r.fees, ads: at.ads + r.ads, known: at.known + r.known, profit: at.profit == null || r.profit == null ? null : at.profit + r.profit } : { ...r, currency })
  }
  const list = [...days.values()], minor = (v: number, c: string) => hundredthsToMinor(v, c)
  const money = [...new Set([...(line?.shop ?? []).map((s) => s.currency), ...(line?.cost ?? []).map((s) => s.currency)])]
  return {
    id: product.id, name: product.name, sku: product.sku, imageUrl: line?.imageUrl ?? null, priceCents: product.basePrice == null ? null : Math.round(Number(product.basePrice) * 100), priceCurrency: product.basePrice == null ? null : 'EUR', window: answer.window, stock: line?.stock ?? null,
    sums: money.map((currency) => {
      const profit = line?.profit.find((p) => p.currency === currency), shop = line?.shop.find((s) => s.currency === currency), mine = list.filter((d) => d.currency === currency), sum = (f: (d: DayRow) => number) => minor(mine.reduce((a, d) => a + f(d), 0), currency), known = profit?.profitAfterAdsCents != null && mine.length > 0
      return {
        currency, grossRevenueCents: shop?.grossRevenueCents ?? 0, productCostCents: known ? sum((d) => d.cost) : null, feesCents: known ? sum((d) => d.fees) : null,
        ads: (line?.sales ?? []).filter((s) => s.currency === currency).map((s) => ({ channel: s.channel, spendCents: s.spendCents, salesCents: s.salesCents, acos: s.acos })),
        profitAfterAdsCents: profit?.profitAfterAdsCents ?? null, ...(profit?.profitAfterAdsTax ? { profitAfterAdsTax: profit.profitAfterAdsTax } : {}), knownPct: profit?.knownPct ?? 0, losesOverPct: profit?.losesOverPct ?? null, ...(profit?.losesOverTax ? { losesOverTax: profit.losesOverTax } : {}), tacos: shop?.tacos ?? null,
      }
    }),
    adsThrough: places.flatMap((p) => [...p.readDays]).sort().at(-1) ?? null,
    days: list.map((d) => ({
      date: d.day, currency: d.currency, units: d.units, grossRevenueCents: minor(d.sales, d.currency), productCostCents: minor(d.cost, d.currency), feesCents: minor(d.fees, d.currency), spendCents: minor(d.ads, d.currency),
      profitAfterAdsCents: d.profit == null ? null : minor(d.profit, d.currency), marginPct: d.profit == null || !d.known ? null : (d.profit / d.known) * 100,
    })).sort((a, b) => a.date.localeCompare(b.date)),
  }
}
