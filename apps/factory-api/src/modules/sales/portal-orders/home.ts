import { OFFERED_REQUEST } from './listed'
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { isOnTheWay } from '@nexus/factory-domain/sales/portal-orders/shipments'
import { isOpenForCustomer, isStillToShip, weekOf } from '@nexus/factory-domain/sales/portal-orders/status'
import type { HomeSource } from '../../../platform/portal/home/sources'
import { isDraftKeeper, portalReader } from './access'
import { statusOfOrder } from './orders'
import { handStepOf, standingStepsOf } from '../orders/step-read' // N16
import { orderWaitsOf, portalWaitsReader, waitCountsView } from '../orders/waits' // N14
import { readOrders, readShipments, saidPromise } from './store'
import { portalDay } from '../../../platform/portal/clock'

/**
 * B-W2b-175: a customer's Home counts of its orders (design portal.customer.home "At a glance": Open orders, In production,
 * Shipping this week; "Your next deliveries" is the list itself: GET /portal/sales-orders?chip=OPEN&limit=5&progress=true;
 * portal.customer.orders "On the way"). Read in the party's scope, in the portal's company; null for a person whose role
 * does not see the orders (fails closed: the tile shows nothing).
 *
 *   orders.open                 orders not delivered or cancelled yet
 *   orders.in_production        orders in production
 *   orders.shipping_this_week   orders with pieces still to leave, promised this week (Monday to Sunday, Rome)
 *   orders.in_transit           shipments on the way to them
 *   orders.waits_for_you        N14 (owner round 2026-12-17, Session 3 PR 2): the things that wait for the customer on its orders, as each
 *                               order's window lists them (../orders/waits.ts: the ONE read; payments only with the price right)
 */
export const SALES_ORDER_COUNTS: HomeSource = Object.freeze<HomeSource>({
  name: 'salesOrders',
  counts: [
    { key: 'orders.open', area: 'orders', kinds: ['CUSTOMER'], words: { it: 'Ordini aperti', en: 'Open orders' } },
    { key: 'orders.in_production', area: 'orders', kinds: ['CUSTOMER'], words: { it: 'In produzione', en: 'In production' } },
    { key: 'orders.shipping_this_week', area: 'orders', kinds: ['CUSTOMER'], words: { it: 'In spedizione questa settimana', en: 'Shipping this week' } },
    { key: 'orders.in_transit', area: 'orders', kinds: ['CUSTOMER'], words: { it: 'In viaggio', en: 'On the way' } },
    { key: 'orders.waits_for_you', area: 'orders', kinds: ['CUSTOMER'], words: { it: 'Aspettano voi', en: 'Waiting for you' } },
  ],
  async read(app, request, now) {
    const reader = portalReader(app, request)
    const none = { 'orders.open': null, 'orders.in_production': null, 'orders.shipping_this_week': null, 'orders.in_transit': null, 'orders.waits_for_you': null }
    if (!can(reader.actor, PORTAL_SALES_ORDERS_VIEW, { companyId: reader.session.company.id, partyId: reader.session.partyId })) return none
    const { orders, shipments, standing, requests } = await request.withClient(async (client) => {
      const orders = await readOrders(client, reader.session.company.id)
      // N16 (D1): the steps set by hand the office showed this customer count as the step shown.
      return { orders, shipments: await readShipments(client, orders.map((order) => order.id)), standing: await standingStepsOf(client, orders.map((order) => order.id), { customer: true }), requests: await client.portalOrderRequest.findMany({ where: { companyId: reader.session.company.id, OR: [{ status: { in: isDraftKeeper(reader) ? ['DRAFT', 'SENT'] : ['SENT'] } }, OFFERED_REQUEST] }, select: { id: true } }) }
    })
    const waits = await reader.inTenant((client) => orderWaitsOf(client, portalWaitsReader({ ...reader, partyId: reader.session.partyId }), { orderIds: orders.map((order) => order.id), requestIds: requests.map((row) => row.id) })) // N14
    const week = weekOf(await portalDay(request, now))
    // B-OP-044 (order page N6): a shared shipment counts on every order it carries.
    const statuses = orders.map((order) => ({ order, status: statusOfOrder(order, shipments.filter((row) => row.salesOrderIds.includes(order.id)), handStepOf(order.status, standing.get(order.id))) }))
    const promised = (day: string | null): boolean => day !== null && day >= week.from && day <= week.to
    return {
      'orders.open': statuses.filter((entry) => isOpenForCustomer(entry.status)).length,
      'orders.in_production': statuses.filter((entry) => entry.status === 'IN_PRODUCTION').length,
      'orders.shipping_this_week': statuses.filter((entry) => isStillToShip(entry.status) && promised(saidPromise(entry.order.status, entry.order.promiseDate))).length,
      'orders.in_transit': shipments.filter((row) => isOnTheWay(row.status)).length,
      'orders.waits_for_you': [...waits.values()].reduce((sum, of) => sum + waitCountsView(of).forYou, 0),
    }
  },
})
