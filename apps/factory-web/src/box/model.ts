import type { BrandingTokens } from '@nexus/ui/tokens/branding'
import type { Box, BoxAct, BoxDoor, Boxes, OfficeBox, PortalBox } from '../lib/box-receipt/api'
import { rowAct, type BoxFailure } from '../lib/box-receipt/model'
import { portalAddress, type PortalAddress } from '../portal/signin/model'

/** The box page's facts without a screen (`/box/<code>`; app/box). */

export interface BoxPageData {
  readonly door: BoxDoor
  /** The code as the label carries it: it asks the same box again. */
  readonly code: string
  readonly number: string
  readonly seq: number
  readonly boxes: Boxes
  /** The clock of the company it is read in: the page has no frame that says it, and the server draws it. */
  readonly timeZone?: string | undefined
  /** The portal: whose it is, as its pages are drawn, and the order whose picture stands beside the box. */
  readonly brand: BrandingTokens | null
  readonly orderId: string | null
  /** The whole shipment: the portal order's Shipments tab, or the office's shipment record. */
  readonly shipmentHref: string
  /** The office: the company it writes in, and the same number in another company of the group. */
  readonly company: string | null
  readonly alsoIn: readonly { readonly name: string; readonly href: string }[]
  /** The person who receives the goods came by the QR on the box: the box stands in front of them. */
  readonly scanned: boolean
}

/** What the page draws: the data, the press being saved, what went wrong. */
export interface BoxPageModel extends BoxPageData {
  readonly busy: string | null
  readonly failure: BoxFailure | null
  /** The scan marked it, not a press: the page says so beside its Undo. */
  readonly byScan: boolean
}

export const boxHref = (code: string, companyId: string | null = null): string => `/box/${encodeURIComponent(code)}${companyId ? `?company=${encodeURIComponent(companyId)}` : ''}`
/** The address the QR holds, inside this web (boxPath of lib/box-receipt lets it through a sign-in). */
export const scannedBoxHref = (code: string, portal: PortalAddress): string => `${boxHref(code)}?p=${portal.tenant}~${portal.company}`
/**
 * The address forgets the scan, and Next's router with it: else the router keeps the old address and writes `?p=` back with the next refresh of
 * the page, and a reload then marks the box again, also after somebody took the delivery back. Two things make the router listen: no state of
 * our own (null; a state that is Next's own is taken for its own call), and one moment's wait — on a fresh page this page's first effect runs
 * before the one in which the router starts to listen.
 */
export const forgetScan = (page: { readonly history: Pick<History, 'replaceState'>; setTimeout(run: () => void): unknown }, code: string): void => {
  page.setTimeout(() => page.history.replaceState(null, '', boxHref(code)))
}

export const officeBoxData = (code: string, read: OfficeBox, timeZone?: string): BoxPageData => ({
  door: 'office',
  timeZone,
  code,
  number: read.number,
  seq: read.seq,
  boxes: read.boxes,
  shipmentHref: `/w/${encodeURIComponent(read.company.code)}/warehouse/shipments/${encodeURIComponent(read.boxes.shipmentId)}?tab=carrier`,
  brand: null,
  orderId: null,
  company: read.company.code,
  alsoIn: read.alsoIn.map((company) => ({ name: company.name, href: boxHref(code, company.id) })),
  scanned: false,
})

export const portalBoxData = (code: string, read: PortalBox, party: string, scanned = false, brand: BrandingTokens | null = null, timeZone?: string): BoxPageData => ({
  timeZone,
  brand,
  orderId: read.orderId,
  door: 'portal',
  code,
  number: read.number,
  seq: read.seq,
  boxes: read.boxes,
  shipmentHref: `/p/${encodeURIComponent(party)}/orders/${encodeURIComponent(read.orderId)}?tab=shipments#shipment-${read.boxes.shipmentId}`,
  company: null,
  alsoIn: [],
  scanned,
})

/** The box the code names, among its shipment's. */
export const boxOf = (data: Pick<BoxPageData, 'boxes' | 'seq'>): Box | null => data.boxes.boxes.find((box) => box.seq === data.seq) ?? null

/** The box is the last one still to come: marking it ends the delivery, and the days to pay start. */
export const endsDelivery = (data: Pick<BoxPageData, 'boxes' | 'seq'>): boolean => {
  const box = boxOf(data)
  return box !== null && box.received === null && data.boxes.boxes.every((one) => one === box || one.received !== null)
}

/**
 * What the scan does by itself: the box is marked, when this person may say so and nobody said it before. Nothing on a box that is received
 * already, has not left, or belongs to a reader; and never the last one: a link to this page is not a hand on the box, so that one waits for
 * one press (the server asks it once more: two people can scan at one moment).
 */
export function scanAct(data: BoxPageData): BoxAct | null {
  const box = data.scanned && data.door === 'portal' && !endsDelivery(data) ? boxOf(data) : null
  const act = box ? rowAct(data.boxes, box) : null
  return box && act?.kind === 'receive' ? { kind: 'scan', parcelId: box.parcelId } : null
}

/**
 * Whose portal the label's QR names: `?p=<tenant>~<company>` (the two values the portal's sign-in needs). It only opens the right
 * sign-in page; it says nothing of the box and gives nobody access. Null: none, or not of that shape (a label printed before it).
 */
export function qrPortal(p: string | string[] | undefined): PortalAddress | null {
  const parts = typeof p === 'string' ? p.split('~') : []
  return parts.length === 2 ? portalAddress(parts[0], parts[1]) : null
}

/**
 * Where a signed-out person signs in: this device's own door when only one is known (the portal it last opened, or the office's company
 * name); on a new device the portal the QR names; else the page asks. The code stays in the address both sign-ins return to.
 */
export function signInDoor(known: { readonly portal: boolean; readonly office: boolean; readonly qr?: boolean }): BoxDoor | null {
  if (known.portal === known.office) return known.qr && !known.portal ? 'portal' : null
  return known.portal ? 'portal' : 'office'
}
