/**
 * ISR v2 ST-2 — the Overview's writes and its one on-demand read (a family's sizes). The list reads ride the shared
 * live read (`useAreaLive` / `usePolledList`) in the screen.
 *
 *   sendCount(body, keyName)   POST /api/stock/adjust-location with one Idempotency-Key per press (lib/command-key):
 *                              a resend after a lost answer reuses the key, the next press after an answer is new
 *   readFamily(query)          GET /api/stock/products?parentId=… (the sizes follow the page's filters)
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { countAnswer, type CountAnswer, type CountBody } from './countModel'
import type { ApiProduct, ProductsAnswer } from './overviewModel'

export async function sendCount(body: CountBody, keyName: string): Promise<CountAnswer> {
  try {
    const { response, body: answer } = await sendCommand(commandKeyFor(keyName), `${getBackendUrl()}/api/stock/adjust-location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return countAnswer(response.status, answer)
  } catch {
    return countAnswer(0, null)
  }
}

/** A family's sizes; null when the read failed (the family keeps what it showed). */
export async function readFamily(query: string): Promise<ApiProduct[] | null> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/stock/products?${query}`, { cache: 'no-store' })
    if (!res.ok) return null
    const body = (await res.json()) as ProductsAnswer
    return Array.isArray(body.items) ? body.items : null
  } catch {
    return null
  }
}
