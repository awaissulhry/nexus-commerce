import { afterEach, describe, expect, it, vi } from 'vitest'
import { moveStock } from './productWindowApi'

/** The Move dialog hands this answer to the window, whose banner title is `words` (ProductWindow `onWritten`). */
describe('moveStock', () => {
  afterEach(() => vi.unstubAllGlobals())
  const move = { productId: 'p1', fromLocationId: 'a', toLocationId: 'b', quantity: 5 }

  it('an order took units after the dialog opened: the words are the server\'s own, with the free number', async () => {
    const error = 'Only 3 free at the source now (on hand minus reserved); 5 asked. Nothing moved for this row.'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error }), { status: 400 })))
    expect(await moveStock(move)).toMatchObject({ ok: false, status: 400, words: error })
  })

  it('after that refusal, a smaller move is a new request: a new key and the new number', async () => {
    const sent: { key: string | null; quantity: number }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent.push({ key: new Headers(init.headers).get('Idempotency-Key'), quantity: JSON.parse(String(init.body)).quantity })
      return new Response(JSON.stringify(sent.length === 1 ? { error: 'Only 3 free at the source now' } : { ok: true }), { status: sent.length === 1 ? 400 : 200 })
    }))
    expect((await moveStock(move)).ok).toBe(false)
    expect(await moveStock({ ...move, quantity: 3 })).toMatchObject({ ok: true, words: null })
    expect(sent[1]!.quantity).toBe(3)
    expect(sent[1]!.key).not.toBe(sent[0]!.key)
  })
})
