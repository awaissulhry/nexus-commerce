/**
 * A day typed in a toolbar can be another board or list: the page shows that it reads, and the field is gone with the cursor in it. The next Tab would
 * begin at the top of the page. The field of the same name that comes soon after takes the focus back, on the part that had it: its text or its calendar.
 * Only when the focus is nowhere and the person did nothing since: where they or the page put it, it stays, and the page never moves for it. (lib/page-focus does the same for a button that was pressed.)
 */
interface Left {
  readonly name: string
  readonly page: string
  readonly part: 'input' | 'button'
  readonly at: number
}
/** A board that takes longer than this comes when the person's eyes are elsewhere. */
const SOON_MS = 10_000
let left: Left | null = null

/** A press, a key or the wheel: the person went on. */
const GOES_ON = ['keydown', 'pointerdown', 'wheel'] as const
function forget(): void {
  left = null
  for (const what of GOES_ON) window.removeEventListener(what, forget, true)
}

const inputOf = (field: Element): HTMLInputElement | null => field.querySelector('input')
const nameOf = (field: Element): string => {
  const input = inputOf(field)
  return (input?.getAttribute('aria-label') ?? input?.labels?.[0]?.textContent ?? '').trim()
}
/** On nothing, or on the frame of the window the field stands in: a window keeps the focus when its field is switched off. */
const nowhere = (field: Element): boolean => {
  const active = document.activeElement
  return !active || active === document.body || (active.matches('[role="dialog"], [role="alertdialog"]') && active.contains(field))
}

/** Called just before the field goes or is switched off. `active`: what has the focus, or is about to get it. */
export function rememberFocus(field: Element, active: Element | null = document.activeElement, now: number = Date.now()): void {
  if (!active || !field.contains(active)) return
  const name = nameOf(field)
  if (!name) return
  left = { name, page: window.location.pathname, part: active.tagName === 'INPUT' ? 'input' : 'button', at: now }
  for (const what of GOES_ON) window.addEventListener(what, forget, { capture: true, passive: true })
}

/** Called when a field has come, or can be used again. */
export function takeFocusBack(field: Element, now: number = Date.now()): void {
  if (!left) return
  if (now - left.at > SOON_MS || left.page !== window.location.pathname) {
    forget()
    return
  }
  if (left.name !== nameOf(field)) return
  const { part } = left
  forget()
  if (nowhere(field)) (part === 'input' ? inputOf(field) : field.querySelector<HTMLElement>('.nds-datefield > button'))?.focus({ preventScroll: true })
}
