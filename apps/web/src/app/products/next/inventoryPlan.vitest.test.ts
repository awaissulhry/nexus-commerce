import { describe, expect, it } from 'vitest'
import { plan, typeInto } from './InventoryCell'

const model = (main = 14) => ({
  columns: [
    { locationId: 'main', locationCode: 'MAIN', editable: true },
    { locationId: 'outlet', locationCode: 'OUTLET', editable: true },
    { locationId: 'fba', locationCode: 'FBA', editable: false },
  ],
  rows: [{ cells: { main: { quantity: main }, fba: { quantity: 30 } } }],
}) as never

describe('the counts typed in the stock cell', () => {
  it('sends only what differs, with the number it was, so a count that moved meanwhile is refused', () => {
    expect(plan(model(), { main: { text: ' 15 ', seen: 14 }, outlet: { text: '0', seen: 0 } })).toEqual([{ locationId: 'main', code: 'MAIN', before: 14, now: 14, after: 15 }])
    expect(plan(model(), { outlet: { text: '3', seen: 0 } })).toEqual([{ locationId: 'outlet', code: 'OUTLET', before: 0, now: 0, after: 3 }])
  })
  it('🔴 a sale while the person types: the number stays the one they saw, so 10 is never written over it unasked', () => {
    // 8 stood there at the first key; the window read 7 again before the second one.
    const draft = typeInto(typeInto({}, 'main', '1', 8), 'main', '10', 7)
    expect(draft).toEqual({ main: { text: '10', seen: 8 } })
    expect(plan(model(7), draft)).toEqual([{ locationId: 'main', code: 'MAIN', before: 8, now: 7, after: 10 }])
  })
  it('🔴 the number typed is the one that stood there before the sale: it is a change now, and it is asked about', () => {
    expect(plan(model(7), { main: { text: '8', seen: 8 } })).toEqual([{ locationId: 'main', code: 'MAIN', before: 8, now: 7, after: 8 }])
  })
  it('somebody else wrote the same number meanwhile: nothing to do', () => {
    expect(plan(model(10), { main: { text: '10', seen: 8 } })).toEqual([])
  })
  it('never sends a count that Amazon holds, a blank or anything that is no whole number', () => {
    expect(plan(model(), { fba: { text: '5', seen: 30 } })).toEqual([])
    expect(plan(model(), { main: { text: '', seen: 14 }, outlet: { text: '1.5', seen: 0 } })).toEqual([])
    expect(plan(model(), { main: { text: '-2', seen: 14 }, outlet: { text: 'ten', seen: 0 } })).toEqual([])
    expect(plan(null, { main: { text: '5', seen: 14 } })).toEqual([])
  })
})
