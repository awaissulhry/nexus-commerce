import type { Prisma } from '@nexus/factory-db'
import { holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { PRODUCTION_BUNDLES_VIEW } from '@nexus/factory-domain/production/bundles/permissions'
import { PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { PRODUCTION_CUTTING_VIEW } from '@nexus/factory-domain/production/cutting/permissions'
import { PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { PRODUCTION_INSTRUCTIONS_VIEW } from '@nexus/factory-domain/production/instructions/permissions'
import { PRODUCTION_LABOUR_VIEW } from '@nexus/factory-domain/production/labour/permissions'
import { PRODUCTION_SCRAP_VIEW } from '@nexus/factory-domain/production/scrap/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { BASKET_BOARD_FILTERS, BUNDLE_FILTERS, CALL_FILTERS, CUTTING_FILTERS, HISTORY_FILTERS, INSTRUCTION_FILTERS, LABOUR_CHANGE_FILTERS, LABOUR_QUEUE_FILTERS, LINE_DAY_FILTERS, SCRAP_FILTERS, STUCK_FILTERS, TEAMS_BOARD_FILTERS, WORK_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { LIVE_WORK } from '../../../modules/production/baskets/board-store'
import { officeOf as callsDoor } from '../../../modules/production/calls/access'
import { callsOf } from '../../../modules/production/calls/reads'
import { officeOf as cuttingDoor } from '../../../modules/production/cutorders/access'
import { cutOrdersOf } from '../../../modules/production/cutorders/read'
import { HIDE_CUT } from '../../../modules/production/cutting/office'
import { historyBaskets, historyCustomers, historyOrders, historyPeople, historyTeams } from '../../../modules/production/history/filters'
import { officeOfHistory } from '../../../modules/production/history/read'
import { instructionsOf, officeOf as instructionsDoor } from '../../../modules/production/instructions/store'
import { labourDoor, labourLines } from '../../../modules/production/labour/access'
import { WAITING_STATUSES } from '../../../modules/production/order-teams/no-team'
import { ORDER_DONE_STATUSES } from '../../../modules/production/order-teams/read'
import { reworksOf, scrapOrdersOf, scrapReasonChoices, scrapScansOf, scrapStationsOf } from '../../../modules/production/scrap/filters'
import { officeContextOf } from '../../../modules/production/work-orders/access'
import { workOrderWhere } from '../../../modules/production/work-orders/scope'
import { departmentChoices, departmentNumbers } from '../departments'
import { colourwayChoices, filterSource, libraryOperationChoices, lineChoices, lotChoices, materialChoices, operationChoices, orderChoices, partyChoices, reasonChoices, sizeChoices, stationChoices, styleChoices, teamChoices, workOrderChoices, type FilterSource } from '../source'

/** Cutting's rows: the cut orders the person reaches, and the work orders with a part cut from hides. */
const cutsOf = (actor: Actor): Prisma.WorkOrderWhereInput => ({ AND: [workOrderWhere(actor, PRODUCTION_CUTTING_VIEW), { status: { in: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'] } }, HIDE_CUT] })

/** Bundles' rows, by their work orders. */
const bundledOf = (actor: Actor): Prisma.WorkOrderWhereInput => ({ AND: [workOrderWhere(actor, PRODUCTION_BUNDLES_VIEW), { bundles: { some: {} } }] })
const bundledCells = (actor: Actor): Prisma.WorkOrderSizeWhereInput => ({ workOrder: { is: workOrderWhere(actor, PRODUCTION_BUNDLES_VIEW) }, bundles: { some: {} } })

/** Stuck bundles' rows: the bundles that still move. */
const stuckOf = (actor: Actor): Prisma.WorkOrderWhereInput => ({ AND: [workOrderWhere(actor, PRODUCTION_BUNDLES_VIEW), ON_THE_FLOOR] })
const stuckCells = (actor: Actor): Prisma.WorkOrderSizeWhereInput => ({ workOrder: { is: stuckOf(actor) }, bundles: { some: { status: 'ACTIVE' } } })

/** The work orders with a basket on the Baskets board (modules/production/baskets board-store liveBaskets). */
const ON_THE_FLOOR: Prisma.WorkOrderWhereInput = { status: { in: [...LIVE_WORK] }, bundles: { some: { status: 'ACTIVE' } } }
const onTheBoard = (actor: Actor): Prisma.WorkOrderWhereInput => ({ AND: [workOrderWhere(actor, WORKORDERS_VIEW), ON_THE_FLOOR] })

/** The customer's own reference of an order is for who reads the orders (order-teams/read.ts). */
const readsOrders = (actor: Actor): boolean => holds(actor, ORDERS_VIEW)

/** The orders of the Teams page, each inside the reader's company, site and customers: an open team row, or no team yet. */
const TEAM_ROW = { company: 'companyId', site: 'siteId', party: 'partyId' } as const
/** A line of an order from the customer's portal names no site: it is chosen too. */
const TEAM_LINE = { ...TEAM_ROW, site: { field: 'siteId', nullable: true } } as const
const givenOf = (actor: Actor): Prisma.OrderTeamWhereInput => ({ AND: [{ endedAt: null }, scopeWhere(actor, WORKORDERS_VIEW, TEAM_ROW) as Prisma.OrderTeamWhereInput] })
const teamOrdersOf = (actor: Actor): Prisma.SalesOrderWhereInput => ({
  AND: [
    { status: { notIn: [...ORDER_DONE_STATUSES] } },
    {
      OR: [
        { orderTeams: { some: givenOf(actor) } },
        { status: { in: [...WAITING_STATUSES] }, orderTeams: { none: { endedAt: null } }, lines: { some: { AND: [{ takenOut: false }, scopeWhere(actor, WORKORDERS_VIEW, TEAM_LINE) as Prisma.SalesOrderLineWhereInput] } } },
      ],
    },
  ],
})

/** The styles with an instruction of their own this person reads. */
const instructedOf = (actor: Actor): Prisma.StyleWhereInput => ({ revisions: { some: { workInstructions: { some: instructionsOf(actor) as Prisma.WorkInstructionWhereInput } } } })

/** N33 — the choices of Production's filter bars, each through the list's own wall (work-orders/scope: company, site, customer). */
export const PRODUCTION_FILTERS: readonly FilterSource[] = [
  filterSource(WORK_ORDER_FILTERS, officeContextOf, WORKORDERS_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: workOrderWhere(actor, WORKORDERS_VIEW) } })),
    order: orderChoices((actor) => ({ lines: { some: { workOrderSizes: { some: { workOrder: { is: workOrderWhere(actor, WORKORDERS_VIEW) } } } } } })),
    department: departmentChoices(WORKORDERS_VIEW),
    line: lineChoices((actor) => ({ workOrders: { some: workOrderWhere(actor, WORKORDERS_VIEW) } })),
    product: styleChoices((actor) => ({ workOrders: { some: workOrderWhere(actor, WORKORDERS_VIEW) } })),
  }),
  filterSource(CUTTING_FILTERS, cuttingDoor, PRODUCTION_CUTTING_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: { OR: [cutsOf(actor), { sizes: { some: { cutOrderLines: { some: { cutOrder: { is: cutOrdersOf(actor) } } } } } }] } } })),
    material: materialChoices((actor) => ({ OR: [{ tracking: 'HIDE', bomLines: { some: { workOrderMaterials: { some: { workOrder: { is: cutsOf(actor) } } } } } }, { cutOrders: { some: cutOrdersOf(actor) } }] })),
    lot: lotChoices((actor) => ({ hides: { some: { cutLogs: { some: { reversalOfId: null, reversals: { none: {} }, workOrder: { is: cutsOf(actor) } } } } } })),
  }),
  filterSource(BUNDLE_FILTERS, officeContextOf, PRODUCTION_BUNDLES_VIEW, {
    // The work order's customer, or its cells' where the work order names none (made before the one-customer rule).
    customer: partyChoices((actor) => ({ OR: [{ workOrders: { some: bundledOf(actor) } }, { salesOrders: { some: { lines: { some: { workOrderSizes: { some: { AND: [bundledCells(actor), { workOrder: { is: { partyId: null } } }] } } } } } } }] }), 'code'),
    order: workOrderChoices(bundledOf),
    product: styleChoices((actor) => ({ workOrders: { some: bundledOf(actor) } })),
    colour: colourwayChoices((actor) => ({ workOrderSizes: { some: bundledCells(actor) } })),
    size: sizeChoices(bundledCells),
  }),
  // Floor now › Stuck bundles (the page's own customer filter stands beside it).
  filterSource(STUCK_FILTERS, officeContextOf, PRODUCTION_BUNDLES_VIEW, {
    order: workOrderChoices(stuckOf),
    product: styleChoices((actor) => ({ workOrders: { some: stuckOf(actor) } })),
    colour: colourwayChoices((actor) => ({ workOrderSizes: { some: stuckCells(actor) } })),
    size: sizeChoices(stuckCells),
  }),
  filterSource(BASKET_BOARD_FILTERS, officeContextOf, WORKORDERS_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: onTheBoard(actor) } }), 'shown'),
    order: orderChoices((actor) => ({ lines: { some: { workOrderSizes: { some: { workOrder: { is: onTheBoard(actor) } } } } } }), readsOrders),
    department: departmentChoices(WORKORDERS_VIEW),
    team: teamChoices((actor) => ({ orderTeams: { some: givenOf(actor) } })),
    product: styleChoices((actor) => ({ workOrders: { some: onTheBoard(actor) } })),
  }),
  filterSource(TEAMS_BOARD_FILTERS, officeContextOf, WORKORDERS_VIEW, {
    customer: partyChoices((actor) => ({ salesOrders: { some: teamOrdersOf(actor) } })),
    order: orderChoices(teamOrdersOf, readsOrders),
    team: teamChoices((actor) => ({ orderTeams: { some: givenOf(actor) } })),
    department: departmentNumbers(WORKORDERS_VIEW),
    product: styleChoices((actor) => ({ salesOrderLines: { some: { takenOut: false, order: { is: teamOrdersOf(actor) } } } })),
  }),
  filterSource(CALL_FILTERS, callsDoor, PRODUCTION_CALLS_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: { AND: [workOrderWhere(actor, PRODUCTION_CALLS_VIEW), { helpCalls: { some: callsOf(actor) } }] } } })),
    type: reasonChoices('HELP_CALL', async ({ db, actor }) => (await db.helpCallType.findMany({ where: { calls: { some: callsOf(actor) } }, distinct: ['code'], select: { code: true } })).map((row) => row.code)),
    line: lineChoices((actor) => ({ helpCalls: { some: callsOf(actor) } })),
    station: stationChoices((actor) => ({ helpCalls: { some: callsOf(actor) } })),
  }),
  filterSource(SCRAP_FILTERS, officeContextOf, PRODUCTION_SCRAP_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: scrapOrdersOf(actor) } })),
    reason: scrapReasonChoices,
    product: styleChoices((actor) => ({ workOrders: { some: scrapOrdersOf(actor) } })),
    operation: operationChoices((actor) => ({ OR: [{ scans: { some: scrapScansOf(actor) } }, { reworkFound: { some: reworksOf(actor) } }, { reworkDone: { some: { AND: [reworksOf(actor), { OR: [{ foundAtOperationId: null }, { status: 'DONE', scrapQuantity: { gt: 0 } }] }] } } }] })),
    station: stationChoices(scrapStationsOf),
  }),
  filterSource(INSTRUCTION_FILTERS, instructionsDoor, PRODUCTION_INSTRUCTIONS_VIEW, {
    customer: partyChoices((actor) => ({ brandStyles: { some: instructedOf(actor) } })),
    product: styleChoices(instructedOf),
    operation: libraryOperationChoices((actor) => ({ workInstructions: { some: instructionsOf(actor) as Prisma.WorkInstructionWhereInput } })),
  }),
  // The labour lists hold every customer's work: their door refuses a person limited to some (B-PR-07).
  filterSource(LABOUR_QUEUE_FILTERS, labourDoor, PRODUCTION_LABOUR_VIEW, { line: lineChoices(labourLines) }),
  filterSource(LABOUR_CHANGE_FILTERS, labourDoor, PRODUCTION_LABOUR_VIEW, { line: lineChoices(labourLines) }),
  filterSource(LINE_DAY_FILTERS, labourDoor, PRODUCTION_LABOUR_VIEW, { line: lineChoices(labourLines) }),
  // S5 N26: Who had what. A person only where their site names its workers (production/history/filters).
  filterSource(HISTORY_FILTERS, officeOfHistory, PRODUCTION_DISPATCH_VIEW, {
    customer: historyCustomers,
    order: historyOrders,
    department: departmentChoices(PRODUCTION_DISPATCH_VIEW),
    team: historyTeams,
    person: historyPeople,
    basket: historyBaskets,
  }),
]
