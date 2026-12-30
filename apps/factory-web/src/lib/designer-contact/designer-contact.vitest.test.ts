import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { pageDayOf } from '../i18n/clock'
import { LOCALES } from '../i18n/locales'
import { CATALOGUE, messagesFor } from '../i18n/messages'
import { momentAt } from '../i18n/moment'
import { I18nProvider } from '../i18n/provider'
import { changed, DESIGNER_CONTACT_NS, formOf, marksOf, passableTo, passStateKey, saidKey, stripOf, unansweredOf, untilsOf, usualEnd, type ContactForm } from './model'
import { passSchema, type Contact, type Pass } from './schemas'
import { ContactMenuView } from './view/ContactMenuView'
import { readPutAway, writePutAway } from './put-away'
import { PassCards, PassTo, WallBand, WallMarks } from './view/PassCards'

/** The designer's wall on the page: the small menu's rules and words, the cards over the box, the marks on a message. Every name is made up. */

const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [DESIGNER_CONTACT_NS]) }, node)).replaceAll('<!-- -->', '')
const contact = (changes: Partial<Contact> = {}): Contact => ({ contactId: 'c-1', user: { id: 'd-1', name: 'Dina Designer' }, party: { id: 'p-1', code: 'SEED', name: 'Seed Racing' }, step: 'PASS', record: { type: 'SalesOrder', id: 'o-1', label: 'SEED-SO-0107' }, until: 'DESIGN_APPROVED', untilDay: null, since: '2026-12-22T08:00:00.000Z', by: 'Sam Sales', ...changes })
const pass = (changes: Partial<Pass> = {}): Pass =>
  passSchema.parse({
    id: 't-1', version: 1, kind: 'MESSAGE', state: 'WAITS', designer: { id: 'd-1', name: 'Dina Designer' }, words: 'Is the logo 18 or 22 cm wide?', attachments: [], messageId: null, sentMessageId: null, change: null, design: null, at: '2026-12-22T09:10:00.000Z', moved: null,
    may: { send: true, decline: true, takeBack: false, undo: false }, ...changes,
  })

describe('the small menu', () => {
  it('opens on the contact that counts here; nothing open: no contact, this order, until its design is approved', () => {
    expect(formOf(null, true)).toEqual({ step: 'NONE', scope: 'order', until: 'DESIGN_APPROVED', day: '' })
    expect(formOf(null, false)).toEqual({ step: 'NONE', scope: 'all', until: 'NO_END', day: '' })
    expect(formOf({ step: 'PASS', here: contact(), all: null }, true)).toEqual({ step: 'PASS', scope: 'order', until: 'DESIGN_APPROVED', day: '' })
    expect(formOf({ step: 'WRITE', here: null, all: contact({ step: 'WRITE', record: null, until: 'DAY', untilDay: '2026-12-28' }) }, true)).toEqual({ step: 'WRITE', scope: 'all', until: 'DAY', day: '2026-12-28' })
  })

  it('an approved design is no end that can still come: a week is offered instead, and the menu does not name it', () => {
    const facts = { approved: true, today: '2026-12-28' }
    expect(formOf(null, true, facts)).toEqual({ step: 'NONE', scope: 'order', until: 'DAY', day: '2027-01-04' })
    expect(untilsOf('order', true)).toEqual(['DAY', 'NO_END'])
    expect(changed(formOf(null, true, facts), { step: 'PASS' }, true)).toEqual({ form: { step: 'PASS', scope: 'order', until: 'DAY', day: '2027-01-04' }, send: true })
    expect(usualEnd({ approved: false, today: '2026-12-28' })).toEqual({ until: 'DESIGN_APPROVED', day: '' })
  })

  it('a pick counts at once; a day only once it is there; with no contact a change of "For" or "Until" sends nothing', () => {
    const none: ContactForm = { step: 'NONE', scope: 'order', until: 'DESIGN_APPROVED', day: '' }
    expect(changed(none, { step: 'PASS' }).send).toBe(true)
    expect(changed(none, { scope: 'all' })).toEqual({ form: { step: 'NONE', scope: 'all', until: 'NO_END', day: '' }, send: false })
    const open = changed(none, { step: 'PASS' }).form
    expect(changed(open, { until: 'DAY' }).send).toBe(false)
    expect(changed(changed(open, { until: 'DAY' }).form, { day: '2026-12-28' })).toEqual({ form: { step: 'PASS', scope: 'order', until: 'DAY', day: '2026-12-28' }, send: true })
    // All orders have no one design: that end goes.
    expect(changed(open, { scope: 'all' })).toEqual({ form: { step: 'PASS', scope: 'all', until: 'NO_END', day: '' }, send: true })
    expect(changed(open, { step: 'NONE' }).send).toBe(true)
  })

  it('every pick has its sentence, in both languages', () => {
    for (const locale of LOCALES)
      for (const step of ['NONE', 'PASS', 'WRITE'] as const)
        for (const scope of ['order', 'all'] as const)
          for (const until of untilsOf(scope)) expect(CATALOGUE[locale][DESIGNER_CONTACT_NS]?.[saidKey({ step, scope, until })], `${locale} ${step} ${scope} ${until}`).toBeTruthy()
  })

  it('the chip is a button that says who, with whom and how; for a reader who may not change it, a word', () => {
    const model = { designer: 'Dina Designer', customer: 'Seed Racing', form: formOf({ step: 'PASS', here: contact(), all: null }, true), onOrder: true, open: false, state: 'ready' as const, problem: null, mayChange: true, today: '2026-12-22' }
    const drawn = html(createElement(ContactMenuView, { model, onOpen: () => undefined, onChange: () => undefined }))
    expect(drawn).toContain('aria-label="Dina and Seed Racing: You pass it on. Change"')
    expect(html(createElement(ContactMenuView, { model: { ...model, mayChange: false }, onOpen: () => undefined, onChange: () => undefined }))).not.toContain('<button')
  })
})

