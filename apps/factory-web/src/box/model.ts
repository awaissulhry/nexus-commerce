import type { Box, BoxDoor, Boxes, OfficeBox, PortalBox } from '../lib/box-receipt/api'
import type { BoxFailure } from '../lib/box-receipt/model'

/** The box page's facts without a screen (`/box/<code>`; app/box). */

export interface BoxPageData {
  readonly door: BoxDoor
  /** The code as the label carries it: it asks the same box again. */
  readonly code: string
  readonly number: string
  readonly seq: number
  readonly boxes: Boxes
  /** The whole shipment: the portal order's Shipments tab, or the office's shipment record. */
  readonly shipmentHref: string
  /** The office: the company it writes in, and the same number in another company of the group. */
  readonly company: string | null
  readonly alsoIn: readonly { readonly name: string; readonly href: string }[]
}

/** What the page draws: the data, the press being saved, what went wrong. */
export interface BoxPageModel extends BoxPageData {
  readonly busy: string | null
  readonly failure: BoxFailure | null
}

export const boxHref = (code: string, companyId: string | null = null): string => `/box/${encodeURIComponent(code)}${companyId ? `?company=${encodeURIComponent(companyId)}` : ''}`

export const officeBoxData = (code: string, read: OfficeBox): BoxPageData => ({
  door: 'office',
  code,
  number: read.number,
  seq: read.seq,
  boxes: read.boxes,
  shipmentHref: `/w/${encodeURIComponent(read.company.code)}/warehouse/shipments/${encodeURIComponent(read.boxes.shipmentId)}?tab=carrier`,
  company: read.company.code,
  alsoIn: read.alsoIn.map((company) => ({ name: company.name, href: boxHref(code, company.id) })),
})

export const portalBoxData = (code: string, read: PortalBox, party: string): BoxPageData => ({
  door: 'portal',
  code,
  number: read.number,
  seq: read.seq,
  boxes: read.boxes,
  shipmentHref: `/p/${encodeURIComponent(party)}/orders/${encodeURIComponent(read.orderId)}?tab=shipments#shipment-${read.boxes.shipmentId}`,
  company: null,
  alsoIn: [],
})

/** The box the code names, among its shipment's. */
export const boxOf = (data: Pick<BoxPageData, 'boxes' | 'seq'>): Box | null => data.boxes.boxes.find((box) => box.seq === data.seq) ?? null

/**
 * Where a signed-out person signs in: this device's own door when only one is known (the portal it last opened, or the office's company
 * name), else the page asks. The code stays in the address both sign-ins return to.
 */
export function signInDoor(known: { readonly portal: boolean; readonly office: boolean }): BoxDoor | null {
  if (known.portal === known.office) return null
  return known.portal ? 'portal' : 'office'
}
