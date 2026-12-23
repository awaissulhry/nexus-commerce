import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { finderOf, findToAdd } from './api'

/** "Add a material": who reads the library looks there; a designer finds what may go into the one product, by its own door. Made-up names. */
describe('who finds a material by which door', () => {
  const asked: { path: string; query: unknown }[] = []
  const zip = { id: '00000000-0000-4000-8000-000000000001', code: 'ZIP-20', name: 'Zip 20 cm', kind: 'HARDWARE', baseUom: 'PCS', consumptionUom: 'PCS', colours: [{ id: '00000000-0000-4000-8000-000000000002', code: 'BLK', name: 'Black', hex: '#000000' }] }
  const api = { get: async (path: string, options: { query?: unknown; schema: { parse: (value: unknown) => unknown } }) => (asked.push({ path, query: options.query }), options.schema.parse({ materials: [zip] })) } as unknown as ApiClient
  const style = { id: 'style-1', companyId: null }

  it('the library first; the one door of the product for who may only pick; neither for the others', () => {
    expect(finderOf(['product.materials.view', 'product.materials.pick'])).toBe('library')
    expect(finderOf(['product.materials.pick'])).toBe('pick')
    expect(finderOf(['product.styles.view'])).toBeNull()
  })

  it('a pick asks for the words before the dot, and its colours come with it: no second question', async () => {
    const rows = await findToAdd(api, ['product.materials.pick'], 'ZIP-20 · Zip 20 cm', style)
    expect(asked).toEqual([{ path: '/product/styles/style-1/material-choices', query: { q: 'ZIP-20' } }])
    expect(rows).toEqual([{ ...zip, purchaseUom: 'PCS', colourCount: 1 }])
  })
})
