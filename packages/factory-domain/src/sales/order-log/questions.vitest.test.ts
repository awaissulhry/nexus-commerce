import { describe, expect, it } from 'vitest'
import { APPROVAL_KINDS } from '../../approvals-out/kinds'
import { buildOrderLog, type LogAuditRow, type LogContext } from './build'
import { orderLogRowSchema } from './contract'
import { customerMayRead } from './faces'
import { QUESTION_ACTIONS, questionActOf, questionIdOf, questionReason, questionSaid, signedBy, tellsOfMoney, type QuestionRead } from './questions'

const Q = '00000000-0000-4000-8000-00000000000a'
const at = (minute: number) => `2026-12-20T10:${String(minute).padStart(2, '0')}:00.000Z`
let serial = 0
const row = (action: string, after: object, over: Partial<LogAuditRow> = {}): LogAuditRow => {
  serial += 1
  return { id: `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`, at: at(serial % 60), audience: 'OFFICE', actorId: 'u1', action, recordType: 'ApprovalRequest', recordId: Q, before: { status: 'OPEN' }, after, reason: null, ...over }
}
const design: QuestionRead = { kind: 'ARTWORK', line: 2, question: '  Is this\n drawing right? ', answer: null, why: true, open: true }
const price: QuestionRead = { kind: 'ORDER_PRICE', line: null, question: 'Our price: 1234 euro', answer: 'Too much: 1000 euro', why: true, open: false }
const office = (questions: ReadonlyMap<string, QuestionRead>, readsPrices = true): LogContext => ({
  door: 'office',
  gate: { workerNamesOpen: true },
  names: new Map([['u1', 'Olga Orders'], ['p1', 'Bianca Brand']]),
  actorParties: new Map([['p1', 'party']]),
  questions: new Map([...questions].map(([id, read]) => [id, questionSaid(read, readsPrices)])),
})

