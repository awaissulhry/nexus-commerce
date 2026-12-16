/**
 * FBA v3 FW-12 / FW-25 — the supply status on Outbound › FBA › SKUs (boards X11, F39), as pure functions. v3's "Supply"
 * column: the S cell (the SKU's ladder word as a whole + the FBA cover — v3 has no Cover column), then a flag only the
 * other columns do not already say (Inbound old, FBA + FBM, No Amazon sales). The cell's one link opens the page that acts (Inbound for an arrival,
 * Replenishment for a Draft PO). The statuses are read in batches with the Stock page's hook (`useStockSupply`,
 * GET /api/fulfillment/supply?ids=…), on the Outbound event stream.
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { SUPPLY_LABELS } from '@/design-system/viz/supply/SupplyLabels'
import { supplyCoverText } from '@/design-system/viz/supply/supplyModel'

import type { SupplyRow } from '../../../../_area/supply/stockSupplyModel'
import type { FlagPill, SkuRowView } from './skusModel'

export const SUPPLY_COPY = {
  header: 'Supply',
  headerTip: 'The SKU’s supply status as a whole, its cover at Amazon and the buying pipeline; then a flag the other columns do not say.',
  phone: 'Supply',
} as const

/** A SKU row as the supply hook reads it: one product, never a family. */
export function supplyRowOf(row: Pick<SkuRowView, 'id' | 'productId' | 'sku'>): SupplyRow {
  return { id: row.id, kind: 'single', productId: row.productId, sku: row.sku, sizes: 0, shared: null, tags: [] }
}

/** Line 1's words on this page: the OWN cover only ("own 0", "own 5 d", "3 u · no sales"); Cover already shows FBA. */
export function ownCoverText(status: SupplyStatus): string {
  return supplyCoverText({ ...status, where: { ...status.where, which: 'OWN', fba: null } }, SUPPLY_LABELS)
}

/**
 * v3 (F39): line 1's words are the FBA cover ("FBA 3 d", "FBA 0"); a SKU not at Amazon keeps its own cover. The status
 * judges ONE Amazon pool (`where.fba.pool`): a row of another market says both, its own first ("DE 6 d · IT 0").
 */
export function fbaCoverText(status: SupplyStatus, row?: Pick<SkuRowView, 'market' | 'marketCover'>): string {
  // The read gave no number: said first, the cell cuts the end ("FBA not known · own 25 d").
  if (status.where.fbaNotRead) return `FBA ${SUPPLY_LABELS.dots.unknown} · ${ownCoverText({ ...status, where: { ...status.where, fbaNotRead: undefined } })}`
  if (!status.where.fba) return ownCoverText(status)
  const words = fbaWords(status)
  const judged = status.where.fba.pool?.market
  return row && judged && judged !== row.market ? `${row.market} ${row.marketCover} · ${words.replace(/^FBA/, judged)}` : words
}

function fbaWords(status: SupplyStatus): string {
  if (!status.where.fba) return ownCoverText(status)
  return supplyCoverText({ ...status, where: { ...status.where, which: 'FBA', own: status.where.fba } }, SUPPLY_LABELS).split(' · ')[0]
}

/** The flags v3's columns already say (Case pack "No case pack", the send line's "floor" / "own stock 0", "whole cases"). */
const SAID_ELSEWHERE = new Set(['NO_CASE_SIZE', 'WAREHOUSE', 'CASES'])

/** The flag under the S cell: the row's first flag no other column says, the rest counted ("+1"), their words as the title. */
export function supplyFlag(all: readonly FlagPill[]): { first: FlagPill; more: number; title: string } | null {
  const flags = all.filter((f) => !SAID_ELSEWHERE.has(f.key))
  if (!flags.length) return null
  return { first: flags[0], more: flags.length - 1, title: flags.map((f) => f.words).join(' · ') }
}
