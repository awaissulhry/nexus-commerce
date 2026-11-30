/**
 * owr-b-3 (plan § 1 group 2 "Office top bar": letters for the person; R2 A3) — ONE `initialsOf` for both doors' top bars: the office's
 * person button and the portal's (moved here from portal/shell/view/PortalShellView.tsx, owb-po-lm5, unchanged). The design's avatar is
 * the person's letters (person photos are OUT until the privacy adviser's yes, plan D13). Pure: no React, no page.
 * (The record thread's tile, lib/record-thread/parts/Avatar `initialsOf`, is the thread's own: first + last word, legal forms out.)
 */

/** A person's letters ("Bianca Brand" → "BB", "  dario  " → "D"); "·" when the name has none. */
export const initialsOf = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toLocaleUpperCase())
    .join('') || '·'
