/**
 * FBA v3 X09 (ISR v2 Lane R) — the ONE supply ladder on Replenishment › Suggestions, as pure functions. No React, no
 * Next: the tests import it in Node. The statuses are lane F's read (`_area/supply/useStockSupply`:
 * GET /api/fulfillment/supply?ids=…); this file only says what this page shows from them.
 *
 *   fallbackLevel(row)      the level from the suggestion itself while its status is not read or not judged (board X09's
 *                           mapping: Critical → Critical, Out when 0 sellable; High and Medium → Low; Low → OK)
 *   levelOf(row)            the status's level, else the fallback: filters, sort, presets and counts all read this one
 *   otherPagesStep(row)     line 2: what the OTHER pages are doing about the SKU, linking there; this page's own step
 *                           (Draft PO) is the Action column's, so it is "—" here
 *   worstOf(rows)           a family's size that sets its level: worst level, then the shortest cover, then the SKU
 *   ladderCounts            rows per level, and how many are also at risk at Amazon
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import {
  isAtRisk, levelOfUrgency, supplyDay, supplyHref, supplySeverity, type SupplyLevel, type SupplyPage, type SupplyStatus,
} from '@nexus/shared/supply-status'
import { SUPPLY_LABELS } from '@/design-system/viz/supply/SupplyLabels'
import type { Urgency } from '../_lib/replParams'

export const LEVEL_WORDS: Readonly<Record<SupplyLevel, string>> = SUPPLY_LABELS.levels

/** The parts of a suggestion this file reads. */
export interface SupplyFacts {
  sku: string
  currentStock: number
  urgency: Urgency
  daysOfStockLeft: number | null
  prepEvent?: { name: string } | null
  /** The SKU's supply status; null: not read yet, not judged, or the read failed. */
  supply?: SupplyStatus | null
}

export function fallbackLevel(r: Pick<SupplyFacts, 'currentStock' | 'urgency'>): SupplyLevel {
  return r.currentStock <= 0 ? 'OUT' : levelOfUrgency(r.urgency)
}

export const levelOf = (r: Pick<SupplyFacts, 'currentStock' | 'urgency' | 'supply'>): SupplyLevel => r.supply?.level ?? fallbackLevel(r)

/**
 * "Out or critical": one set of SKUs wherever the words stand (the strip's count in flow-counts.service.ts, the bar, a
 * supplier's row, the desk). Never the suggestion's old urgency score, which only decides how much to order and when.
 */
export const outOrCritical = (r: Pick<SupplyFacts, 'currentStock' | 'urgency' | 'supply'>): boolean => {
  const level = levelOf(r)
  return level === 'OUT' || level === 'CRITICAL'
}

export interface OtherStep { words: string; page: SupplyPage | null; href: string | null; late: boolean }

const NONE: OtherStep = { words: '—', page: null, href: null, late: false }

/** What Inbound, Stock or Outbound › FBA is doing about this SKU; "—" when nothing is under way there. */
export function otherPagesStep(r: Pick<SupplyFacts, 'supply' | 'prepEvent'>): OtherStep {
  const s = r.supply
  if (!s) return NONE
  const at = { productId: s.productId, sku: s.sku }
  const acts = s.next.page && s.next.page !== 'replenishment' ? s.next.page : null
  const ib = s.pipeline.inbound.first
  // The page that acts first; its short words when its pipeline has them (the column is narrow).
  if (ib && acts !== 'outbound' && acts !== 'stock') {
    const when = ib.late ? `${ib.lateDays} d late` : ib.eta ? `lands ${supplyDay(ib.eta)}` : 'on the way'
    return { words: `+${s.pipeline.inbound.units}${ib.late ? ' ·' : ''} ${when}`, page: 'inbound', href: supplyHref('inbound', { ...at, shipmentId: ib.shipmentId }), late: ib.late }
  }
  const { fba } = s.pipeline
  const outbound = (words: string): OtherStep => ({ words, page: 'outbound', href: supplyHref('outbound', at), late: false })
  if (acts === 'stock') return { words: s.next.words, page: acts, href: s.next.href, late: s.next.late }
  if (fba.inTransit > 0 && !acts) return outbound(`FBA: ${fba.inTransit} on way`)
  if (fba.inPlans > 0) return outbound(`FBA: ${fba.inPlans} in plan`)
  if (fba.inDrafts > 0) return outbound(`FBA: ${fba.inDrafts} in a draft`)
  if (fba.capReason === 'OWN_STOCK') return outbound('FBA waits for PO')
  if (acts) return { words: s.next.words, page: acts, href: s.next.href, late: s.next.late }
  // A row that is OK can still be here: its event says why.
  if (r.prepEvent && s.level === 'OK') return { ...NONE, words: `Plan: ${r.prepEvent.name}` }
  return NONE
}

/** The status as this page's cell draws it: the same level and cover, line 2 = the other pages' step. */
export function cellStatus(r: Pick<SupplyFacts, 'supply' | 'prepEvent'>): SupplyStatus | null {
  if (!r.supply) return null
  const step = otherPagesStep(r)
  return { ...r.supply, next: { words: step.words, page: step.page, href: step.href, waits: false, late: step.late } }
}

const shortest = (r: SupplyFacts): number => {
  const c = r.supply?.coverDays
  const days = c ? [c.own, c.fba].filter((d): d is number => d != null) : []
  return days.length ? Math.min(...days) : r.daysOfStockLeft ?? Number.POSITIVE_INFINITY
}

export function worstOf<R extends SupplyFacts>(rows: readonly R[]): R | null {
  let worst: R | null = null
  for (const r of rows) {
    if (!worst) { worst = r; continue }
    const a = supplySeverity(levelOf(r))
    const b = supplySeverity(levelOf(worst))
    const ca = shortest(r)
    const cb = shortest(worst)
    if (a < b || (a === b && (ca < cb || (ca === cb && r.sku.localeCompare(worst.sku) < 0)))) worst = r
  }
  return worst
}

export type LevelCounts = Record<SupplyLevel, number>

export function ladderCounts(rows: readonly SupplyFacts[]): { levels: LevelCounts; atRisk: number; lowAtAmazon: number } {
  const levels: LevelCounts = { OUT: 0, CRITICAL: 0, LOW: 0, OK: 0, OVER: 0 }
  let lowAtAmazon = 0
  for (const r of rows) {
    levels[levelOf(r)]++
    if (r.supply?.where.fba && isAtRisk(r.supply.where.fba.level)) lowAtAmazon++
  }
  return { levels, atRisk: levels.OUT + levels.CRITICAL, lowAtAmazon }
}
