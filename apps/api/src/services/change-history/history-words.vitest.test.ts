/** Change history: a stored state reads as words, a SKU or a name in capitals stays as it is. Pure. */
import { expect, it } from 'vitest'
import { changesOf } from './history-words.js'

const read = (before: Record<string, unknown>, after: Record<string, unknown>) => changesOf({ action: 'update', before, after }, true).changes.map((c) => [c.label, c.from, c.to])

it('🔴 a state never stands there in capitals', () => {
  expect(read({ status: 'REQUESTED' }, { status: 'RESTOCKED' })).toEqual([['State', 'Asked for', 'Back on the shelf']])
  expect(read({ refundStatus: 'PENDING' }, { refundStatus: 'REFUNDED' })[0].slice(1)).toEqual(['Waits', 'Paid back'])
  expect(read({ status: 'IN_TRANSIT' }, { status: 'PARTIALLY_RECEIVED' })[0].slice(1)).toEqual(['On the way', 'Partially received'])
  expect(changesOf({ action: 'cell', before: { value: 'DRAFT' }, after: { field: 'status', value: 'ACTIVE' } }, true).changes[0]).toMatchObject({ from: 'Draft', to: 'Active' })
})
it('a SKU, a brand or a country in capitals is no state', () => {
  expect(read({ sku: 'TJ', brand: 'ACME', country: 'IT' }, { sku: 'TJBK', brand: 'NOVA', country: 'DE' })).toEqual([['SKU', 'TJ', 'TJBK'], ['Brand', 'ACME', 'NOVA'], ['Country', 'IT', 'DE']])
})
