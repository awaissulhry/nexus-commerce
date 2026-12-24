import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CUSTOMER_TURN_KINDS, WAIT_DOORS } from '@nexus/factory-domain/sales/orders/waits'
import { messageFilesOf, type MessageCardModel } from '../../../lib/order-message/model'
import type { OrderMessage } from '../../../lib/order-message/schema'
import { waitActOf } from '../../../lib/order-waits/model'
import type { OrderWait } from '../../../lib/order-waits/schema'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { markMenuItem } from './mark-item'
import { portalWaitDoorsOf, type PortalOrderPageModel } from './use-order-page'
import { MessageLook } from './view/MessageLook'

/**
 * N14, N15, N32 (owner round 2026-12-17, Session 3 PR 2; pictures 04–06, 08, 09) — the customer's order page: every waiting row has its door, to a
 * window or page that exists; "Your message" under "Where your order is"; nothing marked in the office's preview. Made-up data.
 */

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const row = (kind: string, to: string, id = 'x-1'): OrderWait => ({ kind, label: { en: kind, it: kind }, since: '2026-12-02T09:00:00Z', late: false, door: { to, id } })

describe('N14: each row opens the window or the page that exists for it', () => {
  const ran = vi.fn()
  const input = {
    tab: (tab: string, anchor?: string) => `/p/A/orders/1?tab=${tab}${anchor ? `#${anchor}` : ''}`,
    waitingHref: '/p/A/waiting',
    readsApprovals: true,
    design: { id: 'design-1', open: () => ran('design') },
    accept: { id: 'accept-1', open: () => ran('accept') },
    tasks: [{ approval: 'COUNTER_OFFER' as const, href: '/p/A/open/ApprovalRequest/c-1' }],
    pay: (id: string) => (id === 'pay-1' ? () => ran(`pay ${id}`) : null),
    chat: () => ran('chat'),
    message: (id: string) => ran(`message ${id}`),
    changes: () => ran('changes'),
    quote: (id: string) => `/p/A/open/Quote/${id}`,
  } satisfies Parameters<typeof portalWaitDoorsOf>[0]
  const doors = portalWaitDoorsOf(input)
  const of = (kind: string, to: string, id?: string, over = doors) => {
    const act = waitActOf(over, row(kind, to, id))
    if (act === null) return null
    if ('href' in act) return act.href
    ran.mockClear()
    act.run()
    return ran.mock.calls[0]![0] as string
  }

  it('every door of the contract has one, for every kind that can be the customer’s turn', () => {
    for (const to of WAIT_DOORS) for (const kind of CUSTOMER_TURN_KINDS) expect(of(kind, to), `${kind} ${to}`).not.toBeNull()
  })
  it('the design, the changed order, another yes, the offer, the files, the label, the payment, the chat', () => {
    expect(of('DESIGN', 'APPROVAL', 'design-1')).toBe('design')
    expect(of('ACCEPT', 'APPROVAL', 'accept-1')).toBe('accept')
    expect(of('SAMPLE', 'APPROVAL', 's-1')).toBe('/p/A/waiting?decide=s-1')
    expect(of('COUNTER', 'CHANGE_REQUEST')).toBe('/p/A/open/ApprovalRequest/c-1')
    expect(of('CHANGE_REQUEST', 'CHANGE_REQUEST')).toBe('changes')
    expect(of('FILE', 'TASK')).toBe('/p/A/orders/1?tab=files')
    expect(of('TASK', 'TASK')).toBe('chat')
    expect(of('QUESTION', 'MESSAGE', 'm-1')).toBe('message m-1')
    expect(of('FILE_CHECK', 'FILE_ASK')).toBe('/p/A/orders/1?tab=files')
    expect(of('LABEL', 'SHIPMENT', 's-9')).toBe('/p/A/orders/1?tab=shipments#shipment-s-9')
    expect(of('DEPOSIT', 'PAYMENT', 'pay-1')).toBe('pay pay-1')
    expect(of('REST', 'PAYMENT', 'pay-2')).toBe('/p/A/orders/1?tab=money') // no card payment can start: Money says how to pay
  })
  it('a right the reader has not: the next best door, or words alone — never a dead button', () => {
    const less = portalWaitDoorsOf({ ...input, readsApprovals: false, chat: null, message: null, tasks: [], tab: (tab) => (tab === 'money' || tab === 'shipments' ? null : `/p/A/orders/1?tab=${tab}`), pay: () => null })
    expect(of('SAMPLE', 'APPROVAL', 's-1', less)).toBe('changes')
    expect(of('COUNTER', 'CHANGE_REQUEST', undefined, less)).toBe('changes')
    expect(of('TASK', 'TASK', undefined, less)).toBe('/p/A/orders/1?tab=files')
    expect(of('QUESTION', 'MESSAGE', 'm-1', less)).toBeNull()
    expect(of('DEPOSIT', 'PAYMENT', 'pay-1', less)).toBeNull()
    expect(of('LABEL', 'SHIPMENT', 's-9', less)).toBeNull()
  })
  it('no second approve or pay form: the window itself holds no answer and no payment', () => {
    const window = source('../../../lib/order-waits/view/WaitsWindow.tsx')
    expect(window).not.toMatch(/<form|<Input|<Textarea|startPayment|answerApproval/)
  })
})

