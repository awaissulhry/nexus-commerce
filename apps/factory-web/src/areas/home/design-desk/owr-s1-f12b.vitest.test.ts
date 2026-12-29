import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../lib/i18n/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import type { DeskRead } from './api'
import { DESK_NS, DesignDeskView, type DesignDeskModel } from './view/DesignDeskView'
import { designAskBodyOf } from '../../sales/orders/record/band/model'

/**
 * A design goes from its card on the desk with the order page's ONE body (band/model designAskBodyOf): a designer's to the office, anybody else's to the
 * customer after the look; no door for a reader who may not send.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DESK_NS, 'orders', 'stock', 'order-record-flow']) }, node))
const SEND = { pictureFileId: 'f-pic', language: 'it' as const }
const desk = (send: { pictureFileId: string; language: 'it' | 'en' } | null | undefined): DeskRead => ({
  asked: [{ kind: 'ORDER', id: 'o-1', number: 'SO-2026-0042', subject: 'Team jackets', party: { code: 'SEED', name: 'Seed Racing' }, why: 'HELP_ASKED', since: '2026-11-27T09:00:00Z', picture: null, ...(send !== undefined ? { send } : {}) }],
  approvals: [],
  codes: [],
  floor: [],
})
const model = (value: DeskRead, over: Partial<DesignDeskModel> = {}): DesignDeskModel => ({ prefix: '/w/demo', companyId: 'company-1', read: { status: 'ready', value }, pictures: null, mayPlace: true, mayAnswer: true, answer: null, taking: null, problem: null, place: null, maySend: true, ...over })

describe('owr-s1-f12b: the design desk sends the design at once', () => {
  it('ONE body: the order page and the desk build it with designAskBodyOf (an ARTWORK on the order, its picture, due in 7 days, sent)', () => {
    const body = designAskBodyOf({ orderId: 'o-1', number: 'SO-2026-0042', pictureFileId: 'f-pic', language: 'it', today: '2026-12-05', question: (n) => `Approve ${n}` })
    // gh-s1-ask-links (glitch hunt E1): `send: true` with no address was refused every time — an e-mail only to a known recipient.
    expect(body).toEqual({ kind: 'ARTWORK', recordType: 'SalesOrder', recordId: 'o-1', question: 'Approve SO-2026-0042', dueAt: '2026-12-12T12:00:00.000Z', fileIds: ['f-pic'], send: false, language: 'it' })
    expect(designAskBodyOf({ orderId: 'o-1', number: 'SO-2026-0042', pictureFileId: 'f-pic', language: 'it', today: '2026-12-05', question: (n) => `Approve ${n}`, recipient: { email: 'lia.cliente@example.com' } })).toMatchObject({ send: true, email: 'lia.cliente@example.com' })
    // Both callers build it there — never a second copy of the body.
    expect(read('../../sales/orders/record/band/use-order-flow.ts')).toContain('...designAskBodyOf({ orderId, number, pictureFileId: look.fileIds[0]!, language: look.language, today: companyToday(), question: designQuestion, recipient: to, others: look.fileIds.slice(1) })')
    // The desk: the same body for the designer's send, with the design dropped on the card (its record type: a Draft / Sent order's card asks on its request).
    expect(read('./DesignDeskPage.tsx')).toContain('designAskBodyOf({ orderId: record.id, recordType: record.type, number: card.number, pictureFileId: fileId, language, today: companyToday(), question: designQuestion })')
    // The office looks first: the ONE window "Look and send…", then the same body (areas/_shared/design-look).
    expect(read('./use-desk-send.ts')).toContain('if (!card.toOffice) {')
    // What goes without a new file is asked at the press, in ONE place for the order, the sent order and the desk.
    for (const page of ['./use-desk-send.ts', '../../sales/orders/record/band/use-order-flow.ts', '../../sales/orders/draft/use-request-design.ts']) expect(read(page), page).toContain('nextDesignOf(api, ')
    expect(read('../../_shared/design-look/use-design-send.tsx')).toContain('...designAskBodyOf({ orderId: design.record.id, recordType: design.record.type,')
  })

  it('THE DESIGNER\'S WALL: a designer\'s design goes to the office (the read says so); nobody else\'s does', () => {
    const read = desk(SEND)
    const theirs = { ...read, asked: read.asked.map((row) => ({ ...row, toOffice: true })) }
    const file = new File(['x'], 'lion-2.pdf', { type: 'application/pdf' })
    const drafts = { 'ORDER:o-1': { file, words: '', busy: false, problem: null } }
    // Nothing is sent before a design stands on the card.
    const empty = html(createElement(DesignDeskView, { model: model(theirs) }))
    expect(empty).toContain('Drop the design here')
    expect(empty).not.toContain('Send to the office')
    const mine = html(createElement(DesignDeskView, { model: model(theirs, { drafts }) }))
    expect(mine).toContain('lion-2.pdf')
    expect(mine).toContain('A word to the office (if you want)')
    expect(mine).toContain('Send to the office')
    expect(mine).not.toContain('Look and send…')
    expect(html(createElement(DesignDeskView, { model: model(read, { drafts }) }))).not.toContain('to the office')
    // Handed over, it waits: no card to draw, and the designer may take it back.
    const waits = html(createElement(DesignDeskView, { model: model({ ...read, asked: read.asked.map((row) => ({ ...row, toOffice: true, waits: { passId: 'p-1', version: 1 } })) }) }))
    expect(waits).toContain('The office looks')
    expect(waits).toContain('Take it back')
    expect(waits).not.toContain('Drop the design here')
  })

  it('who sends to the customer themself: at once with the order\'s picture; no picture yet: a design is dropped first; no right: no door', () => {
    expect(html(createElement(DesignDeskView, { model: model(desk(SEND)) }))).toContain('Look and send…')
    const noPicture = html(createElement(DesignDeskView, { model: model(desk(null)) }))
    expect(noPicture).toContain('Drop the design here')
    expect(noPicture).not.toContain('Look and send…')
    const noRight = html(createElement(DesignDeskView, { model: model(desk(SEND), { maySend: false }) }))
    expect(noRight).not.toContain('Look and send…')
    expect(noRight).not.toContain('Drop the design here')
  })
})
