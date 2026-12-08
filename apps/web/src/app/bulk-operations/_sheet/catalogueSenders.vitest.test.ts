/**
 * HIST-2b — the bulk page's save says it made the save (source "bulk-operations"), so History › Edits can show From;
 * its reach count (which keeps nothing) does not.
 */
import { expect, it, vi } from 'vitest'

vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.test' }))

import { countReach, saveWithoutDrafts } from './catalogueSenders'

const units = [{ key: 'row#1', changes: [{ id: 'row', field: 'basePrice', value: 10 }] }]
const ok = () => new Response(JSON.stringify({ saved: 1, failed: 0, units: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })

it('the save sends source "bulk-operations" with its no-drafts flag', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => ok())
  vi.stubGlobal('fetch', fetch)
  try {
    await saveWithoutDrafts('op-2', units)
    expect(fetch.mock.calls[0][0]).toBe('http://api.test/api/products/bulk-save')
    expect((fetch.mock.calls[0][1] as RequestInit).body).toBe(JSON.stringify({ operationId: 'op-2', startDrafts: false, units, source: 'bulk-operations' }))
  } finally { vi.unstubAllGlobals() }
})

it('the reach count sends no source (it keeps nothing)', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => ok())
  vi.stubGlobal('fetch', fetch)
  try {
    await countReach('op-3', units)
    expect(JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string)).toEqual({ operationId: 'op-3', startDrafts: false, units })
  } finally { vi.unstubAllGlobals() }
})
