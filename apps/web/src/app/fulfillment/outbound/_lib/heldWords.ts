/**
 * Outbound v2 — the reasons a held button gives (P1-wave1 §1b). A held button is the DS `Button heldReason`: it stays
 * visible, `aria-disabled`, and its tooltip / `aria-description` is this sentence. Pure: Node tests import it.
 *
 *   comingLater(reason?)                     a control drawn on the boards whose backend is not built yet
 *   needsPermission(permission, action)      "You need the Manage outbound permission to change the ship queue."
 */

/** One sentence, ending in a full stop (a reason given with its own `.`, `!` or `?` keeps it). */
function sentence(words: string): string {
  const w = words.trim()
  return /[.!?…]$/.test(w) ? w : `${w}.`
}

/** "Coming later." or "Coming later: <reason>." — a not-yet-built action, kept on screen as the roadmap. */
export function comingLater(reason?: string | null): string {
  const r = reason?.trim()
  return r ? sentence(`Coming later: ${r}`) : 'Coming later.'
}

/** needsPermission('Manage outbound', 'change the ship queue') → "You need the Manage outbound permission to change the ship queue." */
export function needsPermission(permissionName: string, action: string): string {
  return sentence(`You need the ${permissionName.trim()} permission to ${action.trim().replace(/[.!?]+$/, '')}`)
}
