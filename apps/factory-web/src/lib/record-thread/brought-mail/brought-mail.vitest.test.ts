import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { BROUGHT_MAIL_MAX_BYTES } from '@nexus/factory-domain/threads/brought-mail'
import { messagesFor } from '../../i18n/messages'
import { BRAND_ALPHA } from '../../testing/two-brands'
import { cardActions, cardDepth, type CardContext, type CardMessage } from '../card/model'
import { MessageCard } from '../card/view/MessageCard'
import { render } from '../parts/testing'
import { afterNo, asksWhen, asksWho, beginningOf, changed, cutBy, emptiedAgain, emptyWork, filledFrom, heldBy, isDone, isMailFile, notKept, partMail, pricedOr, SHOWN_LETTERS, tooLarge, withWriters, type BroughtWork, type MailLook } from './model'

const NOW = '2026-12-29T12:00:00.000Z'
const now = new Date(NOW)
const ANNA = { id: 'c1', name: 'Anna Esempio' }
const PAOLO = { id: 'c2', name: 'Paolo Esempio' }
const LOOK: MailLook = { from: { address: 'anna@buyer-one.example.com', name: 'Anna Esempio' }, contactId: 'c1', at: '2026-12-28T09:00:00.000Z', body: 'Please make 15 jackets.', cut: false, files: [], leftOut: [], asks: [], invoices: [] }
const read = (look: Partial<MailLook> = {}, more: Partial<BroughtWork> = {}): BroughtWork => ({ ...emptyWork(NOW), file: { state: 'read', name: 'order.eml', look: { ...LOOK, ...look } }, ...more })

describe('what the one button waits for', () => {
  it('a dropped mail that says who and when asks nothing: one press', () => {
    expect([asksWho(read()), asksWhen(read()), heldBy(read(), now)]).toEqual([false, false, null])
  })

  it('an address nobody knows, or a mail without its time: only that is asked', () => {
    expect(asksWho(read({ contactId: null }))).toBe(true)
    expect(heldBy(read({ contactId: null }), now)).toEqual({ refusal: 'NO_CONTACT' })
    expect(heldBy(read({ contactId: null }, { contactId: 'c2' }), now)).toBeNull()
    expect([asksWho(read({ at: null })), asksWhen(read({ at: null }))]).toEqual([false, true])
  })

  it('pasted words: the words, who, and a time that was', () => {
    const work = emptyWork(NOW)
    expect(heldBy(work, now)).toEqual({ key: 'held.empty' })
    expect(heldBy({ ...work, text: 'Yes.' }, now)).toEqual({ refusal: 'NO_CONTACT' })
    expect(heldBy({ ...work, text: 'Yes.', contactId: 'c1' }, now)).toBeNull()
    expect(heldBy({ ...work, text: 'Yes.', contactId: 'c1', at: '2027-01-02T12:00:00Z' }, now)).toEqual({ refusal: 'FUTURE' })
  })

  it('one contact is chosen already, also when the contacts come later; two are asked', () => {
    expect(emptyWork(NOW, [ANNA]).contactId).toBe('c1')
    expect(withWriters(emptyWork(NOW), [ANNA]).contactId).toBe('c1')
    expect(withWriters(emptyWork(NOW), [ANNA, PAOLO]).contactId).toBe('')
    expect(withWriters({ ...emptyWork(NOW), contactId: 'c2' }, [ANNA]).contactId).toBe('c2')
  })

  it('while it is read, and when it cannot stand here, nothing goes', () => {
    expect(heldBy({ ...emptyWork(NOW), file: { state: 'reading', name: 'a.eml' } }, now)).toEqual({ key: 'held.reading' })
    expect(heldBy({ ...emptyWork(NOW), text: 'x', contactId: 'c1', file: { state: 'refused', name: 'a.eml', why: null } }, now)).toEqual({ key: 'held.refused' })
  })
})

