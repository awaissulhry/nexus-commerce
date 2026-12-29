/** What is left of the month's budget in the markets of some campaigns: `GET /advertising/budget-manager`. Pure. */
export interface MonthRow { marketplace: string | null; tag: string | null; monthlyBudgetCents: number | null; spendCents?: number }
export interface MonthAnswer { month: string; daysInMonth: number; dayOfMonth: number; rows: MonthRow[] }
export interface MonthLeft { cents: number; market: string; /** "December" */ month: string; /** Days of the month still to come, today included. */ days: number }
const same = (a: string | null, b: string | null) => (a === 'UK' ? 'GB' : a) === (b === 'UK' ? 'GB' : b)
/** Null when a person may not see it, when there is no budget for the month, or when the campaigns are in more than one market. */
export function monthLeft(m: MonthAnswer | null, markets: readonly string[]): MonthLeft | null {
  if (!m || markets.length !== 1) return null
  const row = m.rows.find((r) => !r.tag && same(r.marketplace, markets[0]!))
  if (!row?.monthlyBudgetCents || row.spendCents === undefined) return null
  return { cents: row.monthlyBudgetCents - row.spendCents, market: markets[0]!, month: new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(`${m.month}-01T00:00:00Z`)), days: Math.max(1, m.daysInMonth - m.dayOfMonth + 1) }
}
