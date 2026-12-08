/**
 * owr-s1-17 (look r5, r7, r29; prototype app.js:76 — after every change: a chat on screen, no window open and the focus nowhere → the
 * writing field `.cd-in` takes it; never on the floor; no phone exception) — when the chat panel's writing field takes the focus. Pure:
 * the panel (ChatPanel) watches the page and asks this.
 *
 * - `opening`: a chat just came on screen (picked in the list, back from its info or its search, opened from a band). The field takes
 *   the focus as soon as it is there — the thread may read for seconds (`FIELD_WAIT_MS`) — unless the focus is somewhere on purpose: a
 *   field, a menu, a list box or a window, or anything outside the panel.
 * - later, while the chat stays on screen: a focus that fell to NOWHERE (the button that held it went away — the bin of a message just
 *   deleted for everyone, a window that closed on a button that is gone) comes back to the field; never after the person pressed outside
 *   a window since their last focus in the panel (`userLeft`: they put the focus down on purpose — a tap on the page, on a message's text).
 * Never while a window is open.
 */

/** How long a chat that came on screen waits for its writing field (the thread's first read). */
export const FIELD_WAIT_MS = 10_000

/** Where the focus is on purpose: the field takes nothing from these (owr-s1-14's list). */
export const BUSY_FOCUS = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]'

export interface FocusAt {
  /** A chat just came on screen and its field has not had the focus yet. */
  readonly opening: boolean
  /** The focus is nowhere (on the page's body, or no element). */
  readonly nowhere: boolean
  /** The focus is on a plain part of the panel (a button, a row: not a field, a menu, a list box or a window). */
  readonly inPanelFree: boolean
  /** A window (a DS dialog) is open on the page. */
  readonly windowOpen: boolean
  /** The person pressed outside a window since their last focus in the panel. */
  readonly userLeft: boolean
}

export function fieldTakesFocus(at: FocusAt): boolean {
  if (at.windowOpen) return false
  if (at.opening) return at.nowhere || at.inPanelFree
  return at.nowhere && !at.userLeft
}

/**
 * gh-lead-th8-focus (the browser flow's th8-dock failed 2 runs of 3 on main) — the panel's open puts the focus in the panel once: the
 * writing field when it is there, the list's first row, else after 40 frames its first button. A chat with no field — All of <customer>
 * is read only — waited those 40 frames (≈ 0.7 s, longer on a slow machine) and then took the focus to the head's Back, away from the
 * line the person had walked to with J / K. Once a part of the panel holds the focus the open has put it there: no row and no first
 * button takes it after that (the field still does, by its own rule above).
 */
export function focusHeldInPanel(panel: Pick<Node, 'contains'>, active: Element | null): boolean {
  return active !== null && active !== panel && panel.contains(active)
}
