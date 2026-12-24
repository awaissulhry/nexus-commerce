/** Pricing — its reads and writes. An answer is `{ data }` or `{ error }`: a sentence a person can act on. */
import { CommandKey } from '@/lib/command-key'
import { get, send, type Answer } from '../../insights/_lib/api'
import type { PriceLineAsk, PriceSaved, UndoAnswer, Yes } from './answers'

export { get, saveFile, send, UNREACHABLE, type Answer } from '../../insights/_lib/api'
export const at = (path: string, query: Record<string, string> = {}) => { const q = new URLSearchParams(query).toString(); return `/pricing${path}${q ? `?${q}` : ''}` }

/**
 * A press that must not run twice (the keyed routes of `command-idempotency.ts`). When the answer was lost on the way it is asked for
 * again with the same key, so the press runs once. The key ends with the press: a kept one would answer a later, equal press with
 * the old result.
 */
export async function command<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown = {}): Promise<Answer<T>> {
  const key = new CommandKey()
  for (const wait of [700, 2_000]) {
    const answer = await send<T>(method, path, body, key)
    if (key.pending === null || (typeof navigator !== 'undefined' && navigator.onLine === false)) return answer
    await new Promise((go) => setTimeout(go, wait))
  }
  return send<T>(method, path, body, key)
}

export const savePrices = (lines: PriceLineAsk[], yes: readonly Yes[]) => command<PriceSaved>('POST', at('/prices'), { lines, yes })
/** `Undo`: a problem in words, or null. Prices that stay as they are (somebody changed them since) are always said. */
export async function undoChange(changeId: string, listingIds?: readonly string[]): Promise<string | null> {
  const answer = await command<UndoAnswer>('POST', at(`/changes/${changeId}/undo`), listingIds ? { listingIds } : {})
  if (answer.data === null) return answer.error
  return undoLeft(answer.data)
}
/** What an Undo left as it is, in words; null when every price is back. */
export function undoLeft({ back, left }: Pick<UndoAnswer, 'back' | 'left'>): string | null {
  if (!left.length) return null
  const first = `${left[0].sku} on ${left[0].where}: ${left[0].words}`
  return back === 0 && left.length === 1 ? left[0].words : `${left.length} of ${back + left.length} ${left.length === 1 ? 'stays as it is' : 'stay as they are'}. ${first}${left.length > 1 ? ` And ${left.length - 1} more.` : ''}`
}
/** A fact of the product itself (floor, ceiling), in the money of the master price. */
export const saveLimits = (changes: Array<{ id: string; field: 'minPrice' | 'maxPrice' | 'basePrice'; value: number | null }>): Promise<Answer<{ errors?: Array<{ error?: string; message?: string }>; updated?: number }>> => send('PATCH', '/products/bulk', { changes })
export const saveCosts = (updates: Array<{ productId: string; costPrice: number | null }>): Promise<Answer<{ updated: number; skipped: number }>> => send('PATCH', '/products/costs', { updates })
export type { Answer as PricingAnswer }
export const read = get
