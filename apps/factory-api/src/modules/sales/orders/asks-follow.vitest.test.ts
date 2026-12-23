import { describe, expect, it } from 'vitest'
import { TASK_ABOUT } from '@nexus/factory-domain/portal/tasks/kinds'
import { orderEndedWords } from '../../../platform/approvals-out/adapter'
import { TASK_SOURCES } from '../../../platform/portal/tasks/sources'
import { noStepUp } from '../change-requests/refuse-agreed'
import { floorAskKey, floorAskKeysOf, ORDER_ASK_PREFIXES, payRequestKey } from './ask-sources'
import { reasonForCustomer, TURNED_DOWN_REASON } from '@nexus/factory-domain/sales/orders/turned-down'
import { askHandlers, endedWhy, payMovesOf, questionAnswered } from './asks-follow'
import { revisedQuestion } from './ask-revised'
import { orderHandlers } from './handlers'

/** owr-s3-asks (Owner round 2026-12-17, N14 "The asks that break") — the pure rules of what follows an order's facts. */

const DAY = new Date('2026-12-20T00:00:00Z')
const open = { id: 'a', status: 'OPEN', dueDate: DAY, rest: false }
const task = (over: Partial<{ sourceKey: string; status: 'OPEN' | 'DONE' | 'CANCELLED'; dueAt: Date | null }> = {}) => ({ sourceKey: 'DepositRequest:a', status: 'OPEN' as const, dueAt: null, ...over })

describe('item 13: one task per deposit or rest asked for', () => {
  const dueAt = payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [open], [])[0]!.dueAt

  it('asked: opened, due at the end of its business day; nothing to do when it stands', () => {
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [open], [])).toEqual([{ key: 'DepositRequest:a', do: 'open', dueAt }])
    expect(dueAt!.toISOString()).toBe('2026-12-20T22:59:59.999Z') // Europe/Rome, winter
    // In Lahore the day ends four hours earlier than in Italy, and it is the same day.
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Asia/Karachi' }, [open], [])[0]!.dueAt!.getTime()).toBe(dueAt!.getTime() - 4 * 3_600_000)
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [open], [task({ dueAt })])).toEqual([])
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [{ ...open, rest: true }], [])[0]!.key).toBe('RestRequest:a')
  })
  it('its day moved: moved; paid: done; waived: cancelled; asked again: reopened', () => {
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [open], [task({ dueAt: new Date(0) })])).toEqual([{ key: 'DepositRequest:a', do: 'move', dueAt }])
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [{ ...open, status: 'PAID' }], [task()])[0]!.do).toBe('done')
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [{ ...open, status: 'WAIVED' }], [task()])[0]!.do).toBe('cancel')
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [open], [task({ status: 'CANCELLED' })])[0]!.do).toBe('reopen')
  })
  it('"I paid" waits for us: done, not asked again meanwhile; "not found", or a part of it recorded: opened again', () => {
    const said = { ...open, said: true }
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [said], [task()])).toEqual([{ key: 'DepositRequest:a', do: 'done', dueAt: null }])
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [said], [])).toEqual([])
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [said], [task({ status: 'DONE' })])).toEqual([])
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [{ ...open, said: false }], [task({ status: 'DONE' })])).toEqual([{ key: 'DepositRequest:a', do: 'reopen', dueAt }])
    expect(askHandlers().find((handler) => handler.name === 'sales.customerPaysDeposit')!.events).toEqual(expect.arrayContaining(['payment_notice.sent', 'payment_notice.answered']))
  })
  it('an order that waits for OUR yes, or that ended, asks for no money', () => {
    for (const status of ['PENDING_APPROVAL', 'CLOSED', 'CANCELLED']) {
      expect(payMovesOf({ status, timeZone: 'Europe/Rome' }, [open], []), status).toEqual([])
      expect(payMovesOf({ status, timeZone: 'Europe/Rome' }, [open], [task()]), status).toEqual([{ key: 'DepositRequest:a', do: 'cancel', dueAt: null }])
    }
    expect(payMovesOf({ status: 'CONFIRMED', timeZone: 'Europe/Rome' }, [{ ...open, status: 'PAID' }], [task({ status: 'DONE' })])).toEqual([])
  })
})

