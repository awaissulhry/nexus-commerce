/**
 * ISR v2 RE-3 — one press of Draft PO / Work order = one draft (RP-1a, bug "double click = 2 drafts"). Pure: Node tests.
 *
 * The window keeps one `DraftPress` per open SKU (in a ref, so a second click before React redraws sees the first):
 *   press(what)   → the Idempotency-Key to send, or null while a press is still waiting for its answer (the 2nd click)
 *   settle(kind)  → 'done' / 'refused': the key is spent (the next press is a new request);
 *                   'unknown' (no answer): the key is KEPT, so pressing again with the same quantity and supplier
 *                   replays the first request on the server (lib/command-idempotency.ts) instead of making a second one.
 *
 * `what` names the request (kind + product + supplier + quantity + the draft it raises): a changed quantity is a new
 * request with a new key.
 */

export type PressSettle = 'done' | 'refused' | 'unknown'

export interface DraftPress {
  press: (what: string) => string | null
  settle: (kind: PressSettle) => void
  readonly busy: boolean
}

let counter = 0
/** A key no other press in this tab shares (time + a counter + a random tail). */
export function newPressKey(now: number = Date.now(), rand: () => number = Math.random): string {
  counter += 1
  return `repl-${now.toString(36)}-${counter.toString(36)}-${Math.floor(rand() * 1e9).toString(36)}`
}

export function createDraftPress(makeKey: () => string = () => newPressKey()): DraftPress {
  let inFlight = false
  let kept: { what: string; key: string } | null = null
  return {
    get busy() { return inFlight },
    press(what) {
      if (inFlight) return null
      inFlight = true
      if (kept && kept.what === what) return kept.key
      kept = { what, key: makeKey() }
      return kept.key
    },
    settle(kind) {
      inFlight = false
      if (kind !== 'unknown') kept = null
    },
  }
}

/** The request's name for `press`. */
export function pressWhat(p: { kind: 'po' | 'wo'; productId: string; supplierId: string | null; qty: number; raisePoId?: string | null }): string {
  return `${p.kind}:${p.productId}:${p.supplierId ?? '-'}:${p.qty}${p.raisePoId ? `:raise:${p.raisePoId}` : ''}`
}
