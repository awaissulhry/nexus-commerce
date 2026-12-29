/**
 * The keyboard's way out of the grid. An empty row is no stop: Tab on it goes on to the control after the grid (Shift+Tab: before it), as from
 * any field, so a person who only passes writes nothing and is never kept in it.
 */

const CONTROLS = 'a[href], button, input, select, textarea, summary, [tabindex]'

const reached = (control: HTMLElement): boolean =>
  control.tabIndex >= 0 && !(control as HTMLButtonElement).disabled && control.getClientRects().length > 0 && getComputedStyle(control).visibility !== 'hidden' && control.closest('[inert], [aria-hidden="true"]') === null

/** The control beside the grid in the order of the page (of its window, when it stands in one); null: there is none. */
export function controlBeside(grid: Element, backwards: boolean): HTMLElement | null {
  const room = grid.closest('[role="dialog"]') ?? grid.ownerDocument.body
  const side = backwards ? 2 /* Node.DOCUMENT_POSITION_PRECEDING */ : 4 /* Node.DOCUMENT_POSITION_FOLLOWING */
  const beside = [...room.querySelectorAll<HTMLElement>(CONTROLS)].filter((control) => !grid.contains(control) && (grid.compareDocumentPosition(control) & side) !== 0 && reached(control))
  return (backwards ? beside.at(-1) : beside[0]) ?? null
}
