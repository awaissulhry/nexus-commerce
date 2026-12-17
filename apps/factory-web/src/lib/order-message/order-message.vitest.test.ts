import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ReaderProvider } from '../i18n/provider'
import { render, textOf } from '../record-thread/parts/testing'
import { MESSAGE_TILES, messageFilesOf, paragraphsOf, pictureChangeOf, type MessageCardActions, type MessageCardModel } from './model'
import { messageFields, type MessageFile, type OrderMessage } from './schema'
import { MessageCard } from './view/MessageCard'

/**
 * N32 (owner round 2026-12-17, Session 3 PR 2; the Owner: "i want to see the full message … the files big … reply"; pictures 01, 03–06) — the ONE
 * message card of both doors: who, when, the subject, the WHOLE text, the lines in the customer's own words, its files as tiles that open
 * big, Reply only with the chat right, "Mark as not read"; no message: no card. Made-up data.
 */

const file = (n: number, over: Partial<MessageFile> = {}): MessageFile => ({ id: `f-${n}`, lineId: null, originalName: `sketch-${n}.png`, kind: 'REFERENCE', contentType: 'image/png', sizeBytes: 12_000, version: 1, createdAt: '2026-12-02T09:00:00.000Z', ...over })
const LONG = `Made-up: 12 jackets with the yellow piping.\nSizes come Monday.\n\n${'A long second paragraph that a list would cut. '.repeat(40)}The very last words.`
const MESSAGE: OrderMessage = { subject: 'Made-up: team jackets', text: LONG, lines: [{ seq: 2, words: 'Jacket with a hood' }], sentAt: '2026-12-02T09:12:00.000Z', sentBy: { side: 'CUSTOMER', name: 'Bea Esempio' }, files: [file(1), file(2, { originalName: 'sizes.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
const model = (over: Partial<MessageCardModel> = {}, message: OrderMessage = MESSAGE): MessageCardModel => ({ door: 'office', customer: 'Brand Alpha S.r.l.', factory: 'Pelletteria Esempio', message, files: messageFilesOf(message), previews: {}, viewer: null, problem: false, ...over })
const frame = ({ title, tag, info, children }: { title: string; tag: ReactNode; info: string; children: ReactNode }) => createElement('section', { title: info }, createElement('h2', null, title, ' ', tag), children)
const card = (of: MessageCardModel | null, actions: MessageCardActions = {}, locale: 'en' | 'it' = 'en', outside = false) => {
  const node = createElement(MessageCard, { model: of, actions, frame })
  return render(outside ? createElement(ReaderProvider, { reader: 'outside', children: node }) : node, locale)
}
const BOTH: MessageCardActions = { onReply: () => undefined, onMark: () => undefined }

describe('N32: the message card, on both doors', () => {
  it('who, to whom, when, the subject, the WHOLE text, the own-words lines and the files (office)', () => {
    const text = textOf(card(model(), BOTH))
    expect(text).toContain('Message from the customer')
    expect(text).toContain('Bea Esempio · Brand Alpha S.r.l.')
    expect(text).toContain('to Pelletteria Esempio')
    expect(text).toContain('Made-up: team jackets')
    expect(text).toContain('The very last words.') // nothing cut
    expect(text).toContain('Line 2: Jacket with a hood')
    expect(text).toContain('2 files · open one to see it big')
    expect(text).toContain('sizes.xlsx')
    expect(card(model())).toContain('dateTime="2026-12-02T09:12:00.000Z"')
  })

  it('the portal: "Your message", its own person as "You"; the factory by its company, never a person of the office', () => {
    const own = textOf(card(model({ door: 'portal', you: true }), BOTH))
    expect(own).toContain('Your message')
    expect(own).toContain('You · Bea Esempio')
    expect(own).toContain('Reply to the factory')
    const made = textOf(card(model({ door: 'portal' }, { ...MESSAGE, sentBy: { side: 'FACTORY', name: 'The factory' } })))
    expect(made).toContain('The order as it was written')
    expect(made).toContain('Pelletteria Esempio')
    expect(textOf(card(model({ door: 'portal', you: true }), BOTH, 'it', true))).toContain('Segnate come non letto')
  })

  it('no message: no card, on either door; a card with a subject alone says so', () => {
    expect(card(null, BOTH)).toBe('')
    expect(textOf(card(model({}, { ...MESSAGE, text: null, lines: [], files: [] })))).toContain('No text. Only a subject.')
  })

  it('Reply only with the chat right (the host gives its door); the mark turns over; "New" until then', () => {
    const none = textOf(card(model(), {}))
    for (const gone of ['Reply', 'Mark as not read', "opens the order's chat"]) expect(none, gone).not.toContain(gone)
    expect(textOf(card(model(), BOTH))).toMatch(/Reply Mark as not read Reply opens the order's chat/)
    const unread = textOf(card(model({ unread: true, isNew: true }), BOTH))
    expect(unread).toContain('Message from the customer Not read')
    expect(unread).toContain('Mark as read')
    expect(textOf(card(model({ isNew: true }), BOTH))).toContain('Message from the customer New')
  })

  it('a tile is a button that opens its file big; past eight: "Show all N files"', () => {
    const html = card(model())
    expect(html).toContain('aria-label="Open sketch-1.png big"')
    const many = { ...MESSAGE, files: Array.from({ length: 11 }, (_, n) => file(n + 1)) }
    const full = card(model({}, many))
    expect(full.match(/class="fw-ft-tile"/g)).toHaveLength(MESSAGE_TILES)
    expect(textOf(full)).toContain('Show all 11 files')
  })

  it('a file whose name the reader may not read is never drawn', () => {
    expect(messageFilesOf({ ...MESSAGE, files: [file(1), file(2, { originalName: null })] }).map((one) => one.id)).toEqual(['f-1'])
    expect(messageFilesOf(null)).toEqual([])
    expect(paragraphsOf('one\ntwo\n\n \nthree\n')).toEqual(['one\ntwo', 'three'])
  })
})

describe('N32, N9: the read', () => {
  it('an older answer, or one this page cannot read: no card and no "Changed by", never an error; null stays null', () => {
    const read = z.object(messageFields)
    expect(read.parse({})).toEqual({})
    expect(read.parse({ message: { subject: 4 }, pictureSetBy: 'x' })).toEqual({})
    expect(read.parse({ message: null }).message).toBeNull()
    expect(read.parse({ message: { subject: 's', text: null } }).message).toEqual({ subject: 's', text: null, lines: [], sentAt: null, sentBy: null, files: [] })
  })
  it('"Changed by <who> · <when>" only when both are known', () => {
    expect(pictureChangeOf({ pictureSetBy: { name: 'Bea Esempio' }, pictureSetAt: '2026-12-02T09:00:00Z' })).toEqual({ name: 'Bea Esempio', at: '2026-12-02T09:00:00Z' })
    for (const read of [null, undefined, {}, { pictureSetBy: { name: 'x' }, pictureSetAt: null }, { pictureSetBy: null, pictureSetAt: '2026-12-02T09:00:00Z' }]) expect(pictureChangeOf(read)).toBeNull()
  })
})
