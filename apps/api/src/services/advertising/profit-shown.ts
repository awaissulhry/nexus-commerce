/**
 * Stored profit rows (ProductProfitDaily) as a page shows them. A row counts the sales tax as ours, and keeps that meaning: rules
 * and shared budgets read it (trueProfitCents). With the switch on, a page takes the tax out while it reads. The sales
 * themselves stay what the buyers paid.
 */
import { taxInside } from '../ads-core/left-for-ads.js'
import { openTax, type TaxView } from '../ads-core/market-tax.js'

export interface StoredProfit { marketplace: string | null; grossRevenueCents: number | null; trueProfitCents: number | null }
/** `trueProfitCents` as it is shown; `keptCents`: the sales it is a part of, without the tax when the profit is. */
export type ShownProfit<T> = T & { trueProfitCents: number | null; keptCents: number }

export async function profitShown<T extends StoredProfit>(rows: readonly T[], view?: TaxView): Promise<Array<ShownProfit<T>>> {
  if (!rows.length) return []
  const tax = view ?? await openTax('AMAZON')
  return rows.map((r) => {
    const gross = r.grossRevenueCents ?? 0, inside = tax.on ? taxInside(gross, tax.rate(r.marketplace)) ?? 0 : 0
    return { ...r, trueProfitCents: r.trueProfitCents == null ? null : Math.round(r.trueProfitCents - inside), keptCents: Math.round(gross - inside) }
  })
}

/** Several of them as one: a profit nobody knows adds nothing, and null when none is known. */
export function addProfit(rows: ReadonlyArray<ShownProfit<StoredProfit>>): { profitCents: number | null; keptCents: number } {
  const known = rows.filter((r) => r.trueProfitCents != null)
  return { profitCents: known.length ? known.reduce((n, r) => n + r.trueProfitCents!, 0) : null, keptCents: rows.reduce((n, r) => n + r.keptCents, 0) }
}
