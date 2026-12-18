/**
 * N33 — where the keyboard goes when "Clear filters" in place of the rows ("No rows with these filters") is pressed: that box goes away
 * with the term, and a focused element that goes away leaves the keyboard on the page's body. So it goes first to the "Filters" button
 * of the bar above the box (the panel's Show / Hide, or a phone's "Filters (n)"): the bar of its own list when a page holds two.
 */

/** Node.DOCUMENT_POSITION_FOLLOWING: the node given comes after this one in the page. */
const FOLLOWING = 4

/** What is read of the page: the bars, each placed against the box, and their buttons. */
export interface PlacedBar {
  compareDocumentPosition(other: never): number
  querySelector<E extends Element = HTMLElement>(selectors: string): E | null
}

/** The "Filters" button of the last bar that stands before `node`; null when there is none. */
export function barButtonBefore(node: Element | null, bars?: readonly PlacedBar[]): HTMLElement | null {
  if (!node) return null
  const all: readonly PlacedBar[] = bars ?? [...node.ownerDocument.querySelectorAll<HTMLElement>('.fw-filters')]
  const bar = all.filter((one) => (one.compareDocumentPosition(node as never) & FOLLOWING) !== 0).at(-1)
  return bar?.querySelector<HTMLElement>('button[aria-expanded]') ?? bar?.querySelector<HTMLElement>('button') ?? null
}
