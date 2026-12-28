import { expect, it } from 'vitest'
import { entryParts, restFits } from './entryWords'

it('🔴 the price of a sale and the number of pieces are parts of their own: they are never cut in the middle', () => {
  expect(entryParts('Winter jacket €139.90, Amazon IT')).toEqual({ name: 'Winter jacket', amount: ' €139.90', rest: ', Amazon IT' })
  expect(entryParts('Winter −20 %, eBay IT')).toEqual({ name: 'Winter', amount: ' −20 %', rest: ', eBay IT' })
  expect(entryParts('Gloves €50.00–€60.00')).toEqual({ name: 'Gloves', amount: ' €50.00–€60.00', rest: '' })
  expect(entryParts('PO-26-0152, 150 pieces')).toEqual({ name: 'PO-26-0152', amount: '', rest: ', 150 pieces' })
  expect(entryParts('Call about the late order')).toEqual({ name: 'Call about the late order', amount: '', rest: '' })
  // One day of a month at 1280 px has no room for the pieces; a bar over three days has.
  expect([restFits('PO-26-0152, 150 pieces', 96, 6.2), restFits('PO-26-0152, 150 pieces', 350, 6.2)]).toEqual([false, true])
})
