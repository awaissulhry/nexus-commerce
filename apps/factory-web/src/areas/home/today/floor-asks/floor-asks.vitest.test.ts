import { describe, expect, it } from 'vitest'
import { orderNumberOf, waitingCardOf, type WaitingRow } from '../../../sales/orders/record/overview/model'
import type { FloorAsk } from '../../../sales/orders/record/production/floor-asks'
import { askOfRow, floorDoorsOf } from './model'

/** A worker's question on Today: the doors of its row, and the order's number that counts it. Every name is made up. */

const ask = (callId: string, over: Partial<FloorAsk> = {}): FloorAsk => ({ callId, typeCode: 'ASK_LOGO', to: 'DESIGNER', since: '2026-12-22T10:00:00Z', state: 'ASKED', basketCode: 'B-0001J2', about: null, customerAskedAt: null, may: { askCustomer: false, giveAnswer: false }, ...over })

describe("a worker's question on Today", () => {
  it('its row finds its own question; the doors: give it to the designer that is offered, answer it with the right to', () => {
    const asks = [ask('call-1'), ask('call-2', { noDesigner: { giveTo: [{ id: 'd-1', name: 'Seed Dina' }, { id: 'd-2', name: 'Seed Olga' }] } })]
    expect(askOfRow({ key: 'FLOOR_ASK:order-1:call-2' }, asks)?.callId).toBe('call-2')
    expect(askOfRow({ key: 'FLOOR_ASK:order-1:call-3' }, asks)).toBeNull()
    expect(floorDoorsOf(asks[1]!, ['orders.manage'])).toEqual({ giveTo: { id: 'd-1', name: 'Seed Dina' }, answer: false })
    expect(floorDoorsOf(asks[0]!, ['production.calls.answer'])).toEqual({ giveTo: null, answer: true })
  })

  it('the order counts it: its row is one that waits for you, not one of "Also open", so the card never says that nothing waits', () => {
    const row = { key: 'P5:FLOOR_ASK:call-1', kind: 'FLOOR_ASK', sub: null, ref: null, on: 'US', since: null, words: { kind: 'phrase', phrase: { key: 'waits.row.floorBare' } }, door: { kind: 'giveDesigner', person: { id: 'd-1', name: 'Seed Dina' } }, place: 'REQUEST', p: 5, mine: true } as unknown as WaitingRow
    const waits = { forYou: [{ kind: 'FLOOR_ASK', label: { it: 'x', en: 'x' }, since: '2026-12-22T10:00:00Z', late: false, door: { to: 'FLOOR_ASK', id: 'call-1' } }], onOther: [] }
    const card = waitingCardOf([row], null, waits)
    expect(card.onUs).toEqual([row])
    expect(card.also).toEqual([])
    expect(orderNumberOf({ forYou: 1, onOther: 0 }, card)).toBe(1)
  })
})
