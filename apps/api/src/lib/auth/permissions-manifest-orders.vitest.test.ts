/**
 * MCP full control 07 O1 — sending the day's corrispettivi (B2C fiscal summary) to the RT is a fiscal act, not an
 * export: it needs `orders.edit`. Before, the `/api/corrispettivi` prefix gave every route, the dispatch included,
 * to `orders.export`. Reading the XML and the preview stay exports.
 *
 * Expected permissions are written from the route's purpose (see permissions-manifest-order.vitest.test.ts).
 */
import { describe, expect, it } from 'vitest'
import { permissionForRoute } from './permissions-manifest.js'

describe('07 O1 — corrispettivi permissions', () => {
  it.each([
    ['POST', '/api/corrispettivi/daily/:date/dispatch', 'orders.edit'],
    ['GET', '/api/corrispettivi/daily/:date.xml', 'orders.export'],
    ['GET', '/api/corrispettivi/daily/:date/preview', 'orders.export'],
  ])('%s %s requires %s', (method, path, permission) => {
    expect(permissionForRoute(method, path)).toBe(permission)
  })
})

describe('Outbound v2 — Contact buyer drafts', () => {
  it.each([
    ['POST', '/api/orders/:id/buyer-messages/draft', 'orders.edit'],
    ['GET', '/api/orders/:id/buyer-messages', 'orders.view'],
  ])('%s %s requires %s', (method, path, permission) => {
    expect(permissionForRoute(method, path)).toBe(permission)
  })
})

describe('A person\'s own views of All orders and Buyers', () => {
  it.each([
    ['GET', '/api/orders/views', 'orders.view'],
    ['POST', '/api/orders/views', 'orders.view'],
    ['PATCH', '/api/orders/views/:id', 'orders.view'],
    ['DELETE', '/api/orders/views/:id', 'orders.view'],
    ['POST', '/api/buyers/views', 'customers.view'],
    ['DELETE', '/api/buyers/views/:id', 'customers.view'],
    ['POST', '/api/orders/bulk-mark-shipped', 'orders.edit'],
    ['POST', '/api/orders/bulk-tag', 'orders.edit'],
    // The question before a button for many: who releases a parcel may ask too.
    ['POST', '/api/orders/bulk-ask', 'orders.view'],
    ['POST', '/api/fulfillment/outbound/orders/release/undo', 'outbound.manage'],
    ['PUT', '/api/orders/:id/tax', 'customers.edit'],
  ])('%s %s requires %s', (method, path, permission) => {
    expect(permissionForRoute(method, path)).toBe(permission)
  })
})
