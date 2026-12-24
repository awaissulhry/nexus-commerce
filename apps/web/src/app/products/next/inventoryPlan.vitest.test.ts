import { describe, expect, it } from 'vitest'
import { plan } from './InventoryCell'

const model = {
  columns: [
    { locationId: 'main', locationCode: 'MAIN', editable: true },
    { locationId: 'outlet', locationCode: 'OUTLET', editable: true },
    { locationId: 'fba', locationCode: 'FBA', editable: false },
  ],
  rows: [{ cells: { main: { quantity: 14 }, fba: { quantity: 30 } } }],
} as never

describe('the counts typed in the stock cell', () => {
  it('sends only what differs, with the number it was, so a count that moved meanwhile is refused', () => {
    expect(plan(model, { main: ' 15 ', outlet: '0' })).toEqual([{ locationId: 'main', code: 'MAIN', before: 14, after: 15 }])
    expect(plan(model, { outlet: '3' })).toEqual([{ locationId: 'outlet', code: 'OUTLET', before: 0, after: 3 }])
  })
  it('never sends a count that Amazon holds, a blank or anything that is no whole number', () => {
    expect(plan(model, { fba: '5' })).toEqual([])
    expect(plan(model, { main: '', outlet: '1.5' })).toEqual([])
    expect(plan(model, { main: '-2', outlet: 'ten' })).toEqual([])
    expect(plan(null, { main: '5' })).toEqual([])
  })
})
