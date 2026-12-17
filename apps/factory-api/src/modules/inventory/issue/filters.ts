import type { Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { PICKING_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { dayPasses, type Ask, type DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { choiceOf, filterWhere } from '../../../platform/list-filters/where'
import { workOrderWhere } from '../../production/work-orders/scope'

/** N33 — the filter bar of Picking & kits, with its wall: the list, its tiles and the bar's choices read the same. */

const LISTED = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const

/** B-PR-05 (the brand wall): the work orders the floor picks for that the person reaches, by company, site and customer. */
export const pickedOrdersOf = (actor: Actor): Prisma.WorkOrderWhereInput => ({ AND: [workOrderWhere(actor, INVENTORY_STOCK_VIEW), { status: { in: [...LISTED] } }] })

/** What the database can ask; the plan's word and its first day are worked out per work order (`pickingTest`). */
export const pickingBarWhere = (asks: ReadonlyMap<string, Ask>): Prisma.WorkOrderWhereInput =>
  filterWhere<typeof PICKING_FILTERS, Prisma.WorkOrderWhereInput>(PICKING_FILTERS, asks, {
    customer: (ask) => ({ partyId: { in: [...ask.values] } }),
    readiness: () => null,
    product: (ask) => ({ styleId: { in: [...ask.values] } }),
    cutOn: () => null,
    site: (ask) => ({ siteId: { in: [...ask.values] } }),
  })

interface PickingRow {
  readonly readiness: { readonly word: string }
  readonly cutDate: string | null
  readonly kit: { readonly status: string }
}

/** The worked-out fields of the bar (`today`: the business day of the row's site). */
export function pickingTest(asks: ReadonlyMap<string, Ask>): (row: PickingRow, today: string) => boolean {
  const words = choiceOf(asks, 'readiness')
  const cutOn = asks.get('cutOn') as DayAsk | undefined
  return (row, today) => (!words || words.includes(row.readiness.word)) && (!cutOn || dayPasses(cutOn, row.cutDate, today, row.kit.status !== 'COMPLETE'))
}
