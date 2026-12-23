/**
 * What changes the warehouse's list, as far as a phone hears it (each is sent to the floor). A message is a hint: the list is read again. What
 * the floor is not told (a delivery booked in the office, a new order of the buyer) comes with the next read while the page is in view.
 */
export const WAREHOUSE_LIVE_TYPES = ['return.received', 'return.received_back', 'return.status_changed', 'inventory.warehouse_task_changed', 'inventory.issued', 'inventory.returned', 'help_call.raised', 'help_call.answered', 'help_call.changed', 'shipping.carton_packed', 'shipment.packing_changed'] as const
export const warehouseReadsAgainOn = (type: string): boolean => (WAREHOUSE_LIVE_TYPES as readonly string[]).includes(type)
/** Changes come in groups: one read for all of them. */
export const WAREHOUSE_PAUSE_MS = 700
export const WAREHOUSE_EVERY_MS = 60_000
