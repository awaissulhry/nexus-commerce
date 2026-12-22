/**
 * After a press at the foot of a long page the answer stands above it: the part that says it comes into view, once the page is drawn again.
 * The page's own top when no part is named.
 */
export function bringIntoView(id = 'main-content'): void {
  if (typeof window === 'undefined') return
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: id === 'main-content' ? 'start' : 'center' })))
}
