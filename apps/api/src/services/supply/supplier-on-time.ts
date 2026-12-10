/**
 * How a supplier's on-time rate is counted. One place for the supplier scorecard
 * (GET /fulfillment/suppliers/:id/scorecard) and the replenishment rule context
 * (`supplier.onTimeRate`), so both count the same way.
 *
 * An arrived inbound shipment is on time when it arrived on or before its expected date.
 * A shipment with no expected date counts as late. Shipments that have not arrived are
 * not counted at all.
 */

export interface ArrivalDates {
  expectedAt: Date | null
  arrivedAt: Date | null
}

export function isOnTimeArrival(ship: ArrivalDates): boolean {
  return ship.expectedAt != null && ship.arrivedAt != null && ship.arrivedAt.getTime() <= ship.expectedAt.getTime()
}

/** Arrived and on-time counts over the shipments given; rate is undefined when none arrived. */
export function countOnTimeArrivals(ships: readonly ArrivalDates[]): { arrivedCount: number; onTimeCount: number; rate: number | undefined } {
  let arrivedCount = 0
  let onTimeCount = 0
  for (const ship of ships) {
    if (ship.arrivedAt == null) continue
    arrivedCount++
    if (isOnTimeArrival(ship)) onTimeCount++
  }
  return { arrivedCount, onTimeCount, rate: arrivedCount === 0 ? undefined : onTimeCount / arrivedCount }
}
