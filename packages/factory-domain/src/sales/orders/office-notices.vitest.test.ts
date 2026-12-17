import { describe, expect, it } from 'vitest'
import { APPROVAL_KINDS } from '../../approvals-out/kinds'
import { MESSAGE_TEMPLATES } from '../../notifications/rules'
import { PARTNER_TASK_KINDS } from '../../portal/tasks/kinds'
import { approvalOfficeNotice } from '../../production-brand/office-notices'
import { stillToAccept } from '../amendments/amendments'
import { ANSWER_DECIDED_KEYS, answerOfficeNotice, fileAskOfficeNotice, paidOfficeNotice, taskDoneOfficeNotice } from './office-notices'

/** owr-s3-asks (Owner round 2026-12-17, N14 "The asks that break") — the office hears a customer's answer; and the D3 rule. Pure. */

const STATUSES = ['APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED'] as const

describe('one bell per answer: the office notices of a customer’s answer', () => {
  it('a design, a proof, a changed order, a sample, a colour and a leather are told, each answer in its own sentence', () => {
    for (const kind of ['ARTWORK', 'PROOF', 'REVISED_ORDER', 'SAMPLE', 'COLOUR', 'LEATHER'] as const) {
      const keys = STATUSES.map((status) => answerOfficeNotice({ kind, recordType: 'SalesOrder', sampleKind: null, status })?.key)
      expect(keys.every(Boolean), kind).toBe(true)
      expect(keys[0], kind).not.toBe(keys[2])
    }
    expect(answerOfficeNotice({ kind: 'REVISED_ORDER', recordType: 'SalesOrder', sampleKind: null, status: 'REFUSED' })).toEqual({ key: 'notifications.orders.customerRefusedChange', category: 'APPROVAL' })
  })

  it('never both notices for one answer: what production tells already is left to it', () => {
    for (const kind of APPROVAL_KINDS)
      for (const status of STATUSES)
        for (const [recordType, sampleKind] of [['SalesOrder', null], ['SalesOrderLine', null], ['SampleRound', 'PRE_PRODUCTION'], ['SampleRound', 'SIZE_SET'], ['SampleRound', 'PROTOTYPE']] as const) {
          const request = { kind, recordType, sampleKind, status }
          expect([answerOfficeNotice(request), approvalOfficeNotice(request)].filter((found) => found !== null).length, `${kind} ${recordType} ${sampleKind} ${status}`).toBeLessThan(2)
        }
  })

  it('"I paid", a file asked (first, again) and a hand task done: the one who acts is told, the rest followed', () => {
    expect(paidOfficeNotice()).toEqual({ key: 'notifications.orders.customerPaid', category: 'ASSIGNMENT' })
    expect(fileAskOfficeNotice(false).key).not.toBe(fileAskOfficeNotice(true).key)
    for (const kind of PARTNER_TASK_KINDS) expect(MESSAGE_TEMPLATES[taskDoneOfficeNotice(kind).key].en, kind).toContain('{customer}')
    expect(taskDoneOfficeNotice('UPLOAD_DOCUMENT').key).toBe('notifications.orders.customerSentDocument')
  })

  it('WALL: the words name the customer and the record only — never an amount, a person or a typed word', () => {
    const keys = [...ANSWER_DECIDED_KEYS, paidOfficeNotice().key, fileAskOfficeNotice(false).key, fileAskOfficeNotice(true).key, ...PARTNER_TASK_KINDS.map((kind) => taskDoneOfficeNotice(kind).key)]
    for (const key of keys)
      for (const locale of ['en', 'it'] as const) {
        const words = MESSAGE_TEMPLATES[key][locale]
        expect([...words.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort(), `${key} ${locale}`).toEqual(['customer', 'record'])
        expect(words, `${key} ${locale}`).not.toMatch(/€|\d|amount|importo/)
      }
  })
})

describe('D3: a customer’s own change asks nobody again when the customer said yes', () => {
  it('asked only when a yes is still missing; a fee WE add is always asked', () => {
    expect(stillToAccept(true, true, 0)).toBe(false) // the person who asked sees prices
    expect(stillToAccept(true, true, null)).toBe(false)
    expect(stillToAccept(true, false, 0)).toBe(true) // they do not: the brand's price holders are asked
    expect(stillToAccept(true, true, 4000)).toBe(true)
    expect(stillToAccept(false, false, 4000)).toBe(false) // nothing to accept (the total did not rise)
  })
})
