import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { fetchWaiting } from './api'

const row = (id: string) => ({ id, kind: 'ARTWORK', words: { it: id, en: id }, question: 'Made-up', dueAt: '2027-01-01T10:00:00.000Z', status: 'OPEN' })

/** A server that has these pages of the list, and remembers what it was asked. */
function server(pages: readonly (readonly string[])[], endless = false) {
  const asked: Record<string, unknown>[] = []
  const get = async (_path: string, request: { query: Record<string, unknown>; schema: { parse: (value: unknown) => unknown } }) => {
    asked.push(request.query)
    const at = asked.length - 1
    const ids = pages[endless ? 0 : at]!
    return request.schema.parse({ state: 'OPEN', items: ids.map(row), ...(endless || at < pages.length - 1 ? { next: ids.at(-1) } : at === 0 ? {} : { next: null }) })
  }
  return { api: { get } as unknown as ApiClient, asked }
}

describe('what the factory asks, all of it', () => {
  it('reads on while there is more: question number 101 is known as the first one is', async () => {
    const { api, asked } = server([['a', 'b'], ['c', 'd'], ['e']])
    const { items } = await fetchWaiting(api)
    expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(asked.map((query) => query.after)).toEqual([undefined, 'b', 'd'])
  })

  it('one read is enough when there is no more, also from a server that says nothing about it', async () => {
    const { api, asked } = server([['a']])
    expect((await fetchWaiting(api)).items).toHaveLength(1)
    expect(asked).toHaveLength(1)
  })

  it('an order asks only for its own questions, in every read', async () => {
    const { api, asked } = server([['a'], ['b']])
    await fetchWaiting(api, { order: 'order-1' })
    expect(asked.map((query) => [query.state, query.order])).toEqual([['OPEN', 'order-1'], ['OPEN', 'order-1']])
  })

  it('has no end of its own: more than a thousand are read too', async () => {
    const pages = Array.from({ length: 13 }, (_, n) => [`q${n}`])
    expect((await fetchWaiting(server(pages).api)).items).toHaveLength(13)
  })

  it('never reads for ever: a server that sends the same again ends it', async () => {
    const { api, asked } = server([['a']], true)
    await fetchWaiting(api)
    expect(asked).toHaveLength(2)
  })
})
