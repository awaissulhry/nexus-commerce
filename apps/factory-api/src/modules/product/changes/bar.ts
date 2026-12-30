import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { PRODUCT_CHANGES_VIEW } from '@nexus/factory-domain/product/changes/permissions'
import { CHANGE_FILTERS, orderStatusesOf, RELEASED_FILTERS, requestStatusesOf } from '@nexus/factory-domain/views/filters/lists/products'
import type { Ask, DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { orderWall, requestWall } from './store'
import { type GroupToday, onItsClock, onTheirClock } from '../../../core/today'

/**
 * N33 — the filter bar of Changes & versions. The page shows change requests, change orders and the SMV changes waiting as one
 * list, so its one term goes to all three reads: each keeps its own rows, and a field it does not have (an SMV change's product)
 * leaves it no row. The walls here are the lists' own, and the bar's choices go through them.
 */

export const NO_ROW = { id: { in: [] as string[] } }

/** What the term asks; `state: false`: without its status (what a tile counts: the tile says the status itself). */
export function changeAsks(actor: Actor, term: string | undefined, state = true): ReadonlyMap<string, Ask> {
  const asks = asksOf(actor, CHANGE_FILTERS, term)
  return state ? asks : new Map([...asks].filter(([key]) => key !== 'status'))
}

/** The change requests the reader may see: their companies, and the customers they reach (B-PR-10). */
export const requestsSeen = (actor: Actor): Prisma.ChangeRequestWhereInput => ({ AND: [scopeWhere(actor, PRODUCT_CHANGES_VIEW, { company: 'companyId' }) as Prisma.ChangeRequestWhereInput, requestWall(actor, PRODUCT_CHANGES_VIEW)] })
export const ordersSeen = (actor: Actor): Prisma.ChangeOrderWhereInput => ({ AND: [scopeWhere(actor, PRODUCT_CHANGES_VIEW, { company: 'companyId' }) as Prisma.ChangeOrderWhereInput, orderWall(actor, PRODUCT_CHANGES_VIEW)] })
/** The styles whose released versions the reader may see (B-PR-10: and by brand). */
export const releasedStyles = (actor: Actor): Prisma.StyleWhereInput =>
  scopeWhere(actor, PRODUCT_CHANGES_VIEW, { company: { field: 'companyId', nullable: true }, party: { field: 'brandPartyId', nullable: true } }) as Prisma.StyleWhereInput
export const RELEASED: Prisma.StyleRevisionWhereInput = { status: { in: ['RELEASED', 'OBSOLETE'] }, releasedAt: { not: null } }

interface CreatedOn {
  readonly createdAt?: { gte?: Date; lte?: Date; lt?: Date }
  readonly id?: { in: string[] }
}
const raised = (ask: DayAsk, today: BusinessDate, zone: string) => dayWhere<CreatedOn>(ask, { today, column: (value) => (value ? { createdAt: value } : NO_ROW), zone })

export const requestBar = (asks: ReadonlyMap<string, Ask>, today: GroupToday): Prisma.ChangeRequestWhereInput =>
  filterWhere<typeof CHANGE_FILTERS, Prisma.ChangeRequestWhereInput>(CHANGE_FILTERS, asks, {
    kind: ({ values }) => (values.includes('request') ? {} : NO_ROW),
    status: ({ values }) => ({ status: { in: requestStatusesOf(values) } }),
    product: ({ values }) => ({ styleId: { in: [...values] } }),
    raised: (ask) => onItsClock<Prisma.ChangeRequestWhereInput>(today, (day, zone) => raised(ask, day, zone)),
    customer: ({ values }) => ({ OR: [{ partyId: { in: [...values] } }, { style: { is: { brandPartyId: { in: [...values] } } } }] }),
  })

export const orderBar = (asks: ReadonlyMap<string, Ask>, today: GroupToday): Prisma.ChangeOrderWhereInput =>
  filterWhere<typeof CHANGE_FILTERS, Prisma.ChangeOrderWhereInput>(CHANGE_FILTERS, asks, {
    kind: ({ values }) => (values.includes('order') ? {} : NO_ROW),
    status: ({ values }) => ({ status: { in: orderStatusesOf(values) } }),
    product: ({ values }) => ({ styleId: { in: [...values] } }),
    raised: (ask) => onItsClock<Prisma.ChangeOrderWhereInput>(today, (day, zone) => raised(ask, day, zone)),
    customer: ({ values }) => ({ style: { is: { brandPartyId: { in: [...values] } } } }),
  })

/** An SMV change waits for approval, and is of an operation: no product and no customer is its. */
export const smvBar = (asks: ReadonlyMap<string, Ask>, today: GroupToday): Prisma.OperationTimeVersionWhereInput =>
  filterWhere<typeof CHANGE_FILTERS, Prisma.OperationTimeVersionWhereInput>(CHANGE_FILTERS, asks, {
    kind: ({ values }) => (values.includes('smv') ? {} : NO_ROW),
    status: ({ values }) => (values.includes('WAITING') ? {} : NO_ROW),
    product: () => NO_ROW,
    raised: (ask) =>
      onTheirClock<Prisma.OperationTimeVersionWhereInput>(today, (ids) => ({ operation: { companyId: { in: ids } } }), (day, zone) => raised(ask, day, zone), { operation: { companyId: null } }),
    customer: () => NO_ROW,
  })

export const releasedBar = (actor: Actor, term: string | undefined, today: GroupToday): Prisma.StyleRevisionWhereInput =>
  filterWhere<typeof RELEASED_FILTERS, Prisma.StyleRevisionWhereInput>(RELEASED_FILTERS, asksOf(actor, RELEASED_FILTERS, term), {
    product: ({ values }) => ({ styleId: { in: [...values] } }),
    customer: ({ values }) => ({ style: { brandPartyId: { in: [...values] } } }),
    released: (ask) =>
      onTheirClock<Prisma.StyleRevisionWhereInput>(
        today,
        (ids) => ({ style: { companyId: { in: ids } } }),
        (day, zone) => dayWhere<Prisma.StyleRevisionWhereInput>(ask, { today: day, column: (value) => (value ? { releasedAt: value } : NO_ROW), zone }),
        { style: { companyId: null } },
      ),
  })

// ---- whose rows the choices are --------------------------------------------------------------------------------------------

/** The products, and the customers, of the changes the reader sees. */
export const changedStyles = (actor: Actor): Prisma.StyleWhereInput => ({ OR: [{ changeRequests: { some: requestsSeen(actor) } }, { changeOrders: { some: ordersSeen(actor) } }] })
export const changeCustomers = (actor: Actor): Prisma.PartyWhereInput => ({ OR: [{ brandStyles: { some: changedStyles(actor) } }, { styleChangeRequests: { some: { AND: [requestsSeen(actor), { source: 'CUSTOMER' }] } } }] })
export const releasedProducts = (actor: Actor): Prisma.StyleWhereInput => ({ AND: [releasedStyles(actor), { revisions: { some: RELEASED } }] })
