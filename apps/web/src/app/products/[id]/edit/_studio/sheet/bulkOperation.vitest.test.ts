/**
 * The operation sender (`postBulkSave`) — the batching around it is the design system's `grid/sheet/sheetOperation.ts`
 * (its tests are there). This test was in `bulkOperation.retry.vitest.test.ts` before Bulk operations DS-2 moved the rest.
 */
import { expect, it, vi } from 'vitest'

vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.test' }))

import { postBulkSave } from './bulkOperation'

const busy = { error: 'Database busy. Nothing was saved.', retryable: true, nothingSaved: true }

it('carries the real response Retry-After through the keyed request transport', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(busy), { status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '2' } }))
  vi.stubGlobal('fetch', fetch)
  try {
    const result = await postBulkSave('unchanged-key', [{ key: 'row#1', changes: [{ id: 'row', field: 'name', value: 'first' }] }])
    expect(result.retryAfter).toBe('2')
    expect(await result.json()).toEqual(busy)
    const init = fetch.mock.calls[0][1] as RequestInit
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('unchanged-key')
    expect(JSON.parse(init.body as string).operationId).toBe('unchanged-key')
  } finally { vi.unstubAllGlobals() }
})

it('HIST-2b: the studio says it made the save (source "studio"); the body is otherwise the same', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ saved: 1, failed: 0, units: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetch)
  try {
    const units = [{ key: 'row#1', changes: [{ id: 'row', field: 'name', value: 'first' }] }]
    await postBulkSave('op-1', units)
    const init = fetch.mock.calls[0][1] as RequestInit
    expect(fetch.mock.calls[0][0]).toBe('http://api.test/api/products/bulk-save')
    expect(init.body).toBe(JSON.stringify({ operationId: 'op-1', units, source: 'studio' }))
  } finally { vi.unstubAllGlobals() }
})
