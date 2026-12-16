/**
 * ISR v2 RE-1 — Replenishment addresses, as pure functions (P2 §3c, board R00 "Old links"). No React, no Next: the
 * tests import it in Node.
 *
 *   SKU_WINDOW                          the area's ONE window: `?sku=<sku>&tab=` (R04–R06, R16W), shared WindowHost spec
 *   parseSuggestionParams(search)       the Suggestions page's state from its address
 *   serializeSuggestionParams(state)    back to a query string; defaults are left out, so a plain visit stays bare
 *   parsePlanTab / parseRulesTab        the Plan and Rules pages' tabs
 *
 * Old keys (the 12-09 ReplenishmentWorkspace and the links into it: Stock, palette, dashboard, overview, PO empty
 * state), read and never written again:
 *   `?filter=CRITICAL|HIGH|MEDIUM|LOW`, `?urgency=<tiers>` → `supply=<levels>` on the ONE ladder (FBA v3 X09):
 *                                        Critical → Out + Critical · High, Medium → Low · Low → OK
 *   `?filter=ALL`                      → no filter
 *   `?search=`                         → `q`
 *   `?drawer=<productId>`              → the `?sku=` window (the host looks the product up once: legacy 'lookup')
 */
import { SUPPLY_LEVELS, type SupplyLevel } from '@nexus/shared/supply-status'
import { toParams, type SearchInput, type WindowSpec } from '../../_area/window/windowParam'

export const SKU_WINDOW_TABS = ['overview', 'forecast', 'channels', 'supplier', 'history', 'supply'] as const
export type SkuWindowTab = (typeof SKU_WINDOW_TABS)[number]

/** The Replenishment window: `?sku=<sku>&tab=<tab>`; the old `?drawer=<productId>` opens it once. */
export const SKU_WINDOW: WindowSpec = { key: 'sku', tabKey: 'tab', legacy: [{ key: 'drawer', resolve: 'lookup' }] }

const pick = <T extends string>(list: readonly T[], value: string | null | undefined, fallback: T): T => {
  const v = (value ?? '').trim().toLowerCase()
  return (list as readonly string[]).includes(v) ? (v as T) : fallback
}

/** A window tab from the address; anything else → Overview. */
export const parseSkuTab = (value: string | null | undefined): SkuWindowTab => pick(SKU_WINDOW_TABS, value, 'overview')

/**
 * The presets by the chips (R01). Each one is its own filter (the live "Order-by passed" tile set Critical). DISMISSED is
 * the other list: the suggestions somebody dismissed, with Bring back (the strip's Dismissed tile opens it).
 */
export const SUGGESTION_FILTERS = ['NEEDS_REORDER', 'COVER_UNDER_7', 'ORDER_BY_PASSED', 'DISMISSED'] as const
export type SuggestionFilter = (typeof SUGGESTION_FILTERS)[number]

export const URGENCIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const
export type Urgency = (typeof URGENCIES)[number]

/** Old urgency tiers → ladder levels, in ladder order. Old "Critical" held the SKUs with nothing to sell too. */
export function levelsFromUrgency(tiers: readonly string[]): SupplyLevel[] {
  const on = new Set<SupplyLevel>()
  for (const t of tiers) {
    const u = t.trim().toUpperCase()
    if (u === 'CRITICAL') { on.add('OUT'); on.add('CRITICAL') } else if (u === 'HIGH' || u === 'MEDIUM') on.add('LOW')
    else if (u === 'LOW') on.add('OK')
  }
  return SUPPLY_LEVELS.filter(l => on.has(l))
}

/** The shared grid footer's choices (DESIGN-BRIEF Addendum 1). */
export const SUGGESTION_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_SUGGESTION_PAGE_SIZE = 25

export interface SuggestionParams {
  q: string
  /** A preset; null = none. */
  filter: SuggestionFilter | null
  /** Supply levels chosen (each exactly its level). */
  supply: SupplyLevel[]
  channel: string
  marketplace: string
  /** Multi-sort, in order: `field.asc|desc` (R01 "Sort 1/2"). */
  sorts: string[]
  /** A saved view's id; '' = none chosen (the default view applies). */
  view: string
  page: number
  pageSize: number
}

const upperList = <T extends string>(list: readonly T[], raw: string | null): T[] => {
  const seen = new Set<T>()
  for (const part of (raw ?? '').split(',')) {
    const v = part.trim().toUpperCase()
    if ((list as readonly string[]).includes(v)) seen.add(v as T)
  }
  return list.filter(x => seen.has(x))
}

const whole = (raw: string | null, fallback: number, min: number): number => {
  const n = Number(raw)
  return Number.isInteger(n) && n >= min ? n : fallback
}

const SORT = /^[a-zA-Z][a-zA-Z0-9]*\.(asc|desc)$/

export function parseSuggestionParams(search: SearchInput): SuggestionParams {
  const p = toParams(search)
  const rawFilter = (p.get('filter') ?? '').trim().toUpperCase()
  const filter = (SUGGESTION_FILTERS as readonly string[]).includes(rawFilter) ? (rawFilter as SuggestionFilter) : null
  let supply = upperList(SUPPLY_LEVELS, p.get('supply'))
  // Old keys: the tiers of `urgency`, or one sent through `filter`.
  if (!supply.length) supply = levelsFromUrgency((p.get('urgency') ?? '').split(','))
  if (!supply.length) supply = levelsFromUrgency([rawFilter])
  const pageSize = whole(p.get('pageSize'), DEFAULT_SUGGESTION_PAGE_SIZE, 1)
  return {
    q: (p.get('q') ?? p.get('search') ?? '').trim(),
    filter,
    supply,
    channel: (p.get('channel') ?? '').trim().toUpperCase(),
    marketplace: (p.get('marketplace') ?? '').trim().toUpperCase(),
    sorts: (p.get('sorts') ?? '').split(',').map(s => s.trim()).filter(s => SORT.test(s)),
    view: (p.get('view') ?? '').trim(),
    page: whole(p.get('page'), 1, 1),
    pageSize: (SUGGESTION_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_SUGGESTION_PAGE_SIZE,
  }
}

/** Back to a query string (no '?'); defaults left out. Old keys are never written. */
export function serializeSuggestionParams(s: Partial<SuggestionParams>): string {
  const out = new URLSearchParams()
  if (s.q) out.set('q', s.q)
  if (s.filter) out.set('filter', s.filter)
  if (s.supply?.length) out.set('supply', SUPPLY_LEVELS.filter(l => s.supply!.includes(l)).join(','))
  if (s.channel) out.set('channel', s.channel)
  if (s.marketplace) out.set('marketplace', s.marketplace)
  if (s.sorts?.length) out.set('sorts', s.sorts.join(','))
  if (s.view) out.set('view', s.view)
  if (s.page && s.page > 1) out.set('page', String(s.page))
  if (s.pageSize && s.pageSize !== DEFAULT_SUGGESTION_PAGE_SIZE) out.set('pageSize', String(s.pageSize))
  return out.toString()
}

export const PLAN_TABS = ['what-if', 'cash-flow', 'events'] as const
export type PlanTab = (typeof PLAN_TABS)[number]
export const parsePlanTab = (value: string | null | undefined): PlanTab => pick(PLAN_TABS, value, 'what-if')

export const RULES_TABS = ['automation', 'auto-po', 'reorder'] as const
export type RulesTab = (typeof RULES_TABS)[number]
export const parseRulesTab = (value: string | null | undefined): RulesTab => pick(RULES_TABS, value, 'automation')
