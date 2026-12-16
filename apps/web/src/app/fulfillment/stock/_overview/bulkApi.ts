/**
 * ISR v2 ST-3 — the bulk actions' writes. Each press is ONE command with its own Idempotency-Key (lib/command-key):
 * the key lives in a slot named for that press (`stock-bulk-adjust:<run>`), so a Retry after a lost answer sends the
 * same body with the same key (the server runs it once) and the next press starts a new key.
 *
 *   send(slot, method, path, body)   → { status, body }; status 0 = no answer (the slot keeps its key)
 *   newRun()                          a fresh run id for a press
 *
 * Paths: POST /api/stock/adjust-locations (Adjust, its fixes and its Undo: one batch, compare-and-swap per row),
 * POST /api/stock/bulk-transfer (Move now), POST /api/stock/transfer-orders (Make a transfer), POST /api/stock/reserve
 * (one per row: the API has no bulk reserve yet), PATCH /api/stock/:levelId (reorder point, one per row),
 * POST /api/stock/pause. None of them can write an Amazon FBA quantity: the rows are own warehouse levels only and the
 * server refuses FBA in each of them.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

/** The write paths of the bulk actions, kept here beside the one sender (lib/command-key's caller check reads them here). */
export const BULK_PATHS = {
  adjust: '/api/stock/adjust-locations',
  move: '/api/stock/bulk-transfer',
  transferOrder: '/api/stock/transfer-orders',
  reserve: '/api/stock/reserve',
  pause: '/api/stock/pause',
  level: (levelId: string) => `/api/stock/${encodeURIComponent(levelId)}`,
} as const

export interface SendAnswer { status: number; body: unknown }

export const newRun = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

export async function send(slot: string, method: 'POST' | 'PATCH', path: string, body: unknown): Promise<SendAnswer> {
  try {
    const { response, body: answer } = await sendCommand(commandKeyFor(slot), `${getBackendUrl()}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: answer }
  } catch {
    return { status: 0, body: null }
  }
}
