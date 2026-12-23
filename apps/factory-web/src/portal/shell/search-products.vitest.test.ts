import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { catalogueRead } from '../customer/neworder/design-data'
import { findProducts, productGroupOf } from './search-products'

const WORDS = { label: 'Products', prefix: '/p/SEED', locale: 'en' as const }

describe('the search knows the products', () => {
  it('each by its name and its code, to its page; five at most, and how many there are', () => {
    const [first] = catalogueRead().styles
    const group = productGroupOf(Array.from({ length: 7 }, (_, n) => ({ ...first!, id: `s${n}` })), WORDS)!
    expect([group.group, group.count, group.results.length]).toEqual(['products', 7, 5])
    expect(group.results[0]).toMatchObject({ href: '/p/SEED/catalogue/s0', ours: first!.code })
    expect(productGroupOf([], WORDS)).toBeNull()
  })

  it('asks the customer\'s own catalogue with the words; a failed read leaves the other results', async () => {
    const asked: unknown[] = []
    const api = { get: async (path: string, options: { query: unknown }) => (asked.push([path, options.query]), catalogueRead()) } as unknown as ApiClient
    expect((await findProducts(api, 'suit', WORDS))?.group).toBe('products')
    expect(asked[0]).toMatchObject(['/portal/catalogue', { q: 'suit' }])
    const down = { get: async () => Promise.reject(new Error('down')) } as unknown as ApiClient
    expect(await findProducts(down, 'suit', WORDS)).toBeNull()
  })
})
