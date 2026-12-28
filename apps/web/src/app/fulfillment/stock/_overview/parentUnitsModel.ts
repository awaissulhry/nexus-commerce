/**
 * The two lists behind "Needs a look": own units that stand on a parent, and own units that stand on a deleted product. The
 * tiles count both; no table of the page has a row for them. One row of GET /api/stock?parents=1 or ?deleted=1.
 */
import type { LocationRow } from '../_window/productWindowModel'

export type UnitsOn = 'parent' | 'deleted'
export const UNITS_ON: Record<UnitsOn, { read: string; title: string; subtitle: string; none: string }> = {
  parent: {
    read: '/api/stock?parents=1&locationType=WAREHOUSE&pageSize=200', title: 'Units on a parent', none: 'No units on a parent now.',
    subtitle: 'These units are booked on the product itself, not on a size. The numbers above count them; the table has no row for them.',
  },
  deleted: {
    read: '/api/stock?deleted=1&locationType=WAREHOUSE&pageSize=200', title: 'Units on a deleted product', none: 'No units on a deleted product now.',
    subtitle: 'These units still lie in the warehouse, but their product is deleted. The numbers above count them; the table has no row for them.',
  },
}

export interface ParentUnit {
  id: string
  quantity: number
  reserved: number
  available: number
  lastUpdatedAt: string | null
  location: { id: string; code: string; name: string }
  product: { id: string; sku: string; name: string }
}
export interface ParentUnitsAnswer { items: ParentUnit[]; total: number }

/** The same row for the window's "Set the count" dialog. The read asks for own warehouses only, so it is editable. */
export const parentUnitRow = (r: ParentUnit): LocationRow => ({
  kind: 'own', levelId: r.id, locationId: r.location.id, code: r.location.code, sub: `Own warehouse · ${r.location.name}`,
  onHand: r.quantity, reserved: r.reserved, available: r.available, inTransit: 0, reorderAt: null, activeReservations: 0,
  lastUpdatedAt: r.lastUpdatedAt, editable: true,
})
