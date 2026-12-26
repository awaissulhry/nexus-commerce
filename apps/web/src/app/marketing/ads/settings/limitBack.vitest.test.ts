/** "Take back" after "Take it over": the market is never without a highest bid. The server is played: a list of limits and what was asked. Made-up numbers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backWithOld, dropOldLimit } from './settingsApi'

const OLD = { grain: 'MARKET', scopeId: 'IT', label: 'Italy', minBidCents: 5, maxBidCents: 90, enabled: true, note: 'careful' }
let stored: object[], asked: string[], refuse: string | null
beforeEach(() => {
  stored = [{ id: 'p1', ...OLD, createdBy: 'u1' }, { id: 'p2', ...OLD, scopeId: 'DE' }]; asked = []; refuse = null
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { method: string; body?: string }) => {
    asked.push(init.method); const no = refuse === init.method
    if (!no && init.method === 'DELETE') stored = stored.filter((p) => (p as typeof OLD).scopeId !== new URL(url, 'http://x').searchParams.get('scopeId'))
    if (!no && init.method === 'PUT') stored = [...stored, JSON.parse(init.body!) as object]
    return { ok: !no, status: no ? 500 : 200, json: async () => (no ? { error: 'timeout' } : init.method === 'GET' ? { policies: stored } : { ok: true }) }
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('the older limit of a market', () => {
  it('goes away, and the way back writes all of it again', async () => {
    const { back, failed } = await dropOldLimit('IT'); expect(failed).toBeNull(); expect(stored).toHaveLength(1)
    await back(); expect(stored).toContainEqual(OLD); expect(asked).toEqual(['GET', 'DELETE', 'PUT'])
  })
  it('was gone already: nothing is deleted and nothing comes back', async () => { stored = []; await (await dropOldLimit('IT')).back(); expect(asked).toEqual(['GET']) })
  it('is there again before the new one goes', async () => {
    const { back } = await dropOldLimit('IT'), order: string[] = []
    await backWithOld(async () => { await back(); order.push('older written') }, async () => { expect(stored).toContainEqual(OLD); order.push('new one away') }); expect(order).toEqual(['older written', 'new one away'])
  })
  it('could not be written again: the new one stays, and it is said', async () => {
    const { back } = await dropOldLimit('IT'), undo = vi.fn(async () => 1); refuse = 'PUT'
    await expect(backWithOld(back, undo)).rejects.toThrow(/^The older limit could not be written again, so nothing was taken back/); expect(undo).not.toHaveBeenCalled()
  })
  it('the answer to the delete was lost: the way back writes it all the same', async () => {
    refuse = 'DELETE'; const { back, failed } = await dropOldLimit('IT'); expect(failed).toBeTruthy(); refuse = null; await back(); expect(asked).toEqual(['GET', 'DELETE', 'PUT'])
  })
  it('a save without an older limit goes back as before', async () => { expect(await backWithOld(null, async () => 'back')).toBe('back') })
})
