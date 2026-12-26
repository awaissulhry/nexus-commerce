/** "Take back" after "Take it over": the market is never without a highest bid. The server is played: the older limit stands, or it is gone. Made-up numbers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backWithOld, dropOldLimit } from './settingsApi'

let stands: boolean, asked: string[], sent: object[], refuse: string | null, code: number
beforeEach(() => {
  stands = true; asked = []; sent = []; refuse = null; code = 500
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { method: string; body?: string }) => {
    const what = `${init.method} ${new URL(url, 'http://x').pathname.replace('/api/advertising/ads-settings/older-limit/', '')}`, no = refuse === what, went = stands
    asked.push(what); sent.push(JSON.parse(init.body!) as object)
    if (!no && what === 'POST drop') stands = false
    if (!no && what === 'POST back') stands = true
    return { ok: !no, status: no ? code : 200, json: async () => (no ? { error: 'timeout' } : what === 'POST drop' ? { ok: true, went } : { ok: true }) }
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('the older limit of a market', () => {
  it('🔴 goes away and comes back; the page sends the market and the tick, never a number', async () => {
    const { back, failed } = await dropOldLimit('IT', true); expect([failed, stands]).toEqual([null, false])
    await back(); expect([stands, asked, sent]).toEqual([true, ['POST drop', 'POST back'], [{ market: 'IT', understood: true }, { market: 'IT' }]])
  })
  it('was gone already: nothing comes back', async () => { stands = false; await (await dropOldLimit('IT', false)).back(); expect([asked, stands]).toEqual([['POST drop'], false]) })
  it('is there again before the new one goes', async () => {
    const { back } = await dropOldLimit('IT', true), order: string[] = []
    await backWithOld(async () => { await back(); order.push('older written') }, async () => { expect(stands).toBe(true); order.push('new one away') }); expect(order).toEqual(['older written', 'new one away'])
  })
  it('could not be written again: the new one stays, and it is said', async () => {
    const { back } = await dropOldLimit('IT', true), undo = vi.fn(async () => 1); refuse = 'POST back'
    await expect(backWithOld(back, undo)).rejects.toThrow(/^The older limit could not be written again, so nothing was taken back/); expect(undo).not.toHaveBeenCalled()
  })
  it('the answer to the first was lost: the way back asks for it all the same', async () => {
    refuse = 'POST drop'; const { back, failed } = await dropOldLimit('IT', true); expect(failed).toBeTruthy(); refuse = null; await back(); expect(asked).toEqual(['POST drop', 'POST back'])
  })
  it('🔴 the server refused to take it away: it stands as before, and nothing is asked back', async () => { refuse = 'POST drop'; code = 403; const { back, failed } = await dropOldLimit('IT', true); expect(failed).toBeTruthy(); await back(); expect([asked, stands]).toEqual([['POST drop'], true]) })
  it('a save without an older limit goes back as before', async () => { expect(await backWithOld(null, async () => 'back')).toBe('back') })
})
