/** The parts of a page that are chosen with a click and tell the browser nothing of it; the last two: a number made with + and −, or on the floor's pad. */
const CHOICES = '[role="option"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitemradio"], [role="menuitemcheckbox"], .nds-nstep button, .nds-floor-qty button'
/** The page number of a list: going to its next page makes nothing. */
const PAGING = '.ag-paging-panel'

/** Calls `made` for each thing a person makes on a page: words, a date, a number, a file, a tick, a choice. What lies in `not` is none. */
export function watchMade(page: Window, made: () => void, not?: string): () => void {
  const lies = (event: Event, where: string) => Boolean((event.target as Partial<Element> | null)?.closest?.(where))
  const act = (event: Event) => ((not !== undefined && lies(event, not)) || lies(event, PAGING) ? undefined : made())
  const choose = (event: Event) => (lies(event, CHOICES) ? act(event) : undefined)
  const first = { capture: true } as const
  for (const kind of ['input', 'change', 'drop'] as const) page.addEventListener(kind, act, first)
  page.addEventListener('click', choose, first)
  return () => {
    for (const kind of ['input', 'change', 'drop'] as const) page.removeEventListener(kind, act, first)
    page.removeEventListener('click', choose, first)
  }
}

/** Would the page ask before it is left? The browser's own question: every page with unsaved work listens to it, and only answers. */
export function asksBeforeLeft(page: Window): boolean {
  const leave = new Event('beforeunload', { cancelable: true })
  page.dispatchEvent(leave)
  return leave.defaultPrevented
}

/** Opens this page again. Something was made on it since (`made`), or it asks before it is left: beside it, in a tab of its own, so nothing typed is lost. */
export function openAgain(made: boolean, page: Window = window): void {
  if (made || asksBeforeLeft(page)) page.open(page.location.href, '_blank', 'noopener')
  else page.location.reload()
}
