import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { networkError } from '../../lib/api/errors'
import { finishOrKeep, scanOrKeep } from './count/api'
import { pickOrKeep, substituteOrKeep } from './issue/picklist/api'
import { moveOrKeep } from './move/api'

/**
 * owr-a-gh6 (glitch hunt 2026-12-07, row A8) — the warehouse acts tried online under the queue's own key take ONE time: the try's body
 * and the kept act's payload carry the same instant, so a replay after a lost answer is the try's own request (api floor-sync kinds.ts
 * lets the payload's time win). Before, the try stamped its own `new Date()` and the payload none: the replay took the queue's time,
 * and the office refused the key as used for another request though it had the act.
 */
type Call = { method: HttpMethod; path: string; body: unknown }
function downApi() {
  const calls: Call[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (path === '/auth/csrf') return { token: 'csrf' } as T
    calls.push({ method, path, body: options.body })
    throw networkError(new Error('the answer was lost'))
  }
  const bytes = async (): Promise<Uint8Array> => {
    throw new Error('no files')
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes }
  return { api, calls }
}
function keeper() {
  const kept: { kind: string; payload: Record<string, unknown>; id: string | undefined }[] = []
  const queue = { enqueue: async (kind: string, payload: Record<string, unknown>, id?: string) => (kept.push({ kind, payload, id }), { clientEventId: id ?? 'x' }) }
  return { queue: queue as never, kept }
}

describe('owr-a-gh6 — one time for the try and the kept act', () => {
  const cases: [string, string, (api: ApiClient, queue: never) => Promise<unknown>][] = [
    ['inventory.count.scan', 'scannedAt', (api, queue) => scanOrKeep(api, queue, true, 'dev-1', 'count-1', { placeCode: 'BIN-01', code: 'LOT-7', quantity: '2.0000' })],
    ['inventory.count.finishBin', 'occurredAt', (api, queue) => finishOrKeep(api, queue, true, 'dev-1', 'count-1', 'loc-1')],
    ['inventory.pick.issue', 'occurredAt', (api, queue) => pickOrKeep(api, queue, true, 'dev-1', 'wo-1', { code: 'LOT-7', fromLocationId: 'loc-1', quantity: '1.0000' })],
    ['inventory.substitute.issue', 'occurredAt', (api, queue) => substituteOrKeep(api, queue, true, 'dev-1', 'sub-1', { code: 'LOT-8', fromLocationId: 'loc-1' })],
    ['inventory.putAway', 'occurredAt', (api, queue) => moveOrKeep(api, queue, true, 'dev-1', 'PUT_AWAY', { code: 'LOT-7', toPlaceCode: 'BIN-02' } as never)],
  ]
  for (const [kind, field, act] of cases) {
    it(`${kind}: the try's ${field} is the kept payload's ${field}, under the try's id`, async () => {
      const { api, calls } = downApi()
      const { queue, kept } = keeper()
      await act(api, queue)
      expect(calls).toHaveLength(1)
      const tried = (calls[0]!.body as Record<string, unknown>)[field]
      expect(typeof tried).toBe('string')
      expect(kept).toHaveLength(1)
      expect(kept[0]!.kind).toBe(kind)
      expect(kept[0]!.payload[field]).toBe(tried)
    })
  }
})
