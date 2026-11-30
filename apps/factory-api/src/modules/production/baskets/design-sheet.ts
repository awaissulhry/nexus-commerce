import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements'
import { decimalOf, decimalText } from '@nexus/factory-domain/product/units/units'

/**
 * owr-s5-20 step 7 — the design sheet's pure rules (./design.ts reads; design.vitest.test.ts checks them without a database): which
 * Front and Back picture the sheet draws, which file may reach the floor beside the query's own rule, a measurement in centimetres.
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

/** A file the sheet may show beside the query's own rule (shared with the site's floor, AVAILABLE, not priced): no body data, no sound. */
export const sheetFileOk = (file: { readonly kind: string; readonly category: string | null }): boolean =>
  !NEVER_ON_THE_FLOOR_KINDS.includes(file.kind) && !(file.category !== null && NEVER_ON_THE_FLOOR_CATEGORIES.includes(file.category)) && !isMeasurementSheet(file)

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

/** A spec value in centimetres as the sheet says it ("104", "52.5"): a length in MM is ÷ 10; CM as it is. */
export const centimetresOf = (nominal: string, uom: string): string => decimalText(uom === 'MM' ? decimalOf(nominal).div(10) : decimalOf(nominal))
