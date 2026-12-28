/** SKU window › Supplier › Clear: no preferred supplier. It uses the reorder settings' own save, and never writes over what somebody saved meanwhile. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSupplier } from './clearSupplier'

const MADE = { id: 's1', name: 'Shenzhen Ridewear Co.' }
const sent: Array<{ method: string; url: string; body: unknown }> = []
/** One answer per request, in order; 'dead' = Nexus did not answer. */
function nexus(...answers: Array<{ status: number; body?: unknown } | 'dead'>) {
  sent.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    sent.push({ method: init.method ?? 'GET', url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined })
    const a = answers.shift()
    if (!a || a === 'dead') throw new TypeError('no answer')
    return { ok: a.status < 300, status: a.status, json: async () => a.body ?? null }
  }))
}
afterEach(() => { vi.unstubAllGlobals() })
const stored = (preferredSupplierId: string | null) => ({ status: 200, body: { preferredSupplierId, updatedAt: '2026-12-27T10:00:00.000Z' } })

describe('Clear', () => {
  it('saves "no supplier" with the time the settings were read, and nothing else of them', async () => {
    nexus(stored('s1'), { status: 200, body: { ok: true } })
    expect(await clearSupplier('p 1', MADE)).toBeNull()
    expect(sent[1]).toMatchObject({ method: 'PUT', body: { expectedUpdatedAt: '2026-12-27T10:00:00.000Z', preferredSupplierId: null } })
    expect(sent[1].url).toMatch(/\/api\/fulfillment\/replenishment\/rules\/p%201$/)
  })
  it('somebody picked another supplier meanwhile: that one stays, nothing is sent', async () => {
    nexus(stored('s2'))
    expect(await clearSupplier('p1', MADE)).toBe('Shenzhen Ridewear Co. is not the preferred supplier any more: somebody changed it. Nothing was changed.')
    expect(sent).toHaveLength(1)
  })
  it('a save at the same moment, a refusal, and no answer each say what happened', async () => {
    nexus(stored('s1'), { status: 409, body: { code: 'STALE_RULE' } })
    expect(await clearSupplier('p1', MADE)).toContain('Somebody saved these settings at the same moment')
    nexus({ status: 403, body: {} })
    expect(await clearSupplier('p1', MADE)).toContain('Nothing was changed.')
    nexus(stored('s1'), 'dead')
    expect(await clearSupplier('p1', MADE)).toBe('Nexus did not answer. Open the SKU again to see if it is cleared.')
    nexus('dead')
    expect(await clearSupplier('p1', MADE)).toBe('Nexus did not answer. Nothing was changed.')
  })
})
