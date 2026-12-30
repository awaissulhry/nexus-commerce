/**
 * The click that belongs to the press of now does nothing, and the second click of a double click neither; then `after`. `still`: asked when the click comes,
 * for a press that waits only as long as something is not there yet; false: the click goes its way.
 */
export const holdThisClick = (after: () => void, still: () => boolean = () => true): void => {
  let asked = false
  const done = (): void => {
    window.removeEventListener('click', held, true)
    window.removeEventListener('pointerdown', next, true)
    for (const kind of ['pointercancel', 'contextmenu', 'keydown']) window.removeEventListener(kind, done, true)
  }
  const next = (): void => {
    if (!asked) done()
  }
  const held = (event: MouseEvent): void => {
    if ((asked && event.detail < 2) || (!asked && !still())) {
      done()
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if (asked) {
      done()
      return
    }
    asked = true
    after()
    setTimeout(done, 600)
  }
  window.addEventListener('click', held, true)
  for (const kind of ['pointercancel', 'contextmenu', 'keydown']) window.addEventListener(kind, done, true)
  // The press of now is on its way: only the next one ends the wait.
  setTimeout(() => window.addEventListener('pointerdown', next, true))
}
