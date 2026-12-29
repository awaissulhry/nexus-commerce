/**
 * What a number field counts when its text is no number. The design system's field keeps a text that it cannot read ("", "12,5" in a
 * field of whole numbers) and tells nobody: an emptied field looked empty while the old number went into the shipment.
 */

/** A text that the design system's field does not take as its number (the same reading as there). */
export function unread(text: string, step = 1): boolean {
  return !(Number.isInteger(step) ? /^-?\d+$/ : /^-?\d+(\.\d*)?$/).test(text.trim().replace(',', '.'))
}

/**
 * What an unread text counts as: 0 when somebody emptied a count of pieces (`emptied="zero"`); elsewhere 0 can be a rule of its own
 * ("no days", "no limit"), so the number from before the typing counts again. null: there was none.
 */
export function countsAs(text: string, before: number | '', emptied: 'needed' | 'zero'): number | null {
  if (emptied === 'zero' && text.trim() === '') return 0
  return before === '' ? null : before
}

/** What a press sets off: it waits when it would send a number that nobody saw. */
export const PRESSES = 'button, a, [role="button"], [role="menuitem"]'

/** These send no number: a window's cross, and the Undo in a message, which has only its seconds. */
export const NEVER_WAIT = '.nds-modal-x, .nds-toast'
