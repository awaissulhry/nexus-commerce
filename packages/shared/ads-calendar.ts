/**
 * ads-calendar.ts — the page Calendar: what comes in the next year, from what Nexus knows already: the events of Commerce, plans with a
 * date (budget schedules, special days of an hourly plan), goods that land, stock that ends before, sale days and holidays that a law or a
 * habit fixes, and how much the same week sold a year ago. Days are ISO days ("2026-11-27").
 */
export const ADS_CAL_KINDS = ['sale', 'goods', 'plan', 'trouble', 'season'] as const
export type AdsCalKind = (typeof ADS_CAL_KINDS)[number]
export interface AdsCalDate {
  /** `event:<id>`, `budget:<id>`, `special:<id>`, `goods:<product>:<day>`, `gap:<product>`, `known:<name>:<year>`. */
  id: string
  kind: AdsCalKind
  name: string
  from: string
  to: string
  /** null: every market. */
  markets: string[] | null
  products: Array<{ id: string; name: string }>
  /** Goods: the pieces. A budget plan: its campaigns. */
  n: number | null
  /** A budget plan that gives more money. */
  up: boolean
  /** It is written down, and switched off. */
  off: boolean
  /** Only the week is certain, or the law of the country moves it. */
  soft: boolean
  /** An event of Commerce: how many times the normal orders it expects. 1: it does not change what to order. */
  lift: number | null
  note: string | null
}
/** More money, or a sale, for a product that has nothing to sell on these days. */
export interface AdsCalClash { id: string; date: string; name: string; product: { id: string; name: string }; gap: { from: string; to: string }; /** The first day it has goods again; null: no delivery is planned. */ free: string | null; /** The budget schedule that can start later; null: only looked at. */ schedule: string | null }
export interface AdsCalReady { id: string; checks: Array<{ id: 'stock' | 'budget' | 'hours' | 'price' | 'cost' | 'clash'; ok: boolean; n: number | null; of: number | null }> }
export interface AdsCalendar { from: string; to: string; today: string; dates: AdsCalDate[]; holidays: Array<{ day: string; name: string; markets: string[] }>; /** Pieces of the same week a year ago, by its Monday of this year. */ demand: Array<{ week: string; units: number | null }>; clashes: AdsCalClash[]; ready: AdsCalReady[]; unread: string[] }
