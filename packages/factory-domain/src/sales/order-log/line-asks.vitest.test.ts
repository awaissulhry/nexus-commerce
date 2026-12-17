import { describe, expect, it } from 'vitest'
import { buildOrderLog, valuesOf } from './build'
import { actionFaceOf, CUSTOMER_ALLOWED_ACTIONS, CUSTOMER_OWN_ROWS_ONLY, LINE_ASK_CHANGED_ACTION, LINE_ASK_CONFIRMED_ACTION, LINE_ASK_REFUSED_ACTION, LINE_ASK_WITHDRAWN_ACTION, LINE_ASKED_ACTION, LINE_DETAILS_CHANGED_ACTION, LINE_SHIP_TO_CHANGED_ACTION } from './faces'

const row = (action: string, before: unknown, after: unknown) => ({ action, recordType: 'SalesOrder', before, after })
const asked = { askId: 'a', kind: 'DESCRIBED', description: 'Race suit', size: '52', quantity: 3, note: 'a note' }

describe('s2-lines-tabs: the new lines a customer asks for after Confirm, in the order\'s log', () => {
  it('each has its own words and an icon the log draws, and both doors read it', () => {
    const faces = { [LINE_ASKED_ACTION]: ['LINE_ASKED', 'list-plus'], [LINE_ASK_CHANGED_ACTION]: ['LINE_ASK_CHANGED', 'pencil-line'], [LINE_ASK_WITHDRAWN_ACTION]: ['LINE_ASK_WITHDRAWN', 'undo-2'], [LINE_ASK_CONFIRMED_ACTION]: ['LINE_ASK_CONFIRMED', 'circle-check'], [LINE_ASK_REFUSED_ACTION]: ['LINE_ASK_REFUSED', 'circle-x'] }
    for (const [action, [key, icon]] of Object.entries(faces)) {
      expect(actionFaceOf(action), action).toEqual({ key, icon })
      expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(true)
      expect(CUSTOMER_OWN_ROWS_ONLY.has(action), action).toBe(false)
    }
  })
  it('says the line short: the words, the size and the pieces; a refusal the factory\'s reason — never the note, never a price', () => {
    const line = { kind: 'TEXT', text: 'Race suit · 52 × 3' }
    expect(valuesOf(row(LINE_ASKED_ACTION, null, { ...asked, unitPrice: '99.00' }))).toEqual({ from: null, to: line })
    expect(valuesOf(row(LINE_ASK_CHANGED_ACTION, asked, { ...asked, quantity: 5 }))).toEqual({ from: line, to: { kind: 'TEXT', text: 'Race suit · 52 × 5' } })
    expect(valuesOf(row(LINE_ASK_WITHDRAWN_ACTION, { status: 'ASKED' }, asked))).toEqual({ from: line, to: null })
    expect(valuesOf(row(LINE_ASK_CONFIRMED_ACTION, asked, { ...asked, description: null, size: '54' }))).toEqual({ from: line, to: { kind: 'TEXT', text: '54 × 3' } })
    expect(valuesOf(row(LINE_ASK_REFUSED_ACTION, asked, { refuseReason: 'Not this season' }))).toEqual({ from: line, to: { kind: 'TEXT', text: 'Not this season' } })
  })
  it('a line without its size or its pieces says what there is', () => {
    expect(valuesOf(row(LINE_ASKED_ACTION, null, { size: '52' })).to).toEqual({ kind: 'TEXT', text: '52' })
    expect(valuesOf(row(LINE_ASKED_ACTION, null, { quantity: 1 })).to).toEqual({ kind: 'TEXT', text: '× 1' })
    expect(valuesOf(row(LINE_ASKED_ACTION, null, {})).to).toBeNull()
  })
})

describe('a confirmed line\'s own words and address (plan item 8)', () => {
  const details = { action: LINE_DETAILS_CHANGED_ACTION, recordType: 'SalesOrder', before: { lineId: 'l1', seq: 2, customerNote: null, materialText: 'Cowhide' }, after: { lineId: 'l1', seq: 2, customerNote: 'Name on the back', materialText: 'Kangaroo' } }
  const shipTo = { name: 'Rider 7', line1: 'Via Roma 1', postalCode: '20100', city: 'Milano', country: 'IT' }
  const address = { action: LINE_SHIP_TO_CHANGED_ACTION, recordType: 'SalesOrder', before: { lineId: 'l1', seq: 2, shipTo: null }, after: { lineId: 'l1', seq: 2, shipTo, addressId: 'a1' } }
  it('its note and material read as a line changed, from → to with the line\'s number, for the customer too', () => {
    expect(actionFaceOf(details.action).key).toBe('LINE_CHANGED')
    expect(CUSTOMER_ALLOWED_ACTIONS.has(details.action)).toBe(true)
    expect(valuesOf(details)).toEqual({ from: { kind: 'TEXT', text: '2 · Cowhide' }, to: { kind: 'TEXT', text: '2 · Name on the back · Kangaroo' } })
    // An address in such a row (never written so) is not said either.
    expect(valuesOf({ ...details, before: {}, after: { lineId: 'l1', seq: 2, shipTo } })).toEqual({ from: null, to: null })
  })
  it('its address reads "Deliver to" and the line, as the order\'s own does: no name, no street, no city, at either door', () => {
    expect(actionFaceOf(address.action)).toEqual(actionFaceOf('orders.changeShipTo'))
    expect(CUSTOMER_ALLOWED_ACTIONS.has(address.action)).toBe(true)
    expect(valuesOf(address)).toEqual({ from: null, to: null })
    const log = { ...address, id: 'r1', at: '2026-12-17T09:00:00.000Z', recordId: 'o1', audience: 'office' as const, actorId: 'u1', reason: null }
    const people = { names: new Map<string, string>(), actorParties: new Map<string, string>() }
    for (const context of [{ door: 'office' as const, gate: { viewerPartyId: null }, ...people }, { door: 'portal' as const, gate: { viewerPartyId: 'p1' }, ...people }]) {
      const rows = buildOrderLog([log] as never, context as never)
      expect(rows).toMatchObject([{ action: 'DELIVER_TO', icon: 'map-pin', subject: { kind: 'LINE', label: '2' }, from: null, to: null }])
      expect(JSON.stringify(rows)).not.toMatch(/Rider 7|Via Roma|20100|Milano/)
    }
  })
})
