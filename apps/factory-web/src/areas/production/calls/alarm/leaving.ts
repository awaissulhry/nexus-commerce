import { asksBeforeLeft, watchMade as watch } from '../../../../lib/undo/made'
import { HURT_WINDOW } from './use-on-top'

/** The small page after "I am coming" (view/ComingView.tsx): it is ours too. */
export const COMING_WINDOW = 'fw-hurt-coming'
const OURS = `.${HURT_WINDOW}, .${COMING_WINDOW}`

/** Calls `made` for each thing a person makes on a page (lib/undo/made.ts); not what they do in these two. */
export const watchMade = (page: Window, made: () => void): (() => void) => watch(page, made, OURS)

/**
 * Would a move to another page take something away: something the person `made` on this one (watchMade), another window that is open, or a page
 * that asks before it is left (the browser's own question: every page with unsaved work listens to it, and only answers)? In doubt yes: then
 * nobody moves them, and the call is one press away.
 */
export function wouldLose(made: boolean, page: Window = window): boolean {
  if (made || [...page.document.querySelectorAll('[aria-modal="true"]')].some((other) => other.closest(OURS) === null)) return true
  return asksBeforeLeft(page)
}
