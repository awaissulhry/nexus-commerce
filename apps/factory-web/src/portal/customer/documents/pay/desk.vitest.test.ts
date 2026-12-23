import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen } from '../fixtures'
import { payRowsOf, type PayRow } from '../model'
import { payDeskModelOf } from './model'
import { PayPanel, type PayDeskActions } from './view/PayDesk'
import { firstTicks, ibanWords, isOwed, sumsOf, transfersOf } from './desk'

/** "To pay": what is owed, what is ticked and to which account it goes. Made-up papers of a made-up factory. */
const bank = (iban: string) => ({ accountHolder: 'Made-up Factory', iban, bic: null, bankName: null })
const row = (key: string, over: Partial<PayRow> = {}): PayRow => ({
  key, target: { kind: 'invoice', id: key }, number: key, docType: 'TD01', orderNumber: null, issueDate: '2026-11-01', dueDate: '2026-12-31', dueDateKnown: true, daysLate: 0,
  open: 1000, total: 1000, currency: 'EUR', sdiStatus: null, pdfFileId: null, xmlFileId: null, payment: null, canPay: false, orders: [], bank: bank('XX00 0001'), reference: key, told: null, mayTell: true, ...over,
})
const told = { noticeId: 'n', paidOn: '2026-12-20', mayTakeBack: true }

describe('what is ticked at the start', () => {
  it('what is late; nothing late, the next one to pay; never a told paper or one that is paid online now', () => {
    expect(firstTicks([row('a'), row('b', { daysLate: 7 }), row('c', { daysLate: 2 })])).toEqual(['b', 'c'])
    expect(firstTicks([row('a', { dueDate: '2027-01-10' }), row('b', { dueDate: '2026-12-28' })])).toEqual(['b'])
    expect(firstTicks([row('a', { daysLate: 7, told })])).toEqual([])
    expect(isOwed(row('a', { payment: { status: 'WAITING' } as PayRow['payment'] }))).toBe(false)
    expect(isOwed(row('a', { open: null }))).toBe(false)
  })
})

describe('the transfers', () => {
  it('papers of one account are one transfer: one sum, their words one after the other', () => {
    const [one, ...others] = transfersOf([row('118'), row('121', { open: 2000, bank: bank('xx000001') })], ['118', '121'])
    expect(others).toEqual([])
    expect(one).toMatchObject({ amount: 3000, currency: 'EUR', reference: '118 · 121' })
  })
  it('another account, another currency, or no account on record is a transfer of its own', () => {
    const rows = [row('a'), row('b', { bank: bank('YY9') }), row('c', { currency: 'USD' }), row('d', { bank: null })]
    expect(transfersOf(rows, ['a', 'b', 'c', 'd'])).toHaveLength(4)
    // A country without IBANs: two numbers are two accounts.
    const number = (accountNumber: string) => ({ accountHolder: 'Seed Company B', iban: null, accountNumber, bic: null, bankName: null })
    expect(transfersOf([row('n1', { bank: number('0101') }), row('n2', { bank: number('0101') }), row('n3', { bank: number('0202') })], ['n1', 'n2', 'n3']).map((transfer) => transfer.rows.length)).toEqual([2, 1])
  })
  it('only what is ticked and still owed', () => {
    expect(transfersOf([row('a'), row('b', { told })], ['b'])).toEqual([])
  })
})

describe('the figures', () => {
  it('leave out what was told; the late part and the next day with its sum, for each currency', () => {
    const sums = sumsOf([row('a', { daysLate: 7, dueDate: '2026-12-10' }), row('b', { dueDate: '2026-12-28', open: 1500 }), row('c', { told }), row('d', { currency: 'USD', open: 300 })])
    expect([sums.papers, sums.late]).toEqual([3, 1])
    expect(sums.byCurrency).toEqual([
      { currency: 'EUR', open: 2500, late: 1000, next: { day: '2026-12-28', amount: 1500 } },
      { currency: 'USD', open: 300, late: 0, next: { day: '2026-12-31', amount: 300 } },
    ])
  })
  it('an account number in groups of four', () => {
    expect(ibanWords('it00x0000000001')).toBe('IT00 X000 0000 001')
  })
})

describe('the page', () => {
  it('an invoice of no order is told in the chat, with the words ready; who does not read the chat reads why not', () => {
    const rows = [row('FT-7', { mayTell: false })]
    const model = payDeskModelOf({ state: 'ready', rows, ticked: ['FT-7'], today: '2026-12-22', prefix: '/p/SEED', facts: { preview: false, offline: false, mayPay: true, card: { available: false, reason: null } }, held: null, mayNot: null })
    const panel = (actions: PayDeskActions, given = model) => textOf(render(createElement(PayPanel, { model: given, actions, onDone: () => undefined }), 'en'))
    expect(panel({ onChatPaid: () => undefined })).toContain('Tell it in the chat')
    expect(panel({ onChatPaid: () => undefined })).not.toContain('I paid it: tell the factory')
    expect(panel({})).toContain('I paid it: tell the factory')
    const ofAnOrder = payDeskModelOf({ state: 'ready', rows: [row('FT-7')], ticked: ['FT-7'], today: '2026-12-22', prefix: '/p/SEED', facts: { preview: false, offline: false, mayPay: true, card: { available: false, reason: null } }, held: null, mayNot: null })
    expect(panel({ onChatPaid: () => undefined }, ofAnOrder)).toContain('I paid it: tell the factory')
    // The message stands in the chat already: nothing is copied and pasted.
    expect(readFileSync(new URL('../DocumentsPage.tsx', import.meta.url), 'utf8')).toContain('onChatPaid: (message: string) => frame.ask(null, { text: message })')
  })

  const draw = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(designScreen.view, { model: designScreen.cases.find((entry) => entry.id === id)!.model }), locale)

  it('says the account, the sum and the words for the transfer, each to copy; "I paid it"; no Italian tax state, no empty line', () => {
    const text = textOf(draw('pay-many'))
    for (const words of ['By bank transfer', 'Pelletteria Esempio S.r.l.', 'IT00 X000', 'Write this in the transfer', 'FT-2026-0310 · FT-2026-0331', 'I paid it: tell the factory', 'your order 30'.replace('your', 'Your')]) expect(text, words).toContain(words)
    for (const words of ['SDI', 'Delivered', '—', 'by card']) expect(text, words).not.toContain(words)
  })
  it('one paper ticked can be paid by card where the factory takes cards', () => {
    expect(textOf(draw('finance'))).toContain('by card')
  })
  it('what was told stands under its own title, with its way back, and is not in the sum', () => {
    const text = textOf(draw('finance'))
    expect(text).toContain('You said you paid')
    expect(text).toContain('Take it back')
    expect(text).toContain('To pay, 3 papers')
  })
  it('two accounts are two transfers; none on record: said, with the chat', () => {
    const text = textOf(draw('pay-accounts'))
    expect(text).toContain('make 2 transfers')
    expect(text).toContain('The factory has no account on record here.')
  })
  it('an answer from before says nothing of accounts: the page still draws', () => {
    expect(payRowsOf(null)).toEqual([])
  })
})
