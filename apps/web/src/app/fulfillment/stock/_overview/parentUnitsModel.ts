/** One row of GET /api/stock?parents=1 (listStockRows), as far as "Units on a parent" reads it. */
import type { LocationRow } from '../_window/productWindowModel'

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
