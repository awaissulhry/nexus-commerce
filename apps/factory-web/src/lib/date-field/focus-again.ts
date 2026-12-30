/**
 * A day typed in a toolbar can be another board or list: the page shows that it reads, and the field is gone with the cursor in it. The next Tab would
 * begin at the top of the page. The field of the same name that comes soon after takes the focus back, on the part that had it: its text or its calendar.
 * Only when the focus is nowhere: where the person or the page put it, it stays. (lib/page-focus does the same for a button that was pressed.)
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

const inputOf = (field: Element): HTMLInputElement | null => field.querySelector('input')
const nameOf = (field: Element): string => {
  const input = inputOf(field)
  return (input?.getAttribute('aria-label') ?? input?.labels?.[0]?.textContent ?? '').trim()
}
const nowhere = (): boolean => !document.activeElement || document.activeElement === document.body

/** Called while the field is still on the page, just before it goes. */
export function rememberFocus(field: Element, now: number = Date.now()): void {
  const active = document.activeElement
  if (!active || !field.contains(active)) return
  const name = nameOf(field)
  if (name) left = { name, page: window.location.pathname, part: active.tagName === 'INPUT' ? 'input' : 'button', at: now }
}

/** Called when a field has come. */
export function takeFocusBack(field: Element, now: number = Date.now()): void {
  if (!left) return
  if (now - left.at > SOON_MS || left.page !== window.location.pathname) {
    left = null
    return
  }
  if (left.name !== nameOf(field)) return
  const { part } = left
  left = null
  if (nowhere()) (part === 'input' ? inputOf(field) : field.querySelector<HTMLElement>('.nds-datefield > button'))?.focus()
}
