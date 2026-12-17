import { ORDER_LIFE, orderLifeOf, type OrderLife } from '../sales/order-life'
import { SALES_ORDER_STATUSES, type SalesOrderStatus } from '../sales/orders/orders'

/**
 * N33 — Finance › Prices by customer, the State of a row as its chip says it: `orderLifeOf` of the request's or the order's own status
 * (this list reads no shipments and no print, so neither does the filter). One rule for the chip and for the filter.
 */

/** The requests this list holds: not confirmed yet. A cancelled order is no row. */
export const PRICED_REQUEST_STATUSES = ['DRAFT', 'SENT'] as const

/** How many requests, and how many orders, one read holds (the newest); the page says when there are more. */
export const PRICED_ORDERS_READ = 500

export const requestStatusesOf = (lives: readonly string[]): (typeof PRICED_REQUEST_STATUSES)[number][] => PRICED_REQUEST_STATUSES.filter((status) => lives.includes(orderLifeOf({ request: { status } }).life))
export const orderStatusesOf = (lives: readonly string[]): SalesOrderStatus[] => SALES_ORDER_STATUSES.filter((status) => status !== 'CANCELLED' && lives.includes(orderLifeOf({ order: { status } }).life))

/** The states a row of this list can have, in the order of the order's life. */
export const PRICED_LIVES: readonly OrderLife[] = ORDER_LIFE.filter((life) => requestStatusesOf([life]).length + orderStatusesOf([life]).length > 0)
