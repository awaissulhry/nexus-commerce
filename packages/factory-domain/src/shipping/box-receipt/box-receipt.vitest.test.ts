import { describe, expect, it } from 'vitest'
import { PARTNER_ROLE_TEMPLATES } from '../../auth/roles/templates'
import { PORTAL_BOXES_RECEIVE } from './permissions'
import {
  ALL_BOXES_RECEIVED_CODE,
  BOX_RECEIVED_CODE,
  BOX_RECEIVED_UNDONE_CODE,
  BOX_REFUSAL_WORDS,
  BOX_REFUSALS,
  boxContents,
  boxStateOf,
  deliveredByBoxes,
  deliveryFollowWaitMs,
  isBoxReceiptEvent,
  LAST_BOX_UNDO_MS,
  moveOfAllReceived,
  ownLastPress,
  receiptsFor,
  receiptsOf,
  receiveRefusal,
  reopenedByDeliveryUndo,
  statusBeforeReceipt,
  undoRefusal,
  withoutBoxReceipts,
  withoutUndoneReceipts,
  type BoxFacts,
  type BoxPiece,
  type ReceiptEvent,
} from './rules'

// Made-up facts: ids, names and products are invented for the test.
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 22, 13, minute))
let nextId = 0
const event = (over: Partial<ReceiptEvent>): ReceiptEvent => ({ id: `e${String(++nextId).padStart(4, '0')}`, parcelId: 'box-1', status: 'DELIVERED', carrierStatusCode: BOX_RECEIVED_CODE, source: 'MANUAL', recordedAt: at(0), createdById: 'lia', ...over })
const received = (parcelId: string, minute: number, by = 'lia') => event({ parcelId, recordedAt: at(minute), createdById: by })
const undone = (parcelId: string, minute: number) => event({ parcelId, recordedAt: at(minute), carrierStatusCode: BOX_RECEIVED_UNDONE_CODE, status: 'IN_TRANSIT' })
const facts = (over: Partial<BoxFacts> = {}): BoxFacts => ({ status: 'SHIPPED', leg: null, door: 'office', ...over })
const toWarehouse = { arrivedAt: null, forwardedAt: null }
const atWarehouse = { arrivedAt: at(1), forwardedAt: null }
const sentOn = { arrivedAt: at(1), forwardedAt: at(10) }

describe('a receipt is the newest word on its box', () => {
  it('received, undone, received again by another person', () => {
    expect(receiptsOf([received('box-1', 1)], null)).toEqual(new Map([['box-1', { at: at(1), byId: 'lia' }]]))
    expect(receiptsOf([received('box-1', 1), undone('box-1', 2)], null).size).toBe(0)
    expect(receiptsOf([received('box-1', 1), undone('box-1', 2), received('box-1', 3, 'ugo')], null).get('box-1')).toEqual({ at: at(3), byId: 'ugo' })
  })

  it('a carrier\'s event with the same word, and an event of the whole shipment, are no receipt', () => {
    expect(isBoxReceiptEvent(event({ source: 'WEBHOOK' }))).toBe(false)
    expect(isBoxReceiptEvent(event({ parcelId: null }))).toBe(false)
    expect(receiptsOf([event({ source: 'WEBHOOK' }), event({ carrierStatusCode: 'DELIVERED' })], null).size).toBe(0)
  })

  it('two rounds: what was received at our warehouse opens again at Send on, and the brand never reads the first round', () => {
    const events = [received('box-1', 1), received('box-2', 12)]
    expect([...receiptsOf(events, sentOn.forwardedAt).keys()]).toEqual(['box-2'])
    expect(receiptsFor([received('box-1', 1)], facts({ door: 'portal', leg: atWarehouse })).size).toBe(0)
    expect(receiptsFor([received('box-1', 1)], facts({ door: 'office', leg: atWarehouse })).size).toBe(1)
    expect([...receiptsFor(events, facts({ door: 'portal', leg: sentOn })).keys()]).toEqual(['box-2'])
  })

  it('an undo gives the box back the carrier\'s last word, and hides nothing of the carrier', () => {
    const carrier = event({ source: 'WEBHOOK', carrierStatusCode: 'X', status: 'OUT_FOR_DELIVERY' })
    expect(statusBeforeReceipt([carrier, received('box-1', 1)], 'box-1')).toBe('OUT_FOR_DELIVERY')
    expect(statusBeforeReceipt([received('box-1', 1)], 'box-1')).toBe('IN_TRANSIT')
    expect(withoutUndoneReceipts([carrier, received('box-1', 1), undone('box-1', 2)])).toEqual([carrier])
    expect(withoutUndoneReceipts([carrier, received('box-1', 1)])).toHaveLength(2)
  })

  it('the carrier\'s news holds no receipt, taken back or not; a line typed for the parcel or the shipment stays', () => {
    const carrier = event({ source: 'WEBHOOK', carrierStatusCode: 'X', status: 'EXCEPTION' })
    const typed = event({ carrierStatusCode: null, status: 'IN_TRANSIT' })
    const whole = event({ parcelId: null, carrierStatusCode: ALL_BOXES_RECEIVED_CODE })
    expect(withoutBoxReceipts([carrier, received('box-1', 1), undone('box-1', 2), received('box-2', 3), typed, whole])).toEqual([carrier, typed, whole])
  })
})

