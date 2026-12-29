/**
 * One key brings the keyboard to the message with "Undo", from anywhere, also from a field: ⌥ Z (Alt Z). Esc, or the end of the message, brings it back
 * to where it was; when that place is gone, to the page itself, never to nothing.
 */
const BUTTONS = '.fw-undo-acts button:not(:disabled), .fw-undo-lost button:not(:disabled)'

let cameFrom: HTMLElement | null = null

/**
 * ⌥ and a letter types a sign on a Mac, and on some of its keyboards a letter of a name: ⌥ U begins "ü", ⌥ Z is the Polish "ż". What begins or is such a
 * letter stays with who types. The key is the one with Z on it: elsewhere it has another place (German, French), and Windows says its letter; a Mac says the
 * sign it types, so there the place of the key speaks.
 */
export const isReachKey = (event: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): boolean =>
  (event.code === 'KeyZ' || /^z$/i.test(event.key)) && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key !== 'Dead' && !/^(?![zZ])\p{Script=Latin}$/u.test(event.key)

/** The newest message that can be pressed: its Undo. False: there is none. */
export function reachUndo(page: Document = document): boolean {
  const boxes = [...page.querySelectorAll<HTMLElement>('.fw-undo')].filter((box) => box.getClientRects().length > 0 && box.closest('[inert]') === null)
  const button = [...(boxes.at(-1)?.querySelectorAll<HTMLElement>(BUTTONS) ?? [])].at(-1)
  if (!button) return false
  const from = page.activeElement as HTMLElement | null
  if (!from?.closest('.fw-undo')) cameFrom = from && from !== page.body ? from : null
  button.focus()
  return true
}

/** The keyboard goes back to where it came from; a person who went on meanwhile is left where they are. */
export function giveBack(page: Document = document): void {
  const now = page.activeElement
  const place = now && now !== page.body && now.closest('.fw-undo') === null ? null : cameFrom?.isConnected && cameFrom.closest('[inert]') === null ? cameFrom : page.getElementById('main-content')
  cameFrom = null
  place?.focus({ preventScroll: true })
}

/** For one place of messages (a shell), until the function it gives back is called. */
export function watchReach(page: Document = document): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return
    if (isReachKey(event) && reachUndo(page)) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    // Esc in the message is no Esc of the window it stands in, when the keyboard came here by the key.
    if (event.key === 'Escape' && cameFrom && (event.target as HTMLElement | null)?.closest?.('.fw-undo')) {
      event.preventDefault()
      event.stopPropagation()
      giveBack(page)
    }
  }
  page.addEventListener('keydown', onKey, true)
  return () => page.removeEventListener('keydown', onKey, true)
}
