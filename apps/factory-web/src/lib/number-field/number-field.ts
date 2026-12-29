/**
 * What a number field counts when its text is no number. The design system's field keeps a text that it cannot read ("", "12,5" in a
 * field of whole numbers) and tells nobody: an emptied field looked empty while the old number went into the shipment.
 */

/** The number of a field that somebody emptied: 0 where 0 is allowed. null: this field needs a number, so the old one stays. */
export function emptiedAs(min?: number, max?: number): number | null {
  return (min ?? 0) <= 0 && (max ?? 0) >= 0 ? 0 : null
}

/** A text that the design system's field does not take as its number (the same reading as there). */
export function unread(text: string, step = 1): boolean {
  return !(Number.isInteger(step) ? /^-?\d+$/ : /^-?\d+(\.\d*)?$/).test(text.trim().replace(',', '.'))
}
