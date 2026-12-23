import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements'
import { decimalOf, decimalText } from '@nexus/factory-domain/product/units/units'

/**
 * owr-s5-20 step 7 — the design sheet's pure rules (./design.ts reads; design.vitest.test.ts checks them without a database): which
 * Front and Back picture the sheet draws, which file may reach the floor beside the query's own rule, a measurement in centimetres.
 * owr-s5-21: the file of those two pictures by the Owner's "1" (designFileOk; no FLOOR mark asked).
 */

/** A picture of the style as the sheet chooses one (StyleImage's columns it reads). */
export interface DesignImageRow {
  readonly fileId: string
  readonly view: 'FRONT' | 'BACK' | 'DETAIL' | null
  readonly revisionId: string | null
  readonly colourwayId: string | null
  readonly isMain: boolean
  readonly seq: number
  readonly createdAt: Date
}

/** Body data, money and sound never reach a floor (sales/orders/floor-picture's rule, the same lists). */
const NEVER_ON_THE_FLOOR_CATEGORIES: readonly string[] = ['MEASUREMENTS', 'BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO']
const NEVER_ON_THE_FLOOR_KINDS: readonly string[] = ['FISCAL_ARCHIVE', 'AUDIO']

/** A file the sheet may show beside the query's own rule (./design.ts designFileWhere): no body data, no sound. */
export const sheetFileOk = (file: { readonly kind: string; readonly category: string | null }): boolean =>
  !NEVER_ON_THE_FLOOR_KINDS.includes(file.kind) && !(file.category !== null && NEVER_ON_THE_FLOOR_CATEGORIES.includes(file.category)) && !isMeasurementSheet(file)

/** The columns of a picture's file the sheet's file rule reads (StoredFile). */
export interface DesignFileRow {
  readonly tenantId: string
  readonly companyId: string | null
  readonly status: string
  readonly supersededAt: Date | null
  readonly priced: boolean
  readonly kind: string
  readonly category: string | null
}

/**
 * owr-s5-21 — the Owner's "1" (LF2/OWNER-YES.md, addendum 2026-11-30 22:30): the file of the style's own FRONT or BACK picture the
 * sheet may show WITHOUT the floor's FLOOR mark: of the work order's tenant; of no company or of the WORK ORDER's company (never another
 * company's picture); AVAILABLE and the CURRENT version (a superseded one never: StoredFile.supersededAt); never priced; never body data
 * or a sound (sheetFileOk). The last word after the query's own rule (./design.ts designFileWhere, the same rule). Only the design read
 * asks it, and only for the two pictures it draws: every other file of the floor still needs the FLOOR mark.
 */
export const designFileOk = (file: DesignFileRow, workOrder: { readonly tenantId: string; readonly companyId: string }): boolean =>
  file.tenantId === workOrder.tenantId &&
  (file.companyId === null || file.companyId === workOrder.companyId) &&
  file.status === 'AVAILABLE' &&
  file.supersededAt === null &&
  !file.priced &&
  sheetFileOk(file)

/**
 * The picture of one side (FRONT or BACK) the sheet draws: of the style (any revision) or of the work order's revision, of no colourway or
 * of the cell's, whose file the floor may see (`shown`); the cell's colourway's own first, then the revision's own, the main one, the
 * first by its place in the gallery, the oldest. null: none.
 */
export function designImageOf(images: readonly DesignImageRow[], view: 'FRONT' | 'BACK', at: { readonly revisionId: string | null; readonly colourwayId: string }, shown: ReadonlySet<string>): string | null {
  const fits = images.filter((image) => image.view === view && (image.revisionId === null || image.revisionId === at.revisionId) && (image.colourwayId === null || image.colourwayId === at.colourwayId) && shown.has(image.fileId))
  const rank = (image: DesignImageRow): readonly number[] => [image.colourwayId === at.colourwayId ? 0 : 1, image.revisionId !== null && image.revisionId === at.revisionId ? 0 : 1, image.isMain ? 0 : 1, image.seq, image.createdAt.getTime()]
  const sorted = [...fits].sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)]
    for (let index = 0; index < ra.length; index++) if (ra[index] !== rb[index]) return ra[index]! - rb[index]!
    return 0
  })
  return sorted[0]?.fileId ?? null
}

/** The product's main picture, for a product nobody gave a front: of the same revision and colour as a front would be. null: none. */
export function mainImageOf(images: readonly DesignImageRow[], at: { readonly revisionId: string | null; readonly colourwayId: string }, shown: ReadonlySet<string>): string | null {
  const fits = images.filter((image) => image.isMain && image.view !== 'BACK' && (image.revisionId === null || image.revisionId === at.revisionId) && (image.colourwayId === null || image.colourwayId === at.colourwayId) && shown.has(image.fileId))
  return (fits.find((image) => image.colourwayId === at.colourwayId) ?? fits[0])?.fileId ?? null
}

/** A spec value in centimetres as the sheet says it ("104", "52.5"): a length in MM is ÷ 10; CM as it is. */
export const centimetresOf = (nominal: string, uom: string): string => decimalText(uom === 'MM' ? decimalOf(nominal).div(10) : decimalOf(nominal))
