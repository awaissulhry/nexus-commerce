/** What the page of one plan asks the server while a person works on it: what the plan touches, and how much it sends. */
import type { HourCellWire } from '../_model/hourNumbers'
import type { PriceKit } from '../_model/levels'
import { moneyIn } from './board'

/** `POST /advertising/hourly-plans/touch` */
export interface Touch {
  campaigns: number; adGroups: number; bids: number; markets: string[]; currencies: string[]; middleBidCents?: number | null; exampleBidCents?: number[]
  closed: Array<{ id: string; name: string; why: string }>; archived: number; test: boolean
  hours: { weeks: number; daysWithData: number; cells: HourCellWire[] }
}
/** `POST /advertising/hourly-plans/writes` */
export interface Writes { perDay: number; perWeek: number; byKind: { restore: number; suppress: number; placement: number; base: number }; keptServing: number }
/** `GET /advertising/dayparting/heatmap` */
export interface Heatmap { from: string; to: string; windowDays: number; timezone: string; hasData: boolean; coverage?: { daysWithData: number }; cells: HourCellWire[] }

/** Prices are said in the plan's money; with campaigns in two kinds of money, or for a person who may not see money, as "×2". */
export function pricesOf(t: { currencies: string[]; middleBidCents?: number | null } | null): PriceKit {
  const one = t?.currencies.length === 1 && t.middleBidCents !== undefined
  return { normal: one ? t!.middleBidCents ?? null : null, money: one ? moneyIn(t!.currencies[0]!) : null }
}
