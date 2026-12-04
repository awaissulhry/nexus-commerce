import { describe, expect, it } from 'vitest'
import type { HeldReservation, StockPart } from './rules'
import { yieldToIssue } from './yield'

/** owr-ov-ffloor (design/finish-audit-2026-12-03 BLOCKS F30): what another demand gives up for an issue taken anyway, pure. */
describe('owr-ov-ffloor: stock another demand holds, taken anyway — its reservation lowered, or released', () => {
  const stock: StockPart[] = [
    { lotId: 'lot-a', hideId: null, onHand: '10', held: false },
    { lotId: 'lot-b', hideId: null, onHand: '4', held: false },
  ]
  const reservation = (id: string, spec: Partial<HeldReservation>): HeldReservation => ({
    id,
    kind: 'QUANTITY',
    lotId: null,
    hideId: null,
    quantity: '0',
    issuedQuantity: '0',
    workOrderId: `wo-${id}`,
    salesOrderLineId: null,
    demandOpen: true,
    ...spec,
  })
  const mine = (held: HeldReservation) => held.workOrderId === 'wo-mine'

  it('nothing to give up when the issue does not conflict', () => {
    expect(yieldToIssue(stock, [reservation('x', { lotId: 'lot-a', quantity: '2' })], mine, { lotId: 'lot-a', hideId: null, baseQuantity: '5' })).toEqual([])
  })

  it('lowers the reservation naming the lot by what the issue lacks, never below what was issued', () => {
    const held = [reservation('x', { lotId: 'lot-a', quantity: '8', issuedQuantity: '1' })]
    // Lot a: 10 on hand, 7 still held for x: 3 free; the issue asks 6 → x gives up 3 (8 → 5).
    expect(yieldToIssue(stock, held, mine, { lotId: 'lot-a', hideId: null, baseQuantity: '6' })).toEqual([{ id: 'x', quantity: '5.0000', release: false, freed: '3.0000' }])
  })

  it('releases one that would hold nothing more, and a HIDE reservation of the hide taken', () => {
    expect(yieldToIssue(stock, [reservation('x', { lotId: 'lot-a', quantity: '4' })], mine, { lotId: 'lot-a', hideId: null, baseQuantity: '10' })).toEqual([
      { id: 'x', quantity: '4.0000', release: true, freed: '4.0000' },
    ])
    const hides: StockPart[] = [{ lotId: 'lot-a', hideId: 'h-1', onHand: '55', held: false }]
    expect(yieldToIssue(hides, [reservation('x', { kind: 'HIDE', lotId: 'lot-a', hideId: 'h-1', quantity: '55' })], mine, { lotId: 'lot-a', hideId: 'h-1', baseQuantity: '55' })).toEqual([
      { id: 'x', quantity: '55.0000', release: true, freed: '55.0000' },
    ])
  })

  it('takes from the same lot first, then a reservation of no lot; another lot only for the item\'s whole stock', () => {
    const held = [reservation('other-lot', { lotId: 'lot-b', quantity: '4' }), reservation('no-lot', { quantity: '5' }), reservation('same-lot', { lotId: 'lot-a', quantity: '6' })]
    // Lot a: 10 − 6 = 4 free for its lot; the item: 14 − 15 = −1 free. The issue asks 7: the item lacks 8, more than same-lot
    // holds (6): it is released; then no-lot gives the 2 still lacking (5 → 3); the other lot's is left alone.
    expect(yieldToIssue(stock, held, mine, { lotId: 'lot-a', hideId: null, baseQuantity: '7' })).toEqual([
      { id: 'same-lot', quantity: '6.0000', release: true, freed: '6.0000' },
      { id: 'no-lot', quantity: '3.0000', release: false, freed: '2.0000' },
    ])
  })

  it('null when even all of them would not free enough (the stock is short): the refusal stays', () => {
    expect(yieldToIssue(stock, [reservation('x', { lotId: 'lot-a', quantity: '2' })], mine, { lotId: 'lot-a', hideId: null, baseQuantity: '12' })).toBeNull()
  })

  it('a demand no longer open, and the issuing demand\'s own reservations, give up nothing', () => {
    const held = [reservation('closed', { lotId: 'lot-a', quantity: '9', demandOpen: false }), { ...reservation('own', { lotId: 'lot-a', quantity: '9' }), workOrderId: 'wo-mine' }]
    expect(yieldToIssue(stock, held, mine, { lotId: 'lot-a', hideId: null, baseQuantity: '10' })).toEqual([])
  })
})