describe('the cards over the box', () => {
  const cards = (reader: 'office' | 'designer', passes: Pass[], more = {}) => html(createElement(PassCards, { model: { reader, customer: 'Seed Racing', passes, busy: null, offline: false, problem: null, editing: null, ...more }, actions: { onLook: () => undefined } }))

  it('the office: who wants what, with Send · Change… · No; the wish to write with the two steps; a design is looked at, never sent from here', () => {
    const message = cards('office', [pass()])
    expect(message).toContain('Dina wants to send this to Seed Racing')
    for (const words of ['Send', 'Change…', 'No', 'Is the logo 18 or 22 cm wide?']) expect(message).toContain(words)
    const ask = cards('office', [pass({ kind: 'ASK', words: '', may: { send: false, decline: true, takeBack: false, undo: false } })])
    for (const words of ['Dina asks to write to Seed Racing', 'You pass it on', 'May write', 'No']) expect(ask).toContain(words)
    const design = cards('office', [pass({ kind: 'DESIGN', words: '', design: { fileId: 'f-1', number: 'SEED-SO-0107', language: 'it' }, may: { send: false, decline: true, takeBack: false, undo: false } })])
    expect(design).toContain('Look…')
    expect(design).not.toContain('Send')
  })

  it('a warning turns Send into "Send anyway"; the words open to be changed in the card', () => {
    expect(cards('office', [pass()], { problem: { id: 't-1', words: 'These words look like a price.', anyway: true } })).toContain('Send anyway')
    const open = cards('office', [pass()], { editing: { id: 't-1', words: '18 or 22?' } })
    expect(open).toContain('<textarea')
    expect(open).toContain('As it was')
  })

  it('the designer: for whom, that it waits, take it back; what was not sent says who and why; the customer\'s change by whom it was passed on', () => {
    const waits = cards('designer', [pass({ may: { send: false, decline: false, takeBack: true, undo: false } })])
    expect(waits).toContain('For Seed Racing · waits for the office')
    expect(waits).toContain('Take it back')
    const moved = { at: '2026-12-22T09:20:00.000Z', by: 'Sam Sales', words: 'we ask on the phone', stopped: false }
    const no = cards('designer', [pass({ state: 'DECLINED', moved, may: { send: false, decline: false, takeBack: false, undo: false } })])
    expect(no).toContain('Sam did not send it.')
    expect(no).toContain('Sam: we ask on the phone')
    expect(cards('designer', [pass({ state: 'DECLINED', moved: { ...moved, stopped: true } })])).toContain('Not sent. The office stopped it.')
    expect(cards('designer', [pass({ kind: 'SHOWN', state: 'SENT', words: '', moved, change: { requestId: 'r-1', status: 'REFUSED', words: 'The blue is too dark' } })])).toContain('The blue is too dark')
  })

  it('a design the customer asks to change: the office reads the words and passes them on with one press, per designer on the order', () => {
    const drawn = cards('office', [], { changes: [{ requestId: 'r-1', words: 'The blue is too dark', at: '2026-12-22T09:00:00.000Z', designers: [{ id: 'd-1', name: 'Dina Designer' }] }] })
    for (const words of ['Seed Racing asks to change the design', 'The blue is too dark', 'Pass to Dina']) expect(drawn).toContain(words)
    // For the designer it stands until the next design is handed over.
    const change = pass({ id: 'c', kind: 'SHOWN', state: 'SENT', words: '', change: { requestId: 'r-1', status: 'REFUSED', words: 'The blue is too dark' }, at: '2026-12-22T09:00:00.000Z' })
    const now = new Date('2026-12-22T12:00:00.000Z')
    expect(stripOf([change], 'designer', now)).toEqual([change])
    expect(stripOf([change, pass({ id: 'd', kind: 'DESIGN', at: '2026-12-22T10:00:00.000Z' })], 'designer', now).map((one) => one.id)).toEqual(['d'])
  })

  it('who sees what: the office what waits; the designer what waits and yesterday\'s no, never an old one', () => {
    const now = new Date('2026-12-22T12:00:00.000Z')
    const no = (at: string) => pass({ id: at, state: 'DECLINED', moved: { at, by: 'Sam Sales', words: null, stopped: false } })
    const all = [pass({ id: 'w', at: '2026-12-22T08:30:00.000Z' }), no('2026-12-22T11:00:00.000Z'), no('2026-12-19T09:00:00.000Z'), pass({ id: 's', state: 'SENT', sentMessageId: 'm-9' }), pass({ id: 'c', kind: 'SHOWN', state: 'SENT', messageId: 'm-1' })]
    expect(stripOf(all, 'office', now).map((one) => one.id)).toEqual(['w'])
    // What was not sent first: it is news; what waits is known.
    expect(stripOf(all, 'designer', now, {}).map((one) => one.id)).toEqual(['2026-12-22T11:00:00.000Z', 'w'])
    for (const one of all) for (const locale of LOCALES) expect(CATALOGUE[locale][DESIGNER_CONTACT_NS]?.[passStateKey(one)], passStateKey(one)).toBeTruthy()
  })
})

