import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ORDER_WAIT_KINDS, WAIT_DOORS } from '@nexus/factory-domain/sales/orders/waits'
import { messageFilesOf, type MessageCardModel } from '../../../../../lib/order-message/model'
import { waitActOf } from '../../../../../lib/order-waits/model'
import type { OrderWait, OrderWaits } from '../../../../../lib/order-waits/schema'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { MessageSection } from '../view/overview/MessageSection'
import { keepPageFacts, officeWaitDoorsOf, withPageFacts } from './use-order-page'

/**
 * N14, N15, N32, N9 (owner round 2026-12-17, Session 3 PR 2; pictures 01–03, 07) — the office's order page: every waiting row has its door; the
 * message card right under "Where it is now", Reply only with the chat right; a write's own answer never makes the button or the card
 * blink. Made-up data.
 */

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const row = (kind: string, to: string): OrderWait => ({ kind, label: { en: kind, it: kind }, since: '2026-12-02T09:00:00Z', late: false, door: { to, id: 'x-1' } })
const TABS = ['overview', 'lines', 'production', 'shipments', 'money', 'changes', 'files'] as unknown as Parameters<typeof officeWaitDoorsOf>[0]['tabs']

describe('N14: the office’s doors', () => {
  it('every door of the contract has one, for every kind', () => {
    const doors = officeWaitDoorsOf({ tabs: TABS, toTab: () => undefined, openRequest: () => undefined, setPrice: () => undefined, quoteHref: (id) => `/a/sales/quotes/${id}` })
    for (const to of WAIT_DOORS) for (const kind of ORDER_WAIT_KINDS) expect(waitActOf(doors, row(kind, to)), `${kind} ${to}`).not.toBeNull()
    // The price's window is for who sets prices; anyone else reads the words, never a dead button.
    const reader = officeWaitDoorsOf({ tabs: TABS, toTab: () => undefined, openRequest: null })
    expect(waitActOf(reader, row('PRICE_MISSING', 'PRICE'))).toBeNull()
    // Our quote that answers a sent order: its page, for who may read quotes.
    expect(waitActOf(doors, row('OFFER', 'QUOTE'))).toEqual({ href: '/a/sales/quotes/x-1' })
    expect(waitActOf(reader, row('OFFER', 'QUOTE'))).toBeNull()
  })
  it('the customer’s change opens its own window, the rest the tab it lives on', () => {
    const toTab = vi.fn()
    const openRequest = vi.fn()
    const doors = officeWaitDoorsOf({ tabs: TABS, toTab, openRequest })
    const run = (kind: string, to: string) => {
      const act = waitActOf(doors, row(kind, to))
      if (act && 'run' in act) act.run()
    }
    run('CHANGE_REQUEST', 'CHANGE_REQUEST')
    expect(openRequest).toHaveBeenCalledWith('x-1')
    run('REPROMISE', 'APPROVAL')
    run('DESIGN', 'APPROVAL')
    run('CUSTOMER_FILE', 'FILE_ASK')
    run('PAYMENT_NOTICE', 'PAYMENT_NOTICE')
    expect(toTab.mock.calls).toEqual([['production', 'dates'], ['changes', undefined], ['files', undefined], ['money', undefined]])
  })
  it('a tab this reader has not: words only, never a dead button (the designer has no Money)', () => {
    const doors = officeWaitDoorsOf({ tabs: ['overview', 'files'] as never, toTab: () => undefined, openRequest: null })
    expect(waitActOf(doors, row('DEPOSIT', 'PAYMENT'))).toBeNull()
    expect(waitActOf(doors, row('CHANGE_REQUEST', 'CHANGE_REQUEST'))).toBeNull()
    expect(waitActOf(doors, row('FILE', 'TASK'))).not.toBeNull()
  })
})

describe('N32: the message card on the office’s pages', () => {
  const message = { subject: 'Race suits 2027', text: 'Made-up: the whole text.', lines: [], sentAt: '2026-12-02T09:00:00Z', sentBy: { side: 'CUSTOMER' as const, name: 'Bea Esempio' }, files: [] }
  const model: MessageCardModel = { door: 'office', customer: 'Brand Alpha', factory: 'Pelletteria Esempio', message, files: messageFilesOf(message), previews: {}, viewer: null, problem: false }
  const draw = (over: Partial<Parameters<typeof MessageSection>[0]> = {}) => textOf(render(createElement(MessageSection, { model, actions: {}, mayReply: true, onReply: () => undefined, ...over }), 'en'))
  it('Reply only with the chat right; no message: no card', () => {
    expect(draw()).toContain('Reply')
    expect(draw({ mayReply: false })).not.toContain('Reply')
    expect(draw({ mayReply: false })).toContain('Made-up: the whole text.')
    expect(draw({ model: null })).toBe('')
  })
  it('right under "Where it is now"; the old bottom card is gone from both pages', () => {
    const overview = source('../view/OverviewTab.tsx')
    const where = overview.indexOf('<WhereCard')
    const look = overview.indexOf('<MessageSection')
    expect(where).toBeGreaterThan(0)
    expect(look).toBeGreaterThan(where)
    for (const file of ['../view/OverviewTab.tsx', '../view/overview/FlowParts.tsx', '../../draft/view/DraftOverview.tsx']) expect(source(file), file).not.toMatch(/<OrderTextCard|function OrderTextCard/)
    expect(source('../../draft/view/DraftOverview.tsx')).toContain('<MessageSection')
  })
})

describe('the page keeps its facts between reads', () => {
  const waits: OrderWaits = { forYou: [row('CHANGE_REQUEST', 'CHANGE_REQUEST')], onOther: [] }
  const known = { id: 'o-1', version: 3, waits, message: null, pictureSetBy: { side: 'CUSTOMER' as const, name: 'Bea' }, pictureSetAt: '2026-12-02T09:00:00Z' }
  it('a write’s answer without them: the button and the card stay as they were; another order, or a read that has them: the new ones', () => {
    expect(keepPageFacts(known, { id: 'o-1', version: 4 } as typeof known)).toEqual({ ...known, version: 4 })
    expect(keepPageFacts(known, { id: 'o-2', version: 1 } as typeof known)).toEqual({ id: 'o-2', version: 1 })
    expect(keepPageFacts(known, { ...known, waits: { forYou: [], onOther: [] } }).waits).toEqual({ forYou: [], onOther: [] })
    expect(withPageFacts(known, { ...known, version: 9, waits: { forYou: [], onOther: [] } })).toMatchObject({ version: 3, waits: { forYou: [] } })
  })
})
