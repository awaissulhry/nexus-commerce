/**
 * "Start" on the home's first card: the basket's page opens and starts it at once, by the page's own Start (its checks, its words when it
 * may not start). The wish lives for this one step from page to page: a page opened later, or loaded again, never starts anything by itself.
 */
const WISH_MS = 10_000
let wish: { readonly code: string; readonly at: number } | null = null

export function wishStart(code: string, now: number = Date.now()): void {
  wish = { code, at: now }
}

/** Was this basket's start wished just now? Asked once: the answer takes the wish away, whatever it is. */
export function takeStart(code: string, now: number = Date.now()): boolean {
  const mine = wish !== null && wish.code === code && now - wish.at < WISH_MS
  wish = null
  return mine
}
