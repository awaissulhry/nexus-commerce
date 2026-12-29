import { sizeShown } from '../sizes/shown'

/**
 * A product that is only made to measure has no size range: each piece is cut to one person's measurements. Nothing asks it for sizes: not
 * its release, not the print, not the work order. Pure.
 */
export const isToMeasureOnly = (style: { readonly mtmAllowed: boolean; readonly sizes: readonly string[] }): boolean => style.mtmAllowed && style.sizes.length === 0

/** What stands in the place of a size for a piece made to measure whose order names no size its pattern starts from. */
export const TO_MEASURE_SIZE = 'MTM'

/** What a paper writes for it, in its own language: never the short word. */
const TO_MEASURE_ON_PAPER = Object.freeze({ en: 'made to measure', it: 'su misura' })
export type SizeLanguage = keyof typeof TO_MEASURE_ON_PAPER

/** A SIZE ON PAPER: as the shop writes it ("39-42", never the code 39_42), or "made to measure" in the language of the paper. Every paper and every mail asks this one function. */
export const sizeOnPaper = (size: string, language: SizeLanguage): string => (size === TO_MEASURE_SIZE ? TO_MEASURE_ON_PAPER[language] : sizeShown(size, language))
/** The same in a sentence, with the paper's own word for size before it ("taglia 52", "size 52"; "made to measure" needs none). */
export const sizeSaid = (word: string, size: string, language: SizeLanguage): string => (size === TO_MEASURE_SIZE ? TO_MEASURE_ON_PAPER[language] : `${word} ${sizeShown(size, language)}`)

/** With its pieces, in a row of sizes: "52×3", "made to measure × 2". */
export const sizeTimes = (size: string, pieces: number, language: SizeLanguage): string => (size === TO_MEASURE_SIZE ? `${TO_MEASURE_ON_PAPER[language]} × ${pieces}` : `${sizeShown(size, language)}×${pieces}`)

/** One line made to measure is one garment for one person, with one sheet of measures. Said to whoever types more pieces on it. */
export const ONE_PERSON_WORDS = Object.freeze({ it: 'Su misura, una riga per ogni persona: scrivete 1 e aggiungete una riga per ciascuna delle altre.', en: 'Made to measure, one row for each person: type 1 and add a row for each of the others.' })

/** The size of a made-to-measure piece: the one its pattern starts from, else the word for "to measure". */
export const toMeasureSize = (baseSize: string | null): string => baseSize ?? TO_MEASURE_SIZE

/** What is made of a product, by size: its range; of a product that is only made to measure the one word for it. */
export const sizesToMake = (style: { readonly mtmAllowed: boolean; readonly sizes: readonly string[] }): readonly string[] => (isToMeasureOnly(style) ? [TO_MEASURE_SIZE] : style.sizes)

/**
 * The sizes of an order line as the works make them. What is still without a size of a product that is only made to measure is made to measure:
 * the product has no size that could still come. Any other line: its own sizes, the rest follow.
 */
export function sizesAsMade<Row extends { readonly size: string; readonly quantity: number }>(line: { readonly quantity: number; readonly sizes: readonly Row[] }, style: { readonly mtmAllowed: boolean; readonly sizes: readonly string[] } | undefined): readonly { readonly size: string; readonly quantity: number }[] {
  const rest = style && isToMeasureOnly(style) ? line.quantity - line.sizes.reduce((sum, row) => sum + row.quantity, 0) : 0
  if (rest <= 0) return line.sizes
  const measured = line.sizes.find((row) => row.size === TO_MEASURE_SIZE)
  return [...line.sizes.filter((row) => row !== measured), { size: TO_MEASURE_SIZE, quantity: rest + (measured?.quantity ?? 0) }]
}

/** A cell's size fits its product: it is in the range, or the piece is made to measure and says so. */
export const sizeFitsStyle = (size: string, style: { readonly sizes: readonly string[] }): boolean => size === TO_MEASURE_SIZE || style.sizes.includes(size)
