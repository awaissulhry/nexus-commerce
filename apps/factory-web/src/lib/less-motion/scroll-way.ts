/**
 * How a page moves to a place by itself: softly, or at once when the person asked their computer for less motion. The browser does not do this for a
 * scroll that a program starts, so every such scroll asks here: `scrollIntoView({ behavior: scrollWay() })`.
 */
export const scrollWay = (): ScrollBehavior => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
