import { materialOf } from '../../sales/portal-ordering/line-moves'

/**
 * What a basket is, in the floor's few words (owb- order workflow, S5 LM round 2, owb-fl-lm8; LF look/S5.md G6; prototype
 * P/fplus.js fLab, P/core.js `label`): every basket row of the floor and the office board says it under the basket's number —
 * "Race suit No. 19" (one garment), "Knee slider, molded · 20 pieces" (a small-parts basket, or a bundle of several garments).
 *
 *   label    the product's name (the work order's style), and the garment part the basket carries when it carries one
 *            ("SLEEVES", a bundle made at cutting); null when the style has no name
 *   pieces   the pieces it holds when that is not one garment: a small-parts basket (one per cell) or any bundle above one;
 *            null for one garment (a suit basket says no count). The web words it ("20 pieces", in the floor's language)
 *
 * No customer, no price, no person: data the floor already reads. Pure, so the tests hold it.
 */

export interface BasketWordsFacts {
  /** The work order's style's name (Style.name). */
  readonly styleName: string | null
  /** Bundle.part: the garment part it carries, or null (whole garments). */
  readonly part: string | null
  /** Bundle.quantity. */
  readonly quantity: number
  /** The style makes small parts (at-print isSmallPartsType). */
  readonly smallParts: boolean
}

export interface BasketWords {
  readonly label: string | null
  readonly pieces: number | null
}

/** The basket's label and its pieces (see the file's head). */
export function basketWordsOf(facts: BasketWordsFacts): BasketWords {
  const name = facts.styleName?.trim() ?? ''
  const part = facts.part?.trim() ?? ''
  const label = [name, part].filter((word) => word !== '').join(' · ')
  return { label: label === '' ? null : label, pieces: facts.smallParts || facts.quantity !== 1 ? facts.quantity : null }
}

/**
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 4, 26, 28; P/core.js leatherWord, P/floor.js floorBasket `spec`, P/ui.js basketCard
 * `.bs`): what the basket is made of, as every door says a line's Material (sales/portal-ordering/line-moves materialOf; the S1 lead's
 * settle 4: no leather column — a confirmed line names its material by its colourway): the name of the colourway its cell is made in.
 * null when that names nothing: the floor's open "Not decided yet", the board's "Leather not decided". Pure.
 */
export const basketMaterialOf = (colourwayName: string | null | undefined): string | null => materialOf({ choices: null, colourwayName: colourwayName ?? null })
