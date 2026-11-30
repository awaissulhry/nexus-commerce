import type { TransportBy } from '../shipments'

/**
 * What goes wrong quietly when goods leave (owr- S3, owr-s3-4 step 1; research R6 B9; design prototype ship.js shShip "Left with no
 * carrier chosen", core.js sendOn): a WARNING, never a stop — the act is done, and its own audit row keeps `after.leftWarnings`
 * (the codes) so the history can say it ("Left with no carrier chosen"). Not an OrderWarningKind (sales/warnings/kinds): those stop
 * with a 409 until the caller passes them on; these never stop. Pure.
 *
 *   NO_CARRIER   the goods left with the carrier's transport (transportBy CARRIER) and no carrier chosen — no carrier code and no
 *                carrier name on the shipment (Ship it); Send on from our warehouse with no carrier given
 */
export const LEFT_WARNINGS = ['NO_CARRIER'] as const
export type LeftWarning = (typeof LEFT_WARNINGS)[number]

/** The words of each warning (the screens use their own words by the code; these are the API's and the history's fallback). */
export const LEFT_WARNING_WORDS: Readonly<Record<LeftWarning, { readonly en: string; readonly it: string }>> = Object.freeze({
  NO_CARRIER: { en: 'Left with no carrier chosen', it: 'Partita senza un corriere scelto' },
})

const blank = (value: string | null | undefined): boolean => value === null || value === undefined || value.trim() === ''

/** Ship it: the warnings of a shipment that leaves now (its transport and carrier as stored). */
export function leftWarningsOfShipment(shipment: { readonly transportBy: TransportBy | string; readonly carrierCode: string | null; readonly carrierName: string | null }): LeftWarning[] {
  return shipment.transportBy === 'CARRIER' && blank(shipment.carrierCode) && blank(shipment.carrierName) ? ['NO_CARRIER'] : []
}

/** Send on: the warnings of goods sent on from our warehouse (the carrier the office typed in the row, maybe none). */
export function leftWarningsOfSendOn(input: { readonly carrier: string | null | undefined }): LeftWarning[] {
  return blank(input.carrier) ? ['NO_CARRIER'] : []
}

/** The audit row's part: `{ leftWarnings: [...] }`, or nothing when none. */
export const leftWarningsAfter = (warnings: readonly LeftWarning[]): { leftWarnings?: LeftWarning[] } => (warnings.length > 0 ? { leftWarnings: [...warnings] } : {})
