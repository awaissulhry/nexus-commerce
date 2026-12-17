import { PLANNING_VIEW } from '@nexus/factory-domain/planning/permissions'
import { PLANNING_PROMISE_VIEW } from '@nexus/factory-domain/planning/promise/permissions'
import { EXCEPTION_FILTERS, MILESTONE_FILTERS, PROMISE_FILTERS } from '@nexus/factory-domain/views/filters/lists/planning'
import { officeContextOf } from '../../../modules/planning/access'
import { exceptionWall } from '../../../modules/planning/exceptions/exceptions'
import { openOrderWall } from '../../../modules/planning/milestones/world'
import { promiseLineWall } from '../../../modules/planning/promise-keep/lines'
import { filterSource, materialChoices, orderChoices, partyChoices, peopleOf, styleChoices, type FilterSource } from '../source'

/** N33 — the choices of the filter bars of planning, each through the list's own door and wall. A page that reads its list whole names its choices itself (list-frame ListFilter.own). */
export const PLANNING_FILTERS: readonly FilterSource[] = [
  filterSource(EXCEPTION_FILTERS, officeContextOf, PLANNING_VIEW, {
    owner: peopleOf(async ({ db, actor }) => (await db.planningException.findMany({ where: exceptionWall(actor), distinct: ['ownerId'], select: { ownerId: true } })).map((row) => row.ownerId)),
    order: async (caller, ask) => {
      // A past-due exception names its order line; the others their material line, with the order lines it is for.
      const wall = exceptionWall(caller.actor)
      const lineIds = (await caller.db.planningException.findMany({ where: { AND: [wall, { recordType: 'SalesOrderLine' }] }, distinct: ['recordId'], select: { recordId: true } })).flatMap((row) => row.recordId ?? [])
      return orderChoices(() => ({ lines: { some: { OR: [{ id: { in: lineIds } }, { peggings: { some: { requirement: { is: { exceptions: { some: wall } } } } } }] } } }))(caller, ask)
    },
    material: materialChoices((actor) => ({ planningExceptions: { some: exceptionWall(actor) } })),
  }),
  filterSource(PROMISE_FILTERS, officeContextOf, PLANNING_PROMISE_VIEW, {
    customer: partyChoices((actor) => ({ salesOrders: { some: { lines: { some: promiseLineWall(actor) } } } }), 'shown'),
    order: orderChoices((actor) => ({ lines: { some: promiseLineWall(actor) } })),
    product: styleChoices((actor) => ({ salesOrderLines: { some: promiseLineWall(actor) } })),
  }),
  filterSource(MILESTONE_FILTERS, officeContextOf, PLANNING_VIEW, {
    customer: partyChoices((actor) => ({ salesOrders: { some: openOrderWall(actor) } }), 'shown'),
    order: orderChoices(openOrderWall),
    // The gate's planner: who owns it, else who made it (as the row says it).
    owner: peopleOf(async ({ db, actor }) => {
      const [owned, made] = await Promise.all([
        db.orderGate.findMany({ where: { salesOrder: openOrderWall(actor), ownerId: { not: null } }, distinct: ['ownerId'], select: { ownerId: true } }),
        db.orderGate.findMany({ where: { salesOrder: openOrderWall(actor), ownerId: null }, distinct: ['createdById'], select: { createdById: true } }),
      ])
      return [...owned.map((row) => row.ownerId), ...made.map((row) => row.createdById)]
    }),
  }),
]
