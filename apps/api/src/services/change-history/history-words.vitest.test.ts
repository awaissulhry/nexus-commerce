/** Change history: a stored state reads as words, a SKU or a name in capitals stays as it is. Pure. */
import { expect, it } from 'vitest'
import { actionWords, changesOf } from './history-words.js'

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
it('🔴 a step reads as a person says it, never as the word or the counter of the machine', () => {
  const line = (entityType: string, action: string, after: unknown, before: unknown = null) => {
    const { changes } = changesOf({ entityType, action, before, after }, true)
    return changes.length ? changes.map((c) => [c.label, c.to]) : actionWords(action, entityType)
  }
  expect(line('Order', 'ship-to-edit', null)).toBe('Address changed')
  expect(line('PriceSale', 'end', { failed: 0 })).toBe('Sale ended')
  expect(line('PriceSale', 'make', { name: 'Week of the sale', first: '2026-12-26', last: '2027-01-08', prices: 6 })).toEqual([['Sale made', '26 Dec 2026 – 8 Jan 2027']])
  expect(line('Product', 'create', { sku: 'JACKET-1', name: 'Jacket', status: 'DRAFT' })).toEqual([['Made', 'JACKET-1']])
  expect(line('WizardTemplate', 'create', { name: 'Boots', places: ['AMAZON IT', 'EBAY IT'], kindOfVariants: 'SIZE/COLOR' })).toEqual([['Preset saved for', 'AMAZON IT, EBAY IT']])
  expect(line('Return', 'check', { pieces: [{}] })).toBe('Goods checked')
  // Steps with a value of their own keep it.
  expect(line('PriceSale', 'change', { last: '2027-02-17' }, { last: '2027-02-10' })).toEqual([['Last day', '17 Feb 2027']])
  expect(line('Shipment', 'mark-shipped', { status: 'SHIPPED' }, { status: 'DRAFT' })).toEqual([['State', 'Shipped']])
})
