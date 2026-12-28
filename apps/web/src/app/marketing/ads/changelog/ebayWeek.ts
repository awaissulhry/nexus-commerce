/** The campaigns of eBay in one week, as the weekly count of eBay keeps them (`ebay-ads-digest-money.ts`, movers). Pure. */
import { money } from '../campaigns/_manager/format'
import { plural } from '../_today/values'

export interface EbayWeekMover { campaign: string; currency?: string; feesCents: number; salesCents: number; sold: number }
export interface EbayWeekLines {
  /** The money of the picture: the one of the campaign that cost the most. */
  currency: string
  lines: Array<{ id: string; label: string; sub: string; value: number }>
  /** Campaigns that are paid in another money: never in the same picture. */
  others: Array<{ id: string; name: string; currency: string; feesCents: number }>
}

export function ebayWeekLines(movers: readonly EbayWeekMover[] | null | undefined, most = 6): EbayWeekLines {
  const cost = (movers ?? []).filter((m) => m.feesCents > 0 || m.salesCents > 0), of = (m: EbayWeekMover) => m.currency ?? 'EUR', currency = cost[0] ? of(cost[0]) : 'EUR'
  return {
    currency,
    lines: cost.filter((m) => of(m) === currency).slice(0, most).map((m) => ({ id: m.campaign, label: m.campaign, sub: `sold ${money(m.salesCents, currency, true)}, ${plural(m.sold, 'piece')}`, value: m.feesCents })),
    others: cost.filter((m) => of(m) !== currency).map((m) => ({ id: m.campaign, name: m.campaign, currency: of(m), feesCents: m.feesCents })),
  }
}
