import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '../../auth/permissions/catalogue'
import type { Actor } from '../../core/permissions'
import { PARTNER_LIVE_EVENTS } from '../notifications/live'
import { partnerSentence } from '../notifications/messages'
import { TASK_ABOUT, taskAboutOf, taskAnchor, taskArea, taskWords } from './kinds'
import { badgesOf, isTaskFor } from './rules'

/** owr-s3-asks (N14 items 3, 5 and 13) — a request whose source says more than its kind: a deposit, a rest, a question from the floor. */

const C1 = '00000000-0000-7000-8000-0000000000c1'
const P1 = '00000000-0000-7000-8000-0000000000d1'
const P2 = '00000000-0000-7000-8000-0000000000d2'
const person = (permissions: string[]): Actor => ({ audience: 'partner', tenantId: C1, partyId: P1, grants: [{ permissions: permissions as Actor['grants'][number]['permissions'], companies: [C1], sites: [], parties: [P1] }] })
const pay = (sourceKey: string | null, partyId = P1) => ({ kind: 'PAY_INVOICE' as const, companyId: C1, partyId, sourceKey })

describe('who a deposit, a rest and a floor question are for', () => {
  const HOME = ['portal.home.view', 'portal.salesOrders.view']
  it('a deposit: whoever pays or says it paid, and only with the price right', () => {
    expect(isTaskFor(person([...HOME, 'portal.payments.notify', 'money.price']), pay('DepositRequest:a'))).toBe(true)
    expect(isTaskFor(person([...HOME, 'portal.payments.pay', 'money.price']), pay('RestRequest:a'))).toBe(true)
    expect(isTaskFor(person([...HOME, 'portal.payments.notify']), pay('DepositRequest:a'))).toBe(false) // WALL: no price right
    expect(isTaskFor(person([...HOME, 'money.price']), pay('DepositRequest:a'))).toBe(false)
    expect(isTaskFor(person([...HOME, 'portal.payments.notify', 'money.price']), pay('DepositRequest:a', P2))).toBe(false) // WALL: another brand
  })
  it('an invoice keeps its own rule (its source says nothing more)', () => {
    expect(isTaskFor(person([...HOME, 'portal.payments.notify', 'money.price']), pay('Invoice:a'))).toBe(false)
    expect(isTaskFor(person(['portal.home.view', 'portal.payments.pay', 'money.price']), pay(null))).toBe(true)
  })
  it('a floor question: whoever may write in the order’s chat', () => {
    const ask = { kind: 'ANSWER_MESSAGE' as const, companyId: C1, partyId: P1, sourceKey: 'FloorAsk:c:m' }
    expect(isTaskFor(person([...HOME, 'portal.comment']), ask)).toBe(true)
    expect(isTaskFor(person(['portal.home.view', 'portal.comment']), ask)).toBe(false)
    expect(isTaskFor(person(HOME), ask)).toBe(false)
  })
  it('only declared permissions', () => {
    for (const about of Object.values(TASK_ABOUT)) for (const permission of [...about.needs, ...about.needsAny]) expect(FACTORY_PERMISSIONS.isDeclared(permission), permission).toBe(true)
  })
})

describe('its words, its badge and its door', () => {
  it('its own sentence in both languages, no amount; an unknown source reads the kind’s', () => {
    expect(taskWords('PAY_INVOICE', 'Your order 12', 'en', 'DepositRequest:a')).toBe('Pay the deposit for Your order 12')
    expect(taskWords('ANSWER_MESSAGE', 'ordine 12', 'it', 'FloorAsk')).toBe('Rispondete alla nostra domanda su ordine 12')
    expect(taskWords('ANSWER_MESSAGE', 'ordine 12', 'it', 'FloorAsk', 'OFFICE')).toBe('Rispondi alla nostra domanda su ordine 12')
    expect(taskWords('PAY_INVOICE', 'INV-1', 'en', 'Invoice:a')).toBe(taskWords('PAY_INVOICE', 'INV-1', 'en'))
    expect(taskAboutOf('toString:a')).toBeNull()
    for (const about of Object.values(TASK_ABOUT)) for (const words of [about.what.en, about.what.it, about.what.voi]) expect(words).not.toMatch(/€|\d/)
  })
  it('counted on the orders, not on the invoices', () => {
    expect(taskArea('PAY_INVOICE', 'customer', 'DepositRequest:a')).toBe('orders')
    expect(badgesOf([{ kind: 'PAY_INVOICE', sourceKey: 'RestRequest:a' }], 'customer')).toEqual([{ area: 'orders', count: 1, kinds: { PAY_INVOICE: 1 } }])
  })
  it('the door of a floor question is its own message; any other, the request', () => {
    expect(taskAnchor({ id: 't', sourceKey: 'FloorAsk:call:msg' })).toBe('message:msg')
    expect(taskAnchor({ id: 't', sourceKey: 'FloorAsk:call' })).toBe('task:t')
    expect(taskAnchor({ id: 't', sourceKey: 'DepositRequest:a' })).toBe('task:t')
    expect(taskAnchor({ id: 't' })).toBe('task:t')
  })
})

describe('item 5: our answer to "I paid" and to a file ask, as the customer reads it', () => {
  const notice = (messageKey: string, reason?: string) => ({ messageKey, recordType: 'SalesOrder', recordLabel: 'SO-2026-0005', params: { yourSeq: 12, ...(reason ? { reason } : {}) } }) as unknown as Parameters<typeof partnerSentence>[0]
  it('names their own order, never our number, with the office’s words when given', () => {
    const words = partnerSentence(notice('portal.payment.not_found', 'Please send the bank slip'), 'en', 'Factory', 'Europe/Rome')
    expect(words).toMatch(/We did not find the payment you told us about for .+: “Please send the bank slip”$/)
    expect(partnerSentence(notice('portal.payment.recorded'), 'it', 'Factory', 'Europe/Rome')).toMatch(/^Abbiamo ricevuto il pagamento/)
    expect(words).not.toContain('SO-2026-0005')
  })
  it('live: ids only, the party routes it from the payload', () => {
    for (const type of ['payment_notice.answered', 'customer_file_ask.answered']) expect(PARTNER_LIVE_EVENTS[type]).toMatchObject({ party: 'partyId', partyFrom: 'payload' })
    expect(PARTNER_LIVE_EVENTS['payment_notice.answered']!.fields).not.toContain('answer')
  })
})
