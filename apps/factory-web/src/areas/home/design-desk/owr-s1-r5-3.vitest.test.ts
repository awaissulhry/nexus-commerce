import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../lib/i18n/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { deskSchema, type DeskRead } from './api'
import { DESK_NS, DesignDeskView, type DesignDeskModel } from './view/DesignDeskView'
import { designAskBodyOf } from '../../sales/orders/record/band/model'

/**
 * owr-s1-r5-3 (no-stops row 5; P office.js:78-84 designJobs + `send`): a Draft / Sent order on the design desk — its help card sends the design
 * at once on its REQUEST (the order page's ONE body, with the record type), and its own design requests are cards of the request (`record`
 * REQUEST) that open its page, never a confirmed order's. Every name is made up.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DESK_NS, 'orders', 'stock', 'order-record-flow']) }, node))
const SEND = { pictureFileId: 'f-pic', language: 'en' as const }
const desk: DeskRead = {
  asked: [{ kind: 'REQUEST', id: 'r-1', number: null, subject: 'Race kit', party: { code: 'SEED', name: 'Seed Racing' }, why: 'GIVEN', since: '2026-12-08T09:00:00Z', picture: null, send: SEND }],
  approvals: [
    { record: 'REQUEST', approvalId: 'a-1', orderId: 'r-2', number: 'SEED-RQ-0009', subject: 'Winter kit', kind: 'ARTWORK', sentAt: '2026-12-08T10:00:00Z', state: 'OPEN', send: SEND },
    { record: 'REQUEST', approvalId: 'a-2', orderId: 'r-3', number: '', subject: 'Spring kit', kind: 'ARTWORK', sentAt: '2026-12-08T10:00:00Z', state: 'REFUSED', send: SEND },
  ],
  codes: [],
  floor: [],
}
const model = (value: DeskRead, over: Partial<DesignDeskModel> = {}): DesignDeskModel => ({ prefix: '/w/demo', companyId: 'company-1', read: { status: 'ready', value }, pictures: null, mayPlace: true, mayAnswer: true, answer: null, taking: null, problem: null, place: null, maySend: true, ...over })

describe('owr-s1-r5-3: a Draft / Sent order on the design desk', () => {
  it('ONE body on the request: an ARTWORK on the PortalOrderRequest (a confirmed order keeps SalesOrder)', () => {
    const body = designAskBodyOf({ orderId: 'r-1', recordType: 'PortalOrderRequest', number: 'Race kit', pictureFileId: 'f-pic', language: 'en', today: '2026-12-08', question: (n) => `Approve ${n}` })
    expect(body).toEqual({ kind: 'ARTWORK', recordType: 'PortalOrderRequest', recordId: 'r-1', question: 'Approve Race kit', dueAt: '2026-12-15T12:00:00.000Z', fileIds: ['f-pic'], send: false, language: 'en' })
    expect(designAskBodyOf({ orderId: 'o-1', number: 'SO-1', pictureFileId: 'f-pic', language: 'it', today: '2026-12-08', question: (n) => n }).recordType).toBe('SalesOrder')
    expect(read('./DesignDeskPage.tsx')).toContain("const recordType = card.record === 'REQUEST' ? ('PortalOrderRequest' as const) : ('SalesOrder' as const)")
  })

  it('the help card of a Draft order sends at once; the request cards open its page; a change card sends too', () => {
    const page = html(createElement(DesignDeskView, { model: model(desk) }))
    expect(page.match(/Send the design for approval/g)?.length).toBe(2) // the help card and the change card (a waiting one has no send)
    expect(page).toContain('href="/w/demo/sales/orders/new?draft=r-1"')
    expect(page).toContain('href="/w/demo/sales/orders/new?draft=r-2"')
    expect(page).toContain('href="/w/demo/sales/orders/new?draft=r-3"')
    expect(page).not.toContain('/sales/orders/r-2')
    expect(page).not.toContain('/sales/orders/r-3')
    // A draft without its number reads "New order", never an empty number.
    expect(page).toContain('New order · Spring kit')
    expect(html(createElement(DesignDeskView, { model: model(desk, { maySend: false }) }))).not.toContain('Send the design for approval')
  })

  it('an older answer without `record` is a confirmed order', () => {
    const parsed = deskSchema.parse({ ...desk, approvals: [{ approvalId: 'a-9', orderId: 'o-9', number: 'SO-9', subject: null, kind: 'ARTWORK', sentAt: '2026-12-08T10:00:00Z', state: 'OPEN' }] })
    expect(parsed.approvals[0]!.record).toBeUndefined()
    expect(html(createElement(DesignDeskView, { model: model(parsed) }))).toContain('href="/w/demo/sales/orders/o-9?tab=changes#confirmation"')
  })
})
