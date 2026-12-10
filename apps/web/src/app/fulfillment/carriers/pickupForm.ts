/**
 * Pickup form (carrier drawer, Pickups tab): which carrier the pickup goes to, and what the chosen carrier still needs
 * from the warehouse. The API answers the carriers with GET …/pickups (one per active Sendcloud contract) and checks
 * everything again before it books; this only decides what the form shows.
 */

/** A carrier a Sendcloud pickup can be booked with (GET /fulfillment/carriers/SENDCLOUD/pickups → carriers). */
export interface PickupCarrier {
  code: string
  name: string
  contractId: number
  needsProvince: boolean
  needsPhone: boolean
}

/** The warehouse fields a pickup reads. */
export interface PickupWarehouse {
  id: string
  code: string
  name: string
  isDefault: boolean
  provinceCode?: string | null
  pickupPhone?: string | null
}

/** The Listbox value of a carrier: the contract names it, as one account may have two contracts with one carrier. */
export const carrierValue = (c: PickupCarrier) => `${c.code}:${c.contractId}`

/** The picker's options; a carrier with several contracts shows the contract. Empty when there is nothing to choose. */
export function carrierOptions(carriers: PickupCarrier[]): Array<{ value: string; label: string }> {
  if (carriers.length < 2) return []
  return carriers.map((c) => ({
    value: carrierValue(c),
    label: carriers.filter((o) => o.code === c.code).length > 1 ? `${c.name} · contract ${c.contractId}` : c.name,
  }))
}

/** The carrier of this pickup: the only one, or the one chosen; none while several are offered and none is chosen. */
export function chosenCarrier(carriers: PickupCarrier[], value: string): PickupCarrier | null {
  if (carriers.length === 1) return carriers[0]
  return carriers.find((c) => carrierValue(c) === value) ?? null
}

/** What the chosen carrier needs and the chosen warehouse lacks: the form asks for it inline and saves it there. */
export function missingWarehouseFields(carrier: PickupCarrier | null, warehouse: PickupWarehouse | null) {
  return {
    provinceCode: !!(carrier?.needsProvince && warehouse && !warehouse.provinceCode),
    pickupPhone: !!(carrier?.needsPhone && warehouse && !warehouse.pickupPhone),
  }
}

/** The POST body of a one-time pickup. */
export function pickupRequestBody(
  draft: { warehouseId: string; scheduledFor: string; notes: string },
  carrier: PickupCarrier | null,
) {
  return {
    warehouseId: draft.warehouseId || null,
    scheduledFor: new Date(draft.scheduledFor).toISOString(),
    notes: draft.notes || null,
    isRecurring: false,
    ...(carrier ? { carrierCode: carrier.code, contractId: carrier.contractId } : {}),
  }
}

/** Why the form cannot be sent yet, in one sentence; null when it can. */
export function pickupBlocker(carriers: PickupCarrier[], value: string, scheduledFor: string): string | null {
  if (!scheduledFor) return 'Pick a date for the pickup.'
  if (carriers.length > 1 && !chosenCarrier(carriers, value)) return 'Choose the carrier for this pickup.'
  return null
}
