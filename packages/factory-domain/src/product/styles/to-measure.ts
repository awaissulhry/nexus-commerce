/**
 * A product that is only made to measure has no size range: each piece is cut to one person's measurements. Nothing asks it for sizes: not
 * its release, not the print, not the work order. Pure.
 */
export const isToMeasureOnly = (style: { readonly mtmAllowed: boolean; readonly sizes: readonly string[] }): boolean => style.mtmAllowed && style.sizes.length === 0

/** What stands in the place of a size for a piece made to measure whose order names no size its pattern starts from. */
export const TO_MEASURE_SIZE = 'MTM'

/** The size of a made-to-measure piece: the one its pattern starts from, else the word for "to measure". */
export const toMeasureSize = (baseSize: string | null): string => baseSize ?? TO_MEASURE_SIZE

/** What is made of a product, by size: its range; of a product that is only made to measure the one word for it. */
export const sizesToMake = (style: { readonly mtmAllowed: boolean; readonly sizes: readonly string[] }): readonly string[] => (isToMeasureOnly(style) ? [TO_MEASURE_SIZE] : style.sizes)

/** A cell's size fits its product: it is in the range, or the piece is made to measure and says so. */
export const sizeFitsStyle = (size: string, style: { readonly sizes: readonly string[] }): boolean => size === TO_MEASURE_SIZE || style.sizes.includes(size)
