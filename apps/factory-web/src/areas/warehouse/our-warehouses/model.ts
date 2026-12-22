import type { AtWarehouseRow, OnTheWayRow, OurWarehouse } from '../../sales/orders/record/shipments/legs/api'
import type { ShipRights } from '../../sales/orders/record/shipments/legs/model'

/**
 * owb-ss3 step 3.4 (design plan § 7 "to our warehouse first"; office.js `officeWarehouse`) — Warehouse › Our warehouses, pure: one section
 * per warehouse of the company (`GET /shipping/our-warehouses`): **At our warehouse** (the customer, its orders, the pieces, since when,
 * the customer's label here or awaited; the oldest first) with **Send on to the customer**, and **On the way** (the customer, the pieces,
 * the day it left; the oldest first) with **It arrived at the warehouse**. The acts are pack and send (shipping.manage): the read carries no
 * row `may`, so the page offers them by the right and the leg's window reads the shipment's own leg first (its `may` and version) — the
 * server keeps the last word. The words are `our-warehouses`.
 */

export interface AtRow extends AtWarehouseRow {
  readonly label: boolean
}

export interface WarehouseSection {
  readonly siteId: string
  readonly code: string
  readonly name: string
  readonly place: string
  readonly at: readonly AtRow[]
  readonly onTheWay: readonly OnTheWayRow[]
  readonly pieces: { readonly at: number; readonly onTheWay: number }
}

const sum = (rows: readonly { readonly pieces: number }[]): number => rows.reduce((total, row) => total + row.pieces, 0)

/** The sections, by warehouse name; inside, the oldest first (the one that waits longest on top). */
export function sectionsOf(warehouses: readonly OurWarehouse[]): WarehouseSection[] {
  return [...warehouses]
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.code.localeCompare(b.code, 'en'))
    .map((warehouse) => {
      const at = [...warehouse.atWarehouse].sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt)).map((row) => ({ ...row, label: row.labelSentAt !== null }))
      const onTheWay = [...warehouse.onTheWay].sort((a, b) => a.shippedAt.localeCompare(b.shippedAt))
      return {
        siteId: warehouse.siteId,
        code: warehouse.code,
        name: warehouse.name,
        place: [warehouse.city, warehouse.country].filter((part): part is string => !!part).join(', '),
        at,
        onTheWay,
        pieces: { at: sum(at), onTheWay: sum(onTheWay) },
      }
    })
}

/** The acts the page offers: Send on and It arrived (pack and send); a planner or a reader sees none. */
export const actsOf = (rights: Pick<ShipRights, 'send'>): { readonly sendOn: boolean; readonly arrived: boolean } => ({ sendOn: rights.send, arrived: rights.send })

/**
 * owb-ss-lm1a (office.js `officeWarehouse`: ONE list per warehouse) — the section's cards: what sits there (the oldest first), then what is
 * on its way there (the oldest first); each says where it is and whether the customer's label came.
 */
export interface WarehouseRow {
  readonly shipmentId: string
  readonly number: string
  readonly customer: AtWarehouseRow['customer']
  readonly salesOrders: readonly { readonly id: string; readonly number: string }[]
  readonly pieces: number
  readonly label: boolean
  readonly where: 'here' | 'way'
  /** Pieces that left it on their own: the rest follows the same way, never whole. */
  readonly gone: number
  /** Single pieces of it that a customer's package waits for: they leave with that package, so the box does not go whole. */
  readonly asked: number
  /** What it meets on its way to the customer (null: neither a customs border nor another state of the EU). */
  readonly border: AtWarehouseRow['border']
}

export function rowsOf(section: Pick<WarehouseSection, 'at' | 'onTheWay'>): WarehouseRow[] {
  return [
    ...section.at.map((row) => ({ shipmentId: row.shipmentId, number: row.number, customer: row.customer, salesOrders: row.salesOrders, pieces: row.pieces, label: row.label, where: 'here' as const, gone: row.gone ?? 0, asked: row.asked ?? 0, border: row.border ?? null })),
    ...section.onTheWay.map((row) => ({ shipmentId: row.shipmentId, number: row.number, customer: row.customer, salesOrders: row.salesOrders, pieces: row.pieces, label: row.labelSentAt !== null, where: 'way' as const, gone: 0, asked: 0, border: null })),
  ]
}

/** How many days a shipment has waited at our warehouse (whole days, never below 0). */
export function daysWaiting(arrivedAt: string, now: Date = new Date()): number {
  const days = Math.floor((now.getTime() - Date.parse(arrivedAt)) / 86_400_000)
  return Number.isFinite(days) && days > 0 ? days : 0
}
