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
 * owr-s1-f12b (OFFICE-ORDERS 45; prototype core.js:749 designAsk): "Send the design for approval" goes AT ONCE from an order's card on the
 * design desk, with the order page's ONE body (band/model designAskBodyOf) and its "Do it anyway…" window; held with the order page's words
 * while the order has no picture; no door for a reader who may not send; an older answer keeps the link to the order.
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
    expect(read('../../sales/orders/record/band/use-order-flow.ts')).toContain('...designAskBodyOf({ orderId, number, pictureFileId, language, today: romeToday(), question: (n) => say(\'design.question\', { number: n }), recipient: to, others: designs.slice(1) })')
    // owr-s1-r5-3: + the card's record type (a Draft / Sent order's card asks on its request).
    expect(read('./DesignDeskPage.tsx')).toContain('designAskBodyOf({ orderId: record.id, recordType: record.type, number: card.number, pictureFileId: card.send.pictureFileId, language: card.send.language, today: romeToday(), question: (n) => say(\'design.question\', { number: n }) })')
    // The office looks first: the ONE window "Look and send…", then the same body (areas/_shared/design-look).
    expect(read('./DesignDeskPage.tsx')).toContain('if (!card.toOffice) return designSend.look(')
    expect(read('../../_shared/design-look/use-design-send.tsx')).toContain('...designAskBodyOf({ orderId: design.record.id, recordType: design.record.type,')
  })

  it('THE DESIGNER\'S WALL: a designer\'s card gives the design to the office (the read says so); nobody else\'s does', () => {
    const read = desk(SEND)
    const mine = html(createElement(DesignDeskView, { model: model({ ...read, asked: read.asked.map((row) => ({ ...row, toOffice: true })) }) }))
    expect(mine).toContain('Send the design to the office')
    expect(mine).not.toContain('Look and send…')
    expect(html(createElement(DesignDeskView, { model: model(read) }))).not.toContain('to the office')
    // Handed over, it waits: no second send, and the designer may take it back.
    const waits = html(createElement(DesignDeskView, { model: model({ ...read, asked: read.asked.map((row) => ({ ...row, toOffice: true, waits: { passId: 'p-1', version: 1 } })) }) }))
    expect(waits).toContain('Waits for the office')
    expect(waits).toContain('Take it back')
    expect(waits).not.toContain('Send the design to the office')
  })

  it('the card\'s button: at once (no link); held while the order has no picture; no door without the right; an older answer keeps the link', () => {
    const ready = html(createElement(DesignDeskView, { model: model(desk(SEND)) }))
    expect(ready).toContain('Look and send…')
    expect(ready).not.toContain('href="/w/demo/sales/orders/o-1"><svg') // the old link door is gone when the send facts are read
    const noPicture = html(createElement(DesignDeskView, { model: model(desk(null)) }))
    expect(noPicture).toContain('Choose the order’s picture (the mockup) first: it is what the customer approves.')
    const noRight = html(createElement(DesignDeskView, { model: model(desk(SEND), { maySend: false }) }))
    expect(noRight).not.toContain('Look and send…')
    const older = html(createElement(DesignDeskView, { model: model(desk(undefined)) }))
    expect(older).toContain('Look and send…')
    expect(older).toContain('href="/w/demo/sales/orders/o-1"')
  })
})
