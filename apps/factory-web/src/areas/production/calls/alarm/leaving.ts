import { HURT_WINDOW } from './use-on-top'

/** The small page after "I am coming" (view/ComingView.tsx): it is ours too. */
export const COMING_WINDOW = 'fw-hurt-coming'
const OURS = `.${HURT_WINDOW}, .${COMING_WINDOW}`

/** The parts of a page that are chosen with a click and tell the browser nothing of it; the last two: a number made with + and −, or on the floor's pad. */
const CHOICES = '[role="option"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitemradio"], [role="menuitemcheckbox"], .nds-nstep button, .nds-floor-qty button'
/** The page number of a list: going to its next page makes nothing. */
const PAGING = '.ag-paging-panel'

/** Calls `made` for each thing a person makes on a page: words, a date, a number, a file, a tick, a choice. */
export function watchMade(page: Window, made: () => void): () => void {
  const lies = (event: Event, where: string) => Boolean((event.target as Partial<Element> | null)?.closest?.(where))
  const act = (event: Event) => (lies(event, OURS) || lies(event, PAGING) ? undefined : made())
  const choose = (event: Event) => (lies(event, CHOICES) ? act(event) : undefined)
  const first = { capture: true } as const
  for (const kind of ['input', 'change', 'drop'] as const) page.addEventListener(kind, act, first)
  page.addEventListener('click', choose, first)
  return () => {
    for (const kind of ['input', 'change', 'drop'] as const) page.removeEventListener(kind, act, first)
    page.removeEventListener('click', choose, first)
  }
}

/**
 * Would a move to another page take something away: something the person `made` on this one (watchMade), another window that is open, or a page
 * that asks before it is left (the browser's own question: every page with unsaved work listens to it, and only answers)? In doubt yes: then
 * nobody moves them, and the call is one press away.
 */
export function wouldLose(made: boolean, page: Window = window): boolean {
  if (made || [...page.document.querySelectorAll('[aria-modal="true"]')].some((other) => other.closest(OURS) === null)) return true
  const leave = new Event('beforeunload', { cancelable: true })
  page.dispatchEvent(leave)
  return leave.defaultPrevented
}
