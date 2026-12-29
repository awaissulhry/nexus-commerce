import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { SALES_REPAIRS_VIEW } from '@nexus/factory-domain/sales/repairs/permissions'
import { REPAIR_KINDS, REPAIR_STAGES, type RepairKind, type RepairStage } from '@nexus/factory-domain/sales/repairs/rules'
import { SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { OPEN_RETURN_STATUSES, RETURN_STATUSES, type ReturnDisposition, type ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { RETURNS_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { optionalStyleWall } from '../../product/styles/store' // PR-1d
import { onItsDay, onItsClock, dayToSay, type GroupToday } from '../../../core/today'

/**
 * N33 — the filter bar of Sales › Returns on the server. The page reads its rows, its tiles and its repairs apart (returns/grid.ts,
 * returns/list.ts, returns-depth/depth.ts, repairs/list.ts): each puts its part of the ONE term beside its own wall, so a tile never counts
 * a case the rows do not show.
 */

const SCOPE = { company: 'companyId', site: 'siteId', party: 'partyId' } as const
/** The returns, and the repairs, this reader may see (the walls of the reads and of the bar's choices). */
export const returnWall = (actor: Actor): Prisma.ReturnAuthorisationWhereInput => scopeWhere(actor, SALES_RETURNS_VIEW, SCOPE) as Prisma.ReturnAuthorisationWhereInput
// PR-1d (the brand wall, as safety reports' reportWall): a repair of a garment of another customer's private-label style is that customer's too.
export const repairWall = (actor: Actor): Prisma.RepairOrderWhereInput =>
  ({ AND: [scopeWhere(actor, SALES_REPAIRS_VIEW, SCOPE), optionalStyleWall(actor, SALES_REPAIRS_VIEW)] }) as Prisma.RepairOrderWhereInput

/** The goods are awaited: authorised, and a live row expects goods back (s4, review #10: rows that only tell us are never late). */
export const GOODS_AWAITED: Prisma.ReturnAuthorisationWhereInput = { status: 'AUTHORISED', lines: { some: { removedAt: null, OR: [{ outcomeWanted: null }, { outcomeWanted: { not: 'NOTICE_ONLY' } }] } } }

/** A live row of a return that names this order line, itself or through its invoice line (store.ts soldFactsOf). */
const soldAs = (line: Prisma.SalesOrderLineWhereInput): Prisma.ReturnLineWhereInput => ({
  removedAt: null,
  OR: [{ salesOrderLine: { is: line } }, { salesOrderLineId: null, invoiceLine: { is: { salesOrderLine: { is: line } } } }],
})
/** The same seen from the order line: a live row of one of these returns names it. */
export const returnedIn = (returns: Prisma.ReturnAuthorisationWhereInput): Prisma.SalesOrderLineWhereInput => ({
  OR: [{ returnLines: { some: { removedAt: null, rma: returns } } }, { invoiceLines: { some: { returnLines: { some: { removedAt: null, salesOrderLineId: null, rma: returns } } } } }],
})

const NONE = { id: { in: [] } }
const among = <T extends string>(values: readonly string[], known: readonly T[]): T[] => known.filter((value) => values.includes(value))

/** What the bar keeps of the returns, beside the reader's wall. */
export function returnsBarWhere(actor: Actor, term: string | undefined, /** Each return on the clock of its company. */ today: GroupToday): Prisma.ReturnAuthorisationWhereInput {
  return filterWhere<typeof RETURNS_FILTERS, Prisma.ReturnAuthorisationWhereInput>(RETURNS_FILTERS, asksOf(actor, RETURNS_FILTERS, term), {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    status: ({ values }) => ({ status: { in: among<ReturnStatus>(values, RETURN_STATUSES) } }),
    kind: ({ values }) => (values.includes('RETURN') ? {} : NONE),
    due: (ask) => onItsDay(today, (day) => dayWhere<Prisma.ReturnAuthorisationWhereInput>(ask, { today: day, open: GOODS_AWAITED, column: (goodsDueBy) => ({ goodsDueBy }) })),
    order: ({ values }) => ({ OR: [{ salesOrderId: { in: [...values] } }, { lines: { some: soldAs({ orderId: { in: [...values] } }) } }] }),
    product: ({ values }) => ({ lines: { some: soldAs({ styleId: { in: [...values] } }) } }),
    reason: ({ values }) => ({ lines: { some: { removedAt: null, reasonCode: { in: [...values] } } } }),
    // The case's own wish, or one of its rows'. NONE: neither says one, and a live row stands for it.
    wish: ({ values }) => {
      const asked = values.filter((value) => value !== 'NONE') as NonNullable<Prisma.ReturnLineGetPayload<{ select: { outcomeWanted: true } }>['outcomeWanted']>[]
      return {
        OR: [
          { outcomeWanted: { in: asked } },
          { lines: { some: { removedAt: null, outcomeWanted: { in: asked } } } },
          ...(values.includes('NONE') ? [{ outcomeWanted: null, lines: { some: { removedAt: null, outcomeWanted: null } } }] : []),
        ],
      }
    },
    decision: ({ values }) => ({
      OR: [
        { lines: { some: { removedAt: null, disposition: { in: values.filter((value) => value !== 'NONE') as ReturnDisposition[] } } } },
        ...(values.includes('NONE') ? [{ status: { in: [...OPEN_RETURN_STATUSES] }, lines: { some: { removedAt: null, disposition: null } } }] : []),
      ],
    }),
    opened: (ask) => onItsClock(today, (day, zone) => dayWhere<Prisma.ReturnAuthorisationWhereInput>(ask, { today: day, zone, column: (requestedAt) => (requestedAt ? { requestedAt } : NONE) })),
    received: (ask) => onItsClock(today, (day, zone) => dayWhere<Prisma.ReturnAuthorisationWhereInput>(ask, { today: day, zone, column: (receivedAt) => ({ receivedAt }) })),
    owner: ({ values }) => ({ ownerId: { in: [...values] } }),
    source: ({ values }) => ({ channel: { in: [...values] as ('OFFICE' | 'PORTAL' | 'LINK')[] } }),
  })
}

/** What the bar keeps of the repairs: a field a repair does not have keeps none. */
export function repairsBarWhere(actor: Actor, term: string | undefined, /** Each repair on the clock of its company. */ today: GroupToday): Prisma.RepairOrderWhereInput {
  const none = () => NONE
  return filterWhere<typeof RETURNS_FILTERS, Prisma.RepairOrderWhereInput>(RETURNS_FILTERS, asksOf(actor, RETURNS_FILTERS, term), {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    status: ({ values }) => ({ stage: { in: among<RepairStage>(values, REPAIR_STAGES) } }),
    kind: ({ values }) => ({ kind: { in: among<RepairKind>(values, REPAIR_KINDS) } }),
    // A repair has no last day for its garment: only "No date" keeps it.
    due: (ask) => dayWhere<Prisma.RepairOrderWhereInput>(ask, { today: dayToSay(today), column: (day) => (day === null ? {} : NONE) }),
    order: none,
    product: ({ values }) => ({ styleId: { in: [...values] } }),
    reason: none,
    wish: none,
    decision: none,
    opened: (ask) => onItsClock(today, (day, zone) => dayWhere<Prisma.RepairOrderWhereInput>(ask, { today: day, zone, column: (createdAt) => (createdAt ? { createdAt } : NONE) })),
    received: (ask) => onItsClock(today, (day, zone) => dayWhere<Prisma.RepairOrderWhereInput>(ask, { today: day, zone, column: (receivedAt) => ({ receivedAt }) })),
    owner: ({ values }) => ({ ownerId: { in: [...values] } }),
    source: none,
  })
}
