import { inWords, type Issue } from '../../core/errors'

/**
 * Where the scan code sits on a design page (owb- order workflow, S3 ss2b; settle L8; design plan § 5f "Place the scan code"; factory-db
 * ScanCodePlacement, wave owb-ssw). The office (production.print.start) or the Factory designer ON the order places the work order's QR
 * on a page of the line's design file: a square of at least 20 mm (the floor's cameras read it), wholly inside the page, its top left
 * corner measured from the page's top left corner, in millimetres. One place per line, file and page; left unplaced, the print puts it
 * at the usual place (USUAL_PLACE: top right, 12.5 % of the page's width). Pure: apps/factory-api modules/production/prints/placements.ts
 * reads and writes the rows.
 */

/** The smallest code the floor's cameras read, in millimetres. */
export const MIN_CODE_MM = 20
/**
 * owr-s3-25 (25A, the Owner's yes of 2026-12-02 02:59; prototype core.js:400 `qrH` = w × 1.17, ui.js:220 qrLayer): the code's box is
 * as high as 1.17 times its width — the code, then its number under it. The window, Place the scan code and the print sheet keep the
 * whole box (the number too) inside the page.
 */
export const CODE_BOX_HEIGHT = 1.17
/** The largest page side taken (an A0 is 1189 mm), in millimetres. */
export const MAX_PAGE_MM = 2000
/**
 * The usual place when none is saved, and the margins of the six quick places — owr-s3-24, the design's numbers (prototype core.js:399-406
 * `qrSpot`, `qrOf`; the Owner's "exactly like the design", 2026-12-02): a design page's code TOP right at 12.5 % of the page's width (37 mm
 * on an A4 across, 26 mm on an upright one); a measurement page's BOTTOM right at 17 % (36 mm on an upright A4), where no number stands;
 * 2.6 % of the width from the side, 13.5 % of the height from the top, 11.5 % from the bottom. Never under MIN_CODE_MM. Until now: 20 mm,
 * 10 mm from the edges (a builder's numbers, no design line).
 */
export const USUAL_PLACE = Object.freeze({ corner: 'TOP_RIGHT' as const, designShare: 0.125, measurementShare: 0.17, sideShare: 0.026, topShare: 0.135, bottomShare: 0.115 })

export interface PlacementAsk {
  readonly page: number
  readonly xMm: number
  readonly yMm: number
  readonly sizeMm: number
  readonly pageWidthMm: number
  readonly pageHeightMm: number
}

const finite = (value: number): boolean => Number.isFinite(value)

/** Why the place is refused, field by field (empty: it may be saved). */
export function placementProblems(ask: PlacementAsk): Issue[] {
  const problems: Issue[] = []
  if (!Number.isSafeInteger(ask.page) || ask.page < 1) problems.push({ path: 'body/page', ...inWords('A page is a number from 1.', 'Una pagina è un numero da 1.') })
  for (const [field, value] of [['pageWidthMm', ask.pageWidthMm], ['pageHeightMm', ask.pageHeightMm]] as const) {
    if (!finite(value) || value <= 0 || value > MAX_PAGE_MM) problems.push({ path: `body/${field}`, ...inWords(`A page side is above 0 and at most ${MAX_PAGE_MM} mm.`, `Il lato di una pagina è più di 0 e al massimo ${MAX_PAGE_MM} mm.`) })
  }
  if (!finite(ask.sizeMm) || ask.sizeMm < MIN_CODE_MM) problems.push({ path: 'body/sizeMm', ...inWords(`The code is at least ${MIN_CODE_MM} mm: smaller, the floor's cameras do not read it.`, `Il codice è almeno di ${MIN_CODE_MM} mm: se è più piccolo, le fotocamere del reparto non lo leggono.`) })
  if (!finite(ask.xMm) || ask.xMm < 0) problems.push({ path: 'body/xMm', ...inWords('The code starts inside the page (0 mm or more from the left edge).', 'Il codice comincia dentro la pagina (almeno 0 mm dal bordo sinistro).') })
  if (!finite(ask.yMm) || ask.yMm < 0) problems.push({ path: 'body/yMm', ...inWords('The code starts inside the page (0 mm or more from the top edge).', 'Il codice comincia dentro la pagina (almeno 0 mm dal bordo superiore).') })
  if (problems.length > 0) return problems
  if (ask.xMm + ask.sizeMm > ask.pageWidthMm) problems.push({ path: 'body/xMm', ...inWords('The code runs off the right edge of the page: move it left or make it smaller.', 'Il codice esce dal bordo destro della pagina: spostalo a sinistra o fallo più piccolo.') })
  if (ask.yMm + ask.sizeMm > ask.pageHeightMm) problems.push({ path: 'body/yMm', ...inWords('The code runs off the bottom edge of the page: move it up or make it smaller.', 'Il codice esce dal bordo inferiore della pagina: spostalo in alto o fallo più piccolo.') })
  return problems
}

/** Millimetres as the row keeps them (2 decimals). */
export const mmOf = (value: number): string => (Math.round(value * 100) / 100).toFixed(2)

/** How many of an order's design pages carry a place ("0 of 3 placed": never a stop). */
export function placedCount(pages: readonly { readonly placed: boolean }[]): { done: number; of: number } {
  return { done: pages.filter((page) => page.placed).length, of: pages.length }
}
