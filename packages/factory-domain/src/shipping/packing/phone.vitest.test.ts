import { describe, expect, it } from 'vitest'
import type { BusinessDate } from '../../core/time'
import { basketTake, cellsOfPiece, type BasketFacts, type CartonLine, type ScannedPiece } from '../cartons/rules'
import { compareBoxes, courierName, courierNumberOf, openAgainRefusal, OPEN_AGAIN_REFUSALS, OPEN_AGAIN_WORDS, wayOf, type BoxOrderFacts } from './phone'

/** Packing on the phone: figures worked out by hand. */

const basket = (values: Partial<BasketFacts> = {}): BasketFacts => ({ code: 'B-0466-J1', quantity: 4, released: 4, here: 0, elsewhere: 0, wanted: 4, ...values })
const taken = (values: Partial<BasketFacts>) => {
  const answer = basketTake(basket(values))
  return answer.ok ? answer.quantity : answer.refusal.code
}

describe('the card of a basket scanned into a box', () => {
  it('puts in all its garments, never more than the box still needs', () => {
    expect([taken({}), taken({ wanted: 3 }), taken({ quantity: 1, released: 1, wanted: 9 })]).toEqual([4, 3, 1])
  })
  it('puts in only what quality released and what lies in no other box', () => {
    expect([taken({ released: 3 }), taken({ elsewhere: 1 }), taken({ released: 3, elsewhere: 1 })]).toEqual([3, 3, 2])
  })
  it('says why nothing goes in: the same card twice, not released, in another box, enough of them', () => {
    expect([taken({ here: 4 }), taken({ released: 0 }), taken({ elsewhere: 4 }), taken({ wanted: 0 })]).toEqual(['BASKET_IN_CARTON', 'NOT_RELEASED', 'BASKET_ELSEWHERE', 'EXTRA_PIECE'])
  })
  it('the card twice is "in already" also when the box needs no more: the packer is not told it is wrong', () => {
    expect(taken({ here: 4, wanted: 0 })).toBe('BASKET_IN_CARTON')
  })
  it('is of one kind of piece: a shipment without it takes nothing', () => {
    const line: CartonLine = { id: 'l1', cellId: 'c52', workOrderId: 'wo1', styleId: 'jkt', styleCode: 'JKT-01', colourwayId: 'blk', colourwayCode: 'BLK', size: '52', quantity: 3, parcelId: null, scanned: 0, serialIds: [], serialsInCarton: 0, serialTracked: false }
    const card: ScannedPiece = { kind: 'BASKET', bundleId: 'b1', code: 'B-0466-J1', workOrderId: 'wo1', cellId: 'c52', styleId: 'jkt', styleCode: 'JKT-01', colourwayId: 'blk', colourwayCode: 'BLK', size: '52', quantity: 1 }
    expect(cellsOfPiece(card, [line], () => null)).toEqual({ ok: true, cellIds: ['c52'] })
    expect(cellsOfPiece({ ...card, cellId: 'c54', size: '54' }, [line], () => null).ok).toBe(false)
  })
})

describe('the boxes to pack', () => {
  const facts = (name: string, values: Partial<BoxOrderFacts>) => ({ name, day: '2026-12-22' as BusinessDate, mine: false, packed: 0, waits: false, createdAt: '2026-12-01T08:00:00Z', ...values })
  it('mine first, then the first day, then the one that is begun, then the oldest; no day comes last', () => {
    const boxes = [
      facts('no day', { day: null }),
      facts('young', { createdAt: '2026-12-05T08:00:00Z' }),
      facts('old', {}),
      facts('begun', { packed: 1, createdAt: '2026-12-09T08:00:00Z' }),
      facts('yesterday', { day: '2026-12-21' as BusinessDate }),
      facts('mine', { mine: true, day: '2026-12-30' as BusinessDate }),
    ]
    expect([...boxes].sort(compareBoxes).map((box) => box.name)).toEqual(['mine', 'yesterday', 'begun', 'old', 'young', 'no day'])
  })
  it('a full box that only waits for its paper comes after every box that needs hands, also when it is mine and leaves first', () => {
    const boxes = [facts('full, no paper', { waits: true, mine: true, packed: 1, day: '2026-12-20' as BusinessDate }), facts('no day', { day: null }), facts('today', {})]
    expect([...boxes].sort(compareBoxes).map((box) => box.name)).toEqual(['today', 'no day', 'full, no paper'])
  })
  it('says how a box travels in the packer\'s words', () => {
    expect([wayOf('SENDER'), wayOf('RECIPIENT'), wayOf('CARRIER')]).toEqual(['DRIVER', 'COLLECTS', 'COURIER'])
    expect(courierName({ asked: 'Seed Express', carrierName: 'Other', carrierCode: 'other' })).toBe('Seed Express')
    expect(courierName({ asked: ' ', carrierName: 'Seed Post', carrierCode: null })).toBe('Seed Post')
    expect(courierName({ asked: null, carrierName: null, carrierCode: 'seed_post' })).toBe('SEED POST')
    expect(courierName({ asked: null, carrierName: null, carrierCode: null })).toBeNull()
  })
})

describe('a closed box opened again', () => {
  const facts = { status: 'PACKED', closed: true, note: false, courierLabel: false }
  it('until something official names it', () => {
    expect(openAgainRefusal(facts)).toBeNull()
    expect(openAgainRefusal({ ...facts, status: 'DRAFT' })).toBeNull()
    expect([openAgainRefusal({ ...facts, note: true }), openAgainRefusal({ ...facts, courierLabel: true }), openAgainRefusal({ ...facts, status: 'SHIPPED', note: true }), openAgainRefusal({ ...facts, closed: false })]).toEqual(['NOTE_MADE', 'COURIER_LABEL', 'LEFT', 'NOT_CLOSED'])
  })
  it('has words for every reason', () => {
    for (const code of OPEN_AGAIN_REFUSALS) expect(OPEN_AGAIN_WORDS[code].length).toBeGreaterThan(10)
  })
})

describe("the number on the courier's sticker", () => {
  const read = (text: string) => {
    const answer = courierNumberOf(text, { shipmentNumber: 'SH-2026-0007' })
    return answer.ok ? answer.number : answer.code
  }
  it('is taken as it is printed, without the spaces and the scanner\'s signs', () => {
    expect([read('1Z 999 AA1 01 2345 6784'), read('\u001d00340434161094042557'), read('jjd-0123.45')]).toEqual(['1Z999AA10123456784', '00340434161094042557', 'JJD-0123.45'])
  })
  it('is never our own label beside it, nor a basket\'s card', () => {
    expect([read('SH-2026-0007-1'), read('sh-2026-0007'), read('https://demo.example/box/SH-2026-0007-1'), read('BN-7K-000009-M')]).toEqual(['OWN_LABEL', 'OWN_LABEL', 'OWN_LABEL', 'OWN_LABEL'])
  })
  it('is not a word or something short', () => {
    expect([read('FRAGILE'), read('12345'), read('')]).toEqual(['NOT_A_NUMBER', 'NOT_A_NUMBER', 'NOT_A_NUMBER'])
  })
})
