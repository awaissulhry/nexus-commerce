import type { OrderRecord } from './api'

/**
 * The Lines tab of a portal order by its state (owb-po6.1, design `lineMay`): confirmed (REQUESTED … PARTLY_SHIPPED: what is typed is an ask,
 * nothing changes before the factory answers) · shipped (SHIPPED, DELIVERED, CANCELLED: "It left the factory. A change now is a return.").
 */
export function linesModeOf(status: OrderRecord['order']['status']): 'confirmed' | 'shipped' {
  return status === 'SHIPPED' || status === 'DELIVERED' || status === 'CANCELLED' ? 'shipped' : 'confirmed'
}