describe('what was not sent does not stand over the box for ever', () => {
  const now = new Date('2026-12-22T12:00:00.000Z')
  const no = (id: string, at: string, stopped = true) => pass({ id, state: 'DECLINED', at: '2026-12-22T08:00:00.000Z', moved: { at, by: 'Sam Sales', words: null, stopped } })
  const stopped = no('stopped', '2026-12-22T09:00:00.000Z')
  const ids = (passes: Pass[], since: Parameters<typeof stripOf>[3] = {}) => stripOf(passes, 'designer', now, since).map((one) => one.id)

  it('one press puts it away; what waits, and what the customer asks to change, has no such press', () => {
    expect(ids([stopped])).toEqual(['stopped'])
    expect(ids([stopped], { away: new Set(['stopped']) })).toEqual([])
    expect(ids([pass({ id: 'w' })], { away: new Set(['w']) })).toEqual(['w'])
    const own = (one: Pass) => html(createElement(PassCards, { model: { reader: 'designer', customer: 'Seed Racing', passes: [one], busy: null, offline: false, problem: null, editing: null }, actions: { onPutAway: () => undefined } }))
    expect(own(stopped)).toContain('Put away')
    expect(own(pass({ id: 'w' }))).not.toContain('Put away')
  })
  it('it goes by itself once the designer went on: wrote in the chat, or handed the next thing over; not for what they did before', () => {
    expect(ids([stopped], { wroteAt: '2026-12-22T10:00:00.000Z' })).toEqual([])
    expect(ids([stopped], { wroteAt: '2026-12-22T08:59:00.000Z' })).toEqual(['stopped'])
    expect(ids([stopped, pass({ id: 'next', at: '2026-12-22T10:00:00.000Z' })])).toEqual(['next'])
    expect(ids([stopped, pass({ id: 'back', state: 'TAKEN_BACK', at: '2026-12-22T10:00:00.000Z' })])).toEqual(['stopped'])
  })
  it('one card stands over the box, "+ 2 more" opens the rest; one that could not go, or is being changed, is never hidden', () => {
    const passes = ['one', 'two', 'three'].map((id) => pass({ id, words: `words ${id}` }))
    const drawn = (more = {}) => html(createElement(PassCards, { model: { reader: 'office', customer: 'Seed Racing', passes, busy: null, offline: false, problem: null, editing: null, ...more }, actions: {} }))
    expect(drawn()).toContain('words one')
    expect(drawn()).not.toContain('words two')
    expect(drawn()).toContain('+ 2 more')
    expect(drawn()).toContain('aria-expanded="false"')
    const failed = drawn({ problem: { id: 'three', words: 'It did not go.' } })
    for (const words of ['words two', 'words three', 'It did not go.', 'Show one']) expect(failed).toContain(words)
    expect(html(createElement(PassCards, { model: { reader: 'office', customer: 'Seed Racing', passes: passes.slice(0, 1), busy: null, offline: false, problem: null, editing: null }, actions: {} }))).not.toContain('more')
  })
  it('put away is kept on the device for two days, and brought back by Undo', () => {
    const held = new Map<string, string>()
    const storage = { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key) }
    writePutAway(storage, { a: now.getTime(), b: now.getTime() - 3 * 86_400_000 })
    expect(Object.keys(readPutAway(storage, now.getTime()))).toEqual(['a'])
    writePutAway(storage, {})
    expect(held.size).toBe(0)
    for (const broken of ['not json', '[]', 'null']) {
      held.set('factory.designer.put-away', broken)
      expect(readPutAway(storage, now.getTime())).toEqual({})
    }
    expect(readPutAway(null, now.getTime())).toEqual({})
  })
})

