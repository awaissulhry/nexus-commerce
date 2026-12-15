/**
 * FBA v3 FW-12 — the supply status on Outbound › FBA › SKUs (board X11), as pure functions. The Flag column becomes
 * "Supply · own + FBA": the S cell first (the SKU's ladder word as a whole + OWN cover only — the FBA cover is already in
 * Cover), then the row's existing flag. The cell's one link opens the page that acts (Inbound for an arrival,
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
  header: 'Supply · own + FBA',
  headerTip: 'The SKU’s supply status as a whole, its own-stock cover and the buying pipeline; then the row’s flag. Amazon’s cover is in Cover.',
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

/** The flag under the S cell: the row's first flag, the rest counted ("+1"), every flag's words as the title. */
export function supplyFlag(flags: readonly FlagPill[]): { first: FlagPill; more: number; title: string } | null {
  if (!flags.length) return null
  return { first: flags[0], more: flags.length - 1, title: flags.map((f) => f.words).join(' · ') }
}
