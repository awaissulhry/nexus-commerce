import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { WORK_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { officeContextOf } from '../../../modules/production/work-orders/access'
import { workOrderWhere } from '../../../modules/production/work-orders/scope'
import { departmentChoices } from '../departments'
import { filterSource, lineChoices, orderChoices, partyChoices, styleChoices, type FilterSource } from '../source'

/** N33 — the choices of Production's filter bars, each through the list's own wall (work-orders/scope: company, site, customer). */
export const PRODUCTION_FILTERS: readonly FilterSource[] = [
  filterSource(WORK_ORDER_FILTERS, officeContextOf, WORKORDERS_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: workOrderWhere(actor, WORKORDERS_VIEW) } })),
    order: orderChoices((actor) => ({ lines: { some: { workOrderSizes: { some: { workOrder: { is: workOrderWhere(actor, WORKORDERS_VIEW) } } } } } })),
    department: departmentChoices(WORKORDERS_VIEW),
    line: lineChoices((actor) => ({ workOrders: { some: workOrderWhere(actor, WORKORDERS_VIEW) } })),
    product: styleChoices((actor) => ({ workOrders: { some: workOrderWhere(actor, WORKORDERS_VIEW) } })),
  }),
]