describe('on the messages', () => {
  const shown = pass({ id: 'c', kind: 'SHOWN', state: 'SENT', messageId: 'm-1', moved: { at: '2026-12-22T09:20:00.000Z', by: 'Sam Sales', words: null, stopped: false }, may: { send: false, decline: false, takeBack: false, undo: true } })

  it('a word passed on says by whom; the office reads to whom, and takes it back; the office\'s message for a designer says for whom', () => {
    const marks = marksOf([shown, pass({ id: 's', state: 'SENT', sentMessageId: 'm-9' }), pass({ id: 'gone', kind: 'SHOWN', state: 'TAKEN_BACK', messageId: 'm-2' })])
    expect([...marks.keys()]).toEqual(['m-1', 'm-9'])
    const mark = (id: string, reader: 'office' | 'designer') => html(createElement(WallMarks, { marks: marks.get(id)!, reader, customer: 'Seed Racing', busy: false, onTakeBack: () => undefined, onUndoDesign: () => undefined }))
    expect(mark('m-1', 'designer')).toContain('passed on by Sam')
    expect(mark('m-1', 'office')).toContain('passed to Dina by Sam')
    expect(mark('m-1', 'office')).toContain('Take back')
    expect(mark('m-9', 'office')).toContain('from Dina')
  })

  it('"Pass to Dina": per designer on the order, not to one who has it already', () => {
    const designers = [{ id: 'd-1', name: 'Dina Designer' }, { id: 'd-2', name: 'Dora Colori' }]
    expect(passableTo([{ kind: 'shown', pass: shown }], designers).map((one) => one.id)).toEqual(['d-2'])
    expect(html(createElement(PassTo, { designers, busy: false, onPass: () => undefined }))).toMatch(/Pass to Dina.*Pass to Dora/s)
  })

  it('"Pass to Dina" stands on what the customer waits for an answer to; answered, an older message has it in its menu', () => {
    const chat = [{ id: 'a', kind: 'theirs' }, { id: 'b', kind: 'ours' }, { id: 'c', kind: 'theirs' }, { id: 'n', kind: 'note' }, { id: 'd', kind: 'theirs' }]
    expect([...unansweredOf(chat)].sort()).toEqual(['c', 'd'])
    expect([...unansweredOf([...chat, { id: 'x', kind: 'theirs', deleted: { at: 'now' } }])].sort()).toEqual(['c', 'd'])
    expect(unansweredOf([...chat, { id: 'e', kind: 'ours' }]).size).toBe(0)
    expect(unansweredOf([]).size).toBe(0)
  })

  it('the band says who does not read the chat, with one press to ask; asked once, no second ask', () => {
    const band = (asked: boolean, step: 'NONE' | 'PASS' = 'NONE') => html(createElement(WallBand, { customer: 'Seed Racing', step, asked, busy: false, onAsk: () => undefined }))
    expect(band(false)).toContain('Seed Racing does not read this chat.')
    expect(band(false)).toContain('Ask to write')
    expect(band(true)).not.toContain('Ask to write')
    expect(band(false, 'PASS')).toContain('The office sends it.')
  })
})

