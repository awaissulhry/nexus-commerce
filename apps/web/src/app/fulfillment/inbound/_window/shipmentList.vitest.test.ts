import { describe, expect, it } from 'vitest'
import { positionWords, publishShipmentList, readShipmentList, shipmentListRow, type ShipmentList } from './shipmentList'

describe('the list the window walks', () => {
  const list: ShipmentList = { name: 'Receiving', rows: [{ id: 'a', title: 'PO-1', sender: 'X' }, { id: 'b', title: 'PO-2', sender: null }], total: 2 }

  it('publishes one list and finds its rows', () => {
    publishShipmentList(list)
    expect(readShipmentList()).toBe(list)
    expect(shipmentListRow(list, 'b')?.title).toBe('PO-2')
    expect(shipmentListRow(list, 'zz')).toBeNull()
    expect(shipmentListRow(null, 'a')).toBeNull()
    publishShipmentList(null)
    expect(readShipmentList()).toBeNull()
  })

  it('says the list name before the place (Addendum 1)', () => {
    expect(positionWords('Receiving', 1, 3)).toBe('Receiving · 1 of 3')
    expect(positionWords(null, 3, 22)).toBe('3 of 22')
  })
})
