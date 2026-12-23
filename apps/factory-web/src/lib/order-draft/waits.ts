import type { DraftFile, DraftRecord } from './schema'

/**
 * owr-s1-f4d (F4 row 8; P/files.js:25 `waits`, P/rec.js:508 + :521 waitingOf) — what a Draft / Sent order still waits for, pure, for BOTH
 * doors: the customer's request page (owr-s1-p4, moved here from portal/customer/orders/request-look.ts) and the office's Draft / Sent page.
 */

/** A file the person may open: in the store, not locked, named (the request page's own rule). */
export const openableDraftFile = (file: DraftFile): file is DraftFile & { readonly originalName: string } => file.status === 'AVAILABLE' && !file.locked && file.originalName !== null

/** What one line of a Draft / Sent order waits for. */
export interface DraftLineWait {
  /** No mockup yet: no picture and no file on the line that can show the design (a PDF or a picture, whatever box it lies in; never a table). */
  readonly noMockup: boolean
  /** Its sizes come later: its SIZING or PIECES still open, or a person of it measured later. */
  readonly sizesLater: boolean
}

/** A picture or a PDF: what a design comes as. */
const showsDesign = (file: Pick<DraftFile, 'contentType'>): boolean => file.contentType.startsWith('image/') || file.contentType === 'application/pdf'

/** Each line that still waits (by its id), with what it waits for; a line that waits for nothing is not in the map. */
export function draftLineWaitsOf(request: Pick<DraftRecord['request'], 'lines' | 'customLines' | 'files' | 'stillOpen'>): ReadonlyMap<string, DraftLineWait> {
  const box = request.files
  const shown = new Set(
    [...(box?.logos ?? []).filter(openableDraftFile), ...[...(box?.references ?? []), ...(box?.sheets ?? [])].filter((file) => file.status === 'AVAILABLE' && showsDesign(file))].flatMap((file) => (file.lineId ? [file.lineId] : [])),
  )
  const later = new Set((request.stillOpen?.items ?? []).filter((item) => (item.kind === 'SIZING' || item.kind === 'PIECES') && item.lineId !== null).map((item) => item.lineId!))
  for (const line of request.customLines ?? []) if (line.people.some((person) => person.measureBy === 'LATER')) later.add(line.id)
  const out = new Map<string, DraftLineWait>()
  for (const line of [...request.lines, ...(request.customLines ?? [])]) {
    const noMockup = !shown.has(line.id) && !line.picture?.small?.url
    const sizesLater = later.has(line.id)
    if (noMockup || sizesLater) out.set(line.id, { noMockup, sizesLater })
  }
  return out
}

/**
 * "The factory still sets a price" / "A line has no factory price yet" (P/rec.js:508, :517): a line that names a product (never one in the
 * customer's own words) with no price yet — read only by a price holder (`priceNow` null; absent without the price grain: no).
 */
export const draftPriceToSetOf = (request: Pick<DraftRecord['request'], 'lines' | 'customLines'>): boolean =>
  request.lines.some((line) => line.priceNow === null) || (request.customLines ?? []).some((line) => line.kind !== 'DESCRIBED' && line.priceNow === null)
