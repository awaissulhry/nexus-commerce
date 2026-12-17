import { WAITING_ON } from '../../../production-brand/waiting'
import { CUSTOMER_URGENCY_STATES } from '../../../production-brand/urgency-state'
import { WORK_ORDER_STATUSES } from '../../../production/work-orders/machine'
import { DEADLINE, listFilters } from '../spec'

/**
 * N33 — the filter bars of Production. A department, a team's line and a place are places in the factory, never a person: no list
 * of hours, pay or speed filters by person (Owner rule W1), and a work order's supervisor is only ever "Mine" (its tile).
 */

export const WORK_ORDER_FILTERS = listFilters({
  list: 'production.work-orders',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'status', kind: 'choice', values: WORK_ORDER_STATUSES },
    { key: 'department', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'waitingOn', kind: 'choice', values: WAITING_ON },
    { key: 'risk', kind: 'choice', values: ['LATE', 'AT_RISK', 'BLOCKED', 'ON_TRACK'] },
    { key: 'blockedBy', kind: 'choice', values: ['HOLD', 'CUSTOMER', 'MATERIAL'] },
    { key: 'urgency', kind: 'choice', values: CUSTOMER_URGENCY_STATES },
    { key: 'rush', kind: 'choice', values: ['true'] },
  ],
})