describe('what we asked the customer, in the log of the order', () => {
  it('each act has its own word; an act that changes nothing for a reader has none', () => {
    const said = (action: string, after: object) => questionActOf(row(action, after))
    expect(said('partners.approvals.ask', { kind: 'ARTWORK' })).toBe('CUSTOMER_ASKED')
    expect(['APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED', undefined].map((status) => said('approvalsOut.answer', { status }))).toEqual(['CUSTOMER_SAID_YES', 'CUSTOMER_SAID_YES_CHANGES', 'CUSTOMER_SAID_NO', 'CUSTOMER_ANSWERED'])
    expect(['APPROVED', 'REFUSED'].map((status) => said('approvalsOut.decideForParty', { status }))).toEqual(['CUSTOMER_YES_WRITTEN', 'CUSTOMER_NO_WRITTEN'])
    expect([said('approvalsOut.reverse', { status: 'APPROVED' }), said('approvalsOut.undoReverse', { reversedAt: null })]).toEqual(['CUSTOMER_ANSWER_TAKEN_BACK', 'CUSTOMER_ANSWER_COUNTS'])
    // A question goes back by its own press, or with what ended it.
    for (const action of ['partners.approvals.withdraw', 'orders.cancel', 'planning.promise.decide']) expect(said(action, { status: 'WITHDRAWN' })).toBe('QUESTION_TAKEN_BACK')
    for (const action of ['approvalsOut.hold', 'approvalsOut.holdUndo', 'approvalsOut.askColleague', 'approvalsOut.settle']) expect(said(action, { status: 'APPROVED' }), action).toBeNull()
    for (const action of QUESTION_ACTIONS) expect(said(action, {}), action).not.toBeNull()
  })

  it('our answer to a change is asked on the order and names its question; another row of the order is about none', () => {
    const asked = row('orders.changeRequestCountered', { approvalRequestId: Q }, { recordType: 'SalesOrder', recordId: 'so' })
    expect([questionActOf(asked), questionIdOf(asked)]).toEqual(['CUSTOMER_ASKED', Q])
    const other = row('orders.cancel', { status: 'CANCELLED' }, { recordType: 'SalesOrder', recordId: 'so' })
    expect([questionActOf(other), questionIdOf(other)]).toEqual([null, null])
  })

  it('the office: who asked, what about, the yes, who took it back and why, newest first; rows that say nothing are left out', () => {
    const rows = [
      row('partners.approvals.ask', {}, { at: at(1) }),
      row('approvalsOut.hold', {}, { at: at(2) }),
      row('approvalsOut.answer', { status: 'APPROVED' }, { at: at(3), audience: 'PARTNER', actorId: 'p1' }),
      row('approvalsOut.reverse', { status: 'APPROVED' }, { at: at(4), reason: 'It was not the right drawing.' }),
    ]
    const built = buildOrderLog(rows, office(new Map([[Q, design]])))
    expect(built.map((entry) => [entry.action, entry.who.name, entry.reason])).toEqual([
      ['CUSTOMER_ANSWER_TAKEN_BACK', 'Olga Orders', 'It was not the right drawing.'],
      ['CUSTOMER_SAID_YES', 'Bianca Brand', null],
      ['CUSTOMER_ASKED', 'Olga Orders', null],
    ])
    for (const entry of built) {
      expect(entry).toMatchObject({ subject: { kind: 'QUESTION', label: null }, from: null, to: null, question: { kind: 'ARTWORK', line: 2, words: 'Is this drawing right?', open: true } })
      expect(orderLogRowSchema.safeParse({ ...entry, id: Q }).success).toBe(true)
    }
  })

  it('no other door reads a row of a question: not the customer, not the floor', () => {
    const rows = [row('partners.approvals.ask', {}), row('approvalsOut.answer', { status: 'APPROVED' }, { audience: 'PARTNER', actorId: 'p1' }), row('approvalsOut.reverse', {}, { reason: 'Made-up' })]
    const context = office(new Map([[Q, design]]))
    expect(buildOrderLog(rows, { ...context, door: 'portal', gate: { workerNamesOpen: false, viewerPartyId: 'party' } })).toEqual([])
    expect(buildOrderLog(rows, { ...context, door: 'floor', gate: { workerNamesOpen: false } })).toEqual([])
    // The row on the order itself says nothing of a question to who does not read that question.
    const countered = row('orders.changeRequestCountered', { approvalRequestId: Q }, { recordType: 'SalesOrder', recordId: 'so' })
    expect(buildOrderLog([countered], office(new Map())).map((entry) => [entry.action, entry.question])).toEqual([['OTHER', undefined]])
    expect(buildOrderLog([countered], office(new Map([[Q, design]]))).map((entry) => [entry.action, entry.question?.line])).toEqual([['CUSTOMER_ASKED', 2]])
    for (const action of [...QUESTION_ACTIONS, 'orders.changeRequestCountered', 'partners.approvals.withdraw']) expect(customerMayRead({ action, audience: 'PARTNER', actorPartyId: 'party' }, 'party'), action).toBe(false)
  })

  it('words that can hold an amount are for who reads prices: the question, the answer, why it was taken back', () => {
    expect(APPROVAL_KINDS.filter(tellsOfMoney)).toEqual(['REVISED_ORDER', 'COUNTER_OFFER', 'ORDER_PRICE'])
    const no = row('approvalsOut.answer', { status: 'REFUSED' })
    expect([questionReason(no, price, true), questionReason(no, price, false)]).toEqual(['Too much: 1000 euro', null])
    const back = { ...row('approvalsOut.reverse', {}), reason: 'They pay 1100 euro' }
    expect([questionReason(back, price, true), questionReason(back, price, false)]).toEqual(['They pay 1100 euro', null])
    expect([questionSaid(price, true).words, questionSaid(price, false).words]).toEqual(['Our price: 1234 euro', null])
    expect(JSON.stringify(buildOrderLog([row('partners.approvals.ask', {})], office(new Map([[Q, price]]), false)))).not.toContain('1234')
    // A design's words are for everybody who reads the order; the customer's own words stand only on their answer.
    const yes = { ...design, answer: 'The logo smaller, please.' }
    expect([questionReason(row('approvalsOut.answer', { status: 'APPROVED_WITH_CHANGES' }), yes, false), questionReason(row('partners.approvals.ask', {}), yes, false)]).toEqual(['The logo smaller, please.', null])
  })

  it('without the right to the words: that it was asked and what became of it, and nothing that anybody typed', () => {
    const closed: QuestionRead = { ...design, question: null, answer: null, why: false }
    const rows = [row('partners.approvals.ask', {}), row('approvalsOut.answer', { status: 'REFUSED' }), { ...row('approvalsOut.reverse', {}), reason: 'Made-up: ours' }]
    expect(rows.map((entry) => questionReason(entry, closed, true))).toEqual([null, null, null])
    expect(buildOrderLog(rows.map((entry) => ({ ...entry, reason: questionReason(entry, closed, true) })), office(new Map([[Q, closed]])))).toMatchObject([
      { action: 'CUSTOMER_ANSWER_TAKEN_BACK', reason: null, question: { kind: 'ARTWORK', line: 2, words: null } },
      { action: 'CUSTOMER_SAID_NO', reason: null, question: { words: null } },
      { action: 'CUSTOMER_ASKED', reason: null, question: { words: null } },
    ])
  })

  it('two people who sign one after the other over the same link are each named on their own row', () => {
    const rows = ['Bianca Brand', 'Carlo Brand'].map((typedName) => row('approvalsOut.answer', { status: 'APPROVED', typedName }, { audience: 'LINK', actorId: 'link' }))
    const context = { ...office(new Map([[Q, design]])), rowNames: new Map(rows.map((entry) => [entry.id, signedBy(entry)!])) }
    expect(buildOrderLog(rows, context).map((entry) => entry.who.name)).toEqual(['Carlo Brand', 'Bianca Brand'])
  })

  it('who answered by a link is named by the name they signed with; long words are cut with dots', () => {
    expect(signedBy(row('approvalsOut.answer', { typedName: ' Bianca Brand ' }))).toBe('Bianca Brand')
    expect([signedBy(row('approvalsOut.answer', { typedName: '' })), signedBy(row('approvalsOut.decideForParty', { typedName: 'Olga' }))]).toEqual([null, null])
    const long = questionSaid({ ...design, question: 'word '.repeat(80) }, false).words!
    expect([long.length <= 200, long.endsWith('…')]).toEqual([true, true])
  })
})
