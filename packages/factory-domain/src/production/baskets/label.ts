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
  return { label: label === '' ? null : label, pieces: facts.smallParts || facts.quantity > 1 ? facts.quantity : null }
}
