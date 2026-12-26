/**
 * Which right each number of a report needs. A report answers with columns by their id ("cost", "netProductSales"), so the filter that
 * takes money out of an answer by the name of its field (lib/auth/field-filter.ts) does not see them. Here each number names its right,
 * and the runner never reads one that a person may not see: it is not in the lines, the sums, the picture, the file, a shared link or a
 * mail. A number that nobody wrote down here is closed: it asks for the right to all money, until somebody says what it is.
 * Pure (`ads-report-rights.vitest.test.ts` goes through every report there is).
 */
import { FIELDS } from '@nexus/shared/permissions'

/** May the one who asks see what this right opens? */
export type Sees = (right: string) => boolean
/** For work that runs for nobody: the person was asked before (a mail), or nothing of it goes to one. */
export const SEES_ALL: Sees = () => true

const AD = FIELDS.financialsAdspendView
/** "Return on engagement": Amazon counts what one such customer buys on average in the 12 months after. Ours is money of the shop. */
export const ENGAGED = ['roeAddToCarts', 'roeBrandCustomers', 'roeHighValueCustomers', 'roeViewedDetailPage', 'roeBrandedSearchesAndDetailPageViews'] as const
/** Money, and what is made of it: with a share of two sums and one of them the other one is known. */
const MONEY: Readonly<Record<string, string>> = {
  // What the ads cost and sold is one right, as in the shared list (financial-fields.ts).
  ...Object.fromEntries(['cost', 'sales', 'cpc', 'acos', 'roas', 'salesSameSku', 'salesHalo', 'sameSkuShare', 'budget', 'budgetUsed', 'sales1d', 'sales14d', 'sales30d', 'salesSameSku1d', 'salesSameSku14d', 'salesSameSku30d', 'adsTotal'].map((id) => [id, AD])),
  // What the shop takes, what it pays and what is left have rights of their own.
  ...Object.fromEntries(ENGAGED.map((id) => [id, FIELDS.financialsRevenueView])), netProductSales: FIELDS.financialsRevenueView, feesTotal: FIELDS.financialsFeesView, costOfGoodsSold: FIELDS.financialsCostsView, netProceedsTotal: FIELDS.financialsMarginsView,
}
/** Counts and shares of counts: whoever may open the page sees them. */
const OPEN: ReadonlySet<string> = new Set([
  'impressions', 'clicks', 'orders', 'units', 'purchases', 'ctr', 'cvr', 'topOfSearchIS', 'ordersSameSku', 'unitsSameSku', 'orders1d', 'units1d', 'orders14d', 'units14d', 'orders30d', 'units30d', 'unitsOrdered',
  'volume', 'impressionsTotal', 'impressionsBrand', 'impressionShare', 'clicksBrand', 'clickShare', 'cartAddShare', 'purchasesBrand', 'purchaseShare', 'awarenessIndex', 'considerationIndex', 'salesIndex',
  // The brand against its category: each also as the middle and the best of the category.
  ...['addToCarts', 'brandCustomers', 'highValueCustomers', 'viewedDetailPageOnly', 'brandedSearchesOnly', 'brandedSearchesAndDetailPageViews', 'customerConversionRate', 'newToBrandCustomerRate'].flatMap((id) => [id, `${id}Median`, `${id}Top`]),
  // What one customer of the category brings, not ours.
  ...ENGAGED.flatMap((id) => [`${id}Median`, `${id}Top`]),
  'engagedShopperRateLow', 'engagedShopperRateHigh', 'engagedShopperRateMedianLow', 'engagedShopperRateMedianHigh', 'engagedShopperRateTopLow', 'engagedShopperRateTopHigh',
])
export const isKnown = (id: string): boolean => OPEN.has(id) || Object.prototype.hasOwnProperty.call(MONEY, id)

type Metric = { id: string; /** Of a number that a person wrote: the numbers of the report in its formula. */ uses?: readonly string[] }
/** All of these are needed. Empty: no money. */
export const rightsOf = (m: Metric): string[] =>
  // Its result can be a plain number, so its parts say what it needs.
  m.uses ? [...new Set(m.uses.flatMap((id) => rightsOf({ id })))] : OPEN.has(m.id) ? [] : [isKnown(m.id) ? MONEY[m.id]! : FIELDS.financialsView]
export const maySee = (m: Metric, sees: Sees): boolean => rightsOf(m).every(sees)

/** The numbers of one line that this person may see; the others are empty. */
export const numbersFor = <T>(numbers: Readonly<Record<string, T>>, sees: Sees): Record<string, T | null> => Object.fromEntries(Object.entries(numbers).map(([id, v]) => [id, maySee({ id }, sees) ? v : null]))

/** All rights that a report can ask for. */
export const REPORT_RIGHTS: readonly string[] = [...new Set([...Object.values(MONEY), FIELDS.financialsView])]
/** The ones a person does not have: kept with a link they share, so that it never shows more than they saw. */
export const lacks = (sees: Sees): string[] => REPORT_RIGHTS.filter((r) => !sees(r))
export const seesBut = (missing: unknown): Sees => { const no = new Set(Array.isArray(missing) ? missing : []); return (right) => !no.has(right) }
