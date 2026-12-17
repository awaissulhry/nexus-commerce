import { leavingHrefOf, type LeaveAnchor, type LeaveClick, type LeaveHere } from '../record/leave-guard'

/**
 * Session 2 PR 2 (the lead's point 2) — which click leaves the draft's lines: an in-app link to another page, another draft or another tab
 * of this one (the grid is drawn on Lines only). A link that keeps the tab (the thread's scope, an anchor) keeps the grid and its typed
 * cells. Which clicks are ours at all is the confirmed order's one rule (`leavingHrefOf`). Pure.
 */
export function linesLeftBy(click: LeaveClick, anchor: LeaveAnchor | null, here: LeaveHere & { readonly search: string }): string | null {
  const to = leavingHrefOf(click, anchor, { origin: here.origin, pathname: '' })
  if (to === null) return null
  const next = new URL(to, here.origin)
  const now = new URLSearchParams(here.search)
  const stays = next.pathname === here.pathname && ['draft', 'tab'].every((name) => next.searchParams.get(name) === now.get(name))
  return stays ? null : to
}
