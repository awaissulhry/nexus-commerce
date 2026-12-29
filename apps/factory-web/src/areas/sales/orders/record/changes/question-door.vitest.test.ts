import { describe, expect, it } from 'vitest'
import type { LogRow } from '../../../../../lib/change-log/model'
import { questionDoorOf } from './question-door'

const tab = (id: string) => `/orders/1?tab=${id}`
const door = (kind: NonNullable<LogRow['question']>['kind'], open = false, action = 'CUSTOMER_SAID_YES') => questionDoorOf({ action, question: { kind, line: null, words: null, open } }, tab)

describe('the door of a question in "What changed"', () => {
  it('one that waits leads to what waits; an answered one to where its answer counts', () => {
    for (const kind of ['ARTWORK', 'ORDER_PRICE', 'REPROMISE'] as const) expect(door(kind, true, 'CUSTOMER_ASKED'), kind).toBe('/orders/1?tab=changes#waiting')
    for (const kind of ['ARTWORK', 'PROOF', 'SAMPLE', 'REVISED_ORDER'] as const) expect(door(kind), kind).toBe('/orders/1?tab=changes#confirmation')
    expect([door('ORDER_PRICE'), door('REPROMISE'), door('COUNTER_OFFER')]).toEqual(['/orders/1?tab=money#totals', '/orders/1?tab=production#dates', '/orders/1?tab=changes#waiting'])
  })
  it('a question that was taken back stands nowhere, and a row about no question has no door', () => {
    expect(door('ARTWORK', false, 'QUESTION_TAKEN_BACK')).toBeNull()
    expect(questionDoorOf({ action: 'CONFIRMED' }, tab)).toBeNull()
  })
})