describe('"It is the right mail"', () => {
  it('what the server asks waits for the tick; other words are another mail and ask again', () => {
    const asked = afterNo({ ...emptyWork(NOW), text: 'As for the others.', contactId: 'c1' }, ['NAMES_OTHER_CUSTOMER', 'SAME_FILE'], 'said')
    expect(asked).toMatchObject({ asks: ['NAMES_OTHER_CUSTOMER', 'SAME_FILE'], sure: false, said: null })
    expect(heldBy(asked, now)).toEqual({ key: 'held.sure' })
    expect(heldBy({ ...asked, sure: true }, now)).toBeNull()
    expect(changed({ ...asked, sure: true }, { contactId: 'c2' })).toMatchObject({ sure: true, contactId: 'c2' })
    expect(changed({ ...asked, sure: true }, { text: 'Other words' })).toMatchObject({ sure: false, asks: [] })
  })

  it('every other no is said, and what was typed stays', () => {
    expect(afterNo({ ...emptyWork(NOW), text: 'Yes.' }, ['ALREADY_HERE'], 'This mail is in this chat already.')).toMatchObject({ said: 'This mail is in this chat already.', text: 'Yes.', asks: [] })
  })
})

describe('on an order’s draft', () => {
  const most = { subject: 200, note: 4000 }
  it('the mail fills what is empty; what somebody typed stays; taken back, only what it filled goes', () => {
    const mail = { subject: 'Order PO-118', text: 'Please make 15 jackets.' }
    const before = { subject: 'Spring jackets', note: ' ', customerRef: 'x' }
    const filled = filledFrom(before, mail, most)
    expect(filled).toEqual({ subject: 'Spring jackets', note: 'Please make 15 jackets.' })
    expect(emptiedAgain({ ...before, ...filled }, filled, before)).toEqual({ subject: 'Spring jackets', note: ' ' })
    expect(emptiedAgain({ ...before, subject: filled.subject, note: 'Please make 15 jackets. In black.' }, filled, before).note).toBe('Please make 15 jackets. In black.')
    expect(filledFrom({ subject: '', note: '' }, { subject: 'x'.repeat(300), text: 'y'.repeat(5000) }, most)).toMatchObject({ subject: 'x'.repeat(200), note: 'y'.repeat(4000) })
  })
})

describe('an e-invoice in the mail', () => {
  it('has a door of its own and is no file that was lost; a mail with nothing else waits for that door', () => {
    const leftOut = [{ name: 'IT01.xml.p7m', reason: 'type_not_allowed' as const }, { name: 'setup.exe', reason: 'type_not_allowed' as const }]
    expect(notKept({ leftOut, invoices: ['IT01.xml.p7m'] })).toEqual([leftOut[1]])
    // Who may not read it in is told that it was not kept.
    expect(notKept({ leftOut, invoices: [] })).toEqual(leftOut)
    expect(heldBy(read({ body: '', invoices: ['IT01.xml.p7m'] }), now)).toEqual({ key: 'held.invoiceOnly' })
    expect(heldBy(read({ invoices: ['IT01.xml.p7m'] }), now)).toBeNull()
  })

  it('two of them and only one in the books: the other one is said by name, and the window stays', () => {
    const two = ['IT01.xml.p7m', 'IT02.xml']
    const leftOut = two.map((name) => ({ name, reason: 'type_not_allowed' as const }))
    expect(notKept({ leftOut, invoices: ['IT01.xml.p7m'] }).map((part) => part.name)).toEqual(['IT02.xml'])
    expect([isDone(read({ body: '', invoices: two }), ['IT01.xml.p7m']), isDone(read({ body: '', invoices: two }), two), isDone(read({ invoices: two }), two)]).toEqual([false, true, false])
  })
})

describe('"This file shows prices"', () => {
  it('is said file by file, and taken back; it holds nothing up', () => {
    const work = pricedOr(pricedOr(read(), 'a', true), 'b', true)
    expect(work.priced).toEqual(['a', 'b'])
    expect(pricedOr(work, 'a', false).priced).toEqual(['b'])
    expect(pricedOr(work, 'b', true).priced).toEqual(['a', 'b'])
    expect(heldBy(work, now)).toBeNull()
  })
})

