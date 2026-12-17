/**
 * Owner round 2026-12-17 (Session 3, question 1 = A) — the customer's message is in sight at once on the order's Overview (pictures 01 and 04).
 * "Progress by line" stands in the lead card, over the message: it draws the first lines only. The count beside its title stays the whole
 * order's, and the button says how many there are ("All 12 lines"). Both doors use this one number.
 */
export const LINES_IN_LEAD = 2

/** True: the lead card does not draw every line, so its button says the number. */
export const linesLeftOut = (count: number): boolean => count > LINES_IN_LEAD
