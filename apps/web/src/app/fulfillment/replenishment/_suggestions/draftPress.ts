/**
 * ISR v2 RE-2 — one press, one draft (boards R01, R03, R16; RP-1a). Pure: the tests import it in Node.
 *
 *   pressGate()         one write at a time: a second press while one runs sends nothing (the button says "Working…")
 *   rowDraftWords(...)  the row Draft PO / Work order answer in words: made, added to or raised on the open draft, or already on it
 *                       (a 409-like answer: the conflict banner with the server's facts + "Load the new numbers")
 *
 * The Idempotency-Key is the shared `lib/command-key` CommandKey of the intent: the same key is sent again while the
 * outcome of an earlier press is unknown, so a double click or a retry never makes a second PO.
 */

export interface PressGate {
  /** Runs `fn` unless a run is open; false when refused. */
  run: (fn: () => Promise<void>) => Promise<boolean>
  readonly busy: boolean
}

export function pressGate(onChange?: (busy: boolean) => void): PressGate {
  let busy = false
  return {
    async run(fn) {
      if (busy) return false
      busy = true
      onChange?.(true)
      try { await fn() } finally { busy = false; onChange?.(false) }
      return true
    },
    get busy() { return busy },
  }
}

/**
 * The intent's name for the key slot: the verb, the product, the quantity and the draft it raises (another quantity, or a
 * raise instead of a new line, is another command).
 */
export const draftIntent = (productId: string, qty: number, kind: 'po' | 'wo', raisePoId?: string | null): string =>
  `repl-${kind}:${productId}:${qty}${raisePoId ? `:raise:${raisePoId}` : ''}`

export interface RowDraftAnswer {
  poNumber?: string
  id?: string
  kind?: 'WORK_ORDER'
  addedToExisting?: boolean
  /** The line of a draft that was already open went up. */
  raised?: { from: number; to: number } | null
  alreadyOnDraft?: boolean
  error?: string
}

export type RowDraftOutcome =
  | { kind: 'made'; tone: 'success'; text: string; poId: string | null }
  | { kind: 'conflict'; sentence: string }
  | { kind: 'failed'; text: string }

/** What the row's press did, in words. A refusal is the server's own sentence. */
export function rowDraftWords(sku: string, qty: number, status: number | null, body: RowDraftAnswer | null): RowDraftOutcome {
  if (status == null) return { kind: 'failed', text: `Not sure if the draft for ${sku} was made: Nexus did not answer. Press again: the same request never makes a second PO.` }
  if (status === 409 || status === 422) return { kind: 'conflict', sentence: body?.error?.trim() || `${sku} changed on the server first. Nothing new was made.` }
  if (status < 200 || status >= 300) return { kind: 'failed', text: body?.error?.trim() || `Nexus answered ${status}. Nothing was made.` }
  if (body?.kind === 'WORK_ORDER') return { kind: 'made', tone: 'success', text: `Work order made: ${qty} × ${sku}.`, poId: null }
  if (body?.alreadyOnDraft) return { kind: 'conflict', sentence: `${sku} is already in draft ${body.poNumber ?? 'PO'}. Nothing new was made.` }
  const po = body?.poNumber ?? 'a draft PO'
  if (body?.raised) return { kind: 'made', tone: 'success', poId: body.id ?? null, text: `${po} raised: ${sku} ${body.raised.from} → ${body.raised.to}.` }
  return {
    kind: 'made', tone: 'success', poId: body?.id ?? null,
    text: body?.addedToExisting ? `${qty} × ${sku} added to the open draft ${po}.` : `Draft ${po} made: ${qty} × ${sku}.`,
  }
}