describe('what may be done now', () => {
  it('receives only what left; never a cancelled shipment or one that came back', () => {
    for (const status of ['DRAFT', 'PACKED'] as const) expect(receiveRefusal(facts({ status })), status).toBe('NOT_LEFT')
    expect(receiveRefusal(facts({ status: 'CANCELLED' }))).toBe('CANCELLED')
    expect(receiveRefusal(facts({ status: 'RETURNED' }))).toBe('CAME_BACK')
    expect(receiveRefusal(facts())).toBeNull()
  })

  it('a shipment the carrier delivered already still takes its boxes, and gives them back', () => {
    expect(receiveRefusal(facts({ status: 'DELIVERED' }))).toBeNull()
    expect(undoRefusal({ ...facts({ status: 'DELIVERED' }), byBoxes: false, ownPress: false })).toBeNull()
  })

  it('once the boxes made the delivery, that is undone first', () => {
    expect(undoRefusal({ ...facts({ status: 'DELIVERED' }), byBoxes: true, ownPress: false })).toBe('DELIVERED')
    expect(undoRefusal({ ...facts(), byBoxes: false, ownPress: false })).toBeNull()
  })

  it('through our warehouse: the office receives there, the brand only after Send on', () => {
    for (const leg of [toWarehouse, atWarehouse]) {
      expect(receiveRefusal(facts({ leg }))).toBeNull()
      expect(receiveRefusal(facts({ leg, door: 'portal' }))).toBe('AT_OUR_WAREHOUSE')
    }
    expect(receiveRefusal(facts({ leg: sentOn, door: 'portal' }))).toBeNull()
  })

  it('every refusal has its words in both languages', () => {
    for (const code of BOX_REFUSALS) expect(BOX_REFUSAL_WORDS[code].en && BOX_REFUSAL_WORDS[code].it, code).toBeTruthy()
  })
})

describe('the last box', () => {
  const move = (over: Partial<Parameters<typeof moveOfAllReceived>[0]> = {}) => moveOfAllReceived({ status: 'SHIPPED', transportBy: 'CARRIER', leg: null, boxes: 3, received: 3, ...over })

  it('delivers, or arrives at our warehouse', () => {
    expect(move()).toBe('DELIVER')
    expect(move({ leg: toWarehouse })).toBe('ARRIVE')
    expect(move({ leg: sentOn })).toBe('DELIVER')
  })

  it('moves nothing: a box to come, no boxes, delivered already, at our warehouse already, the customer collects', () => {
    expect(move({ received: 2 })).toBeNull()
    expect(move({ boxes: 0, received: 0 })).toBeNull()
    expect(move({ status: 'DELIVERED' })).toBeNull()
    expect(move({ leg: atWarehouse })).toBeNull()
    expect(move({ transportBy: 'RECIPIENT' })).toBeNull()
  })

  it('an undone delivery opens only the boxes of the last press, and only when the boxes made it', () => {
    const whole = event({ parcelId: null, carrierStatusCode: ALL_BOXES_RECEIVED_CODE, recordedAt: at(5) })
    const events = [received('box-1', 1), received('box-2', 5), received('box-3', 5), whole]
    expect(deliveredByBoxes(events, at(5))).toBe(true)
    expect(reopenedByDeliveryUndo(events, null, at(5))).toEqual(['box-2', 'box-3'])
    expect(deliveredByBoxes(events, at(6))).toBe(false)
    expect(reopenedByDeliveryUndo(events, null, at(6))).toEqual([])
    expect(reopenedByDeliveryUndo(events, null, null)).toEqual([])
  })
})

