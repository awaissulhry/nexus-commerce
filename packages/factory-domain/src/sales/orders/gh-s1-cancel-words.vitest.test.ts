import { describe, expect, it } from 'vitest'
import { cancelImpact, IMPACT_CODES, type CancelFacts } from './daily'

// gh-s1-cancel-words (glitch hunt 12-07, lane S1): the cancel check says what really happens — a made work order takes no change (F7),
// the customer's open change requests are named (F8), the system releases the reservations (F12).
const base: CancelFacts = { status: 'IN_PRODUCTION', workOrders: [], shipments: [], invoices: [], deposits: [], milestones: [], reservations: [], purchaseOrders: [] }

describe('gh-s1-cancel-words: the cancel impact check', () => {
  it('F7: a COMPLETED work order is named apart — made, its garments stay — never among the ones the cancel changes', () => {
    const impact = cancelImpact({ ...base, status: 'READY', workOrders: [{ id: 'w1', number: 'WO-1', status: 'IN_PROGRESS', cutHides: 0, cutArea: null }, { id: 'w2', number: 'WO-2', status: 'COMPLETED', cutHides: 0, cutArea: null }] })
    expect(impact.leavesBehind.map((item) => [item.code, item.refs.map((ref) => ref.number)])).toEqual([['WORK_ORDERS_OPEN', ['WO-1']], ['WORK_ORDERS_MADE', ['WO-2']]])
    expect(impact.leavesBehind[1]!.message).toContain('take no change: their garments stay')
    expect(impact.cancellable).toBe(true)
  })

  it('F8: the customer’s open change requests are named (the cancel refuses them: gh-s1-cancel-requests); none read: nothing', () => {
    const impact = cancelImpact({ ...base, changeRequests: [{ id: 'cr1' }, { id: 'cr2' }] })
    expect(impact.leavesBehind.map((item) => [item.code, item.refs.length])).toEqual([['CHANGE_REQUESTS_OPEN', 2]])
    expect(impact.leavesBehind[0]!.refs[0]).toEqual({ type: 'OrderChangeRequest', id: 'cr1', number: null })
    expect(cancelImpact(base).leavesBehind).toEqual([])
  })

  it('F12: reservations are released by the system, not "until the planner releases them"', () => {
    const item = cancelImpact({ ...base, reservations: [{ id: 'r1' }] }).leavesBehind[0]!
    expect(item.code).toBe('STOCK_RESERVED')
    expect(item.message).toBe('1 reservation(s) of stock are released by the system: tonight, or when their work order is cancelled.')
  })

  it('the two new codes are in the contract list', () => {
    expect(IMPACT_CODES).toEqual(expect.arrayContaining(['WORK_ORDERS_MADE', 'CHANGE_REQUESTS_OPEN']))
  })
})