describe('item 6: an ended order asks nothing', () => {
  it('says why in the customer’s language, one full stop', () => {
    expect(endedWhy('CANCELLED', 'The season was called off.', 'en')).toBe('The order was cancelled: The season was called off.')
    // Our second person turned it down: the customer reads that the order was cancelled, never our words for it.
    expect(endedWhy('CANCELLED', reasonForCustomer(TURNED_DOWN_REASON), 'en')).toBe('The order was cancelled.')
    expect([reasonForCustomer(`${TURNED_DOWN_REASON}: Made-up: too cheap`), reasonForCustomer('The season was called off.')]).toEqual([null, 'The season was called off.'])
    expect(endedWhy('CLOSED', null, 'it')).toBe('L’ordine è stato chiuso.')
    expect(endedWhy('WITHDRAWN', '  ', null)).toBe('L’ordine è stato ritirato.')
    expect(endedWhy('REFUSED', 'x'.repeat(900), 'en').length).toBeLessThanOrEqual(500)
  })
  it('WALL: a reason that names an amount is left out', () => {
    expect(endedWhy('CANCELLED', 'You still owe € 1.200,00', 'en')).toBe('The order was cancelled.')
  })
  it('an answer after the end is refused in words; a live order takes answers', () => {
    for (const status of ['CANCELLED', 'CLOSED', 'REFUSED', 'WITHDRAWN']) for (const locale of ['en', 'it'] as const) expect(orderEndedWords(status, locale), `${status} ${locale}`).toBeTruthy()
    expect(orderEndedWords('CONFIRMED', 'en')).toBeNull()
    expect(orderEndedWords(null, 'it')).toBeNull()
  })
})

describe('item 3: which floor question a reply answers', () => {
  const one = { sourceKey: floorAskKey('c1', 'm1') }
  const two = { sourceKey: floorAskKey('c2', 'm2') }
  it('the message it quotes; else the only one open; two open and no quote: none (nobody guesses)', () => {
    expect(questionAnswered([one, two], 'm2')).toBe(two)
    expect(questionAnswered([one], null)).toBe(one)
    expect(questionAnswered([one], 'another message')).toBe(one)
    expect(questionAnswered([one, two], null)).toBeNull()
    expect(questionAnswered([], 'm1')).toBeNull()
  })
  it('a call’s keys never reach another call', () => {
    expect(one.sourceKey.startsWith(floorAskKeysOf('c1'))).toBe(true)
    expect(floorAskKey('c11', 'm1').startsWith(floorAskKeysOf('c1'))).toBe(false)
  })
})

describe('the wiring', () => {
  it('each kind of ask has its source, its words and its end with the order', () => {
    // What has its own words and is no ask of an order: a claim on a supplier ends with its answer or its close, never with a sales order.
    // Our offer for a sent order ends with its quote (../quotes/offer-task.ts), before there is an order.
    const ofNoOrder = ['SupplierClaim', 'OrderQuote']
    for (const prefix of Object.keys(TASK_ABOUT)) {
      expect(TASK_SOURCES.find((source) => source.prefix === prefix), prefix).toMatchObject({ partnerDone: false })
      expect(ORDER_ASK_PREFIXES.includes(prefix), prefix).toBe(!ofNoOrder.includes(prefix))
    }
    expect(payRequestKey('BEFORE_SHIPPING', 'a')).toBe('RestRequest:a')
  })
  it('the handlers run in the worker, each name once', () => {
    const names = orderHandlers().map((handler) => handler.name)
    for (const handler of askHandlers()) expect(names.filter((name) => name === handler.name), handler.name).toHaveLength(1)
  })
  it('putting a yes back without a step-up is refused (fail closed)', () => {
    expect(noStepUp).toThrow(/step-up/)
  })
  it('the question of a changed order names no amount', () => {
    for (const language of ['en', 'it', null]) expect(revisedQuestion(3, language)).not.toMatch(/€|EUR/)
  })
})
