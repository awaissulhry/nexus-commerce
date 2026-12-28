/**
 * Change address (PR B) — the pure part of the order window's "Ship to" section: the lines it shows, why "Change
 * address" is held, and the form's starting values. The API sends `shipTo` (what the labels use: the Nexus override,
 * else the channel's address) and `channelShipTo` (the channel's own), both normalised (apps/api services/orders/ship-to.ts).
 */

export interface ShipTo {
  name: string | null
  company: string | null
  line1: string | null
  line2: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  countryCode: string | null
  phone: string | null
  edited: boolean
}

export interface ShipToForm {
  name: string
  company: string
  addressLine1: string
  addressLine2: string
  city: string
  stateOrProvince: string
  postalCode: string
  countryCode: string
  phone: string
}

export interface ShipToShipment {
  status: string
  labelUrl?: string | null
  sendcloudParcelId?: string | null
  labelAttemptId?: string | null
  carrierShipmentId?: string | null
}

export const AMAZON_ADDRESS_REASON = 'Amazon orders ship to the address on the Amazon order. The buyer changes it on Amazon.'
export const LABEL_EXISTS_REASON = 'Void the label first: the address can change only before a label is bought.'

const UNLABELLED = new Set(['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD'])
const CLOSED = new Set(['CANCELLED', 'SHIPPED', 'DELIVERED', 'REFUNDED', 'RETURNED'])

/** The address as lines (name first), for the card and for "Copy address". */
export function shipToLines(shipTo: ShipTo | null | undefined): string[] {
  if (!shipTo) return []
  return [
    shipTo.name,
    shipTo.company,
    shipTo.line1,
    shipTo.line2,
    [shipTo.postalCode, shipTo.city].filter(Boolean).join(' '),
    [shipTo.state, shipTo.countryCode].filter(Boolean).join(' · '),
    shipTo.phone,
  ].filter((line): line is string => !!line)
}

/** Why "Change address" (and "Use the channel address") cannot run now; null when it can. Mirrors the API's refusals. */
export function shipToEditHeldReason(order: { channel: string; status: string; shipments: ShipToShipment[] }, revert = false): string | null {
  if (!revert && order.channel === 'AMAZON') return AMAZON_ADDRESS_REASON
  if (CLOSED.has(order.status)) return `This order is ${order.status.toLowerCase()}: its address can no longer change.`
  const live = order.shipments.filter((s) => s.status !== 'CANCELLED')
  const labelled = live.some((s) => s.labelUrl || s.sendcloudParcelId || s.labelAttemptId || s.carrierShipmentId || !UNLABELLED.has(s.status))
  return labelled ? LABEL_EXISTS_REASON : null
}

/** The form starts from the address the labels use today. */
export function formFromShipTo(shipTo: ShipTo | null | undefined): ShipToForm {
  return {
    name: shipTo?.name ?? '',
    company: shipTo?.company ?? '',
    addressLine1: shipTo?.line1 ?? '',
    addressLine2: shipTo?.line2 ?? '',
    city: shipTo?.city ?? '',
    stateOrProvince: shipTo?.state ?? '',
    postalCode: shipTo?.postalCode ?? '',
    countryCode: shipTo?.countryCode ?? '',
    phone: shipTo?.phone ?? '',
  }
}

/** Nothing was typed that the server would keep: it trims, and writes the country in capitals. */
export const sameForm = (a: ShipToForm, b: ShipToForm): boolean =>
  (Object.keys(a) as Array<keyof ShipToForm>).every((k) => (k === 'countryCode' ? a[k].trim().toUpperCase() === b[k].trim().toUpperCase() : a[k].trim() === b[k].trim()))

/** A missing required field, checked before the call (the API checks again, with the postal-code format). */
export function missingRequired(form: ShipToForm): string | null {
  if (!form.name.trim()) return 'Enter the recipient name.'
  if (!form.addressLine1.trim()) return 'Enter the street address.'
  if (!form.city.trim()) return 'Enter the city.'
  if (!form.postalCode.trim()) return 'Enter the postal code.'
  if (!/^[A-Za-z]{2}$/.test(form.countryCode.trim())) return 'Enter the country as a 2-letter code, for example IT.'
  return null
}