describe('the note of a design in the chat', () => {
  // Today on the page's clock, not on the machine's: at half past midnight in Italy a machine on UTC still has the day before.
  const at = (time: string) => momentAt(pageDayOf(new Date()), time)!.toISOString()
  const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  const sent = at('13:18')
  const answered = at('14:02')
  const design = (approval: Partial<NonNullable<Pass['approval']>> | null, more: Partial<Pass> = {}) =>
    pass({ kind: 'DESIGN', state: 'SENT', messageId: 'm-1', moved: { at: sent, by: 'Sam Sales', words: null, stopped: false }, approval: approval && { requestId: 'r-1', version: 1, status: 'OPEN', by: null, at: null, takeBack: false, ...approval }, ...more })
  const mark = (one: Pass, reader: 'office' | 'designer' = 'office', locale: 'en' | 'it' = 'en') =>
    html(createElement(WallMarks, { marks: marksOf([one]).get('m-1') ?? [], reader, customer: 'Seed Racing', busy: false, onTakeBack: () => undefined, onUndoDesign: () => undefined }), locale)

  it('says to whom and when it went, with Undo only while the customer has not answered', () => {
    const open = mark(design({ takeBack: true }))
    expect(open).toContain(`Sent to Seed Racing, ${time(sent)}`)
    expect(open).toContain('Undo')
    expect(mark(design({}), 'designer')).not.toContain('Undo')
    expect(mark(design({}), 'office', 'it')).toContain('Mandata a Seed Racing')
  })

  it('then what the customer said, by whom and when; a design answered no was not sent', () => {
    expect(mark(design({ status: 'APPROVED', by: 'Bianca Brand', at: answered }))).toContain(`Approved by Bianca Brand, ${time(answered)}`)
    // A designer reads that it is approved, never by whom of the customer.
    expect(mark(design({ status: 'APPROVED', at: answered }), 'designer')).toContain(`Approved, ${time(answered)}`)
    expect(mark(design({ status: 'REFUSED', by: 'Bianca Brand', at: answered }))).toContain('Bianca Brand asks for a change')
    expect(mark(design(null, { state: 'DECLINED' }))).toContain('Not sent')
    // The office took the answer back: it is no yes any more, for either of them.
    for (const reader of ['office', 'designer'] as const) {
      const back = mark(design({ status: 'BACK', at: answered }), reader)
      expect(back).toContain(`The answer was taken back, ${time(answered)}`)
      expect(back).not.toContain('Approved')
    }
    expect(mark(design({ status: 'BACK', at: answered }), 'office', 'it')).toContain('La risposta è stata ritirata')
  })

  it('a design that waits has no such line: its card over the box asks for the look', () => {
    expect(marksOf([design(null, { state: 'WAITS', moved: null })]).get('m-1')).toBeUndefined()
  })
})
