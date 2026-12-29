import { expect, it } from 'vitest'
import { eventFacts } from './event-facts.js'

const read = (data: unknown, seesMoney = true) => eventFacts(data, seesMoney).map((f) => `${f.label}: ${f.value}`)

it('🔴 an event reads as words: no field name of the code, no "1 line" in place of the change', () => {
  expect(read({ fields: ['costPrice', 'description'], restored: true, restoredTo: '2026-12-25T03:31:35.152Z' })).toEqual(['Changed: Cost, Description', 'Put back to: 25 Dec 2026, 04:31'])
  expect(read({ fields: [{ field: 'basePrice', value: 122 }, { field: 'attr_material', value: ['Tessuto'] }, { field: 'status', value: 'ACTIVE' }], bulkOperationId: 'x1' })).toEqual(['Price: 122', 'Material: Tessuto', 'State: Active'])
  expect(read({ sku: 'ZZ-1', kind: 'parent', name: 'Jacket', familyId: 'f1' })).toEqual(['SKU: ZZ-1', 'Kind: With variations', 'Title: Jacket'])
  expect(read({ followMasterPrice: true, followMasterTitle: false })).toEqual(['Price of the product: On', 'Title of the product: Off'])
  expect(read({ source: 'alt-text', imageId: 'i1' })).toEqual(['What: The words for a photo'])
  expect(read({ source: 'job-17' })).toEqual([])
})
it('🔴 a person without the right to see money sees no cost, also not inside a change of many products', () => {
  expect(read({ fields: [{ field: 'costPrice', value: 49 }, { field: 'brand', value: 'Nova' }], costPrice: 49 }, false)).toEqual(['Brand: Nova'])
})
it('something that is no list of values gives nothing, never an error', () => {
  expect([read(null), read([1]), read('x'), read({ fields: [] })]).toEqual([[], [], [], []])
})