describe('N32: "Your message" on the order’s page and the Draft / Sent page', () => {
  const message: OrderMessage = { subject: 'Race suits 2027', text: 'Made-up: the whole text.', lines: [], sentAt: '2026-12-02T09:00:00Z', sentBy: { side: 'CUSTOMER', name: 'Bea Esempio' }, files: [] }
  const card: MessageCardModel = { door: 'portal', customer: 'Brand Alpha', factory: 'Pelletteria Esempio', you: true, message, files: messageFilesOf(message), previews: {}, viewer: null, problem: false }
  const page = (model: MessageCardModel | null): Pick<PortalOrderPageModel, 'message'> => ({ message: { model, actions: {} } })
  it('the card in the page’s own section, at `#message`; null: nothing', () => {
    const html = render(createElement(MessageLook, { page: page(card) }), 'en')
    expect(html).toContain('id="message"')
    expect(textOf(html)).toContain('Made-up: the whole text.')
    expect(render(createElement(MessageLook, { page: page(null) }), 'en')).toBe('')
    expect(render(createElement(MessageLook, { page: null }), 'en')).toBe('')
  })
  it('right under "Where your order is", on both pages; the old bottom card is gone', () => {
    for (const file of ['./view/OverviewTab.tsx', './view/RequestTabs.tsx']) {
      const text = source(file)
      const where = text.indexOf('<WhereLook')
      const look = text.indexOf('<MessageLook')
      expect(where, file).toBeGreaterThan(0)
      expect(look, file).toBeGreaterThan(where)
      expect(text.slice(where, look).match(/<[A-Z][A-Za-z]+/g), file).toEqual(['<WhereLook'])
      expect(text, file).not.toContain('WrittenLook')
    }
  })
})

describe('N15: read and not read', () => {
  it('the hook never marks in a preview, and a draft nobody sent is not marked', () => {
    expect(source('./use-order-page.ts')).toContain('enabled: input.seen && !me.preview')
    expect(source('./RequestOrderPage.tsx')).toMatch(/seen: [^\n]*SENT/)
  })
  it('the mark in the ⋯ turns over', () => {
    const mark = vi.fn()
    const item = markMenuItem({ mark, unread: false }, (key) => key)
    expect(item.label).toBe('mark.unread')
    item.onSelect!()
    expect(mark).toHaveBeenCalledWith(true)
    expect(markMenuItem({ mark, unread: true }, (key) => key).label).toBe('mark.read')
  })
})
