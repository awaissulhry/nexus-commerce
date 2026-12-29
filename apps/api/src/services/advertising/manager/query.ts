/**
 * What a list of the Ad Manager can be asked: the choice of places and days, the level, a page, an order, words to search
 * and the filters of the page. Filters add up (AND); the values of one filter are alternatives (OR).
 */
import type {
  AdsManagerKind, AdsManagerLevel, AdsManagerRange, AdsManagerSet, AdsManagerSetter, AdsManagerShopState, AdsManagerSort, AdsManagerStatus,
} from '@nexus/shared/ads-manager'
import type { ChoiceQuery, WindowQuery } from '../places/places.service.js'

export interface Range { min: number | null; max: number | null }

export interface ManagerFilters {
  /** Words in the name (and in the ids and codes a person can read on the line). */
  q?: string
  /** Product families. */
  product?: string[]
  /** Portfolios by Amazon's id; `none` = campaigns in no portfolio. */
  portfolio?: string[]
  campaign?: string[]
  group?: string[]
  /** `budget_used_up` is no state of its own: it runs, and has no money left. */
  status?: Array<AdsManagerStatus | 'budget_used_up'>
  kind?: AdsManagerKind[]
  shop?: AdsManagerShopState[]
  low?: 'yes' | 'no'
  lock?: Array<'places' | 'bids' | 'budget' | 'none'>
  may?: Array<'yes' | 'only_you' | 'read'>
  rule?: 'yes' | 'no'
  who?: AdsManagerSetter[]
  self?: 'on' | 'off'
  /** eBay: campaigns with a listing that is gone, or hidden without stock; or nearly out of money yesterday. */
  hide?: Array<'gone' | 'no_stock' | 'budget_yesterday'>
  target?: 'yes' | 'no'
  match?: string[]
  state?: Array<'new' | 'keyword' | 'blocked'>
  job?: 'sold_no_keyword' | 'clicks_no_sale'
  /** products: loses_money · low_stock · no_ads; portfolios: only_in_nexus */
  show?: Array<'loses_money' | 'low_stock' | 'no_ads' | 'only_in_nexus'>
  goal?: string[]
  type?: string[]
  /** portfolios */
  cap?: Array<'has' | 'none' | 'over_90'>
  ranges: Partial<Record<AdsManagerRange, Range>>
}

export interface ManagerQuery extends WindowQuery, ChoiceQuery {
  level: AdsManagerLevel
  page: number
  size: number
  sort?: AdsManagerSort
  dir?: 'asc' | 'desc'
  sets: AdsManagerSet[]
  filters: ManagerFilters
}

/** Which money may this person see? What they may not, nothing is sorted or filtered by: the order would give it away. */
export interface ManagerRights { adSpend: boolean; revenue: boolean; margins: boolean }

export const MONEY_SORTS: ReadonlySet<string> = new Set(['spend', 'sales', 'acos', 'roas', 'cpc', 'cpa', 'aov', 'budget', 'bid', 'target', 'tacos', 'profit'])

export class ManagerForbidden extends Error { readonly statusCode = 403 }
