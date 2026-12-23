import { HURT_WINDOW } from './use-on-top'

/** The small page after "I am coming" (view/ComingView.tsx): it is ours too. */
export const COMING_WINDOW = 'fw-hurt-coming'

const FIELDS = 'textarea, [contenteditable="true"], input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], input[type="url"], input[type="number"], input[type="password"]'

/** The page number of a list is filled in, and nobody typed it. */
const PAGING = '.ag-paging-panel'

/**
 * Would a move to another page take something away that the person made here: another window that is open, words in a field, or a page that asks
 * before it is left (the browser's own question: every page with unsaved work listens to it, and only answers)? In doubt yes: then nobody moves
 * them, and the call is one press away.
 */
export function wouldLose(page: Window = window): boolean {
  const { document } = page
  const ours = (part: Element) => part.closest(`.${HURT_WINDOW}, .${COMING_WINDOW}`) !== null
  if ([...document.querySelectorAll('[aria-modal="true"]')].some((other) => !ours(other))) return true
  const typed = (field: Element & { readonly value?: string; readonly readOnly?: boolean; readonly disabled?: boolean }) => !field.readOnly && !field.disabled && (field.value ?? field.textContent ?? '').trim() !== ''
  if ([...document.querySelectorAll(FIELDS)].some((field) => typed(field) && !ours(field) && !field.closest(PAGING))) return true
  const leave = new Event('beforeunload', { cancelable: true })
  page.dispatchEvent(leave)
  return leave.defaultPrevented
}