describe('the Undo of the last box', () => {
  const whole = event({ parcelId: null, carrierStatusCode: ALL_BOXES_RECEIVED_CODE, recordedAt: at(5), createdById: 'lia' })
  const events = [received('box-1', 5), whole]
  const after = (ms: number) => new Date(at(5).getTime() + ms)

  it('is the person\'s own, for a minute', () => {
    expect(ownLastPress(events, at(5), 'lia', after(0))).toBe(true)
    expect(ownLastPress(events, at(5), 'lia', after(LAST_BOX_UNDO_MS))).toBe(true)
    expect(ownLastPress(events, at(5), 'lia', after(LAST_BOX_UNDO_MS + 1))).toBe(false)
    expect(ownLastPress(events, at(5), 'ugo', after(0))).toBe(false)
    expect(ownLastPress([received('box-1', 5)], at(5), 'lia', after(0))).toBe(false)
    expect(ownLastPress(events, null, 'lia', after(0))).toBe(false)
  })

  it('takes the delivery with it; anybody else asks for the delivery first', () => {
    const delivered = facts({ status: 'DELIVERED', door: 'portal' })
    expect(undoRefusal({ ...delivered, byBoxes: true, ownPress: true })).toBeNull()
    expect(undoRefusal({ ...delivered, byBoxes: true, ownPress: false })).toBe('DELIVERED')
    expect(undoRefusal({ ...delivered, byBoxes: false, ownPress: false })).toBeNull()
  })

  it('what follows a delivery waits longer than the Undo stands, and nothing else waits', () => {
    const moved = (to: string) => ({ occurredAt: at(5).toISOString(), payload: { to } })
    expect(deliveryFollowWaitMs(moved('DELIVERED'), after(0))).toBeGreaterThan(LAST_BOX_UNDO_MS)
    expect(deliveryFollowWaitMs(moved('DELIVERED'), after(70_000))).toBe(5_000)
    expect(deliveryFollowWaitMs(moved('DELIVERED'), after(600_000))).toBe(0)
    expect(deliveryFollowWaitMs(moved('SHIPPED'), after(0))).toBe(0)
    expect(deliveryFollowWaitMs({ occurredAt: 'x', payload: { to: 'DELIVERED' } }, after(0))).toBeGreaterThan(LAST_BOX_UNDO_MS)
  })
})

describe('where the shipment is, in one word', () => {
  it('reads the status and the way through our warehouse', () => {
    const state = (over: Partial<BoxFacts>) => boxStateOf(facts(over))
    expect([state({ status: 'DRAFT' }), state({ status: 'PACKED' }), state({}), state({ leg: toWarehouse }), state({ leg: atWarehouse }), state({ leg: sentOn }), state({ status: 'DELIVERED' }), state({ status: 'RETURNED' }), state({ status: 'CANCELLED' })]).toEqual([
      'PACKING', 'PACKING', 'ON_THE_WAY', 'TO_OUR_WAREHOUSE', 'AT_OUR_WAREHOUSE', 'ON_THE_WAY', 'DELIVERED', 'CAME_BACK', 'CANCELLED',
    ])
  })
})

describe('what is in a box', () => {
  const piece = (over: Partial<BoxPiece> = {}): BoxPiece => ({ orderId: 'o1', order: 'PO-78', styleCode: 'JKT-02', styleName: 'Racing jacket', colour: 'Black', size: 'M', quantity: 1, range: ['S', 'M', 'L'], ...over })

  it('by order, then product, the sizes in the style\'s order, equal cells added up', () => {
    expect(boxContents([piece({ size: 'L', quantity: 2 }), piece({ size: 'S' }), piece({ size: 'L' }), piece({ colour: 'Red' }), piece({ orderId: 'o2', order: 'PO-81' })])).toEqual([
      { order: 'PO-78', products: [{ styleCode: 'JKT-02', styleName: 'Racing jacket', colour: 'Black', sizes: [{ size: 'S', quantity: 1 }, { size: 'L', quantity: 3 }] }, { styleCode: 'JKT-02', styleName: 'Racing jacket', colour: 'Red', sizes: [{ size: 'M', quantity: 1 }] }] },
      { order: 'PO-81', products: [{ styleCode: 'JKT-02', styleName: 'Racing jacket', colour: 'Black', sizes: [{ size: 'M', quantity: 1 }] }] },
    ])
  })

  it('two orders of one name stay two; an empty box is empty', () => {
    expect(boxContents([piece(), piece({ orderId: 'o2' })])).toHaveLength(2)
    expect(boxContents([])).toEqual([])
  })
})

describe('who of the brand receives', () => {
  it('Buyer, Quality, Production and the Admin; never Finance, Designer or Viewer', () => {
    const holds = (key: string) => PARTNER_ROLE_TEMPLATES.find((template) => template.key === key)!.permissions.includes(PORTAL_BOXES_RECEIVE)
    for (const key of ['customer-admin', 'customer-buyer', 'customer-quality', 'customer-production']) expect(holds(key), key).toBe(true)
    for (const key of ['customer-finance', 'customer-designer', 'customer-viewer']) expect(holds(key), key).toBe(false)
  })
})
