/** Pricing — its reads and writes. An answer is `{ data }` or `{ error }`: a sentence a person can act on. */
import type { CommandKey } from '@/lib/command-key'
import { get, send, type Answer } from '../../insights/_lib/api'
import type { PriceLineAsk, PriceSaved, UndoAnswer, Yes } from './answers'

export { get, saveFile, send, UNREACHABLE, type Answer } from '../../insights/_lib/api'
export const at = (path: string, query: Record<string, string> = {}) => { const q = new URLSearchParams(query).toString(); return `/pricing${path}${q ? `?${q}` : ''}` }

export const savePrices = (lines: PriceLineAsk[], yes: readonly Yes[], key?: CommandKey) => send<PriceSaved>('POST', at('/prices'), { lines, yes }, key)
/** `Undo`: a problem in words, or null. */
export async function undoChange(changeId: string, listingIds?: readonly string[]): Promise<string | null> {
  const answer = await send<UndoAnswer>('POST', at(`/changes/${changeId}/undo`), listingIds ? { listingIds } : {})
  if (answer.data === null) return answer.error
  return answer.data.back === 0 && answer.data.left.length ? answer.data.left[0].words : null
}
/** A fact of the product itself (floor, ceiling), in the money of the master price. */
export const saveLimits = (changes: Array<{ id: string; field: 'minPrice' | 'maxPrice' | 'basePrice'; value: number | null }>): Promise<Answer<{ errors?: Array<{ error?: string; message?: string }>; updated?: number }>> => send('PATCH', '/products/bulk', { changes })
export const saveCosts = (updates: Array<{ productId: string; costPrice: number | null }>): Promise<Answer<{ updated: number; skipped: number }>> => send('PATCH', '/products/costs', { updates })
export type { Answer as PricingAnswer }
export const read = get
