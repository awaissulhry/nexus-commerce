import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_COUNTS_VIEW } from '@nexus/factory-domain/inventory/counts/permissions'
import { COUNT_FILTERS } from '@nexus/factory-domain/views/filters/lists/warehouse'
import type { Prisma } from '@nexus/factory-db'
import { COUNT_SCOPE } from '../../../modules/inventory/counts/views'
import { wholeWarehouseContextOf } from '../../../modules/inventory/ledger/access'
import { filterSource, materialChoices, placeChoices, siteChoices, type FilterSource } from '../source'

/** N33 — the choices of the Warehouse's filter bars, each through the list's own wall (company and site). */

const counts = (actor: Actor) => scopeWhere(actor, INVENTORY_COUNTS_VIEW, COUNT_SCOPE) as Prisma.StockCountWhereInput

export const WAREHOUSE_FILTERS: readonly FilterSource[] = [
  filterSource(COUNT_FILTERS, wholeWarehouseContextOf, INVENTORY_COUNTS_VIEW, {
    site: siteChoices((actor) => ({ stockCounts: { some: counts(actor) } })),
    place: placeChoices((actor) => ({ stockCounts: { some: counts(actor) } })),
    material: materialChoices((actor) => ({ stockCounts: { some: counts(actor) } })),
  }),
]