describe('dropped files', () => {
  const file = (name: string, type = '') => ({ name, type })
  it('a mail opens its window wherever it is dropped; the rest goes into the box', () => {
    expect(['a.eml', 'A.EML', 'b.msg'].every((name) => isMailFile(file(name)))).toBe(true)
    expect(isMailFile(file('mail', 'message/rfc822'))).toBe(true)
    expect(isMailFile(file('email.pdf', 'application/pdf'))).toBe(false)
    expect(partMail([file('photo.jpg'), file('order.eml'), file('size.pdf')])).toEqual({ mail: file('order.eml'), rest: [file('photo.jpg'), file('size.pdf')] })
    expect(partMail([file('photo.jpg')])).toEqual({ mail: null, rest: [file('photo.jpg')] })
    expect([tooLarge({ size: BROUGHT_MAIL_MAX_BYTES }), tooLarge({ size: BROUGHT_MAIL_MAX_BYTES + 1 })]).toEqual([false, true])
  })

  it('a mail longer than a message may be is said before the press', () => {
    expect([cutBy(read({ cut: true })), cutBy(read()), cutBy({ ...emptyWork(NOW), text: 'x'.repeat(20_001) }), cutBy({ ...emptyWork(NOW), text: 'x' })]).toEqual([true, false, true, false])
  })

  it('a long mail shows its beginning; a signature picture is not a missing file', () => {
    expect(beginningOf('x'.repeat(SHOWN_LETTERS))).toHaveLength(SHOWN_LETTERS)
    expect(beginningOf('x'.repeat(SHOWN_LETTERS + 9))).toBe(`${'x'.repeat(SHOWN_LETTERS)}…`)
    expect(notKept({ leftOut: [{ name: 'logo.png', reason: 'inline' }, { name: 'setup.exe', reason: 'type_not_allowed' }] })).toEqual([{ name: 'setup.exe', reason: 'type_not_allowed' }])
  })
})

describe('in the chat', () => {
  const CONTEXT: CardContext = { partyName: BRAND_ALPHA.tradeName, canReadFiles: true, canReply: true }
  const theirs = (more: Partial<CardMessage> = {}): CardMessage => ({ id: 'm1', kind: 'theirs', channel: 'EMAIL', author: 'Anna Esempio', authorKind: 'PARTY', at: NOW, body: 'Please make 15 jackets.', mentions: [], files: [], ...more })
  const html = (message: CardMessage, locale: 'en' | 'it' = 'en') =>
    render(createElement(MessageCard, { message, context: CONTEXT }), locale)

  it('says for good who put it in, in both languages', () => {
    expect(html(theirs({ broughtBy: { id: 'u1', name: 'Bea Esempio' } }))).toContain('From a mail, put in by Bea Esempio')
    expect(html(theirs({ broughtBy: { id: 'u1', name: 'Bea Esempio' } }), 'it')).toContain('Da una mail, inserita da Bea Esempio')
    expect(html(theirs({ broughtBy: { id: 'u1', name: 'Bea Esempio' }, broughtByMe: true }))).toContain('From a mail, put in by you')
    expect(html(theirs())).not.toContain('put in by')
  })

  it('the customer reads that the factory put it in, without a name; taken out it says nothing of it', () => {
    const column = readFileSync(new URL('../partner/view/PartnerColumn.tsx', import.meta.url), 'utf8')
    expect(column).toMatch(/message\.source\.byHand && !message\.source\.deleted\s+\? \{[\s\S]{0,700}words\('byHand'\)/)
    for (const [locale, line] of [['en', 'From your e-mail, put in by the factory'], ['it', 'Dalla vostra e-mail, inserita dalla fabbrica']] as const) expect(messagesFor(locale, ['record-thread-partner'])['record-thread-partner']).toMatchObject({ byHand: line })
  })

  it('whoever put it in may take it away; it has no headers to show', () => {
    const own = { ...CONTEXT, canDelete: { all: 'own', me: false } as const }
    expect(cardActions(theirs({ broughtBy: { id: 'u1', name: null } }), own)).not.toContain('delete')
    const mine = cardActions(theirs({ broughtBy: { id: 'u1', name: null }, broughtByMe: true }), own)
    expect(mine).toContain('delete')
    expect(mine).not.toContain('emailDetails')
    expect(cardActions(theirs(), own)).toContain('emailDetails')
    expect(cardDepth({ broughtBy: { id: 'u1', name: null } })).toEqual({ broughtBy: { id: 'u1', name: null } })
  })
})
