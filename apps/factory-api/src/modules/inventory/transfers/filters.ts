import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { IN_TRANSIT_STATUSES, type TransferLifecycle } from '@nexus/factory-domain/inventory/transfers/rules'
import { TRANSFER_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { onItsDay, type GroupToday } from '../../../core/today'

/** N33 — the filter bar of the transfers, with their wall: the list, the tiles, the bar's choices and the Export file read the same. */

/** The transfers with an end at a site the person sees stock at (the sites of ./store visibleSites). */
export const transfersOf = (actor: Actor): Prisma.TransferOrderWhereInput => {
  const seen = scopeWhere(actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput
  return { OR: [{ fromSite: { is: seen } }, { toSite: { is: seen } }] }
}

/** The rows whose column says this state (rules `transferLifecycle`). */
function stateWhere(state: TransferLifecycle, withDifferences: readonly string[]): Prisma.TransferOrderWhereInput {
  if (state === 'DRAFT') return { status: 'DRAFT', preparedAt: null }
  if (state === 'PREPARED') return { status: 'DRAFT', preparedAt: { not: null } }
  if (state === 'IN_TRANSIT') return { status: 'SHIPPED' }
  if (state === 'RECEIVED') return { status: 'RECEIVED', id: { in: [...withDifferences] } }
  if (state === 'CLOSED') return { status: 'RECEIVED', id: { notIn: [...withDifferences] } }
  return { status: state }
}

/** `withDifferences`: the transfers whose difference waits to be settled (worked out from their lines by the read). */
export function transferBarWhere(actor: Actor, f: string | undefined, withDifferences: readonly string[], today: GroupToday): Prisma.TransferOrderWhereInput {
  return filterWhere<typeof TRANSFER_FILTERS, Prisma.TransferOrderWhereInput>(TRANSFER_FILTERS, asksOf(actor, TRANSFER_FILTERS, f), {
    status: (ask) => ({ OR: ask.values.map((state) => stateWhere(state as TransferLifecycle, withDifferences)) }),
    from: (ask) => ({ fromSiteId: { in: [...ask.values] } }),
    to: (ask) => ({ toSiteId: { in: [...ask.values] } }),
    material: (ask) => ({ lines: { some: { itemId: { in: [...ask.values] } } } }),
    shipOn: (ask) => onItsDay(today, (day) => dayWhere<Prisma.TransferOrderWhereInput>(ask, { today: day, column: (range) => ({ shipOn: range }), open: { status: 'DRAFT' } })),
    expectedOn: (ask) => onItsDay(today, (day) => dayWhere<Prisma.TransferOrderWhereInput>(ask, { today: day, column: (range) => ({ expectedOn: range }), open: { status: { in: [...IN_TRANSIT_STATUSES] } } })),
    differences: () => ({ id: { in: [...withDifferences] } }),
  })
}
