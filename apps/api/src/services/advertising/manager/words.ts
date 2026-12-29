/** Pure: a row of the statement → the numbers a person reads. */
import type { AdsManagerNew, AdsManagerNotRead, AdsManagerNumbers, AdsManagerOrders } from '@nexus/shared/ads-manager'
import type { SqlLine } from './line-sql.js'

export const round2 = (n: number) => Math.round(n * 100) / 100
const whole = (n: number | null | undefined) => (n == null ? null : Math.round(n))
/** a out of b, in percent points or as money; null without b. */
const per = (a: number | null, b: number | null, times = 100): number | null => (a == null || !b ? null : (a / b) * times)
const points = (n: number | null) => (n == null ? null : round2(n))

type Sums = Pick<SqlLine, 'spend' | 'sales' | 'orders' | 'clicks' | 'views'>

export function numbersOf(r: Sums): AdsManagerNumbers {
  return {
    spendCents: whole(r.spend), salesCents: whole(r.sales), acos: points(per(r.spend, r.sales)), roas: points(per(r.sales, r.spend, 1)),
    // Google shares one order out over several clicks: two decimals. All others are whole.
    orders: r.orders == null ? null : round2(r.orders), clicks: whole(r.clicks), views: whole(r.views),
    cpcCents: whole(per(r.spend, r.clicks, 1)), ctr: points(per(r.clicks, r.views)), cvr: points(per(r.orders, r.clicks)),
    cpaCents: whole(per(r.spend, r.orders, 1)), aovCents: whole(per(r.sales, r.orders, 1)),
  }
}

type Extra = Pick<SqlLine, 'spend' | 'sales' | 'orders' | 'clicks' | 'units' | 'ss' | 'su' | 'so' | 'kp' | 'km' | 'no' | 'ns' | 'nu'>

/** What was sold beside the advertised product = all sales minus the same product. Unknown when the same product is. */
export function ordersOf(r: Extra): AdsManagerOrders {
  const other = r.ss == null || r.sales == null ? null : Math.max(0, r.sales - r.ss)
  return {
    units: whole(r.units), aspCents: whole(per(r.sales, r.units ?? null, 1)),
    sameProductSalesCents: whole(r.ss), sameProductUnits: whole(r.su), sameProductOrders: whole(r.so),
    otherSalesCents: whole(other), otherSalesPct: points(per(other, r.sales)), bookPages: whole(r.kp), bookMoneyCents: whole(r.km),
  }
}

export function newOf(r: Extra): AdsManagerNew {
  const { no = null, ns = null, nu = null } = r
  return {
    orders: whole(no), ordersPct: points(per(no, r.orders)), per100Clicks: points(per(no, r.clicks)),
    salesCents: whole(ns), salesPct: points(per(ns, r.sales)), units: whole(nu), unitsPct: points(per(nu, r.units ?? null)),
  }
}

export const notReadOf = (r: Pick<SqlLine, 'nr'>): AdsManagerNotRead | null => r.nr as AdsManagerNotRead | null
