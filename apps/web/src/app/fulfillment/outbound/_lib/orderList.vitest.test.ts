/** Outbound v2 order popup: the list a page publishes for J / K, and the header words when the read fails (O10b). */
import { describe, expect, it } from 'vitest'
import { fromRowWords, orderListRow, publishOrderList, readOrderList, type OrderList } from './orderList'
import { queueOrderList, type QueueAnswer } from '../_queue/queueModel'

const list: OrderList = { name: 'Ready to ship', page: 'Ship queue', rows: [{ id: 'o1', ref: '402-1', who: 'Giulia Ferri · Amazon IT', shipBy: { tone: 'danger', label: 'Overdue' } }] }

describe('orderList', () => {
  it('one list at a time: publish replaces, null clears', () => {
    publishOrderList(list)
    expect(readOrderList()).toBe(list)
    publishOrderList(null)
    expect(readOrderList()).toBeNull()
  })

  it('finds the row and says where the header words come from', () => {
    expect(orderListRow(list, 'o1')?.ref).toBe('402-1')
    expect(orderListRow(list, 'zz')).toBeNull()
    expect(fromRowWords(list, orderListRow(list, 'o1'))).toBe('From the Ship queue row: Giulia Ferri · Amazon IT')
    expect(fromRowWords(null, null)).toBeNull()
  })

  it('the Ship queue publishes its page in order, named by its tab, with the place in the whole list', () => {
    const answer = {
      tab: 'held', page: 2, pageSize: 25, total: 30, totalPages: 2, counts: {} as QueueAnswer['counts'],
      items: [{ id: 'o9', channelOrderId: '13-11902-44610', customerName: 'Elena Fontana', channel: 'EBAY', marketplace: 'EBAY-GLOBAL', urgency: 'TODAY' }],
    } as unknown as QueueAnswer
    expect(queueOrderList(answer)).toEqual({
      name: 'On hold', page: 'Ship queue', offset: 25, total: 30,
      rows: [{ id: 'o9', ref: '13-11902-44610', who: 'Elena Fontana · eBay', shipBy: { tone: 'warning', label: 'Due today' } }],
    })
  })
})
