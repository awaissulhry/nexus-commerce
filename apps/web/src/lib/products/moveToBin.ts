/**
 * "Move to the bin" for the old pages that still delete products (Drafts, Manage FBA Inventory): the question with the true
 * number of live listings, the move, and the way back. The products page has its own window for it (`products/next/DeleteQuestion`);
 * the calls and the facts are the same. Nothing here deletes for good or touches a channel.
 */
import { sellingSentence, type SellingNow } from '@/app/products/next/sellingNow'
import { getBackendUrl } from '@/lib/backend-url'

/** The server takes this many products in one request. */
export const BIN_MAX = 200
/** How long Undo stays on the screen. */
export const BIN_UNDO_MS = 15_000

export const productsWords = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'product' : 'products'}`

/** The question before the move. `selling: null` = the check did not answer: say so, never "not on sale". */
export function binQuestion(count: number, selling: SellingNow | null): { title: string; description: string; confirmLabel: string } {
  const sale = selling === null
    ? 'Nexus could not check whether this is still on sale. Moving to the bin never takes a listing off a channel.'
    : sellingSentence(selling, count) ?? 'Nothing of this is on sale on a channel.'
  return {
    title: `Move ${productsWords(count)} to the bin?`,
    description: `${sale} A main product takes its sizes along. You find them in Products › Deleted, and Restore brings everything back.`,
    confirmLabel: 'Move to the bin',
  }
}

/** What the page says afterwards. `sizes`: products that went along with their main product. */
export function binDoneWords(count: number, sizes = 0): string {
  if (count === 0) return 'Nothing changed: in the bin already.'
  return `Moved ${productsWords(count)} to the bin${sizes > 0 ? `, with ${sizes.toLocaleString('en-GB')} ${sizes === 1 ? 'size' : 'sizes'}` : ''}.`
}

export async function readSellingNow(ids: readonly string[]): Promise<SellingNow | null> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/products/selling-now?${new URLSearchParams({ ids: ids.join(',') })}`, { cache: 'no-store' })
    return res.ok ? ((await res.json()) as SellingNow) : null
  } catch { return null }
}

async function send<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${getBackendUrl()}/api/products/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(answer.error ?? (res.status === 403 ? 'You do not have permission for this.' : `HTTP ${res.status}`))
  return answer
}

/** Moves products with their sizes. `changed` counts the sizes too. */
export const moveToBin = (ids: readonly string[]) => send<{ changed: number; skipped: number }>('bulk-soft-delete', { productIds: ids, includeChildren: true })

/** The way back. A product that cannot come back is an error with its reason. */
export async function bringBack(ids: readonly string[]): Promise<number> {
  const answer = await send<{ changed: number; refused?: Array<{ sku: string; reason: string }> }>('bulk-restore', { productIds: ids, withSizes: true })
  if (answer.refused?.length) throw new Error(`${answer.refused[0].sku}: ${answer.refused[0].reason}`)
  return answer.changed
}
