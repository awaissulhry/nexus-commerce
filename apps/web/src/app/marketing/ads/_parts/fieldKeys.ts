/**
 * The keys of a column whose cells hold a box to type in. Without this the grid takes them first: Ctrl+A ticks the row and does
 * not select the number, the arrows leave the box, and Tab leaves the table. Here a box has its own keys, as on any page: Tab
 * goes to the next box. Enter on the cell goes into its box, Esc goes back to the cell.
 */
export function fieldKeys({ event }: { event: KeyboardEvent }): boolean {
  const at = event.target as HTMLElement | null
  if (!at || event.type !== 'keydown') return at?.tagName === 'INPUT'
  if (at.tagName === 'INPUT') {
    if (event.key === 'Escape') (at.closest('.ag-cell') as HTMLElement | null)?.focus()
    return true
  }
  const box = event.key === 'Enter' && at.classList.contains('ag-cell') ? at.querySelector<HTMLInputElement>('input:not([type="checkbox"])') : null
  if (!box) return false
  event.preventDefault(); box.focus(); box.select()
  return true
}

/** For every column of a list: a box to type in has its own keys; a tick, a switch and a cell without a box keep the ones of the table. */
export function boxKeys(p: { event: KeyboardEvent }): boolean {
  const at = p.event.target as HTMLInputElement | null
  return at?.tagName === 'INPUT' && (at.type === 'checkbox' || at.type === 'radio') ? false : fieldKeys(p)
}
