/** What a person says about an alert, when it counts as repaired, and its picture: for the list and for the plan of the day. */
import { CalendarClock, CircleAlert, CircleOff, HandCoins, MousePointerClick, PackageX, Store, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react'
import type { AdsTodayAlert, AdsTodayTrouble } from '@nexus/shared/ads-today'
import type { Outcome } from '../campaigns/_manager/send'

export type Mark = (state: 'seen' | 'quiet' | 'fixed' | 'open', alerts: readonly AdsTodayAlert[], days?: number | null, note?: string) => Promise<string | null>
/** Repaired as soon as one of its changes went; not repaired any more when all of them were stopped or taken back. */
export function markOf(o: readonly Outcome[]): 'fixed' | 'open' | null {
  if (o.some((x) => x.state === 'on_its_way' || x.state === 'saved')) return 'fixed'
  return o.some((x) => x.state === 'stopped' || x.state === 'back') ? 'open' : null
}

export const ALERT_ICON: Readonly<Record<AdsTodayTrouble, LucideIcon>> = {
  no_sale: MousePointerClick, too_expensive: CircleAlert, spend_jump: TrendingUp, sales_drop: TrendingDown, month_budget: HandCoins, out_of_budget: CalendarClock, sold_out: PackageX, buy_box: Store, old_stock: PackageX, still_low: TrendingDown,
  ebay_over_limit: TrendingUp, ebay_over_earn: CircleAlert, ebay_fees_jump: TrendingUp, ebay_clicks_fell: MousePointerClick, ebay_ended: CircleOff, changed_there: Store, not_compared: CircleAlert,
}
