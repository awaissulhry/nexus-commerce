import type { OrderLife } from '@nexus/factory-domain/sales/order-life'

/**
 * In work, one meaning on every page (Home's tile, the tab of Orders): the factory has it. A draft is not in work: it still lies with the
 * customer, and Orders has a tab for it.
 */
export const IN_WORK: readonly OrderLife[] = Object.freeze(['SENT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP'])
