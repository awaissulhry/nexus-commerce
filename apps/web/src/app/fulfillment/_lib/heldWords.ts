/**
 * Outbound v2 — the reasons a held button gives (P1-wave1 §1b). A held button is the DS `Button heldReason`: it stays
 * visible, `aria-disabled`, and its tooltip / `aria-description` is this sentence. Pure: Node tests import it.
 *
 *   needsPermission(permission, action)      "You need the Manage outbound permission to change the ship queue."
 *   PURGE_PERMISSION, PURGE_HELD              deleting for ever is its own right on every page (the API: `admin.purge`)
 */

/** One sentence, ending in a full stop (a reason given with its own `.`, `!` or `?` keeps it). */
function sentence(words: string): string {
  const w = words.trim()
  return /[.!?…]$/.test(w) ? w : `${w}.`
}

/** needsPermission('Manage outbound', 'change the ship queue') → "You need the Manage outbound permission to change the ship queue." */
export function needsPermission(permissionName: string, action: string): string {
  return sentence(`You need the ${permissionName.trim()} permission to ${action.trim().replace(/[.!?]+$/, '')}`)
}

/**
 * Deleting for ever is its own right, on every page: the API refuses every `/bulk-hard-delete` without it (owners and admins have
 * it), whatever the right to manage the page is. A button that ends in a refusal is held with this sentence instead.
 */
export const PURGE_PERMISSION = 'admin.purge'
export const PURGE_HELD = 'Only an owner or an admin can delete for good.'
